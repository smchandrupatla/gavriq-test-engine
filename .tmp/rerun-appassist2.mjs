// One-off: re-run the SIT cases whose newest result is skipped, as tier 0, so each records why it skipped (the worker now keeps the reason).
import { execFileSync } from 'node:child_process';
const API = process.env.TEST_ENGINE_API || 'http://127.0.0.1:8797';
const psql = (q) => execFileSync('docker', ['exec', '-i', 'gavriq-test-engine-sit-console-db-1', 'psql', '-U', 'sitconsole', '-d', 'sitconsole', '-At', '-F', '|', '-c', `set search_path=test_engine; ${q}`], { encoding: 'utf8' }).split('\n').filter(Boolean);
const keys = psql(`select c.key from test_cases c join (select distinct on (r.test_case_id) r.test_case_id, r.status::text st from execution_results r join executions e on e.id=r.execution_id join environments v on v.id=e.environment_id where v.key='sand-bench-local' order by r.test_case_id, r.created_at desc) l on l.test_case_id=c.id where l.st in ('failed','error') and c.key like 'SIT-%' and c.key ilike '%APP_ASSIST%' and exists (select 1 from execution_results x where x.test_case_id=c.id and x.created_at>now()-interval '12 hours' and x.message like '%fetch failed%') and c.lifecycle='active' order by c.key`).filter((l) => !l.startsWith('SET'));
console.log('re-running', keys.length, 'skipped SIT cases');
const call = async (path, init = {}) => { const r = await fetch(API + path, { ...init, headers: { 'content-type': 'application/json' } }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const started = await call('/api/v1/runs', { method: 'POST', body: JSON.stringify({ application: 'sand-bench', environment: 'sand-bench-local', scope: { case_keys: keys }, requested_workers: 40, trigger_source: 'app-assist-rerun', requested_by: 'app-assist-rerun', metadata: { priority_tier: 1 } }) });
console.log('queued:', started.status, started.body.data?.run_id);
const runId = started.body.data?.run_id; if (!runId) process.exit(1);
for (let i = 0; i < 360; i++) { await new Promise((r) => setTimeout(r, 10000)); const r = (await call(`/api/v1/runs/${runId}`)).body.data || {}; if (['completed', 'cancelled', 'failed'].includes(r.state)) { console.log('run', r.state, r.verdict); break; } }
