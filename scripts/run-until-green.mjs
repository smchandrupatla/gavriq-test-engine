#!/usr/bin/env node
/**
 * Kick off a run on the whole worker pool with the auto-fix loop on, then watch until
 * the loop is done — and say, every few seconds, how many workers are busy.
 *
 *   node scripts/run-until-green.mjs --app sand-bench --env <environment>
 *   node scripts/run-until-green.mjs --app sand-bench --env <environment> --workers 20 --attempts 20
 *
 * What happens:
 *   1. The run is queued with requested_workers = the pool size, split into parts the pool takes at once.
 *   2. Failing cases go to the fixer agent (apps/fixer-agent, started with scripts/start-fixer-agent.ps1).
 *      It patches the case, calls it a production defect, or marks it a false positive; the loop reruns
 *      what is left, up to --attempts times, and ends when nothing is left to chase.
 *   3. Prints "workers busy n/N" while it waits, so an idle worker is visible, not guessed.
 *
 * TEST_ENGINE_API  engine base URL (default http://127.0.0.1:8797)
 * TEST_ENGINE_KEY  sent as X-Api-Key
 */
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(`--${n}`); return i === -1 ? undefined : args[i + 1]; };
const API = String(flag('api') || process.env.TEST_ENGINE_API || 'http://127.0.0.1:8797').replace(/\/$/, '');
const KEY = process.env.TEST_ENGINE_KEY || '';
const app = flag('app');
const env = flag('env');
const workers = Number(flag('workers')) || 20;
const attempts = Number(flag('attempts')) || 20;
if (!app || !env) {
  console.error('usage: run-until-green.mjs --app <application> --env <environment> [--workers 20] [--attempts 20]');
  process.exit(2);
}

async function call(route, init = {}) {
  const res = await fetch(`${API}${route}`, { ...init, headers: { 'content-type': 'application/json', ...(KEY ? { 'x-api-key': KEY } : {}) } });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

const started = await call('/api/v1/runs', {
  method: 'POST',
  body: JSON.stringify({
    application: app,
    environment: env,
    requested_workers: workers,
    trigger_source: 'run-until-green',
    metadata: { auto_fix: { enabled: true, max_attempts: attempts } },
  }),
});
if (started.status !== 202) {
  console.error(`Could not start the run (HTTP ${started.status}):`, JSON.stringify(started.body).slice(0, 500));
  process.exit(2);
}
const runId = started.body.data.run_id;
console.log(`Run ${runId}: ${started.body.message}; fix loop on, up to ${attempts} attempts.`);

let idleStreak = 0;
for (;;) {
  await new Promise((r) => setTimeout(r, 5000));
  const [w, q, l] = await Promise.all([call('/api/v1/workers'), call(`/api/v1/runs/${runId}`), call(`/api/v1/run-fix-loops/${runId}`)]);
  const online = (w.body.data || []).filter((x) => x.status !== 'offline');
  const busy = online.filter((x) => Number(x.current_load) > 0).length;
  const run = q.body.data || {};
  const loop = l.body.data || null;
  const queued = (run.counts?.queued ?? run.executions?.filter?.((e) => e.status === 'queued').length ?? '?');
  console.log(`${new Date().toISOString().slice(11, 19)} workers busy ${busy}/${online.length} · queued parts ${queued} · run ${run.state} · loop ${loop ? `${loop.state}/${loop.phase} attempt ${loop.attempt}/${loop.max_attempts}, ${loop.case_keys?.length ?? 0} to fix` : 'n/a'}`);
  // Work is waiting and a worker is idle for a long stretch: say so, it is a scheduling fault worth seeing.
  idleStreak = queued !== '?' && Number(queued) > 0 && busy < online.length ? idleStreak + 1 : 0;
  if (idleStreak === 6) console.warn('  ! queued work has waited ~30 s while a worker sat idle — check lanes / serial groups (docs/SCHEDULER.md)');
  if (loop && loop.state !== 'running') {
    console.log(`Loop ${loop.state}: ${loop.reason}`);
    if (loop.parked_case_keys?.length) console.log(`Production defects left: ${loop.parked_case_keys.join(', ')}`);
    process.exit(loop.state === 'converged' ? 0 : 1);
  }
  if (!loop && (run.state === 'completed' || run.state === 'cancelled')) process.exit(run.verdict === 'pass' ? 0 : 1);
}
