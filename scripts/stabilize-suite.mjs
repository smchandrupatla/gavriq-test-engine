#!/usr/bin/env node
/**
 * Stabilisation feeder: keeps idle workers busy re-running cases until each has a clean record of its last 10 runs.
 *
 *   node scripts/stabilize-suite.mjs --app sand-bench --env sand-bench-local [--once] [--dry-run] [--max-batch 60] [--max-busy 10]
 *        [--solo-every 40] [--solo-for 10]
 *
 * Why: the owner wants a baseline regression suite (2026-12-15). A case is STABLE when each of its last 10 results
 * passed, FLAKY when it passed and failed within those 10 (apps/api/src/dashboard/stability.ts is the same rule and
 * drives the dashboard tiles). A worker with a free slot gets cases in this order: cases that never ran or whose failing
 * definition was edited (a fix to confirm), then cases with the longest run of passes short of 10, then cases whose newest
 * result failed, then stable cases not seen for a while. Failed cases also get one slot in four so they are not starved.
 * Timing cases and cases that fail sign-ins on purpose run one at a time, with none of this script's other cases beside
 * them, in a window set aside at the start of every period (--solo-every, --solo-for minutes). Other submitters' runs
 * cannot be held back, and waiting for a fully idle engine meant these cases never ran. SIT cases have their own lane:
 * the engine runs them one execution at a time per environment, so each run carries a whole file and one more waits
 * behind it. Nothing is fixed or edited here.
 * History: the engine's run retention deletes older results every hour, so this script copies each one into
 * logs/stabilize/results.jsonl and judges stability from that record. It appends what it submitted to
 * logs/stabilize/ledger.jsonl and writes logs/stabilize/state.json plus a snapshot of every case's last 10 results.
 *
 * Ordinary cases go only into free worker capacity (workers with a fresh heartbeat, minus what is already queued, and
 * never more than --max-busy executions queued or running in all). It pauses when most recent results
 * are sign-in or connection failures (the application is down or throttling, and more load would only hide the cause).
 * Needs: the engine API (TEST_ENGINE_API, default http://127.0.0.1:8797) and docker for the database container.
 */
import { execFileSync } from 'node:child_process';
import { connect } from 'node:net';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const WINDOW = 10;
export const CONFIRM = 5;

/** Same rule as classifyStability() in apps/api/src/dashboard/stability.ts; hist is 'P'/'F' per result, newest first. */
export function classify(hist) {
  const n = hist.length, passed = [...hist].filter((c) => c === 'P').length;
  if (!n) return 'not_run';
  if (!passed) return 'failing';
  if (passed < n) return 'flaky';
  return n >= WINDOW ? 'stable' : 'stabilising';
}

/**
 * Cases that deliberately fail sign-ins (brute-force, lock-out, throttle and reset checks). The application throttles by
 * caller address and every worker shares one, so while these run every other case's sign-in is refused (429): they run
 * only when the engine is otherwise idle, and never in the same batch as ordinary cases.
 */
export const AUTH_ABUSE = /^SIT-(80|86|87|98B?|124|181|185|187|188|191|192|193|210|212|213|214|237)_|^SB-PT-LOGIN|^SBE-EV-BIZ-SESSION-LOGIN/i;

/** Passes in a row counting back from the newest result. */
const passStreak = (hist) => { const i = hist.indexOf('F'); return i === -1 ? hist.length : i; };

/** Cases that need the engine to themselves: they disturb others (sign-in abuse) or are disturbed by them (timing limits). */
export const isAlone = (key) => AUTH_ABUSE.test(key) || key.startsWith('SB-PERF');

/**
 * True during the first `forMinutes` of every `everyMinutes` since `startedAt`: the time set aside for the cases that run
 * alone. Without a set time they never ran, because a feeder that keeps workers busy never finds the engine idle.
 */
export function inSoloWindow(now, startedAt, { everyMinutes = 40, forMinutes = 10 } = {}) {
  if (!(everyMinutes > 0) || !(forMinutes > 0)) return false;
  return (now - startedAt) % (everyMinutes * 60_000) < forMinutes * 60_000;
}

/**
 * Decides when a case is re-sent: a lower number runs sooner, null leaves it alone for now.
 * `c` carries hist, minutes since the last pass or fail, minutes since it was last sent to a worker, and whether it was
 * edited after that. The rest periods are timed from the last time it was sent: a skipped, blocked or dropped case
 * leaves no pass or fail behind, and timing from results alone re-sent the same few cases on every cycle.
 */
