import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const API = 'http://127.0.0.1:8797';
const st = JSON.parse(readFileSync('logs/quality-loop.state.json', 'utf8'));
const rows = execFileSync('docker', ['exec', 'gavriq-test-engine-sit-console-db-1', 'psql', '-U', 'sitconsole', '-d', 'sitconsole', '-At', '-F', '|', '-c',
  "select id, case_key, status from test_engine.fix_proposals where rationale_inputs->>'source'='quality_review' and status in ('applied','claimed','pending') and updated_at > now() - interval '25 minutes'"], { encoding: 'utf8' })
  .split('\n').filter(Boolean).map((l) => l.split('|'));
const post = async (p, b) => { const r = await fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
for (const [id, key, status] of rows) {
  const settled = st.cases[`${key}@${st.thin}`];
  if (status === 'applied' && settled) continue;              // proven and recorded
  if (status === 'applied') { const r = await post(`/api/v1/quality-reviews/${id}/revert`, { reason: 'The quality loop was restarted before the proving runs finished' }); console.log('revert', key, r.status, r.status !== 200 ? JSON.stringify(r.body).slice(0, 150) : ''); }
  else { const r = await post(`/api/v1/fix-proposals/${id}/reject`, { reason: 'The quality loop was restarted before this was applied' }); console.log('reject', key, status, r.status); }
}
