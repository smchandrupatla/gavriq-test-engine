/** Durable, capability-matched QA work shared by the test workers. */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { query, withTransaction } from './db/client.js';
import { findingSchema, review, signature, type Observation, type ReviewInput } from '../../worker/src/qa-analysis.js';
import { destination } from './gpw-confluence.js';
import { authorize, workerContext, type Context } from './gpw-context.js';

export const completion = z.object({
  worker_id: z.string().min(1),
  reviews: z.array(z.object({
    result_id: z.string().uuid(), lease: z.string().uuid(), revision:z.string().length(64), finding: findingSchema,
  })).min(1).max(8),
});

// A lease establishes ownership. Bind its output to the issued case and
// history as well, before a result can enter memory or an external report.
function seal(finding:unknown) {
  return createHash('sha256').update(JSON.stringify(findingSchema.parse(finding))).digest('hex');
}

// Read only the small structured logs of failed cases. Raw bodies, credentials
// and screenshots never leave the API as part of a review request.
export function recordedFailure(bytes: Buffer): Partial<Observation> {
  try {
    const log = JSON.parse(bytes.toString('utf8'));
    // A benchmark has many requests. Its first error alone cannot describe the batch.
    if (['performance','load','k6','endurance','soak'].includes(log.method) && log.metrics) {
      const { total_requests: total, failed, success, http_status_counts: counts } = log.metrics;
      if (!Number.isSafeInteger(total) || total <= 0 || failed !== total || success !== 0 ||
          !counts || typeof counts !== 'object' || Array.isArray(counts)) return {};
      const codes = Object.keys(counts);
      const code = codes[0];
      return codes.length === 1 && code && /^[1-5]\d\d$/.test(code) && counts[code] === total
        ? { http_status: Number(code) } : {};
    }
    const rows = log.steps || log.exchanges;
    if (!Array.isArray(rows)) return {};
    const i = rows.findIndex(s => s?.outcome === 'failed' || s?.failure || s?.error);
    if (i < 0) return {};
    const step = Number(rows[i].step), code = Number(rows[i].response?.status);
    return { failed_step: Number.isSafeInteger(step) && step>0 ? step : i + 1,
      http_status: Number.isInteger(code) && code>=100 && code<600 ? code : null };
  } catch { return {}; }
}