export function rank(c, { minGap = 8, recheckHours = 12, failRestMinutes = 45, noResultRestMinutes = 180, quiet = false, closedPorts = new Set() } = {}) {
  if (isAlone(c.key) && !quiet) return null;
  // Its last result says a service it needs refused the connection and that service still is not listening: nothing to learn by running it.
  if (c.hist.startsWith('F') && closedPorts.has(refusedPort(c.lastMessage))) return c.editedSinceLast ? 0 : null;
  const kind = classify(c.hist);
  const idle = c.minutesSinceAttempt ?? c.minutesSinceLast ?? Infinity;
  // Never sent, or sent long enough ago with nothing to show for it: ahead of everything else.
  if (kind === 'not_run') return idle === Infinity || idle >= (c.editedSinceLast ? 1 : noResultRestMinutes) ? 0 : null;
  if (kind === 'stable') return idle >= recheckHours * 60 ? 4 : null;
  const streak = passStreak(c.hist);
  // Building a run of passes: the nearer to WINDOW, the sooner. An edit does not move these, because a catalogue
  // reload marks every case as edited and would flatten the order.
  if (streak > 0) return idle >= minGap ? 2 + (WINDOW - streak) / 100 : null;
  // The newest result failed. An edit since then is a fix to confirm; otherwise a case that has never passed rests longer.
  if (c.editedSinceLast) return idle >= 1 ? 0 : null;
  return idle >= (kind === 'failing' ? failRestMinutes : minGap) ? 3 : null;
}

/** The port a failure message says was refused ("ECONNREFUSED 192.168.65.254:18093"), or null. The host's address from a worker is this machine's own. */
export function refusedPort(message) {
  const m = /ECONNREFUSED [\d.]+:(\d+)/.exec(message || '');
  return m ? Number(m[1]) : null;
}

/** Message patterns that mean the application, not the case, is the problem right now. */
const APP_TROUBLE = /sign in|#gate|429|too many|ERR_EMPTY_RESPONSE|ERR_CONNECTION|ECONNREFUSED|ECONNRESET|net::ERR/i;

/**
 * The feeder's own record of every result, so a case's last WINDOW results survive the engine deleting them: its run
 * retention removes all but a case's latest runs every hour (apps/api/src/run-retention.ts).
 * A row is {id, key, st: 'P'|'F', at: epoch ms, msg}. add() returns false for a row already recorded.
 */
export function createRecord() {
  const seen = new Set(), byKey = new Map();
  return {
    add(row) {
      if (seen.has(row.id)) return false;
      seen.add(row.id);
      const rows = byKey.get(row.key) ?? [];
      rows.push(row);
      rows.sort((a, b) => b.at - a.at);
      byKey.set(row.key, rows.slice(0, WINDOW));
      return true;
    },
    hist: (key) => (byKey.get(key) ?? []).map((r) => r.st).join(''),
    latest: (key) => byKey.get(key)?.[0],
  };
}

/**
 * How many cases may be sent now: the workers not already spoken for, and never more than `maxBusy` queued or running
 * across every submitter. The cap exists because more browsers than the machine can carry makes sign-in steps time out
 * at random, which no number of reruns can turn into a stable result.
 */
export function freeCapacity({ slots, queued, running, maxBusy = Infinity }) {
  return Math.max(0, Math.min(slots - queued, maxBusy - queued - running));
}

/**
 * One SIT run: every due case of one file, because the worker runs the file once for all the cases of an execution.
 * The file is that of the best-ranked case; every `every`-th `turn` it is that of the best-ranked failed case, so a
 * file whose cases all fail is not starved.
 *
 * The run is also limited by time: a SIT file reports its results only when it ends, and the engine takes an execution
 * with no result for 10 minutes to be lost and hands it to a second worker. `ms` is the longest a case has taken; the
 * default budget leaves more than half of the 10 minutes spare.
 */
