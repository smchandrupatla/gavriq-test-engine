#!/usr/bin/env node
// One read-only service case, with no Sand Bench user/admin session. The host
// developer worker is the sole source writer. Execution/review stay on the pool.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { sql, historySQL, prepare } from './gpw-stability.mjs';
import { repairFor, commitVerified } from './gpw-repairs.mjs';

const key='SB-END-DBVIEWER-TABLES-SOAK';
const origin='http://127.0.0.1:8797';
const dir='.tmp/harness-evidence/gpw-ten';
const seed=process.argv[2];
if (!/^run-[a-z0-9]+-[a-f0-9]+$/.test(seed||'')) throw Error('Provide the failed single-case run ID');
const log=entry=>{
  const line=JSON.stringify({at:new Date().toISOString(),...entry});
  appendFileSync(dir+'/'+seed+'.jsonl',line+'\n');
  console.log(line);
};
async function api(path,body) {
  const r=await fetch(origin+'/api/v1/'+path,{signal:AbortSignal.timeout(60000),redirect:'error',
    headers:{connection:'close',...(body?{'content-type':'application/json'}:{})},
    ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
  if(!r.ok) throw Error(path+' HTTP '+r.status);
  return (await r.json()).data;
}
async function evidence(run) {
  for(let i=0;i<150;i++) {
    const j=await api('gpw/runs/'+run);
    if (j.application!=='sand-bench' || j.environment!=='sand-bench-local' || j.state==='cancelled')
      throw Error('Unexpected run scope or cancelled run');
    if(j.state!=='completed'||!j.reviewed) {await sleep(2000);continue;}
    const item=j.items[0];
    if(j.items.length!==1 || item.case_key!==key || item.review_status!=='reviewed') throw Error('Missing single-case review');
    const result=await api('execution-results/'+item.result_id+'/steps');
    const a=result.evidence.find(x=>x.evidence_type==='metric'&&x.redacted);
    if(!a?.url?.startsWith('/api/v1/evidence/file?') || a.metadata?.case!==key) throw Error('Missing metric evidence');
    const response=await fetch(origin+a.url,{headers:{connection:'close'},redirect:'error',signal:AbortSignal.timeout(15000)});
    const bytes=Buffer.from(await response.arrayBuffer());
    const digest=createHash('sha256').update(bytes).digest('hex');
    if(!response.ok||a.metadata.sha256!==digest||!a.metadata.verified) throw Error('Metric integrity check failed');
    const report=JSON.parse(bytes.toString());
    const m=report.metrics;
    if(report.case!==key||report.status!==item.status||report.sla.p95_ms!==2000||report.sla.error_rate_pct!==2||
       m.total_requests!==150||j.verdict!==result.verdict) throw Error('Case, verdict, load or SLA changed');
    const proof={run,execution:item.execution_id,result:item.result_id,worker:item.worker,reviewer:item.reviewer,
      status:item.status,verdict:j.verdict,classification:item.classification,review:item.finding?.outcome,
      success:m.success,failed:m.failed,counts:m.http_status_counts,p95:m.latency_p95_ms,sha256:digest};
    log(proof);
    return proof;
  }
  throw Error('Wait for the outstanding run and review before proceeding');
}
function current() {
  const query=historySQL.replace("WHERE a.key='sand-bench'", "WHERE c.key='"+key+"' AND a.key='sand-bench'");
  const rows=prepare(sql(query),{});
  if(rows.length!==1||rows[0].active) throw Error('Case missing or already running');
  return rows[0];
}
async function exercise() {
  const first=await evidence(seed);
  if(first.status!=='failed'||first.classification!=='authentication_problem'||first.counts?.[401]!==150)
    throw Error('No matching authentication failure');
  let row=current();
  if(row.run===seed) {
    if(row.ids[0]!==first.execution || row.worker!==first.worker) throw Error('Failure changed');
    const change=repairFor(row,sql);
    if(change) log(change);
    if(change?.type!=='repaired') throw Error('No safe repair');
    row=current();
  }
  const [definition]=sql("SELECT json_build_object('marker',updated_by,'rules',validation_rules,'version',version,'updated',updated_at) FROM test_cases WHERE key='"+key+"'");
  const rules=definition.rules;
  if(!definition.marker?.startsWith('gpw-ten-') || rules.viewer_catalogue!==true ||
     rules.url!=='{{dbviewer}}/api/tables'||rules.method!=='GET'||rules.requests!==150||rules.concurrency!==2||
     rules.sla?.p95_ms!==2000||rules.sla?.error_rate_pct!==2||rules.headers||rules.sign_in||rules.body)
    throw Error('Unrecognized repair or changed service scope');
  while(row.streak<10) {
    if(existsSync(dir+'/STOP')) throw Error('Drain requested');
    if(row.updated!==definition.updated||row.version!==definition.version) throw Error('Case revision changed');
    const next=await api('runs',{application:'sand-bench',environment:'sand-bench-local',scope:{case_keys:[key]},
      requested_workers:1,trigger_source:'gpw-repair-demo',requested_by:'gpw-repair-demo',
      metadata:{exercise:'viewer-soak-repair',repair_origin:seed,case_version:row.version}});
    if(!next.run_id||next.total_cases!==1) throw Error('Unexpected queue response');
    log({type:'queued',run:next.run_id});
    const proof=await evidence(next.run_id);
    if(proof.verdict!=='pass'||proof.success!==150||proof.counts?.[200]!==150||proof.failed!==0||
      !Number.isFinite(proof.p95)||proof.p95>2000) throw Error('Unexpected result. Stop for new diagnosis');
    const prior=row.streak;
    row=current();
    if(row.run!==proof.run||row.streak!==prior+1||row.updated!==definition.updated) throw Error('History diverged');
    log({type:'verified',streak:row.streak,version:row.version});
  }
  const commit=commitVerified(row,sql);
  if(commit) log(commit);
  if(commit?.type!=='committed') throw Error('Commit not confirmed');
}
mkdirSync(dir,{recursive:true});
const lock=createServer(s=>s.destroy());
await new Promise((resolve,reject)=>lock.once('error',reject).listen(18796,'127.0.0.1',resolve));
try {await exercise();} finally {lock.close();}