export async function claimReviews(worker: string): Promise<ReviewInput[]> {
  // Select identities only until the repository check passes. Blocked work
  // spends no attempts and cannot starve another application's ready queue.
  const pending = await query(
    `SELECT DISTINCT a.key FROM gpw_reviews g JOIN execution_results r ON r.id=g.result_id
     JOIN test_cases tc ON tc.id=r.test_case_id JOIN applications a ON a.id=tc.application_id
     WHERE g.finished_at IS NULL AND g.available_at<=now() AND g.attempts<5`);
  const allowed = new Map<string,Context>();
  await Promise.all(pending.rows.map(async row=>{
    const decision=await authorize(row.key,'review');
    if (decision.ok) allowed.set(row.key,decision.context);
  }));
  if (!allowed.size) return [];
  const { rows } = await query(
    `WITH ready AS (
       SELECT g.result_id, a.key AS app FROM gpw_reviews g
       JOIN execution_results er ON er.id=g.result_id JOIN executions ex ON ex.id=er.execution_id
       JOIN test_cases tc ON tc.id=er.test_case_id JOIN applications a ON a.id=tc.application_id
       WHERE g.kind='qa.review' AND g.finished_at IS NULL AND g.available_at <= now() AND g.attempts < 5
         AND a.key=ANY($2::text[]) AND coalesce(ex.metadata->>'application_key',a.key)=a.key
         AND EXISTS (SELECT 1 FROM workers WHERE id=$1 AND capabilities ? 'qa.review' AND capabilities ? 'gpw.context'
           AND status IN ('online','busy') AND last_heartbeat > now() - interval '60 seconds' FOR SHARE)
       ORDER BY g.available_at, g.result_id LIMIT 8 FOR UPDATE OF g SKIP LOCKED
     ), claimed AS (
       UPDATE gpw_reviews g SET worker_id=$1, lease=gen_random_uuid(), attempts=attempts+1,
         available_at=now()+interval '90 seconds',context_revision=$3::jsonb->>ready.app
       FROM ready WHERE g.result_id=ready.result_id RETURNING g.result_id, g.lease,ready.app
     )
     SELECT c.*, r.execution_id, e.key AS execution_key, r.status, r.message, r.classification, r.duration_ms, t.description,
       t.steps, t.script <> '' AS scripted, t.validation_rules <> '{}' AS rules, t.objective,
       t.assertions <> '[]' AS assertions, t.expected_results, prior.history
     FROM claimed c JOIN execution_results r ON r.id=c.result_id
     JOIN executions e ON e.id=r.execution_id JOIN test_cases t ON t.id=r.test_case_id
     JOIN applications a ON a.id=t.application_id
     LEFT JOIN LATERAL (
       SELECT json_agg(h ORDER BY h.created_at DESC) AS history FROM (
         SELECT DISTINCT ON (logical_run) candidates.* FROM (
           SELECT p.id AS result_id, p.execution_id, x.key AS execution_key, p.duration_ms,
             p.status,p.message,p.classification,p.created_at,coalesce(x.metadata->>'run_group',x.id::text) AS logical_run,
             (x.worker_id<>e.worker_id AND pg.finished_at IS NOT NULL AND x.started_at>=t.updated_at) AS peer_reviewed
           FROM execution_results p JOIN executions x ON x.id=p.execution_id
           LEFT JOIN gpw_reviews pg ON pg.result_id=p.id
           WHERE p.test_case_id=r.test_case_id AND p.created_at < r.created_at
             AND ($4::jsonb->>c.app)::int>0
             AND x.environment_id IS NOT DISTINCT FROM e.environment_id
             AND coalesce(x.metadata->>'application_key',a.key)=a.key
             AND coalesce(x.metadata->>'run_group',x.id::text) <> coalesce(e.metadata->>'run_group',e.id::text)
           ORDER BY p.created_at DESC LIMIT 60
         ) candidates ORDER BY logical_run,created_at DESC
       ) h
     ) prior ON true`, [worker,[...allowed.keys()],
       JSON.stringify(Object.fromEntries([...allowed].map(([app,c])=>[app,c.revision]))),
       JSON.stringify(Object.fromEntries([...allowed].map(([app,c])=>[app,c.history_limit])))]);
  if (!rows.length) return [];
  const observations = new Map<string, Observation>();
  const jobs = rows.map(r => {
    const current: Observation = { result_id:r.result_id, execution_id:r.execution_id, execution_key:r.execution_key,
      status:r.status, message:r.message, classification:r.classification, duration_ms:r.duration_ms };
    const {history_limit}=allowed.get(r.app)!;
    const history: Observation[] = (r.history || []).slice(0,history_limit);
    // QA checks only need assertion names and wait actions, never step data or headers.
    const steps = (Array.isArray(r.steps) ? r.steps : []).map(s => ({
      action:typeof s?.action === 'string' ? s.action : '',
      ...(s?.action==='request' && s.method==='GET' && s.expected_status===200 &&
        !Object.keys(s).some(k=>k!=='expected_status' && /^(expect_|assert|validate)/i.test(k)) ? {status_only:true} : {}),
      ...(Object.keys(s || {}).some(k=>/^(expect|assert|validate)/i.test(k)) ? {assertion:true} : {}),
    }));
    const job = { result_id:r.result_id, lease:r.lease, current, history,
      context:workerContext(allowed.get(r.app)!),
      definition: { description:r.description?.trim()?'configured':'', missing_objective:!r.objective?.trim(), steps, script:r.scripted ? 'script' : '',
        validation_rules:r.rules ? { configured:true } : {}, assertions:r.assertions ? [true] : [],
        expected_results:r.expected_results?.trim()?'configured':'' } };
    observations.set(r.result_id,current);
    for (const h of history) {
      if (!observations.has(h.result_id!)) observations.set(h.result_id!,h);
    }
    return job;
  });
  const failedIds = [...observations].filter(([,r]) => ['failed','error','timed_out'].includes(r.status)).map(([id]) => id);
  const evidence = await query(
    `SELECT ev.execution_result_id AS id, ev.evidence_type AS type, ev.sha256 AS hash,
       CASE WHEN ev.execution_result_id=ANY($2::uuid[]) AND ev.size_bytes <= 131072
         AND (ev.evidence_type IN ('http_transcript','metric') OR ev.storage_key LIKE '%-steps-%.json')
         THEN ev.content END AS log
     FROM gpw_stored_evidence ev
     WHERE ev.execution_result_id=ANY($1::uuid[]) ORDER BY ev.storage_key`, [Array.from(observations.keys()),failedIds]);
  for (const ev of evidence.rows) {
    const r = observations.get(ev.id)!;
    (r.evidence ??= []).push({type:ev.type,hash:ev.hash});
    if (ev.log) Object.assign(r,recordedFailure(ev.log));
  }
  for (const entry of observations.values()) {
    entry.fingerprint=signature(entry);
    delete entry.message;
  }
  const inputs=jobs.map(job => ({ ...job, history:job.history.map(h => ({
    ...observations.get(h.result_id!)!, peer_reviewed:h.peer_reviewed===true,
  })) }));
  const digests=inputs.map(job=>({id:job.result_id,lease:job.lease,hash:seal(review(job))}));
  const saved=await query(`UPDATE gpw_reviews g SET review_digest=s.hash
    FROM jsonb_to_recordset($1::jsonb) AS s(id uuid,lease uuid,hash text)
    WHERE g.result_id=s.id AND g.lease=s.lease AND g.finished_at IS NULL AND g.available_at>now()
    RETURNING g.result_id`,[JSON.stringify(digests)]);
  return inputs.filter(job=>saved.rows.some(row=>row.result_id===job.result_id));
}

