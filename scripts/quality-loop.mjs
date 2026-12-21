#!/usr/bin/env node
/**
 * Continuous quality loop: makes test cases that already PASS better, and keeps the workers busy while doing it.
 * Design: docs/superpowers/specs/2026-12-20-continuous-case-quality-design.md
 *
 *   node scripts/quality-loop.mjs --app sand-bench --env sand-bench-local [--parallel 4] [--repeats 3] [--pr-every 10]
 *        [--thin 3] [--max-thin 9] [--target 90] [--max-cases N] [--no-pr] [--no-filler] [--filler-scope catalog|all]
 *   node scripts/quality-loop.mjs --mode stability [--since-hours 6] [--min-runs 4] [--parallel 2] [--repeats 6] [--pr-every 5]
 *        the same machinery pointed at FLAKY cases instead of weak ones (docs/superpowers/specs/2026-12-20-flaky-case-stability-design.md):
 *        the candidates are cases whose recent results are mixed; the agent is told to make the case steady without checking less
 *        (or to answer NO_CHANGE when the failures are only the machine being busy); every proving run is plain (no auto-fix, tier 2),
 *        all of them must pass; state in logs/stability-loop.state.json, drain with logs/stability-loop.stop.
 *
 * For each of the weakest passing cases (scorecard from the engine, weakest first):
 *   1. the engine queues a quality_review proposal; a host fixer agent rewrites the case (more checkpoints / atomic / faster);
 *   2. mechanical gate on the proposal (same key, nothing lost, measurably better); a failed gate rejects it, nothing is written;
 *   3. the proposal is applied; the case is run --repeats times on the workers (the first with the auto-fix loop on, so a wrong
 *      assertion is corrected to what production does; the others plain). Every run must pass;
 *   4. the gate again on the final source, and a check that the run did not get much slower;
 *   5. any failure puts the case's original text back (only that case's text) and records why;
 *   6. every --pr-every kept rewrites become one pull request, merged.
 * When fewer runs are queued than workers are idle, a filler run of passing cases keeps the workers busy (it also feeds the
 * stability and duration evidence). When no case is left at this depth the bar is raised (--thin: 3, 5, 7, 9 checkpoints).
 * State: logs/quality-loop.state.json; safe to stop and start again. Nothing is cancelled except runs this script started, by id.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { dockerRoomGb as roomGb } from './ops/reclaim-last.mjs';
import { catalogSyntaxError } from './check-catalog-syntax.mjs';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i === -1 ? d : args[i + 1]; };
const API = String(flag('api', process.env.TEST_ENGINE_API || 'http://127.0.0.1:8797')).replace(/\/$/, '');
const APP = flag('app', 'sand-bench'), ENV = flag('env', 'sand-bench-local');
const STABILITY = flag('mode', 'quality') === 'stability';
const SINCE_HOURS = Number(flag('since-hours', 6)), MIN_RUNS = Number(flag('min-runs', 4)), STABILITY_GAP_MS = 2 * 86400000;
const PARALLEL = Number(flag('parallel', STABILITY ? 2 : 4)), REPEATS = Math.max(1, Number(flag('repeats', STABILITY ? 6 : 3))), PR_EVERY = Number(flag('pr-every', STABILITY ? 5 : 10));
const MAX_THIN = Number(flag('max-thin', 9)), TARGET = Number(flag('target', 90)), MAX_CASES = Number(flag('max-cases', 0));
const NO_PR = args.includes('--no-pr'), NO_FILLER = args.includes('--no-filler') || STABILITY /* the quality loop's filler already keeps the workers busy */, FILLER_SCOPE = flag('filler-scope', 'catalog');
const FILLER_MAX = Number(flag('filler-max', 24)), FILLER_MIN_IDLE = Number(flag('filler-min-idle', 4)), CPU_CEILING = Number(flag('cpu-ceiling', 0.75));
const AGENT_WAIT_MS = Number(flag('agent-wait-min', 30)) * 60000;
const DB = flag('db-container', 'gavriq-test-engine-sit-console-db-1');
const ROOT = resolve(import.meta.dirname, '..');
const STATE = resolve(ROOT, STABILITY ? 'logs/stability-loop.state.json' : 'logs/quality-loop.state.json');
mkdirSync(resolve(ROOT, 'logs'), { recursive: true });
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { thin: STABILITY ? 0 : Number(flag('thin', 3)), cases: {}, batch: [], prs: [], filler: { runs: 0, cases: 0 } };
if (args.includes('--thin') && !STABILITY) state.thin = Number(flag('thin', 3));
state.open ??= {}; // case key -> { id, applied }: proposals this loop has open, so a stop in the middle can be cleaned up
const STOP_FILE = resolve(ROOT, STABILITY ? 'logs/stability-loop.stop' : 'logs/quality-loop.stop');
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 1));
const log = (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s) => String(s).replace(/'/g, "''");

function sql(query) {
  for (let i = 0; ; i++) {
    try {
      return execFileSync('docker', ['exec', '-i', DB, 'psql', '-U', 'sitconsole', '-d', 'sitconsole', '-At', '-F', '\t', '-c', `set search_path=test_engine; ${query}`], { encoding: 'utf8', maxBuffer: 64 << 20 })
        .split('\n').slice(1).filter(Boolean).map((l) => l.split('\t'));
    } catch (e) {
      if (i >= 90) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000); // Docker restarting: wait, do not crash
    }
  }
}
async function call(route, init = {}) {
  try {
    const res = await fetch(`${API}${route}`, { ...init, headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(60000) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  } catch (e) { return { status: 0, body: { error: String(e) } }; }
}
const post = (route, body = {}) => call(route, { method: 'POST', body: JSON.stringify(body) });

// ---- space guard (the reclaim routine runs on its own schedule; this only waits when the drive and Docker's disk are both nearly full) ----
const freeMb = () => { try { const s = statfsSync('C:\\'); return Math.round((s.bavail * s.bsize) / 1048576); } catch { return Infinity; } };
const dockerRoomGb = () => roomGb(ROOT);
let paused = false;
function spaceTight() {
  const mb = freeMb(), room = dockerRoomGb();
  if (!paused && mb < 300 && room < 8) { paused = true; log(`space guard: pausing, C: ${mb} MB free and Docker room ${room.toFixed(1)} GB`); }
  else if (paused && (mb > 600 || room > 15)) { paused = false; log('space guard: resuming'); }
  return paused;
}

// ---- running a case on the workers ----
const INFRA = 'rate_limited|CONNECTION_REFUSED|ECONNREFUSED|ERR_EMPTY_RESPONSE|fetch failed|aborted due to timeout';
function newestResult(key, sinceIso) {
  const r = sql(`select r.status::text, left(regexp_replace(coalesce(r.message,''), '[[:space:]]+', ' ', 'g'), 220), round(extract(epoch from (r.finished_at - r.started_at)) * 1000) from execution_results r join test_cases c on c.id = r.test_case_id where c.key = '${q(key)}' and r.created_at >= '${sinceIso}' order by r.created_at desc limit 1`)[0];
  return r ? { status: r[0], message: r[1], ms: r[2] ? Number(r[2]) : null } : null;
}
/** One run of one case. With autoFix the engine's fix loop may correct a wrong assertion; without it the case must pass as it stands. */
async function runOnce(key, autoFix) {
  const since = new Date(Date.now() - 2000).toISOString();
  const started = await post('/api/v1/runs', { application: APP, environment: ENV, scope: { case_keys: [key] }, trigger_source: STABILITY ? 'stability-loop' : 'quality-loop', requested_by: STABILITY ? 'stability-loop' : 'quality-loop', metadata: { priority_tier: STABILITY ? 2 : 3, auto_fix: autoFix ? { enabled: true, max_attempts: 3 } : { enabled: false } } });
  if (started.status !== 202 && started.status !== 200) return { pass: false, infra: true, note: `not queued: HTTP ${started.status}` };
  const runId = started.body.data?.run_id, deadline = Date.now() + 40 * 60000; let doneAt = null;
  for (;;) {
    await sleep(6000);
    if (Date.now() > deadline) { await post(`/api/v1/runs/${runId}/cancel`); return { pass: false, infra: true, runId, note: 'no result in 40 minutes' }; }
    const run = (await call(`/api/v1/runs/${runId}`)).body.data || {};
    const finished = run.state === 'completed' || run.state === 'cancelled';
    if (!autoFix) { if (finished) { const r = newestResult(key, since); return { pass: run.verdict === 'pass', runId, ms: r?.ms ?? null, note: r?.message || '', infra: run.verdict !== 'pass' && new RegExp(INFRA).test(r?.message || '') }; } continue; }
    const lr = await call(`/api/v1/run-fix-loops/${runId}`);
    if (lr.status !== 200 && lr.status !== 404) continue;
    const loop = lr.body.data;
    if (!loop) { if (finished) { if (run.verdict === 'pass') { const r = newestResult(key, since); return { pass: true, runId, ms: r?.ms ?? null }; } doneAt ??= Date.now(); if (Date.now() - doneAt > 60000) { const r = newestResult(key, since); return { pass: false, runId, note: r?.message || 'failed, no fix loop', infra: new RegExp(INFRA).test(r?.message || '') }; } } continue; }
    if (loop.state === 'running') continue;
    const r = newestResult(key, since);
    return { pass: loop.state === 'converged', runId, ms: r?.ms ?? null, note: loop.state === 'converged' ? '' : (loop.reason || r?.message || loop.state), infra: loop.state !== 'converged' && new RegExp(INFRA).test(r?.message || '') };
  }
}
/** A run that failed because Sand Bench was busy or unreachable says nothing about the rewrite: wait and run it again (twice at most). */
async function runPatiently(key, autoFix) {
  let r;
  for (let i = 0; i < 3; i++) { r = await runOnce(key, autoFix); if (r.pass || (!r.infra && String(r.note || '').trim())) return r; /* no message at all = the run produced no result (for example the engine held it back): not the rewrite's fault */ log(`${key}: run hit an environment problem (${String(r.note).slice(0, 80)}); retrying after a pause`); await sleep(90000); }
  return r;
}
async function waitForReseed(key, sinceDate) {
  for (let i = 0; i < 40; i++) {
    await sleep(3000);
    const r = sql(`select 1 from test_cases where key = '${q(key)}' and updated_at > '${sinceDate.toISOString()}'`);
    if (r.length) { await sleep(2000); return true; }
  }
  return false; // the reseed changed nothing (or is slow); carry on, the run shows which text it ran
}

// ---- one case ----
const active = new Set(); let inFlight = 0, started = 0;
async function revert(id, key, why, wait = true) {
  const t = new Date();
  const r = await post(`/api/v1/quality-reviews/${id}/revert`, { reason: why });
  if (r.status === 409) log(`${key}: nothing to put back (the proposal is no longer applied)`);
  else if (r.status !== 200) log(`${key}: REVERT FAILED (${r.status} ${JSON.stringify(r.body).slice(0, 160)}): the original text is in the proposal ${id}`);
  else if (wait) {
    await waitForReseed(key, t);
    // The case's newest result is still the one the discarded rewrite earned (a failure, usually). Run the restored text once so the case's
    // status, the fix loop and the stability candidates see the truth. Not waited for; tier 2 like any other re-run of a passing case.
    post('/api/v1/runs', { application: APP, environment: ENV, scope: { case_keys: [key] }, trigger_source: 'quality-loop-revert-check', requested_by: STABILITY ? 'stability-loop' : 'quality-loop', metadata: { priority_tier: 2, auto_fix: { enabled: false } } }).catch(() => {});
  }
  return r.status === 200;
}
async function improve(c, thin) {
  const key = c.case_key;
  // When every failure was the machine being busy, no change to the case can help, and asking the agent would only spend model usage on a NO_CHANGE.
  if (STABILITY && c.flaky?.loadOnly) return { outcome: 'load-only', note: `all ${c.flaky.failed} failure(s) in ${c.flaky.runs} runs were the machine being busy; nothing in the case to fix` };
  const enq = await post('/api/v1/quality-reviews/enqueue', STABILITY ? { mode: 'stability', environment: ENV, since_hours: SINCE_HOURS, min_runs: MIN_RUNS, case_keys: [key], limit: 1 } : { environment: ENV, thin, target: TARGET, case_keys: [key], limit: 1 });
  const queued = enq.body.data?.queued?.[0];
  if (!queued) return { outcome: 'not-queued', note: `HTTP ${enq.status}`, retry: true };
  const id = queued.id; state.open[key] = { id, applied: false, at: new Date().toISOString() }; save();
  // the agent's turn
  const until = Date.now() + AGENT_WAIT_MS; let pr;
  for (;;) {
    await sleep(10000);
    pr = (await call(`/api/v1/fix-proposals/${id}`)).body.data;
    if (pr && (pr.status === 'no_change')) return { outcome: 'no-change', note: String(pr.rationale || '').slice(0, 160) };
    if (pr && (pr.status === 'rejected' || pr.status === 'failed')) return { outcome: `agent-${pr.status}`, note: String(pr.reason || '').slice(0, 160), retry: pr.status === 'failed' };
    if (pr && pr.status === 'pending' && pr.after_source) break;
    if (Date.now() > until) { await post(`/api/v1/fix-proposals/${id}/reject`, { reason: 'The quality loop stopped waiting for the agent' }); return { outcome: 'agent-timeout', retry: true }; }
  }
  const gate = (await post(`/api/v1/quality-reviews/${id}/check`, { stage: 'proposal' })).body.data;
  if (!gate?.ok) { await post(`/api/v1/fix-proposals/${id}/reject`, { reason: `Quality gate: ${gate?.reason || 'check unavailable'}` }); return { outcome: 'gate-rejected', note: gate?.reason }; }
  const when = new Date();
  const ap = await post(`/api/v1/fix-proposals/${id}/apply`);
  if (ap.status !== 200) return { outcome: 'apply-failed', note: `HTTP ${ap.status} ${JSON.stringify(ap.body).slice(0, 120)}`, retry: ap.status !== 409 && ap.status !== 422 };
  state.open[key].applied = true; save();
  await waitForReseed(key, when);
  // the proof: the first run may be corrected by the auto-fix loop, the rest must pass as they stand
  const times = [];
  for (let i = 1; i <= REPEATS; i++) {
    const r = await runPatiently(key, !STABILITY && i === 1); // a steady case must pass as it stands: no auto-fix in the stability proof
    if (!r.pass) { await revert(id, key, `run ${i} of ${REPEATS} did not pass: ${String(r.note).slice(0, 200)}`); return { outcome: 'reverted', proposal: id, note: `run ${i}/${REPEATS}: ${String(r.note).slice(0, 140)}` }; }
    if (i > 1 && r.ms) times.push(r.ms);
  }
  const fin = (await post(`/api/v1/quality-reviews/${id}/check`, { stage: 'final' })).body.data;
  if (!fin?.ok) { await revert(id, key, `after the runs: ${fin?.reason || 'check unavailable'}`); return { outcome: 'reverted', proposal: id, note: `final gate: ${fin?.reason}` }; }
  const after = times.length ? times.sort((a, b) => a - b)[Math.floor(times.length / 2)] : null;
  if (c.p50_ms && after && after > 2 * c.p50_ms && after - c.p50_ms > 20000) { await revert(id, key, `run time went from ${Math.round(c.p50_ms / 1000)}s to ${Math.round(after / 1000)}s`); return { outcome: 'reverted', proposal: id, note: 'much slower' }; }
  const src = (await call(`/api/v1/catalog/cases/${encodeURIComponent(key)}/source`)).body.data;
  return { outcome: 'kept', proposal: id, file: pr.source_file, before: pr.before_source, after: src?.text, why: String(pr.rationale || '').slice(0, 200), score: [gate.before_score, fin.after_score], ms: [c.p50_ms ?? null, after] };
}
async function runCase(c, thin) {
  active.add(c.case_key); inFlight++; started++;
  try {
    const prev = state.cases[`${c.case_key}@${thin}`];
    const r = await improve(c, thin);
    const tries = (prev?.tries || 0) + 1;
    const settled = !r.retry || tries >= 3;
    state.cases[`${c.case_key}@${thin}`] = { ...r, retry: r.retry && !settled, tries, at: new Date().toISOString(), focus: STABILITY ? 'stability' : c.scorecard?.focus, ...(STABILITY && c.flaky ? { flaky: { passed: c.flaky.passed, failed: c.flaky.failed, load_only: c.flaky.loadOnly } } : {}) };
    if (r.outcome === 'kept' && r.after && r.before && r.after !== r.before) state.batch.push({ key: c.case_key, file: r.file, before: r.before, after: r.after, why: r.why });
    save(); log(`${c.case_key} [${STABILITY ? `flaky ${c.flaky?.failed}/${c.flaky?.runs} failed${c.flaky?.loadOnly ? ', load only' : ''}` : `${c.scorecard?.focus} ${c.scorecard?.score}`}]: ${r.outcome}${r.note ? ` — ${String(r.note).slice(0, 110)}` : ''}${r.outcome === 'kept' ? ` (score ${r.score?.join('→')})` : ''}`);
  } catch (e) { log(`${c.case_key}: error ${String(e.stack || e).slice(0, 300)}`); } finally { active.delete(c.case_key); inFlight--; delete state.open[c.case_key]; save(); }
}

// ---- pull requests ----
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function shipBatch() {
  const items = [...state.batch]; if (!items.length) return;
  const n = state.prs.length + 1, branch = `claude/${STABILITY ? 'stability' : 'quality'}-cases-${new Date().toISOString().slice(0, 10)}-${n}-${Date.now().toString(36)}`;
  const wt = resolve(ROOT, '..', `gte-qpr-${n}-${Date.now().toString(36)}`);
  try {
    git(ROOT, 'fetch', 'origin', 'main', '--quiet');
    git(ROOT, 'worktree', 'add', '-b', branch, wt, 'origin/main');
    const done = [];
    for (const it of items) {
      const p = resolve(wt, it.file); let t = readFileSync(p, 'utf8');
      const eol = t.includes('\r\n') ? '\r\n' : '\n', norm = (s) => s.replace(/\r\n/g, '\n').replace(/\n/g, eol);
      const before = norm(it.before), after = norm(it.after);
      if (!t.includes(before)) { log(`PR: ${it.key} no longer applies to main; skipped`); continue; }
      const next = t.replace(before, () => after), broken = catalogSyntaxError(next, p);
      if (broken) { log(`PR: ${it.key} left out, its text would break ${it.file} (${broken})`); continue; }
      writeFileSync(p, next); done.push(it);
    }
    if (!done.length) { state.batch = []; save(); return; }
    git(wt, 'add', 'apps/api/src/catalog');
    const list = done.map((d) => `- ${d.key}: ${d.why.replace(/\s+/g, ' ')}`).join('\n');
    git(wt, 'commit', '-m', `${STABILITY ? `Make ${done.length} flaky test case(s) steadier` : `Raise the quality of ${done.length} passing test case(s)`}\n\n${list}\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`);
    git(wt, 'push', '-u', 'origin', branch);
    const body = STABILITY
      ? `Flaky cases steadied by the stability step of the quality loop (scripts/quality-loop.mjs --mode stability). Each passed on some recent runs and failed on others; the fixer agent rewrote it to remove what made it unsteady, the stability gate confirmed nothing it checks was dropped or loosened, and it then passed ${REPEATS} runs in a row on the local Sand Bench workers with the rewrite in place.\n\n${list.replace(/^- (\S+):/gm, '- **$1** —')}\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)`
      : `Cases improved by the continuous quality loop (scripts/quality-loop.mjs). Each was rewritten by the fixer agent, passed the quality gate (same key, nothing lost, measurably better), and then passed ${REPEATS} runs on the local Sand Bench workers with the rewrite in place.\n\n${list.replace(/^- (\S+):/gm, '- **$1** —')}\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)`;
    const url = execFileSync('gh', ['pr', 'create', '--base', 'main', '--head', branch, '--title', STABILITY ? `Make ${done.length} flaky test cases steadier (batch ${n})` : `Raise the quality of ${done.length} passing test cases (batch ${n})`, '--body', body], { cwd: wt, encoding: 'utf8' }).trim();
    let merged = 'open';
    try { execFileSync('gh', ['pr', 'merge', url, '--merge'], { cwd: wt, stdio: 'pipe' }); merged = 'merged'; }
    catch (e) { try { execFileSync('gh', ['pr', 'merge', url, '--merge', '--auto'], { cwd: wt, stdio: 'pipe' }); merged = 'auto-merge'; } catch { merged = `not merged: ${String(e.stderr || e.message).slice(0, 160)}`; } }
    state.prs.push({ url, branch, cases: done.map((d) => d.key), merged }); state.batch = []; save();
    log(`PR ${url}: ${done.length} cases, ${merged}`);
  } catch (e) { log(`PR failed: ${String(e.stderr || e.message).slice(0, 300)}`); }
  finally { try { git(ROOT, 'worktree', 'remove', '--force', wt); } catch {} }
}

// ---- keeping the workers busy ----
// The workers share one machine, so "busy" is limited by its processors, not by the number of workers: a filler run is started
// only while the machine is below --cpu-ceiling, and is sized by the idle workers.
let fillerRun = null, lastCpu = cpus().map((c) => ({ ...c.times }));
function cpuBusy() {
  const now = cpus().map((c) => ({ ...c.times })); let busy = 0, total = 0;
  now.forEach((t, i) => { const p = lastCpu[i]; const d = Object.keys(t).reduce((n, k) => n + (t[k] - p[k]), 0); total += d; busy += d - (t.idle - p.idle); });
  lastCpu = now; return total ? busy / total : 0;
}
let cpuNow = 0;
async function fillerTick() {
  cpuNow = cpuBusy();
  if (NO_FILLER || fillerRun || paused || cpuNow > CPU_CEILING) return;
  const [online, busy] = [Number(sql(`select count(*) from workers where last_heartbeat > now() - interval '45 seconds' and status <> 'draining'`)[0]?.[0] || 0),
    Number(sql(`select count(*) from executions where status in ('queued','running','preparing')`)[0]?.[0] || 0)];
  const idle = online - busy, n = Math.min(FILLER_MAX, idle);
  if (n < FILLER_MIN_IDLE) return;
  const skip = [...active].map((k) => `'${q(k)}'`).join(',') || "''";
  const rows = sql(`select c.key from (select distinct on (r.test_case_id) r.test_case_id, r.status::text st, r.created_at from execution_results r join executions e on e.id = r.execution_id join environments v on v.id = e.environment_id where v.key = '${q(ENV)}' and r.status::text not in ('queued','running','cancelled','skipped') order by r.test_case_id, r.created_at desc) l
    join test_cases c on c.id = l.test_case_id join applications a on a.id = c.application_id and a.key = '${q(APP)}'
    where l.st = 'passed' and c.suspended_at is null and c.false_positive_at is null and c.lifecycle not in ('archived','deprecated') and c.key not in (${skip})
      ${FILLER_SCOPE === 'all' ? '' : "and c.key not like 'SIT-%'"} order by l.created_at asc limit ${n}`);
  const keys = rows.map((x) => x[0]); if (!keys.length) return;
  const s = await post('/api/v1/runs', { application: APP, environment: ENV, scope: { case_keys: keys }, requested_workers: keys.length, trigger_source: 'quality-loop-filler', requested_by: 'quality-loop', metadata: { priority_tier: 3, auto_fix: { enabled: false } } });
  if (s.status !== 202 && s.status !== 200) return;
  fillerRun = s.body.data?.run_id; state.filler.runs++; state.filler.cases += keys.length;
  log(`filler: ${keys.length} least-recently-run passing cases on ${idle} idle workers, machine ${Math.round(cpuNow * 100)}% busy (run ${fillerRun})`);
  const id = fillerRun, end = Date.now() + 25 * 60000;
  (async () => {
    try { for (;;) { await sleep(10000); const r = (await call(`/api/v1/runs/${id}`)).body.data || {}; if (r.state === 'completed' || r.state === 'cancelled' || r.state === 'failed') break; if (Date.now() > end) { await post(`/api/v1/runs/${id}/cancel`); break; } } }
    finally { fillerRun = null; save(); }
  })();
}

// ---- main ----
function counts() { const c = {}; for (const v of Object.values(state.cases)) c[v.outcome] = (c[v.outcome] || 0) + 1; return c; }
log(STABILITY ? `stability-loop on ${APP}/${ENV}: ${PARALLEL} flaky cases at a time, ${REPEATS} plain proving runs each, evidence window ${SINCE_HOURS} h with at least ${MIN_RUNS} results, PR every ${PR_EVERY}`
  : `quality-loop on ${APP}/${ENV}: ${PARALLEL} cases at a time, ${REPEATS} proving runs each, depth ${state.thin} (target score ${TARGET}), PR every ${PR_EVERY}, filler ${NO_FILLER ? 'off' : FILLER_SCOPE}`);
/** A previous run that was stopped in the middle left proposals open: put back any rewrite that was applied but not proven, and close the rest. */
async function recover() {
  for (const [key, o] of Object.entries(state.open)) {
    try {
      if (o.applied) { log(`recovery: ${key} was applied but not proven when the loop stopped; putting the original text back`); await revert(o.id, key, 'The quality loop stopped before the proving runs finished', false); }
      else { const p = (await call(`/api/v1/fix-proposals/${o.id}`)).body.data; if (p && (p.status === 'pending' || p.status === 'claimed')) { await post(`/api/v1/fix-proposals/${o.id}/reject`, { reason: 'The quality loop stopped before this was applied' }); log(`recovery: closed the open proposal for ${key}`); } }
    } catch (e) { log(`recovery: ${key}: ${String(e.message).slice(0, 120)}`); }
    delete state.open[key]; save();
  }
}
await recover();
let draining = false;
const drain = () => { if (!draining) { draining = true; log('stop requested: taking no new cases; finishing the ones in flight'); } };
process.on('SIGINT', drain); process.on('SIGTERM', drain);
let lastList = 0, cache = { candidates: [] }, lastReport = Date.now(), quietSince = 0;
for (;;) {
  if (!draining && existsSync(STOP_FILE)) drain();
  if (draining) { if (!inFlight) { if (state.batch.length && !NO_PR) shipBatch(); log('stopped (drained)'); break; } await sleep(5000); continue; }
  if (spaceTight()) { await sleep(30000); continue; }
  try { await fillerTick(); } catch (e) { log(`filler error: ${String(e.message).slice(0, 120)}`); }
  if (MAX_CASES && started >= MAX_CASES && !inFlight) { if (state.batch.length && !NO_PR) shipBatch(); log(`stopped after ${started} cases: ${JSON.stringify(counts())}`); break; }
  if (Date.now() - lastList > 90000 || !cache.candidates.length) {
    const r = await call(STABILITY ? `/api/v1/quality-reviews/candidates?mode=stability&environment=${encodeURIComponent(ENV)}&since_hours=${SINCE_HOURS}&min_runs=${MIN_RUNS}&limit=300`
      : `/api/v1/quality-reviews/candidates?environment=${encodeURIComponent(ENV)}&thin=${state.thin}&target=${TARGET}&limit=300`);
    if (r.status === 200 && Array.isArray(r.body?.data?.candidates)) { cache = { ...r.body.data, thin: state.thin }; lastList = Date.now(); }
    else log(`candidate list not available (HTTP ${r.status}); trying again`);
  }
  const fresh = cache.thin === state.thin; // the list was fetched for the depth now in force
  const todo = !fresh ? [] : cache.candidates.filter((c) => { const s = state.cases[`${c.case_key}@${state.thin}`]; return !active.has(c.case_key) && !(s && !s.retry && (!STABILITY || Date.now() - Date.parse(s.at) < STABILITY_GAP_MS)); });
  const room = Math.max(0, PARALLEL - inFlight) - 0, take = MAX_CASES ? Math.min(room, MAX_CASES - started) : room;
  for (const c of todo.slice(0, Math.max(0, take))) runCase(c, state.thin);
  if (!NO_PR && state.batch.length >= PR_EVERY && !globalThis.shipping) { globalThis.shipping = true; try { shipBatch(); } finally { globalThis.shipping = false; } }
  if (!fresh) { await sleep(5000); continue; } // never decide "nothing left" from a list that could not be fetched
  if (!todo.length && !inFlight) {
    if (state.batch.length && !NO_PR) shipBatch();
    if (STABILITY) { if (!quietSince) { quietSince = Date.now(); log('no flaky case left to look at; the list is checked every 10 minutes as new results come in'); } await sleep(60000); if (Date.now() - quietSince > 600000) { quietSince = 0; lastList = 0; } continue; }
    if (state.thin < MAX_THIN) { state.thin += 2; save(); log(`nothing left at this depth (${JSON.stringify(counts())}); raising the bar to ${state.thin} checkpoints`); lastList = 0; continue; }
    if (!quietSince) { quietSince = Date.now(); log('nothing left to improve at the deepest bar; the filler keeps the workers busy and the list is checked every 10 minutes'); }
    await sleep(60000); if (Date.now() - quietSince > 600000) { quietSince = 0; lastList = 0; }
    continue;
  }
  quietSince = 0;
  if (Date.now() - lastReport > 600000) { lastReport = Date.now(); log(`progress: ${JSON.stringify(counts())}; ${cache.below_target ?? '?'} below target at depth ${state.thin}; ${state.prs.length} PRs; filler ${state.filler.runs} runs / ${state.filler.cases} cases`); }
  await sleep(3000);
}
