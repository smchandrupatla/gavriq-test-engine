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
import { cpus } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dockerRoomGb } from './ops/reclaim-last.mjs';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i === -1 ? d : args[i + 1]; };
const APP = flag('app', 'sand-bench'), ENV = flag('env', 'sand-bench-local');
const CHUNK = Number(flag('chunk', 100)), WORKERS = Number(flag('workers', 5)), PASSES = Number(flag('passes', 2));
const FAIL_RERUN_HOURS = Number(flag('fail-rerun-hours', 6)); // a failing case is run again by the sweep at most once in this many hours (the fix loop owns it after that)
const TARGET = Number(flag('target-passes', 0)), MAX_FAILS = Number(flag('max-fails', 2)), CPU_CEILING = Number(flag('cpu-ceiling', 0)); // 0 = no gate: on a saturated machine the sweep itself is what should keep the workers busy
// --engine-allocates: the engine's capacity governor (apps/api/src/capacity.ts) decides how much runs at once from each case's weight class and the
// machine's load, so the sweep stops limiting workers itself: every chunk is offered to all workers, and each lane keeps --lane-depth chunks in flight.
const ENGINE_ALLOCATES = args.includes('--engine-allocates'), ALL_WORKERS = Number(flag('all-workers', 40)), LANE_DEPTH = Math.max(1, Number(flag('lane-depth', 2)));
const API = process.env.TEST_ENGINE_API || 'http://127.0.0.1:8797';
const DB = flag('db-container', 'gavriq-test-engine-sit-console-db-1');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STATE = resolve(ROOT, 'logs/regression-sweep.state.json'), LOG = resolve(ROOT, 'logs/regression-sweep.log');
mkdirSync(resolve(ROOT, 'logs'), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (m) => { const l = `${new Date().toISOString().slice(11, 19)} ${m}`; console.log(l); appendFileSync(LOG, l + '\n'); };
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { pass: {}, regressed: {}, flaky: {} };
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2));

/** Runs one statement in the engine database. A deadlock (a catalogue reseed holds a table lock) or Docker restarting is waited out and tried again instead of ending the sweep. */
function sql(q) {
  for (let i = 0; ; i++) {
    try {
      return execFileSync('docker', ['exec', DB, 'psql', '-U', 'sitconsole', '-d', 'sitconsole', '-At', '-F', '|', '-c', q], { encoding: 'utf8', maxBuffer: 64 << 20 })
        .split('\n').filter(Boolean).map((l) => l.split('|'));
    } catch (e) {
      if (i >= 90) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, /deadlock/i.test(String(e.stderr || e.message)) ? 5000 : 20000);
    }
  }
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