export function pickSitFile(candidates, { turn = 0, every = 4, size = 60, budgetMs = 240_000, unknownMs = 20_000 } = {}) {
  const sit = candidates.filter((c) => /^SIT-/.test(c.key));
  if (!sit.length) return [];
  const failed = sit.find((c) => c.hist.startsWith('F'));
  const lead = (turn % every === every - 1 && failed) || sit.find((c) => !c.hist.startsWith('F')) || failed;
  const file = lead.key.split('-')[1];
  const chosen = [];
  let used = 0;
  for (const c of sit.filter((x) => x.key.split('-')[1] === file)) {
    used += c.ms ?? unknownMs;
    if (chosen.length && (chosen.length >= size || used > budgetMs)) break;
    chosen.push(c);
  }
  return chosen;
}

/**
 * Fills a batch from the ranked candidates. Cases whose newest result failed get one slot in `every`: ranked purely by
 * streak they would not be reached while thousands of passing cases still need runs, so a fix (or a failure that has
 * since gone) would not show for hours. `sent` is how many cases went before this batch, so the turn carries across
 * batches smaller than `every`. SIT cases come from one file only (they run one after another), at most 8, and a case
 * that runs alone is never put beside one that does not.
 */
export function pickBatch(candidates, { size, allowSit, every = 4, sent = 0 }) {
  const failedLane = candidates.filter((c) => c.hist.startsWith('F'));
  const otherLane = candidates.filter((c) => !c.hist.startsWith('F'));
  const batch = [];
  let sitFile = null, solo = null;
  const fits = (c) => {
    if (solo !== null && isAlone(c.key) !== solo) return false;
    if (!/^SIT-/.test(c.key)) return true;
    if (!allowSit || (sitFile && c.key.split('-')[1] !== sitFile)) return false;
    return batch.filter((b) => /^SIT-/.test(b.key)).length < 8;
  };
  const next = (lane) => {
    while (lane.length) { const c = lane.shift(); if (fits(c)) return c; }
    return null;
  };
  while (batch.length < size) {
    const failedTurn = (sent + batch.length) % every === every - 1;
    const c = failedTurn ? next(failedLane) ?? next(otherLane) : next(otherLane) ?? next(failedLane);
    if (!c) break;
    solo = isAlone(c.key);
    if (/^SIT-/.test(c.key)) sitFile = c.key.split('-')[1];
    batch.push(c);
  }
  return batch;
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i === -1 ? d : args[i + 1]; };
  const APP = flag('app', 'sand-bench'), ENV = flag('env', 'sand-bench-local');
  const API = String(flag('api', process.env.TEST_ENGINE_API || 'http://127.0.0.1:8797')).replace(/\/$/, '');
  const DB = flag('db-container', 'gavriq-test-engine-sit-console-db-1');
  const MAX_BATCH = Number(flag('max-batch', 60)), MIN_GAP = Number(flag('min-gap', 8)), TICK_MS = Number(flag('tick', 20)) * 1000;
  const MAX_BUSY = Number(flag('max-busy', Infinity));
  const SOLO = { everyMinutes: Number(flag('solo-every', 40)), forMinutes: Number(flag('solo-for', 10)) };
  const startedAt = Date.now();
  const ONCE = args.includes('--once'), DRY = args.includes('--dry-run');
  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const DIR = resolve(ROOT, 'logs/stabilize');
  mkdirSync(DIR, { recursive: true });
  const LEDGER = resolve(DIR, 'ledger.jsonl'), STATE = resolve(DIR, 'state.json');
  const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { startedAt: new Date().toISOString(), submittedRuns: 0, submittedCases: 0, pauses: 0 };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
  const q = (sql) => execFileSync('docker', ['exec', '-i', DB, 'psql', '-U', 'sitconsole', '-d', 'sitconsole', '-At', '-F', '\t', '-c', sql], { encoding: 'utf8', maxBuffer: 128 << 20 }).split('\n').filter(Boolean).map((l) => l.split('\t'));
  const call = async (path, init = {}) => {
    try {
      const r = await fetch(API + path, { ...init, headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(60000) });
      return { status: r.status, body: await r.json().catch(() => ({})) };
    } catch (e) { return { status: 0, body: { error: String(e) } }; }
  };
  const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

  /** Free worker slots now: fresh-heartbeat capacity minus executions already waiting for one. */
  const freeSlots = () => {
    const [[slots]] = q(`select coalesce(sum(greatest(coalesce(max_concurrency,1)-coalesce(current_load,0),0)),0)::int from test_engine.workers where last_heartbeat > now()-interval '60 seconds' and status <> 'offline'`);
    const [[queued]] = q(`select count(*)::int from test_engine.executions where status = 'queued'`);
    const [[running]] = q(`select count(*)::int from test_engine.executions where status in ('preparing','running')`);
    const [[own]] = q(`select count(*)::int from test_engine.executions where status in ('queued','preparing','running') and requested_by = 'stabilize-suite'`);
    const now = { slots: Number(slots), queued: Number(queued), running: Number(running) };
    return { ...now, free: freeCapacity({ ...now, maxBusy: MAX_BUSY }), drained: own === '0' };
  };

  /** True when most results of the last 10 minutes are sign-in or connection failures. */
  const appInTrouble = () => {
    const rows = q(`select r.status::text, coalesce(r.message,'') from test_engine.execution_results r where r.finished_at > now()-interval '10 minutes' and r.status::text in ('passed','failed','timed_out','error') limit 400`);
    if (rows.length < 30) return false;
    const trouble = rows.filter(([st, msg]) => st !== 'passed' && APP_TROUBLE.test(msg)).length;
    return trouble / rows.length > 0.5;
  };

  const RECORD = resolve(DIR, 'results.jsonl');
  const record = createRecord();
  /** When each case was last sent by this feeder: the engine also deletes executions, and with them that fact. */
  const submitted = new Map();
  const noteSubmitted = (keys, at) => { for (const k of keys) submitted.set(k, Math.max(at, submitted.get(k) ?? 0)); };
  const jsonLines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : []);
  for (const run of jsonLines(LEDGER)) noteSubmitted(run.keys ?? [], Date.parse(run.at));
  let newest = 0;
  for (const row of jsonLines(RECORD)) { record.add(row); newest = Math.max(newest, row.at); }

  /** Copies results the record does not hold yet out of the database. The overlap covers rows committed out of order. */
  const collect = () => {
    const fresh = q(`
      select r.id, c.key, case when r.status::text = 'passed' then 'P' else 'F' end, round(extract(epoch from r.created_at)*1000)::text,
             regexp_replace(left(coalesce(r.message,''),300), '[\t\r\n]+', ' ', 'g')
        from test_engine.execution_results r
        join test_engine.executions e on e.id = r.execution_id
        join test_engine.environments v on v.id = e.environment_id
        join test_engine.test_cases c on c.id = r.test_case_id
        join test_engine.applications a on a.id = c.application_id and a.key = ${lit(APP)}
       where v.key = ${lit(ENV)} and r.status::text in ('passed','failed','timed_out','error') and r.created_at > to_timestamp(${Math.max(0, newest - 10 * 60_000) / 1000})
       order by r.created_at`)
      .map(([id, key, st, at, msg]) => ({ id, key, st, at: Number(at), msg: msg || '' }))
      .filter((row) => record.add(row));
    for (const row of fresh) newest = Math.max(newest, row.at);
    if (fresh.length && !DRY) appendFileSync(RECORD, fresh.map((row) => JSON.stringify(row)).join('\n') + '\n');
  };

  /** Every live automated case with its last WINDOW results, newest first ('P' / 'F'), when it last passed or failed, and when it was last sent. */
  const histories = () => {
    collect();
    const now = Date.now();
    return q(`
      with att as (
        select t.id as test_case_id, max(e.created_at) as at
          from test_engine.executions e join test_engine.environments v on v.id = e.environment_id, unnest(e.test_case_ids) as t(id)
         where v.key = ${lit(ENV)} and e.status::text <> 'cancelled' and e.created_at > now() - interval '60 days'
         group by t.id),
      took as (
        -- The longest a SIT case has taken. A run that fails early is much shorter than one that passes, so an average
        -- let too many long journeys into one run. Killed cases are left out: their time is the whole run's.
        select r.test_case_id, max(r.duration_ms)::text as ms
          from test_engine.execution_results r join test_engine.test_cases s on s.id = r.test_case_id and s.key like 'SIT-%'
         where r.duration_ms > 0 and r.classification::text is distinct from 'timeout'
         group by r.test_case_id)
      select c.key, coalesce(round(extract(epoch from att.at)*1000)::text, ''), round(extract(epoch from c.updated_at)*1000)::text, coalesce(took.ms, '')
        from test_engine.test_cases c join test_engine.applications a on a.id = c.application_id and a.key = ${lit(APP)}
        left join att on att.test_case_id = c.id
        left join took on took.test_case_id = c.id
       where c.lifecycle not in ('archived','deprecated') and c.suspended_at is null and c.false_positive_at is null
         and c.automation_status::text in ('automated','partially_automated')`)
      .map(([key, queued, updated, ms]) => {
        const last = record.latest(key);
        const sent = Math.max(Number(queued) || 0, submitted.get(key) ?? 0, last?.at ?? 0) || null;
        const minutesSince = (at) => (at ? (now - at) / 60_000 : null);
        return { key, hist: record.hist(key), minutesSinceLast: minutesSince(last?.at), editedSinceLast: sent !== null && Number(updated) > sent, lastMessage: last?.msg ?? '', minutesSinceAttempt: minutesSince(sent), ms: ms ? Number(ms) : undefined };
      });
  };

  /** Which of these ports nothing is listening on, probed from this machine (a worker reaches the host's services through its own address). */
  const probeClosed = async (ports) => {
    const closed = new Set();
    await Promise.all([...ports].map((port) => new Promise((done) => {
      const sock = connect({ host: '127.0.0.1', port, timeout: 1500 });
      sock.once('connect', () => { sock.destroy(); done(); });
      sock.once('timeout', () => { sock.destroy(); closed.add(port); done(); });
      sock.once('error', () => { closed.add(port); done(); });
    })));
    return closed;
  };

  /** Keys already waiting in, or inside, an execution: they are not queued twice. */
  const inFlight = () => new Set(q(`select c.key from test_engine.executions e join test_engine.test_cases c on c.id = any(e.test_case_ids) where e.status in ('queued','preparing','running')`).map((r) => r[0]));

  /** Counts per stability class, the latest failure patterns of the cases that are not passing, and a per-case snapshot file. */
  const snapshot = (cases) => {
    const counts = { stable: 0, stabilising: 0, flaky: 0, failing: 0, not_run: 0 };
    for (const c of cases) counts[classify(c.hist)]++;
    const confirmed = cases.filter((c) => classify(c.hist) === 'stabilising' && /^P{5,}$/.test(c.hist)).length;
    const failures = new Map();
    for (const c of cases.filter((x) => x.hist.startsWith('F'))) {
      const pattern = (c.lastMessage || '(none)').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '<id>').replace(/\s+/g, ' ').slice(0, 110);
      failures.set(pattern, (failures.get(pattern) ?? 0) + 1);
    }
    const patterns = [...failures].sort((a, b) => b[1] - a[1]).slice(0, 12);
    const at = new Date().toISOString();
    writeFileSync(resolve(DIR, `snapshot-${at.slice(0, 16).replace(/[:T]/g, '')}.json`), JSON.stringify({ at, app: APP, env: ENV, counts, confirmed, failurePatterns: patterns.map(([p, n]) => ({ pattern: p, cases: Number(n) })), cases: Object.fromEntries(cases.map((c) => [c.key, c.hist])) }));
    return { counts, confirmed, patterns };
  };

  log(`stabilize-suite on ${APP}/${ENV}: window ${WINDOW}, batch up to ${MAX_BATCH}${Number.isFinite(MAX_BUSY) ? `, at most ${MAX_BUSY} busy` : ''}${DRY ? ', dry run' : ''}`);
  let lastSnapshot = 0, pausedUntil = 0;
  for (;;) {
    try {
      if (Date.now() < pausedUntil) { await sleep(TICK_MS); continue; }
      const cap = freeSlots();
      const cases = histories();
      if (Date.now() - lastSnapshot > 30 * 60_000 || ONCE) {
        const s = snapshot(cases); lastSnapshot = Date.now();
        log(`state: stable ${s.counts.stable}, stabilising ${s.counts.stabilising} (${s.confirmed} with 5 in a row), flaky ${s.counts.flaky}, failing ${s.counts.failing}, never run ${s.counts.not_run}`);
        for (const [p, n] of s.patterns.slice(0, 6)) log(`  not passing: ${n} x ${p}`);
      }
      if (!DRY && statfsSync('C:\\').bavail * statfsSync('C:\\').bsize < 300 * 1048576) { log('paused: C: has under 300 MB free'); await sleep(60000); continue; }
      if (appInTrouble()) { state.pauses++; pausedUntil = Date.now() + 3 * 60_000; log('paused 3 min: most recent results are sign-in or connection failures; the application needs a look first'); writeFileSync(STATE, JSON.stringify(state, null, 1)); continue; }
      const closedPorts = await probeClosed(new Set(cases.filter((c) => c.hist.startsWith('F')).map((c) => refusedPort(c.lastMessage)).filter((x) => x)));
      const busy = inFlight();
      // SIT executions of this feeder that are running or waiting. The engine runs them one at a time.
      const sitInFlight = Number(q(`select count(*)::int from test_engine.executions e where e.status in ('queued','preparing','running') and e.requested_by = 'stabilize-suite' and exists (select 1 from test_engine.test_cases c where c.id = any(e.test_case_ids) and c.key like 'SIT-%')`)[0][0]);
      const due = (alone) => cases.filter((c) => !busy.has(c.key) && isAlone(c.key) === alone).map((c) => ({ ...c, r: rank(c, { minGap: MIN_GAP, quiet: alone, closedPorts }) })).filter((c) => c.r !== null).sort((a, b) => a.r - b.r || (b.minutesSinceAttempt ?? b.minutesSinceLast ?? 1e9) - (a.minutesSinceAttempt ?? a.minutesSinceLast ?? 1e9));

      /** Posts one run and records it. False when the engine refused it (or on a dry run, where nothing is posted). */
      const submit = async (batch, workers, note = '') => {
        const kinds = batch.reduce((m, c) => (m[classify(c.hist)] = (m[classify(c.hist)] || 0) + 1, m), {});
        if (DRY) { log(`would submit ${batch.length} cases to ${workers} workers${note} (${JSON.stringify(kinds)}): ${batch.slice(0, 5).map((c) => c.key).join(', ')}…`); return false; }
        const res = await call('/api/v1/runs', { method: 'POST', body: JSON.stringify({ application: APP, environment: ENV, scope: { case_keys: batch.map((c) => c.key) }, requested_workers: workers, trigger_source: 'stabilize-suite', requested_by: 'stabilize-suite' }) });
        if (res.status !== 202 && res.status !== 200) { log(`not queued: HTTP ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`); await sleep(60000); return false; }
        const runId = res.body.data?.run_id;
        state.submittedRuns++; state.submittedCases += batch.length; writeFileSync(STATE, JSON.stringify(state, null, 1));
        appendFileSync(LEDGER, JSON.stringify({ at: new Date().toISOString(), runId, workers, kinds, keys: batch.map((c) => c.key) }) + '\n');
        noteSubmitted(batch.map((c) => c.key), Date.now());
        log(`run ${runId}: ${batch.length} cases on ${workers} free workers${note} ${JSON.stringify(kinds)} (free ${cap.free} of ${cap.slots} slots)`);
        return true;
      };

      // In the window for cases that run alone nothing else is sent, and they start once this feeder's own runs have
      // finished. With none of them due, the window is not spent waiting.
      const alone = inSoloWindow(Date.now(), startedAt, SOLO) ? due(true) : [];
      let sent = false;
      if (alone.length) {
        // One worker, so they also do not run beside each other.
        if (cap.drained && cap.free > 0) sent = await submit(pickBatch(alone, { size: 6, allowSit: true, sent: state.submittedCases }), 1, ' (running alone)');
      } else {
        const ranked = due(false);
        // The SIT lane: one file running and one waiting, whatever the ordinary cases are doing.
        const file = sitInFlight < 2 ? pickSitFile(ranked, { turn: state.sitRuns ?? 0 }) : [];
        if (file.length && await submit(file, 1, ' (SIT file)')) { state.sitRuns = (state.sitRuns ?? 0) + 1; sent = true; }
        if (cap.free > 0) {
          const batch = pickBatch(ranked, { size: Math.min(MAX_BATCH, Math.max(2, cap.free * 3)), allowSit: false, sent: state.submittedCases });
          if (batch.length && await submit(batch, Math.max(1, Math.min(cap.free, batch.length)))) sent = true;
        }
      }
      if (ONCE) break;
      await sleep(sent ? 15000 : TICK_MS);
    } catch (e) {
      log(`cycle failed: ${String(e).slice(0, 200)}`);
      if (ONCE) throw e;
      await sleep(30000);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
