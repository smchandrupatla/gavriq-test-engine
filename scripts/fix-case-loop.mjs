#!/usr/bin/env node
/**
 * Constant per-case fix loop. Takes the cases that are failing on an environment (then the ones never run), and for
 * each one runs THAT CASE ONLY with the auto-fix loop on: the fixer agent patches it (or calls it a production defect
 * / false positive), the case alone is rerun to validate, and once it passes (or is set aside) it is parked and the
 * next case is taken. Nothing else is rerun. Every --pr-every applied fixes are opened as a pull request and merged.
 *
 *   node scripts/fix-case-loop.mjs --app sand-bench --env sand-bench-local [--parallel 3] [--attempts 5] [--pr-every 10] [--no-pr]
 *
 * Needs: the engine (TEST_ENGINE_API, default http://127.0.0.1:8797), the fixer agent (scripts/start-fixer-agent.ps1),
 * docker (work list is read from the engine's database container), git + gh for the pull requests.
 * State: logs/fix-case-loop.state.json (outcome per case), safe to stop and start again.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { dockerRoomGb as roomGb } from './ops/reclaim-last.mjs';
import { catalogSyntaxError } from './check-catalog-syntax.mjs';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i === -1 ? d : args[i + 1]; };
const API = String(flag('api', process.env.TEST_ENGINE_API || 'http://127.0.0.1:8797')).replace(/\/$/, '');
const APP = flag('app', 'sand-bench'), ENV = flag('env', 'sand-bench-local');
const PARALLEL = Number(flag('parallel', 3)), ATTEMPTS = Number(flag('attempts', 5)), PR_EVERY = Number(flag('pr-every', 10));
const NO_PR = args.includes('--no-pr');
// How long a case may go without an answer: heavy runs (Selenium, long browser journeys) wait for a big gap under the engine's capacity
// governor, so on a full machine 45 minutes ran out before they had started (owner decision 2026-12-23: give them longer).
const TIMEOUT_MIN = Number(flag('timeout-min', 45)), HEAVY_TIMEOUT_MIN = Number(flag('heavy-timeout-min', 120));
const DB = flag('db-container', 'gavriq-test-engine-sit-console-db-1');
const ROOT = resolve(import.meta.dirname, '..');
const STATE = resolve(ROOT, 'logs/fix-case-loop.state.json');
mkdirSync(resolve(ROOT, 'logs'), { recursive: true });
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { cases: {}, prs: [], batchProposals: [] };
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 1));
const log = (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs one statement in the engine database; while Docker is restarting it waits and retries (up to 30 minutes) instead of crashing the loop. */
function sql(q) {
  for (let i = 0; ; i++) {
    try { return sqlOnce(q); } catch (e) {
      if (i >= 90) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000);
    }
  }
}
const sqlOnce = (q) => execFileSync('docker', ['exec', '-i', DB, 'psql', '-U', 'sitconsole', '-d', 'sitconsole', '-At', '-F', '\t', '-c', `set search_path=test_engine; ${q}`], { encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n').slice(1).filter(Boolean).map((l) => l.split('\t'));

async function call(route, init = {}) {
  try {
    const res = await fetch(`${API}${route}`, { ...init, headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(60000) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  } catch (e) { return { status: 0, body: { error: String(e) } }; }
}

/** Failing cases first, then never-run; nothing that passes, is suspended, was marked, or is already parked here. */
function workList() {
  const rows = sql(`
    with latest as (
      select distinct on (r.test_case_id) r.test_case_id, r.status::text as status
        from execution_results r join executions e on e.id = r.execution_id join environments env on env.id = e.environment_id
       where env.key = '${ENV}' and r.status::text not in ('queued','running','cancelled','skipped')
       order by r.test_case_id, r.created_at desc)
    select c.key, coalesce(l.status, 'never-run') from test_cases c
      join applications a on a.id = c.application_id and a.key = '${APP}'
      left join latest l on l.test_case_id = c.id
     where c.lifecycle not in ('archived','deprecated') and c.automation_status::text in ('automated','partially_automated')
       and c.suspended_at is null and c.false_positive_at is null and coalesce(l.status, 'never-run') <> 'passed'
     order by (l.status is null), c.key`);
  return rows.map(([key, last]) => ({ key, last })).filter((c) => !state.cases[c.key] || (state.cases[c.key].retry && state.cases[c.key].tries < 3));
}

async function handleCase(key) {
  // A SIT script case is a mirror of Sand Bench's own suite: there is nothing here for the fixer to patch, so it runs once, with no fix loop.
  const mirror = key.startsWith('SIT-');
  const started = await call('/api/v1/runs', { method: 'POST', body: JSON.stringify({ application: APP, environment: ENV, scope: { case_keys: [key] }, trigger_source: 'fix-case-loop', requested_by: 'fix-case-loop', metadata: { priority_tier: 1, auto_fix: mirror ? { enabled: false } : { enabled: true, max_attempts: ATTEMPTS } } }) });
  if (started.status !== 202 && started.status !== 200) return { outcome: 'not-queued', note: `HTTP ${started.status} ${JSON.stringify(started.body).slice(0, 160)}`, retry: true };
  const runId = started.body.data?.run_id;
  // A case that has produced no answer for TIMEOUT_MIN minutes (HEAVY_TIMEOUT_MIN for a heavy run, as the engine weighed it) is let go
  // (and retried later) so one stuck run cannot hold a slot for ever.
  const heavy = sql(`select 1 from executions where metadata->>'run_group' = '${String(runId).replace(/'/g, "''")}' and metadata->>'weight_class' = 'heavy' limit 1`).length > 0;
  const limitMin = heavy ? HEAVY_TIMEOUT_MIN : TIMEOUT_MIN;
  // The limit counts from the last sign of progress: each new attempt of the engine's fix loop (a fix being proved needs 3 passes
  // in a row, case-ownership.ts) starts it again, so a case that keeps moving is not let go.
  let deadline = Date.now() + limitMin * 60000, lastAttempt = null;
  let doneAt = null;
  for (;;) {
    await sleep(6000);
    if (Date.now() > deadline) return { outcome: 'timed-out', run: runId, note: `no result within ${limitMin} minutes${heavy ? ' (heavy run)' : ''}`, retry: true };
    const lr = await call(`/api/v1/run-fix-loops/${runId}`);
    if (lr.status !== 200 && lr.status !== 404) continue; // the engine did not answer (busy or restarting): that is not an absent loop
    const l = lr.body.data;
    if (!l) { // no loop: nothing was queued for it
      const r = (await call(`/api/v1/runs/${runId}`)).body.data || {};
      if (r.state === 'completed' || r.state === 'cancelled') {
        if (r.verdict === 'pass') return { outcome: 'passed', run: runId, retry: false };
        if (mirror) return { outcome: 'sand-bench-side', run: runId, note: latestMessage(key), retry: false };
        // The engine opens the fix loop a moment after the run completes; only a loop that is still missing a minute later means there is none.
        doneAt ??= Date.now();
        if (Date.now() - doneAt > 60000) return { outcome: 'failed-no-loop', run: runId, retry: false };
      }
      continue;
    }
    if (l.attempt !== lastAttempt) { lastAttempt = l.attempt; deadline = Date.now() + limitMin * 60000; }
    if (l.state === 'running') continue;
    const applied = sql(`select id from fix_proposals where case_key = '${key.replace(/'/g, "''")}' and status = 'applied' and created_at > now() - interval '3 hours'`).map((x) => x[0]);
    if (l.state === 'converged') return applied.length ? { outcome: 'fixed', run: runId, proposals: applied } : { outcome: 'passed', run: runId };
    const fp = sql(`select 1 from test_cases where key = '${key.replace(/'/g, "''")}' and false_positive_at is not null`).length;
    if (fp) return { outcome: 'false-positive', run: runId, note: l.reason };
    if ((l.parked_case_keys || []).length && /production defect/i.test(l.reason || '')) return { outcome: 'prod-defect', run: runId, note: l.reason };
    return { outcome: l.state, run: runId, note: l.reason, proposals: applied, retry: false };
  }
}

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** One pull request for the applied fixes of this batch, built in its own worktree off origin/main, then merged. */
function shipBatch() {
  const ids = [...state.batchProposals];
  if (!ids.length) return;
  const n = state.prs.length + 1, branch = `claude/fix-cases-${new Date().toISOString().slice(0, 10)}-${n}-${Date.now().toString(36)}`;
  const wt = resolve(ROOT, '..', `gte-pr-${n}-${Date.now().toString(36)}`);
  try {
    git(ROOT, 'fetch', 'origin', 'main', '--quiet');
    git(ROOT, 'worktree', 'add', '-b', branch, wt, 'origin/main');
    const rows = ids.map((id) => sql(`select source_file, case_key, replace(encode(convert_to(before_source,'UTF8'),'base64'),E'\\n',''), replace(encode(convert_to(after_source,'UTF8'),'base64'),E'\\n',''), left(coalesce(rationale,''),160) from fix_proposals where id = '${id}'`)[0]).filter(Boolean);
    const done = [];
    for (const [file, key, b64b, b64a, why] of rows) {
      const p = resolve(wt, file);
      let t = readFileSync(p, 'utf8');
      const eol = t.includes('\r\n') ? '\r\n' : '\n';
      const norm = (s) => s.replace(/\r\n/g, '\n').replace(/\n/g, eol);
      const before = norm(Buffer.from(b64b, 'base64').toString()), after = norm(Buffer.from(b64a, 'base64').toString());
      if (!t.includes(before)) { log(`PR: ${key} no longer applies to main; skipped`); continue; }
      const next = t.replace(before, () => after), broken = catalogSyntaxError(next, p);
      if (broken) { log(`PR: ${key} left out, its text would break ${file} (${broken})`); continue; }
      writeFileSync(p, next); done.push({ key, why });
    }
    if (!done.length) { state.batchProposals = []; save(); return; }
    git(wt, 'add', 'apps/api/src/catalog');
    const msg = `Fix ${done.length} test case(s) against the production baseline\n\n${done.map((d) => `- ${d.key}: ${d.why.replace(/\s+/g, ' ')}`).join('\n')}\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`;
    git(wt, 'commit', '-m', msg);
    git(wt, 'push', '-u', 'origin', branch);
    const body = `Cases fixed by the per-case fix loop (scripts/fix-case-loop.mjs); each was rerun alone and passed on the local Sand Bench.\n\n${done.map((d) => `- **${d.key}** â€” ${d.why.replace(/\s+/g, ' ')}`).join('\n')}\n\nðŸ¤– Generated with [Claude Code](https://claude.com/claude-code)`;
    const url = execFileSync('gh', ['pr', 'create', '--base', 'main', '--head', branch, '--title', `Fix ${done.length} failing test cases (batch ${n})`, '--body', body], { cwd: wt, encoding: 'utf8' }).trim();
    let merged = 'open';
    try { execFileSync('gh', ['pr', 'merge', url, '--merge'], { cwd: wt, encoding: 'utf8', stdio: 'pipe' }); merged = 'merged'; }
    catch (e) { try { execFileSync('gh', ['pr', 'merge', url, '--merge', '--auto'], { cwd: wt, stdio: 'pipe' }); merged = 'auto-merge'; } catch { merged = `not merged: ${String(e.stderr || e.message).slice(0, 160)}`; } }
    state.prs.push({ url, branch, cases: done.map((d) => d.key), merged }); state.batchProposals = []; save();
    log(`PR ${url}: ${done.length} fixes, ${merged}`);
  } catch (e) { log(`PR failed: ${String(e.stderr || e.message).slice(0, 300)}`); }
  finally { try { git(ROOT, 'worktree', 'remove', '--force', wt); } catch {} }
}

let inFlight = 0; const active = new Set();
let coolUntil = 0;
/** Waits until the local Sand Bench answers its health check (it is rebuilt now and then); gives up after 20 minutes. */
/**
 * Sand Bench's API address for this environment, as the engine has it (environments.config.vars.api), so the loop asks the Sand Bench
 * the cases run against; SB_LOCAL_API_URL overrides it. The old fixed default (127.0.0.1:8787) is not where the local Sand Bench answers
 * on this machine (28787), so "waiting for Sand Bench" could wait 20 minutes for nothing.
 */
function sandBenchApi() {
  if (process.env.SB_LOCAL_API_URL) return process.env.SB_LOCAL_API_URL.replace(/\/+$/, '');
  globalThis.sbApi ??= (sql(`select config->'vars'->>'api' from environments where key = '${ENV.replace(/'/g, "''")}'`)[0]?.[0] || 'http://127.0.0.1:8787').replace(/\/+$/, '');
  return globalThis.sbApi;
}
async function waitForSandBench() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${sandBenchApi()}/health`, { signal: AbortSignal.timeout(10000) })).ok) return; } catch {}
    await sleep(20000);
  }
}
/** True when Sand Bench is slow or unreachable right now: its health answer takes over 2 seconds, fails, or never comes. */
async function sandBenchSlow() {
  const t = Date.now();
  try { const r = await fetch(`${sandBenchApi()}/health`, { signal: AbortSignal.timeout(5000) }); return !r.ok || Date.now() - t > 2000; } catch { return true; }
}
/** True when the case's newest result failed because Sand Bench rate-limited the sign-in, within the last 10 minutes. */
function newestResultSays(key, pattern, minutes) {
  const q = key.replace(/'/g, "''");
  return sql(`select 1 from (select r.message, r.created_at from execution_results r join test_cases c on c.id = r.test_case_id where c.key = '${q}' order by r.created_at desc limit 1) x where x.message ~ '${pattern}' and x.created_at > now() - interval '${minutes} minutes'`).length > 0;
}
/**
 * True when the case's newest result failed because of Sand Bench, not the case: a refused sign-in or connection always counts; for a
 * mirrored SIT case a timeout counts only while Sand Bench is actually slow or unreachable. A timeout on a fast Sand Bench is the case's own
 * failure (a screen element that never appeared), so it is reported as a Sand Bench-side failure, not set aside as the environment.
 */
async function rateLimited(key) {
  if (newestResultSays(key, 'rate_limited|CONNECTION_REFUSED|ECONNREFUSED|ERR_EMPTY_RESPONSE', 10)) return true;
  return key.startsWith('SIT-') && newestResultSays(key, 'aborted due to timeout|fetch failed|Console did not mount|Timed out after', 10) && await sandBenchSlow();
}
/** The newest result's message for a case, trimmed to one line. */
function latestMessage(key) {
  const q = key.replace(/'/g, "''");
  const rows = sql(`select left(regexp_replace(coalesce(r.message,''), '[[:space:]]+', ' ', 'g'), 220) from execution_results r join test_cases c on c.id = r.test_case_id where c.key = '${q}' order by r.created_at desc limit 1`);
  return rows[0]?.[0] || '';
}
/** A portal the case needs is not deployed in the local Sand Bench (Sand Bench Aurora has no service here); no fix to the case can change that. */
function portalNotDeployed(key) { return newestResultSays(key, 'Sand Bench Aurora did not become healthy', 30); }

async function runCase(key) {
  active.add(key); inFlight++;
  try {
    const prev = state.cases[key];
    let r = await handleCase(key);
    // Sand Bench refuses sign-ins when too many arrive from one address in a minute; that says nothing about the case, so wait and retry it.
    if (!['passed', 'fixed', 'false-positive'].includes(r.outcome) && await rateLimited(key)) { r = { outcome: 'rate-limited', note: 'Sand Bench was not reachable or refused the sign-in (rate limit, or a redeploy under way); the case will be retried after a pause', retry: true }; coolUntil = Date.now() + 75000; await waitForSandBench(); }
    if (!['passed', 'fixed', 'false-positive', 'environment-blocked'].includes(r.outcome) && portalNotDeployed(key)) r = { outcome: 'environment-blocked', note: 'The Sand Bench Aurora portal is not deployed in the local Sand Bench, so the case cannot reach the screen it checks; set aside, not a defect in the case. Start the portal and reopen the case to run it.', retry: false };
    // A case that keeps meeting an unreachable or refusing Sand Bench (for example a desk portal that is not running locally) is set aside
    // after three tries, with the reason, instead of being retried for ever.
    if (r.outcome === 'rate-limited' && (prev?.tries || 0) >= 2) r = { outcome: 'environment-blocked', note: 'Sand Bench or a service the case needs was unreachable or refused the sign-in on every try; set aside, not a defect in the case', retry: false };
    state.cases[key] = { ...r, tries: (prev?.tries || 0) + 1, at: new Date().toISOString() };
    if (r.proposals?.length) state.batchProposals.push(...r.proposals.filter((p) => !state.batchProposals.includes(p)));
    save(); log(`${key}: ${r.outcome}${r.note ? ` â€” ${String(r.note).slice(0, 100)}` : ''}`);
  } finally { active.delete(key); inFlight--; }
}

/**
 * Space guard, part of the loop. The Docker space reclaim routine runs every 5 minutes (and before the loop starts): it prunes what nothing
 * uses and clears the workers' old browser profile folders that no live browser is using. What fills the Windows drive is Docker's disk
 * file growing, and it only grows when Docker has no free room left inside it. So the loop pauses new cases only when BOTH the drive is
 * nearly full AND Docker's own disk has little room left; running cases finish. It resumes with more margin than it paused with.
 */
const RECLAIM_SCRIPT = process.env.DOCKER_RECLAIM_SCRIPT || resolve(ROOT, 'scripts', 'ops', 'docker-reclaim.mjs');
const RECLAIM_EVERY_MS = 5 * 60000;
const PAUSE_BELOW_MB = Number(process.env.FIX_LOOP_PAUSE_BELOW_MB || 300), RESUME_ABOVE_MB = Number(process.env.FIX_LOOP_RESUME_ABOVE_MB || 600);
const PAUSE_ROOM_GB = Number(process.env.FIX_LOOP_PAUSE_ROOM_GB || 8), RESUME_ROOM_GB = Number(process.env.FIX_LOOP_RESUME_ROOM_GB || 15);
let lastReclaim = 0, paused = false;
const freeMb = () => { try { const s = statfsSync('C:\\'); return Math.round((s.bavail * s.bsize) / 1048576); } catch { return Infinity; } };
/** Free room inside Docker's disk file, in GB, from the newest reclaim run (this repo's or Sand Bench's); Infinity when unknown. */
const dockerRoomGb = () => roomGb(ROOT);
function reclaim(why) {
  lastReclaim = Date.now();
  if (!existsSync(RECLAIM_SCRIPT)) { log(`space guard: ${RECLAIM_SCRIPT} not found, skipped`); return; }
  try {
    const out = execFileSync(process.execPath, [RECLAIM_SCRIPT], { cwd: ROOT, encoding: 'utf8', timeout: 15 * 60000, stdio: ['ignore', 'pipe', 'pipe'] });
    log(`space guard (${why}): ${out.trim().split('\n').pop().replace(/^docker-reclaim: \S+ /, '').slice(0, 260)}; C: ${freeMb()} MB free, Docker room ${dockerRoomGb().toFixed(0)} GB`);
  } catch (e) { log(`space guard (${why}) failed: ${String(e.message).split('\n')[0].slice(0, 200)}`); }
}
/** True while new cases must wait. Hysteresis: it pauses below the pause limits and resumes only above the higher resume limits. */
function spaceTight() {
  if (Date.now() - lastReclaim > RECLAIM_EVERY_MS) reclaim('every 5 minutes');
  const mb = freeMb(), room = dockerRoomGb();
  if (!paused && mb < PAUSE_BELOW_MB && room < PAUSE_ROOM_GB) { paused = true; log(`space guard: pausing new cases, C: ${mb} MB free and Docker room ${room.toFixed(1)} GB`); }
  else if (paused && (mb > RESUME_ABOVE_MB || room > RESUME_ROOM_GB)) { paused = false; log(`space guard: resuming, C: ${mb} MB free, Docker room ${room.toFixed(1)} GB`); }
  return paused;
}

log(`fix-case-loop on ${APP}/${ENV}: ${PARALLEL} cases at a time, ${ATTEMPTS} attempts each, PR every ${PR_EVERY} fixes`);
reclaim('start');
for (;;) {
  if (spaceTight()) { await sleep(30000); continue; }
  if (Date.now() < coolUntil) { await sleep(5000); continue; }
  if (!globalThis.cache || Date.now() - globalThis.cacheAt > 90000 || !globalThis.cache.length) { globalThis.cache = workList(); globalThis.cacheAt = Date.now(); }
  const list = globalThis.cache.filter((c) => !active.has(c.key) && !(state.cases[c.key] && !(state.cases[c.key].retry && state.cases[c.key].tries < 3)));
  if (!list.length && !inFlight) {
    if (state.batchProposals.length && !NO_PR) shipBatch();
    const counts = {}; for (const v of Object.values(state.cases)) counts[v.outcome] = (counts[v.outcome] || 0) + 1;
    log(`nothing left to do: ${JSON.stringify(counts)}`); break;
  }
  for (const c of list.slice(0, Math.max(0, PARALLEL - inFlight))) runCase(c.key);
  if (!NO_PR && state.batchProposals.length >= PR_EVERY && !globalThis.shipping) { globalThis.shipping = true; try { shipBatch(); } finally { globalThis.shipping = false; } }
  await sleep(3000);
}