async function runChunk(keys, workers = WORKERS, tier = null) {
  const started = await call('/api/v1/runs', { method: 'POST', body: JSON.stringify({ application: APP, environment: ENV, scope: { case_keys: keys }, requested_workers: workers, trigger_source: 'regression-sweep', requested_by: 'regression-sweep', ...(tier === null ? {} : { metadata: { priority_tier: tier } }) }) });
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
async function waitForSpace() {
  for (let waited = false; ; waited = true) {
    let mb = Infinity, room = Infinity;
    try { const t = statfsSync('C:\\'); mb = Math.round((t.bavail * t.bsize) / 1048576); } catch { /* unknown */ }
    room = dockerRoomGb(ROOT);
    if (mb >= 300 || room >= 8) { if (waited) log('space is back, continuing'); return; }
    if (!waited) log(`paused: C: ${mb} MB free and Docker room ${room.toFixed(1)} GB`);
    await sleep(60000);
  }
}

/**
 * Endurance mode (--target-passes N): failing cases are run again once (then left to the fix loop), then skipped and never-run cases,
 * then every passing case is brought up to N passes among its last 10 runs, fewest passes first; a case already there is left alone.
 * The list is read from the results each round, so the work spreads evenly and a restart loses nothing.
 * A passing case that fails --max-fails times during the sweep is set aside (the fix loop owns failing cases).
 */
const cpuSample = () => cpus().map((c) => ({ ...c.times }));
async function machineBusy() {
  const a = cpuSample(); await sleep(5000); const b = cpuSample(); let busy = 0, total = 0;
  b.forEach((t, i) => { const p = a[i]; const d = Object.keys(t).reduce((n, k) => n + (t[k] - p[k]), 0); total += d; busy += d - (t.idle - p.idle); });
  return total ? busy / total : 0;
}
/**
 * What the sweep runs next, in the owner's order (2026-12-23, docs/EXECUTION-PRIORITY.md):
 *   1. failing cases (newest verdict is not a pass): each is run again once per --fail-rerun-hours, so a case that only failed because of
 *      something already fixed drops off the fix loop's list, and the ones that still fail are left to the fixer agents (tier 1);
 *   2. skipped cases (newest result is skipped), then 3. cases that have never run (tier 0);
 *   4. passing cases with fewer than TARGET passes among their last 10 runs, fewest passes first (tier 2).
 * A case whose last 10 runs all passed is not run again by the sweep: only a run somebody asks for runs it.
 * "Passes" counts the passes among the case's last 10 runs that ended in a verdict, the same count as the Overview's
 * "How many of the last 10 runs passed" chart. Within a level the cases are interleaved across their SIT file / group
 * (the key up to its second hyphen): a SIT file runs as ONE execution on ONE worker, so a chunk taken in key order lands in one
 * or two files and leaves most workers idle, while a chunk spread over many files keeps many workers busy.
 * A failing case the fix loop has queued or is running right now is left to it.
 */
const CLASS_TIER = { failing: 1, skipped: 0, never: 0, passing: 2 };
function belowTarget() {
  const cls = `(case when p.test_case_id is null then 'never' when p.latest_any = 'skipped' then 'skipped' when p.latest is distinct from 'passed' then 'failing' else 'passing' end)`;
  const rows = sql(`select key, passes, method, cls from (
      select c.key, coalesce(p.p10, 0) passes, coalesce(c.execution_method, '') method, ${cls} cls,
             row_number() over (partition by substring(c.key from '^[^-]+-[^-]+'), ${cls}, coalesce(p.p10, 0) order by c.key) rn
      from test_engine.test_cases c left join (
        select test_case_id, count(*) filter (where verdict and vrn <= 10 and status = 'passed') p10,
               max(status) filter (where verdict and vrn = 1) latest, max(status) filter (where arn = 1) latest_any
        from (select r.test_case_id, r.status::text status, r.status in ('passed','failed','error','timed_out') verdict,
                     row_number() over (partition by r.test_case_id order by r.created_at desc) arn,
                     row_number() over (partition by r.test_case_id, r.status in ('passed','failed','error','timed_out') order by r.created_at desc) vrn
              from test_engine.execution_results r join test_engine.executions e on e.id = r.execution_id join test_engine.environments v on v.id = e.environment_id
              where v.key = '${ENV}' and r.status in ('passed','failed','error','timed_out','skipped')) x
        group by test_case_id) p on p.test_case_id = c.id
      where c.lifecycle = 'active' and c.suspended_at is null and c.false_positive_at is null
        and c.application_id = (select id from test_engine.applications where key = '${APP}')
        and (p.test_case_id is null or p.latest_any = 'skipped' or p.latest is distinct from 'passed' or p.p10 < ${TARGET})) q
    order by case cls when 'failing' then 0 when 'skipped' then 1 when 'never' then 2 else 3 end, passes, rn, key`).map((x) => ({ key: x[0], passes: Number(x[1]), method: x[2], cls: x[3], tier: CLASS_TIER[x[3]] ?? 2 }));
  // A failing case a fix loop is working on is left to it: its queued or running reruns (the fix-case-loop script's and the
  // engine's auto-fix-loop ones), and the cases of a running engine loop waiting on a fixer. One the sweep re-ran lately waits its turn again.
  const fixing = new Set(sql(`select distinct c.key from test_engine.executions e join test_engine.test_cases c on c.id = any(e.test_case_ids)
      where e.trigger_source in ('fix-case-loop','auto-fix-loop') and e.status::text in ('queued','preparing','running')
      union select unnest(case_keys) from test_engine.run_fix_loops where state = 'running'`).map((x) => x[0]));
  const t = state.target || {}, recent = Date.now() - FAIL_RERUN_HOURS * 3600e3;
  return rows.filter((r) => r.cls !== 'failing' || (!fixing.has(r.key) && !((t.failRerun || {})[r.key] > recent)));
}
/** Failures of this chunk with their message, so a timeout (the machine was too busy) can be told from a real failure. */
function failuresWithReason(keys, since) {
  const list = keys.map((k) => `'${k.replace(/'/g, "''")}'`).join(',');
  return sql(`select key, st, msg from (select distinct on (c.key) c.key, r.status::text st, left(regexp_replace(coalesce(r.message,''), '[[:space:]]+', ' ', 'g'), 200) msg from test_engine.execution_results r
      join test_engine.test_cases c on c.id = r.test_case_id where c.key in (${list}) and r.created_at >= '${since}' order by c.key, r.created_at desc) x where st not in ('passed')`).map((x) => ({ key: x[0], status: x[1], msg: x[2] || '' }));
}
const LOAD_FAILURE = /timeout|timed out|ETIMEDOUT|ECONNRESET|ERR_EMPTY_RESPONSE|fetch failed|target closed|browser has been closed/i;
/**
 * Cases are not equally heavy: an API case is a few requests, a Playwright case starts a browser, a Selenium case is minutes long.
 * Each weight class gets its own lane with its own worker limit, so the cheap work keeps many workers busy while the heavy work is held
 * to what the machine can carry. Each lane lowers its own limit when timeouts show the machine was too busy, and raises it again when calm.
 */
const LANES = [
  { name: 'light (API)', pick: (m) => m !== 'playwright' && m !== 'selenium', max: Number(flag('light-workers', 16)), start: 10, chunk: Number(flag('light-chunk', 120)) },
  { name: 'browser (Playwright)', pick: (m) => m === 'playwright', max: Number(flag('browser-workers', 14)), start: 6, chunk: Number(flag('browser-chunk', 60)) },
  { name: 'long (Selenium)', pick: (m) => m === 'selenium', max: Number(flag('long-workers', 4)), start: 2, chunk: Number(flag('long-chunk', 16)) },
];
const inFlight = new Set(); // cases a lane has queued right now, so the loops of one lane never pick the same case
async function laneLoop(lane, t, slot = 0) {
  let w = ENGINE_ALLOCATES ? ALL_WORKERS : Math.min(lane.max, lane.start);
  if (slot) await sleep(slot * 30000); // the loops of a lane start apart, so each finds its own cases
  log(ENGINE_ALLOCATES ? `lane ${lane.name} #${slot + 1}: the engine allocates (chunks of ${lane.chunk} offered to ${w} workers)` : `lane ${lane.name}: up to ${lane.max} workers (starting at ${w}), chunks of ${lane.chunk}`);
  for (;;) {
    await waitForSpace();
    const all = belowTarget().filter((c) => lane.pick(c.method)), pending = all.filter((c) => c.cls === 'failing' || (t.failed[c.key] || 0) < MAX_FAILS), todo = pending.filter((c) => !inFlight.has(c.key));
    // Nothing to do now: wait for new failures, a skipped result or a case dropping below the target, instead of ending the lane.
    if (!pending.length) { if (!lane.idle) log(`lane ${lane.name}: nothing to run now (${all.length} cases below ${TARGET} passes are set aside after failing); checking again every 5 minutes`); lane.idle = true; await sleep(300000); continue; }
    lane.idle = false;
    if (!todo.length) { await sleep(30000); continue; } // what is left is queued by another loop of this lane
    // One kind per chunk (failing, skipped, never run, passing), taken in that order and never mixed into the same run.
    const kind = todo[0].cls, tier = todo[0].tier, chunk = todo.filter((c) => c.cls === kind).slice(0, lane.chunk).map((c) => c.key), since = new Date().toISOString();
    chunk.forEach((k) => inFlight.add(k));
    const runId = await runChunk(chunk, w, tier);
    chunk.forEach((k) => inFlight.delete(k));
    if (!runId) { await sleep(60000); continue; }
    const got = Number(sql(`select count(distinct c.key) from test_engine.execution_results r join test_engine.test_cases c on c.id = r.test_case_id where c.key in (${chunk.map((k) => `'${k.replace(/'/g, "''")}'`).join(',')}) and r.created_at >= '${since}' and r.status <> 'cancelled'`)[0]?.[0] || 0);
    if (got < chunk.length * 0.2) { log(`${lane.name}: the run produced results for only ${got} of ${chunk.length} cases (held back by the engine?); waiting 3 minutes before trying again`); await sleep(180000); continue; }
    const fails = failuresWithReason(chunk, since), busyFails = fails.filter((f) => LOAD_FAILURE.test(f.msg));
    if (kind === 'failing') { const now = Date.now(); for (const k of chunk) (t.failRerun ||= {})[k] = now; } // a failing case that still fails is the fix loop's
    else for (const f of fails) if (!LOAD_FAILURE.test(f.msg)) t.failed[f.key] = (t.failed[f.key] || 0) + 1; // a timeout under load is not the case's fault: it is tried again
    const was = w, share = busyFails.length / chunk.length;
    if (!ENGINE_ALLOCATES) { if (share > 0.15) w = Math.max(2, w - 2); else if (share < 0.05) w = Math.min(lane.max, w + 2); } // with --engine-allocates the engine's budget does this
    t.chunks++; (t.lane ||= {})[lane.name] = (t.lane[lane.name] || 0) + chunk.length; save();
    log(`${lane.name}: ${chunk.length} ${kind} cases re-run (${chunk.length - fails.length} passed, ${busyFails.length} timed out); ${todo.length} left in this lane${w !== was ? `; timeouts were ${Math.round(share * 100)}%, workers ${was} -> ${w}` : ''}`);
  }
}
async function enduranceMode() {
  const t = (state.target ||= { failed: {}, chunks: 0, started: new Date().toISOString() });
  log(`endurance sweep on ${APP}/${ENV}: every passing case to ${TARGET} passes, set aside after ${MAX_FAILS} real failures; lanes: ${LANES.map((l) => l.name).join(', ')}`);
  await Promise.all(LANES.flatMap((l) => Array.from({ length: ENGINE_ALLOCATES ? LANE_DEPTH : 1 }, (_, i) => laneLoop(l, t, i))));
  log('done: every lane finished');
  save();
}
if (TARGET) { await enduranceMode(); process.exit(0); }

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