export async function finishReviews(batch: z.infer<typeof completion>) {
  return withTransaction(async db => {
    let accepted = 0;
    const owned=await db.query(
      `SELECT g.result_id,g.context_revision,g.review_digest,g.lease,a.key FROM gpw_reviews g JOIN execution_results er ON er.id=g.result_id
       JOIN test_cases tc ON tc.id=er.test_case_id JOIN applications a ON a.id=tc.application_id
       WHERE g.result_id=ANY($1::uuid[]) AND g.worker_id=$2 AND g.finished_at IS NULL FOR UPDATE OF g`,
      [batch.reviews.map(r=>r.result_id),batch.worker_id]);
    const grants=new Map<string,Awaited<ReturnType<typeof authorize>>>();
    for (const r of batch.reviews) {
      const scope=owned.rows.find(s=>s.result_id===r.result_id);
      if (!scope || scope.lease!==r.lease || scope.context_revision!==r.revision || scope.review_digest!==seal(r.finding)) continue;
      const decision=grants.get(r.revision)??await authorize(scope.key,'review',r.revision);
      grants.set(r.revision,decision);
      if (!decision.ok) {
        await db.query(`UPDATE gpw_reviews SET lease=NULL,available_at=now(),attempts=greatest(0,attempts-1)
          WHERE result_id=$1 AND lease=$2 AND finished_at IS NULL`,[r.result_id,r.lease]);
        continue;
      }
      if (r.finding.compared>decision.context.history_limit || r.finding.matches.length>r.finding.compared) continue;
      const { rows } = await db.query(
        `UPDATE gpw_reviews g SET finished_at=now(), finding=$4::jsonb
         FROM execution_results er JOIN executions e ON e.id=er.execution_id
         JOIN test_cases tc ON tc.id=er.test_case_id JOIN applications a ON a.id=tc.application_id
         WHERE g.result_id=$1 AND g.worker_id=$2 AND g.lease=$3 AND g.finished_at IS NULL
           AND g.available_at>now() AND er.id=g.result_id
         RETURNING er.status,er.classification,er.message,er.test_case_id,er.created_at,
           e.environment_id, a.key AS app, e.metadata->>'application_key' AS requested_app`,
        [r.result_id,batch.worker_id,r.lease,JSON.stringify(r.finding)]);
      const row = rows[0];
      if (!row) continue;
      accepted++;
      // Preserve the original remarks feed for clients reading raw execution
      // results. Only the winning lease appends notes, and runner steps stay first.
      const notes = [...r.finding.suggestions];
      if (['failed','error','timed_out'].includes(row.status)) notes.push('GPW failure analysis: '+r.finding.summary);
      if (notes.length) await db.query(
        `UPDATE execution_results SET remarks=remarks || $2::jsonb WHERE id=$1`,
        [r.result_id,JSON.stringify(notes)]);
      if (!['failed','error','timed_out'].includes(row.status) || (row.requested_app && row.app !== row.requested_app)) continue;
      const key = createHash('sha256').update(JSON.stringify([
        row.app,row.environment_id,row.test_case_id,signature(row) || r.result_id,r.finding.failed_step,r.finding.http_status,
      ])).digest('hex');
      await db.query('UPDATE gpw_reviews SET issue_key=$2 WHERE result_id=$1',[r.result_id,key]);
      if (!decision.context.actions.includes('publish') || !destination(row.app)) continue;
      if (decision.context.require_evidence && !(await db.query(
        'SELECT 1 FROM gpw_stored_evidence WHERE execution_result_id=$1 LIMIT 1',[r.result_id])).rowCount) continue;
      await db.query(
        `INSERT INTO gpw_publications (issue_key,application_key,latest_result,observed_at)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (issue_key) DO UPDATE SET latest_result=EXCLUDED.latest_result,
           observed_at=EXCLUDED.observed_at,state='pending',attempts=0,
           next_attempt=CASE WHEN gpw_publications.lease IS NULL THEN now() ELSE gpw_publications.next_attempt END
         WHERE gpw_publications.observed_at <= EXCLUDED.observed_at`,[key,row.app,r.result_id,row.created_at]);
    }
    return accepted;
  });
}
