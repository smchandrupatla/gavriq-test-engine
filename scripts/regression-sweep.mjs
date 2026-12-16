#!/usr/bin/env node
/**
 * Regression and flakiness sweep: re-run cases that already passed, twice, and report any that no longer pass.
 *
 *   node scripts/regression-sweep.mjs --app sand-bench --env sand-bench-local --chunk 100 --workers 5 --passes 2
 *
 * A case that passed before and fails now is either a regression, or flaky, or was passed by a bad earlier run.
 * Cases that fail in a pass are written to logs/regression-sweep.state.json as `regressed`; the fix loop
 * (scripts/fix-case-loop.mjs) reads the database, so a case whose latest result is a failure is picked up there.
 * No fix is applied here and nothing is cancelled except by the run's own id.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync, statfsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i === -1 ? d : args[i + 1]; };
const APP = flag('app', 'sand-bench'), ENV = flag('env', 'sand-bench-local');
const CHUNK = Number(flag('chunk', 100)), WORKERS = Number(flag('workers', 5)), PASSES = Number(flag('passes', 2));
const API = process.env.TEST_ENGINE_API || 'http://127.0.0.1:8797';
const DB = flag('db-container', 'gavriq-test-engine-sit-console-db-1');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STATE = resolve(ROOT, 'logs/regression-sweep.state.json'), LOG = resolve(ROOT, 'logs/regression-sweep.log');
mkdirSync(resolve(ROOT, 'logs'), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (m) => { const l = `${new Date().toISOString().slice(11, 19)} ${m}`; console.log(l); appendFileSync(LOG, l + '\n'); };
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { pass: {}, regressed: {}, flaky: {} };
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2));

function sql(q) {
  return execFileSync('docker', ['exec', DB, 'psql', '-U', 'sitconsole', '-d', 'sitconsole', '-At', '-F', '|', '-c', q], { encoding: 'utf8', maxBuffer: 64 << 20 })
    .split('\n').filter(Boolean).map((l) => l.split('|'));
}
/** One engine call. A refused or dropped connection (the engine is being recreated) is retried for about 5 minutes before it is given up. */
async function call(path, init = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(API + path, { ...init, headers: { 'content-type': 'application/json', ...(process.env.TEST_ENGINE_KEY ? { 'x-api-key': process.env.TEST_ENGINE_KEY } : {}) } });
      return { status: r.status, body: await r.json().catch(() => ({})) };
    } catch (e) {
      if (attempt >= 30) throw e;
      await sleep(10000);
    }
  }
}

/** Cases whose latest result on this environment is a pass, minus those the desk portals block. */
function passedKeys() {
  return sql(`select c.key from (select distinct on (r.test_case_id) r.test_case_id, r.status::text st from test_engine.execution_results r
      join test_engine.executions e on e.id = r.execution_id join test_engine.environments v on v.id = e.environment_id
      where v.key = '${ENV}' order by r.test_case_id, r.created_at desc) l join test_engine.test_cases c on c.id = l.test_case_id
      where l.st = 'passed' and c.suspended_at is null order by c.key`).map((x) => x[0]);
}

async function runChunk(keys) {
  const started = await call('/api/v1/runs', { method: 'POST', body: JSON.stringify({ application: APP, environment: ENV, scope: { case_keys: keys }, requested_workers: WORKERS, trigger_source: 'regression-sweep', requested_by: 'regression-sweep' }) });
  if (started.status !== 202 && started.status !== 200) { log(`not queued: HTTP ${started.status} ${JSON.stringify(started.body).slice(0, 160)}`); return null; }
  const runId = started.body.data?.run_id;
  for (let i = 0; i < 720; i++) { // up to 2 hours
    await sleep(10000);
    const r = (await call(`/api/v1/runs/${runId}`)).body.data || {};
    if (r.state === 'completed' || r.state === 'cancelled' || r.state === 'failed') return runId;
  }
  log(`run ${runId} did not finish in 2 hours; cancelling it by its own id`);
  await call(`/api/v1/runs/${runId}/cancel`, { method: 'POST', body: '{}' });
  return runId;
}

/** Keys of this chunk whose newest result since `since` is not a pass. */
function failingSince(keys, since) {
  const list = keys.map((k) => `'${k.replace(/'/g, "''")}'`).join(',');
  return sql(`select key, st from (select distinct on (c.key) c.key, r.status::text st from test_engine.execution_results r
      join test_engine.test_cases c on c.id = r.test_case_id where c.key in (${list}) and r.created_at >= '${since}' order by c.key, r.created_at desc) x where st not in ('passed')`).map((x) => x[0]);
}

/** Waits while the drive is nearly full and Docker's own disk has little room (the same rule as the fix loop); the reclaim routine runs on its own schedule. */
const LAST = resolve(ROOT, '..', 'sand-bench-enterprise', 'logs', 'docker-reclaim', 'last.json');
async function waitForSpace() {
  for (let waited = false; ; waited = true) {
    let mb = Infinity, room = Infinity;
    try { const t = statfsSync('C:\\'); mb = Math.round((t.bavail * t.bsize) / 1048576); } catch { /* unknown */ }
    try { const r = JSON.parse(readFileSync(LAST, 'utf8')); const used = (r.after?.length ? r.after : r.before || []).reduce((n, x) => n + (x.bytes || 0), 0); if (r.diskFileBytes && used) room = (r.diskFileBytes - used) / 1e9; } catch { /* unknown */ }
    if (mb >= 300 || room >= 8) { if (waited) log('space is back, continuing'); return; }
    if (!waited) log(`paused: C: ${mb} MB free and Docker room ${room.toFixed(1)} GB`);
    await sleep(60000);
  }
}

log(`regression-sweep on ${APP}/${ENV}: chunks of ${CHUNK}, ${WORKERS} workers, ${PASSES} passes`);
for (let pass = 1; pass <= PASSES; pass++) {
  const keys = passedKeys().filter((k) => !(state.pass[k] || []).includes(pass));
  log(`pass ${pass}: ${keys.length} previously-passed cases to re-run`);
  for (let i = 0; i < keys.length; i += CHUNK) {
    await waitForSpace();
    const chunk = keys.slice(i, i + CHUNK), since = new Date().toISOString();
    const runId = await runChunk(chunk);
    if (!runId) { await sleep(60000); i -= CHUNK; continue; }
    const bad = failingSince(chunk, since);
    for (const k of chunk) (state.pass[k] ||= []).push(pass);
    for (const k of bad) { (state.regressed[k] ||= []).push(pass); log(`pass ${pass}: ${k} no longer passes`); }
    // Passed on one pass and failed on another = flaky.
    for (const k of Object.keys(state.regressed)) if (state.regressed[k].length < pass && (state.pass[k] || []).length >= pass) state.flaky[k] = true;
    save();
    log(`pass ${pass}: ${Math.min(i + CHUNK, keys.length)}/${keys.length} re-run, ${Object.keys(state.regressed).length} regressed so far`);
  }
}
log(`done. regressed ${Object.keys(state.regressed).length}, flaky ${Object.keys(state.flaky).length}`);
save();
