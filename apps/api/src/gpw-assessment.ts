/** Offline evaluation on a read-only snapshot. Nothing is published.
 * The evaluator keeps expected labels and saved findings outside worker input.
 * Only aggregate counts are printed. No message or identifier is logged. */
import { randomInt,randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { pool } from './db/client.js';
import { authorize,workerContext } from './gpw-context.js';
import { recordedFailure } from './gpw-jobs.js';
import { reviewBatch,signature,type Observation,type ReviewInput } from '../../worker/src/qa-analysis.js';

export async function assessHistory(application:string, sample='review-queue') {
  if (sample!=='review-queue'&&sample!=='unreviewed') throw Error('Use review-queue or unreviewed');
  const auth=await authorize(application,'review');
  if (!auth.ok) throw Error(auth.error);
  const context=workerContext(auth.context);
  const db=await pool.connect();
  try {
    await db.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SET LOCAL statement_timeout='90s'");
    const {rows}=await db.query(`WITH observations AS (
      SELECT DISTINCT ON (r.test_case_id,e.environment_id,coalesce(e.metadata->>'run_group',e.id::text))
        r.id,r.test_case_id,e.environment_id,r.created_at,r.status,r.message,r.classification,
        g.finished_at,g.finding->>'outcome' AS recorded,g.context_revision,
        EXISTS(SELECT 1 FROM evidence v JOIN evidence_blobs b USING(storage_key)
          WHERE v.execution_result_id=r.id AND b.size_bytes>0 AND octet_length(b.content)=b.size_bytes) AS stored
      FROM execution_results r JOIN executions e ON e.id=r.execution_id LEFT JOIN gpw_reviews g ON g.result_id=r.id
      JOIN test_cases t ON t.id=r.test_case_id JOIN applications a ON a.id=t.application_id
      WHERE a.key=$1 AND coalesce(e.metadata->>'application_key',a.key)=a.key
        AND (g.result_id IS NULL)=$2::boolean
      ORDER BY r.test_case_id,e.environment_id,coalesce(e.metadata->>'run_group',e.id::text),r.created_at DESC,r.id DESC
    ) SELECT * FROM observations ORDER BY test_case_id,environment_id,created_at,id`,[application,sample==='unreviewed']);
    const totals={logical_observations:rows.length,pending:0,unavailable_evidence:0,verdict_conflicts:0,stale_reviews:0,
      ambiguous_pairs:0,positive_pairs:0,negative_pairs:0,missed_repeats:0,false_repeats:0};
    const expected=new Map<string,boolean>();
    const inputs:ReviewInput[]=[];
    let previous:any;
    const failure=(s:string)=>['failed','error','timed_out'].includes(s);
    const failures=rows.filter(r=>failure(r.status));
    for (let offset=0;offset<failures.length;offset+=64) {
      const batch=failures.slice(offset,offset+64);
      const logs=await db.query(`SELECT v.execution_result_id,b.content
        FROM evidence v JOIN evidence_blobs b USING(storage_key)
        WHERE v.execution_result_id=ANY($1::uuid[]) AND b.size_bytes BETWEEN 1 AND 131072
          AND (v.evidence_type IN ('http_transcript','metric') OR v.storage_key LIKE '%-steps-%.json')
          AND b.sha256=encode(sha256(b.content),'hex') ORDER BY v.storage_key`,[batch.map(r=>r.id)]);
      for(const log of logs.rows){
        const row=batch.find(r=>r.id===log.execution_result_id);
        const data=recordedFailure(log.content);
        if (row&&(data.failed_step||data.http_status)) {row.step=data.failed_step;row.code=data.http_status;}
      }
    }
    function handoff(r:any):Observation {
      return {result_id:randomUUID(),execution_id:randomUUID(),execution_key:randomUUID(),status:r.status,
        classification:r.classification,fingerprint:signature(r),failed_step:Number(r.step)||null,http_status:Number(r.code)||null};
    }
    for (const row of rows) {
      // The holdout has no previous worker answer to check. It can still test
      // recurrence using the original verdicts, messages and recorded steps.
      if (sample==='review-queue') {
        if (!row.finished_at) { totals.pending++;previous=undefined;continue; }
        if (row.context_revision!==context.revision) totals.stale_reviews++;
        if ((row.status==='passed')!==(row.recorded==='passed')||
            (failure(row.status)!==['repeat','unmatched','insufficient'].includes(row.recorded))) totals.verdict_conflicts++;
      }
      if ((failure(row.status)||row.status==='passed')&&!row.stored) totals.unavailable_evidence++;
      const old=previous;
      previous=row;
      if (!auth.context.history_limit||!old||!failure(row.status)||!failure(old.status)||!row.environment_id||
          old.test_case_id!==row.test_case_id||old.environment_id!==row.environment_id) continue;
      // Reference labels use exact database observations, never a previous
      // worker's repeat decision, normalized fingerprint or suggested fix.
      const conflict=row.status!==old.status||row.classification!==old.classification||
        (row.step&&old.step&&row.step!==old.step)||(row.code&&old.code&&row.code!==old.code);
      const exact=row.message?.trim()&&row.message===old.message;
      if (!conflict&&!exact) {totals.ambiguous_pairs++;continue;}
      const id=randomUUID();
      expected.set(id,!conflict);
      inputs.push({result_id:id,lease:randomUUID(),history:[handoff(old)],current:handoff(row),definition:{},context});
    }
    for(let i=inputs.length-1;i>0;i--){
      const j=randomInt(i+1);[inputs[i],inputs[j]]=[inputs[j]!,inputs[i]!];
    }
    for(const result of reviewBatch(inputs)){
      const actual=result.finding.outcome==='repeat';
      if (expected.get(result.result_id)) {totals.positive_pairs++;if (!actual) totals.missed_repeats++;}
      else {totals.negative_pairs++;if (actual) totals.false_repeats++;}
      expected.delete(result.result_id);
    }
    if (expected.size) throw Error('Assessment incomplete');
    const current=await authorize(application,'review',context.revision);
    if (!current.ok) throw Error('Guidance changed during assessment');
    return {application,revision:context.revision,sample,...totals};
  } finally {
    try {await db.query('ROLLBACK');} finally {db.release();}
  }
}
if (process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  try {
    const s=await assessHistory(process.argv[2]||'sand-bench',process.argv[3]);
    console.log(JSON.stringify(s,null,2));
    if (s.verdict_conflicts||s.false_repeats||s.missed_repeats||s.unavailable_evidence) process.exitCode=1;
  } finally {await pool.end();}
}
