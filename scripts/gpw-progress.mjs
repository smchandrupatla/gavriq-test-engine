#!/usr/bin/env node
// Local evidence without credentials, step bodies or application data.
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { sql } from './gpw-stability.mjs';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
const dir='.tmp/harness-evidence/gpw-ten/';
mkdirSync(dir,{recursive:true});
const ids=existsSync(dir+'backfill.json')?JSON.parse(readFileSync(dir+'backfill.json','utf8')):[];
if (!ids.every(id=>/^[a-f0-9-]{36}$/.test(id))) throw Error('Invalid evidence ID');
const report=sql(`
WITH selected AS MATERIALIZED (
  SELECT unnest(ARRAY[${ids.map(id=>"'"+id+"'").join(',')}]::uuid[]) AS id
  UNION ALL
  SELECT r.id FROM executions e JOIN execution_results r ON e.id=r.execution_id
  WHERE e.trigger_source='gpw-stability' AND e.metadata->>'stability_campaign'='gpw-ten-v1'
  ORDER BY id LIMIT 20000
)
SELECT json_build_object('case',c.key,'executor',e.worker_id,'reviewer',g.worker_id,'result',r.id,
  'execution',e.id,'run',e.metadata->>'run_group','status',r.status,'reviewed',g.finished_at,
  'source',CASE WHEN e.metadata->>'stability_campaign'='gpw-ten-v1' THEN 'campaign' ELSE 'historical review' END,
  'recommendations',g.finding->'suggestions','outcome',g.finding->>'outcome','step',g.finding->'failed_step')
FROM selected s JOIN execution_results r ON r.id=s.id JOIN executions e ON e.id=r.execution_id JOIN test_cases c ON c.id=r.test_case_id
LEFT JOIN gpw_reviews g ON g.result_id=r.id
WHERE e.environment_id=(SELECT id FROM environments WHERE key='sand-bench-local')
ORDER BY r.created_at DESC LIMIT 20000`);
const workers=sql(`
SELECT json_build_object('worker',w.id,'lane',env.config->'worker_lanes'->w.id,
  'execution',e.id,'run',e.metadata->>'run_group','cases',ARRAY(SELECT key FROM test_cases c WHERE c.id=ANY(e.test_case_ids)),
  'reviewing',(SELECT count(*) FROM gpw_reviews g WHERE g.worker_id=w.id AND g.finished_at IS NULL AND g.available_at>now()))
FROM workers w CROSS JOIN environments env
LEFT JOIN executions e ON e.worker_id=w.id AND e.environment_id=env.id AND e.status IN ('running','preparing')
WHERE env.key='sand-bench-local' AND w.last_heartbeat>now()-interval '60 seconds' ORDER BY w.id`);
const rows=report.filter(r=>r.reviewed), suggestions=new Map();
for (const r of rows) for (const note of r.recommendations || []) {
  if (!suggestions.has(note)) suggestions.set(note,{note,cases:new Set(),example:r.case});
  suggestions.get(note).cases.add(r.case);
}
const quality=Array.from(suggestions.values(),s=>({...s,cases:s.cases.size})).sort((a,b)=>b.cases-a.cases);
const summary={at:new Date().toISOString(),online:workers.length,assigned:workers.filter(w=>w.execution).length,
  identities:workers.filter(w=>Number.isInteger(w.lane)).length,
  historical:rows.filter(r=>r.source==='historical review').length,
  freshResults:report.filter(r=>r.source==='campaign').length,reviewed:rows.length,
  contributingReviewers:new Set(rows.map(r=>r.reviewer)).size,topRecommendations:quality.slice(0,5)};
const workerIds=new Set([...workers.map(w=>w.worker),...rows.map(r=>r.reviewer)]);
const reportLines=['# Sand Bench worker evidence','',
  'Snapshot taken '+new Date(summary.at).toLocaleString('en-AU',{timeZone:'Australia/Sydney'})+' in Sydney.','',
  summary.contributingReviewers+' reviewers completed '+summary.historical+' historical reviews. The new campaign has '+summary.freshResults+' recorded case results.',
  'The assignment column includes other runs on the shared engine. A case in an assigned batch may still be waiting to execute.','',
  '| Worker | Verified login slot | Completed reviews | Example reviewed case | Assigned run | Batch size |',
  '| --- | --- | --- | --- | --- | --- |'];
const link=run=>run && /^run-[a-z0-9-]+$/i.test(run)?'['+run+'](http://127.0.0.1:8797/catalog/gpw.html?run='+run+')':'None';
for (const id of [...workerIds].sort()) {
  const w=workers.find(item=>item.worker===id);
  const done=rows.filter(item=>item.reviewer===id);
  const sample=done[0];
  const example=sample?'['+sample.case+'](http://127.0.0.1:8797/api/v1/execution-results/'+sample.result+'/steps)':'None';
  reportLines.push('| '+[id,w?.lane??'Unverified',done.length,example,w?link(w.run):'No recent heartbeat',w?.cases.length??0].join(' | ')+' |');
}
reportLines.push('','## Recommendations','');
for (const q of quality.slice(0,10)) reportLines.push('- '+q.note+' Seen in '+q.cases+' case(s), including '+q.example+'.');
writeFileSync(dir+'workers.md',reportLines.join('\n')+'\n');
for(const [name,data] of Object.entries({quality:report,workers,summary})) {
  writeFileSync(dir+name+'.new',JSON.stringify(data,null,2));
  renameSync(dir+name+'.new',dir+name+'.json');
}
console.log(JSON.stringify(summary,null,2));
const readRecord = name => JSON.parse(readFileSync(dir + name, 'utf8'));
const pool = existsSync(dir + 'pool.json') ? readRecord('pool.json') : {};
const repairs = readdirSync(dir).filter(name => /^repair-[\w-]+\.json$/.test(name)).map(name => {
  const record = readRecord(name);
  return {caseKey:name.slice(7,-5), run:record.run, worker:record.worker,
    version:record.applied?.version, verified:record.ids?.length ?? 0, commit:record.committed};
});
const snapshot = {at:summary.at, phase:pool.phase, reason:pool.reason, workers, repairs,
  enrolled:summary.identities, assigned:summary.assigned, results:summary.freshResults};
execFileSync('docker',['exec','-i','gavriq-test-engine-test-engine-1','node','-e',
  "const fs=require('fs'), p='/app/apps/api/public/catalog/worker-progress.json', t=p+'.'+process.pid;fs.writeFileSync(t,fs.readFileSync(0));fs.renameSync(t,p)"],
  {input:JSON.stringify(snapshot),windowsHide:true,timeout:15000});
