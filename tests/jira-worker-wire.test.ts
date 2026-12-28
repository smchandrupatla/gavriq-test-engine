import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CircuitBreaker, type RunResult, type Runner, type SpawnLike } from '../apps/jira-worker/src/claude-run.js';
import { EnvironmentFault, deployExec } from '../apps/jira-worker/src/deploy.js';
import { makeEngine } from '../apps/jira-worker/src/engine.js';
import type { Candidate } from '../apps/jira-worker/src/pick.js';
import { TYPE_CHECK, makeDefaultExec, type Exec } from '../apps/jira-worker/src/repos.js';
import {
  InstanceLockError,
  LOCK_STALE_MS,
  buildDeps,
  checkoutProblems,
  realPath,
  feedBreaker,
  issueWorktreeExec,
  makeEngineReference,
  makeImpStatus,
  makeKnownDefects,
  makeLog,
  makeMask,
  makeQueueCaseFix,
  makeQuietQueue,
  pathsFor,
  readOnlyRunner,
  sleepUnlessStopped,
  takeInstanceLock,
  type WireConfig,
  type WorkerIo,
} from '../apps/jira-worker/src/wire.js';

/**
 * The real-dependency wiring of the Jira worker, against fakes: every machine-touching thing comes in through the `io`
 * object, files are written only in a fresh temporary folder, and no real claude, git, gh, docker, engine, timer or network
 * is used.
 */

const made: string[] = [];
const tmp = (): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'jw-wire-'));
  made.push(d);
  return d;
};
after(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

// ---------------------------------------------------------------- the instance lock

test('the instance lock: taken when free, refused while its pid lives, taken over from a dead pid or a heartbeat 3 hours old', () => {
  const dir = tmp();
  const file = path.join(dir, 'logs', 'jira-worker.state.json.lock');
  const alive = new Set<number>();
  const at = (iso: string) => () => new Date(iso);
  const a = takeInstanceLock(file, { pid: 100, isAlive: (p) => alive.has(p), now: at('2026-12-24T10:00:00.000Z') });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, 100);
  alive.add(100);
  assert.throws(() => takeInstanceLock(file, { pid: 200, isAlive: (p) => alive.has(p), now: at('2026-12-24T11:00:00.000Z') }), (e: unknown) => e instanceof InstanceLockError && /100/.test((e as Error).message));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, 100, 'a refused start leaves the lock as it was');

  // The first holder died: the next one takes over.
  alive.delete(100);
  const b = takeInstanceLock(file, { pid: 200, isAlive: (p) => alive.has(p), now: at('2026-12-24T11:00:00.000Z') });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, 200);
  a.release(); // the old holder's release must not remove the new holder's lock
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, 200);

  // A heartbeat older than LOCK_STALE_MS is taken over even when its pid is in use again (hung, or the pid was reused).
  assert.equal(LOCK_STALE_MS, 3 * 3_600_000);
  alive.add(200);
  assert.throws(() => takeInstanceLock(file, { pid: 300, isAlive: (p) => alive.has(p), now: at('2026-12-24T14:00:00.000Z') }), InstanceLockError, 'exactly 3 hours: still fresh');
  const c = takeInstanceLock(file, { pid: 300, isAlive: (p) => alive.has(p), now: at('2026-12-24T14:00:01.000Z') });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, 300);
  b.release();
  assert.ok(fs.existsSync(file));
  c.release();
  assert.ok(!fs.existsSync(file), 'the holder removes its own lock');
  c.release(); // twice is harmless
});

test('the instance lock: a live worker that refreshes its heartbeat keeps the lock however long ago it started', () => {
  const file = path.join(tmp(), 'x.lock');
  let clock = Date.parse('2026-12-24T10:00:00.000Z');
  const now = () => new Date(clock);
  const a = takeInstanceLock(file, { pid: 100, isAlive: (p) => p === 100, now });
  // Two days of running, refreshed every hour.
  for (let h = 0; h < 48; h++) {
    clock += 3_600_000;
    assert.equal(a.refresh(), 'refreshed');
  }
  const held = JSON.parse(fs.readFileSync(file, 'utf8')) as { pid: number; since: string; at: string };
  assert.equal(held.since, '2026-12-24T10:00:00.000Z', 'the start time stays');
  assert.equal(held.at, '2026-12-26T10:00:00.000Z', 'the heartbeat moved');
  clock += 60_000;
  assert.throws(() => takeInstanceLock(file, { pid: 200, isAlive: () => true, now }), (e: unknown) => e instanceof InstanceLockError && /pid 100/.test((e as Error).message));
  // Without refreshing, the same lock goes stale 3 hours after the last heartbeat.
  clock += 3 * 3_600_000;
  const b = takeInstanceLock(file, { pid: 200, isAlive: () => true, now });
  assert.equal(a.refresh(), 'lost', 'a lock taken over is no longer refreshed by its old holder');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, 200, 'and the old holder wrote nothing');
  a.release();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, 200);
  assert.equal(b.refresh(), 'refreshed');
  b.release();
  assert.ok(!fs.existsSync(file));
  assert.equal(b.refresh(), 'lost', 'a released lock is not written again');
  assert.ok(!fs.existsSync(file));
});

test('the instance lock: a heartbeat that cannot be written while the lock is still ours is a transient failure, not a lost lock', () => {
  const file = path.join(tmp(), 'x.lock');
  let clock = Date.parse('2026-12-24T10:00:00.000Z');
  const a = takeInstanceLock(file, { pid: 100, isAlive: () => true, now: () => new Date(clock) });
  const before = fs.readFileSync(file, 'utf8');
  fs.chmodSync(file, 0o444); // the write fails (EPERM on Windows, EACCES elsewhere), the file still holds our lock
  try {
    clock += 60_000;
    assert.equal(a.refresh(), 'failed');
    assert.equal(fs.readFileSync(file, 'utf8'), before, 'nothing written');
  } finally {
    fs.chmodSync(file, 0o666);
  }
  clock += 60_000;
  assert.equal(a.refresh(), 'refreshed', 'the next heartbeat writes again');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).at, '2026-12-24T10:02:00.000Z');
  // Another lock in the file is lost, not failed.
  fs.writeFileSync(file, JSON.stringify({ pid: 200, since: '2026-12-24T10:02:00.000Z', at: '2026-12-24T10:02:00.000Z' }));
  assert.equal(a.refresh(), 'lost');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, 200);
});

test('the instance lock: a damaged lock is taken over only when it is not fresh; a lock dated in the future is not trusted', () => {
  const dir = tmp();
  const file = path.join(dir, 'x.lock');
  fs.writeFileSync(file, 'not json');
  assert.throws(() => takeInstanceLock(file, { pid: 1, isAlive: () => true, now: () => new Date() }), InstanceLockError, 'a lock being written right now');
  const old = new Date(Date.now() - 5 * 60_000);
  fs.utimesSync(file, old, old);
  takeInstanceLock(file, { pid: 1, isAlive: () => true, now: () => new Date() }).release();
  fs.writeFileSync(file, JSON.stringify({ pid: 5, at: '2030-01-01T00:00:00.000Z' }));
  takeInstanceLock(file, { pid: 1, isAlive: () => true, now: () => new Date('2026-12-24T00:00:00.000Z') }).release();
  // Its own pid in the lock (a pid reused after a crash) is not a live other worker.
  fs.writeFileSync(file, JSON.stringify({ pid: 1, at: '2026-12-24T00:00:00.000Z' }));
  takeInstanceLock(file, { pid: 1, isAlive: () => true, now: () => new Date('2026-12-24T00:01:00.000Z') }).release();
});

// ---------------------------------------------------------------- the runner and the breaker

const empty: RunResult = { ok: false, text: '', exitCode: 1 };

test('feedBreaker records every result into the one breaker; a not-run result neither counts nor resets', async () => {
  const breaker = new CircuitBreaker();
  const results: RunResult[] = [empty, empty, { ok: false, text: '', exitCode: -1, notRun: true }, empty];
  const inner: Runner = async () => results.shift()!;
  const run = feedBreaker(inner, breaker);
  const o = { stage: 'pick' as const, prompt: 'p', budgetUsd: 1, timeoutMs: 1000 };
  await run(o);
  await run(o);
  assert.equal(breaker.tripped, false);
  const notRun = await run(o);
  assert.equal(notRun.notRun, true, 'the result is passed on unchanged');
  assert.equal(breaker.tripped, false);
  await run(o);
  assert.equal(breaker.tripped, true, 'the not-run result between did not reset the streak');

  const b2 = new CircuitBreaker();
  const r2 = feedBreaker(async () => results2.shift()!, b2);
  const results2: RunResult[] = [empty, empty, { ok: true, text: 'x', exitCode: 0 }, empty, empty];
  for (let i = 0; i < 5; i++) await r2(o);
  assert.equal(b2.tripped, false, 'a success resets');
});

test('readOnlyRunner runs only pick and read-back and refuses every writing stage without starting anything', async () => {
  const seen: string[] = [];
  const run = readOnlyRunner(async (o) => { seen.push(o.stage); return { ok: true, text: '', exitCode: 0 }; });
  await run({ stage: 'pick', prompt: '', budgetUsd: 1, timeoutMs: 1 });
  await run({ stage: 'read-back', prompt: '', budgetUsd: 1, timeoutMs: 1 });
  for (const stage of ['review', 'claim', 'implement', 'diff-review', 'record', 'close', 'note'] as const) {
    await assert.rejects(run({ stage, prompt: '', budgetUsd: 1, timeoutMs: 1 }), /dry run/i);
  }
  assert.deepEqual(seen, ['pick', 'read-back']);
});

// ---------------------------------------------------------------- the queue check

test('quietQueue: one count through docker exec psql, excluding the worker\'s own runs; anything but a clean 0 is not quiet', async () => {
  const calls: Array<{ cmd: string; args: string[] }> = [];
  let answer: () => string = () => 'SET\n0\n';
  const exec: Exec = (cmd, args) => { calls.push({ cmd, args }); return answer(); };
  const quiet = makeQuietQueue(exec, 'D:/engine', 'gavriq-test-engine-sit-console-db-1');
  assert.equal(await quiet(), true);
  assert.equal(calls.length, 1);
  const c = calls[0]!;
  assert.equal(c.cmd, 'docker');
  assert.deepEqual(c.args.slice(0, 2), ['exec', 'gavriq-test-engine-sit-console-db-1']);
  assert.ok(c.args.includes('psql'));
  const sql = c.args[c.args.length - 1]!;
  assert.match(sql, /count\(\*\)/);
  assert.match(sql, /status in \('queued', ?'preparing', ?'running'\)/i);
  assert.match(sql, /trigger_source <> 'jira-worker'/);
  assert.doesNotMatch(sql, /\b(update|insert|delete|drop|alter)\b/i, 'read only');
  answer = () => 'SET\n3\n';
  assert.equal(await quiet(), false);
  answer = () => 'SET\r\n0\r\n';
  assert.equal(await quiet(), true, 'CRLF output');
  answer = () => { throw Object.assign(new Error('Error: No such container'), { status: 1 }); };
  assert.equal(await quiet(), false, 'a failed query is not quiet');
  answer = () => 'SET\n';
  assert.equal(await quiet(), false, 'no number is not quiet');
  answer = () => 'SET\n-1\n';
  assert.equal(await quiet(), false);
  answer = () => 'SET\n0 rows\n';
  assert.equal(await quiet(), false);
});

// ---------------------------------------------------------------- the case-fix path

/** Where the case-fix calls of these tests run their cases, unless a test is about that. */
const SB = ['sand-bench', 'sand-bench-local'] as const;
const TE = ['gavriq-test-engine', 'engine-local'] as const;

function engineFake(script: (url: string, method: string, body: unknown) => { status: number; body: unknown }) {
  const seen: Array<{ url: string; method: string; body: unknown }> = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    seen.push({ url, method, body });
    const r = script(url, method, body);
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as typeof fetch;
  return { seen, fetchFn };
}

test('queueCaseFix queues the cases with the engine\'s auto-fix on, waits for the fix loop, then returns a fresh verifying run', async () => {
  let polls = 0;
  let runs = 0;
  const { seen, fetchFn } = engineFake((url, method) => {
    if (method === 'POST' && url.endsWith('/api/v1/runs')) return { status: 202, body: { data: { run_id: `run-${++runs}` } } };
    if (url.includes('/api/v1/run-fix-loops/run-1')) return { status: 200, body: { data: { state: ++polls < 3 ? 'running' : 'converged' } } };
    return { status: 404, body: {} };
  });
  let clock = Date.parse('2026-12-24T10:00:00.000Z');
  const queue = makeQueueCaseFix({ base: 'http://127.0.0.1:8797', fetchFn, now: () => new Date(clock), sleep: async (ms) => { clock += ms; }, queueRun: makeEngine('http://127.0.0.1:8797', fetchFn).queueRun, waitMin: 90, pollMs: 30_000 });
  const id = await queue(['CASE-A', 'CASE-B', 'CASE-A'], ...SB);
  assert.equal(id, 'run-2', 'the verifying run, whose results show the cases as they are after the fixer');
  const posts = seen.filter((s) => s.method === 'POST');
  assert.equal(posts.length, 2);
  const fix = posts[0]!.body as { scope: { case_keys: string[] }; trigger_source: string; metadata: { priority_tier: number; auto_fix: { enabled: boolean } } };
  assert.deepEqual(fix.scope.case_keys, ['CASE-A', 'CASE-B']);
  assert.equal(fix.trigger_source, 'jira-worker');
  assert.equal(fix.metadata.priority_tier, 3);
  assert.equal(fix.metadata.auto_fix.enabled, true);
  const verify = posts[1]!.body as typeof fix;
  assert.equal(verify.metadata.auto_fix.enabled, false);
  assert.equal(verify.metadata.priority_tier, 3);
  assert.equal(polls, 3);
});

test('queueCaseFix: a fix loop that never ends in time is asked to stop, then the call throws (the cycle keeps the cases failing)', async () => {
  let stopAnswer = 200;
  const { seen, fetchFn } = engineFake((url, method) => {
    if (method === 'POST' && url.endsWith('/stop')) return { status: stopAnswer, body: { data: {} } };
    if (method === 'POST') return { status: 202, body: { data: { run_id: 'run-1' } } };
    return url.includes('run-fix-loops') ? { status: 200, body: { data: { state: 'running' } } } : { status: 404, body: {} };
  });
  let clock = 0;
  const logs: string[] = [];
  const queueRun = async (): Promise<string> => { throw new Error('no verifying run after a timeout'); };
  const slow = makeQueueCaseFix({ base: 'http://e', fetchFn, now: () => new Date(clock), sleep: async (ms) => { clock += ms; }, queueRun, waitMin: 10, pollMs: 30_000, log: (l) => logs.push(l) });
  await assert.rejects(slow(['A'], ...SB), /10 minutes.*asked to stop/);
  assert.equal(clock, 10 * 60_000, 'bounded by waitMin');
  const stops = seen.filter((s) => s.method === 'POST' && s.url === 'http://e/api/v1/run-fix-loops/run-1/stop');
  assert.equal(stops.length, 1, 'the engine fix loop is asked to stop so its reruns do not keep the queue busy');
  assert.deepEqual(logs, []);
  // A failed stop call is logged, and the call still throws its own error.
  stopAnswer = 500;
  clock = 0;
  await assert.rejects(slow(['A'], ...SB), /10 minutes/);
  assert.match(logs.join('\n'), /could not be stopped: HTTP 500/);
  await assert.rejects(slow([], ...SB), /at least one/);
});

test('queueCaseFix: a stop request does not end the wait: the fix loop runs to its end and the cases are verified', async () => {
  let polls = 0;
  let runs = 0;
  const { seen, fetchFn } = engineFake((url, method) => {
    if (method === 'POST' && url.endsWith('/api/v1/runs')) return { status: 202, body: { data: { run_id: `run-${++runs}` } } };
    if (url.includes('/api/v1/run-fix-loops/run-1')) return { status: 200, body: { data: { state: ++polls < 5 ? 'running' : 'converged' } } };
    return { status: 404, body: {} };
  });
  let clock = 0;
  // The wiring passes the stop-aware waits nothing here: the stop file appearing mid-wait changes nothing.
  const q = makeQueueCaseFix({ base: 'http://e', fetchFn, now: () => new Date(clock), sleep: async (ms) => { clock += ms; }, queueRun: makeEngine('http://e', fetchFn).queueRun, waitMin: 90, pollMs: 30_000 });
  assert.equal(await q(['A'], ...SB), 'run-2');
  assert.equal(polls, 5);
  assert.equal(seen.filter((s) => s.url.endsWith('/stop')).length, 0);
});

test('queueCaseFix: no fix loop two minutes after the run ended means the engine opened none: verify at once', async () => {
  let clock = 0;
  let runs = 0;
  const { seen, fetchFn } = engineFake((url, method) => {
    if (method === 'POST') return { status: 202, body: { data: { run_id: `run-${++runs}` } } };
    if (url.includes('run-fix-loops')) return { status: 404, body: { error: 'not found' } };
    if (url.endsWith('/api/v1/runs/run-1')) return { status: 200, body: { data: { state: 'completed' } } };
    return { status: 404, body: {} };
  });
  const q = makeQueueCaseFix({ base: 'http://e', fetchFn, now: () => new Date(clock), sleep: async (ms) => { clock += ms; }, queueRun: makeEngine('http://e', fetchFn).queueRun, waitMin: 90, pollMs: 30_000 });
  assert.equal(await q(['A'], ...SB), 'run-2');
  assert.ok(clock >= 120_000 && clock < 10 * 60_000, `waited ${clock} ms`);
  assert.equal(seen.filter((s) => s.method === 'POST').length, 2);
});

test('queueCaseFix queues both of its runs on the application and environment it is given, and none without them', async () => {
  let runs = 0;
  const { seen, fetchFn } = engineFake((url, method) => {
    if (method === 'POST' && url.endsWith('/api/v1/runs')) return { status: 202, body: { data: { run_id: `run-${++runs}` } } };
    if (url.includes('/api/v1/run-fix-loops/')) return { status: 200, body: { data: { state: 'converged' } } };
    return { status: 404, body: {} };
  });
  let clock = 0;
  const queue = makeQueueCaseFix({ base: 'http://e', fetchFn, now: () => new Date(clock), sleep: async (ms) => { clock += ms; }, queueRun: makeEngine('http://e', fetchFn).queueRun, waitMin: 90, pollMs: 30_000 });
  type Body = { application: string; environment: string; scope: { case_keys: string[] }; trigger_source: string; requested_by: string; metadata: { priority_tier: number; auto_fix: { enabled: boolean; max_attempts?: number } } };
  const posted = (): Body[] => seen.filter((x) => x.method === 'POST').map((x) => x.body as Body);
  // A case of the test engine: the run with the fixer on and the run that verifies it, both on the engine's own stack.
  assert.equal(await queue(['TE-CASE-1'], ...TE), 'run-2');
  assert.deepEqual(posted().map((b) => [b.application, b.environment]), [[...TE], [...TE]]);
  // Nothing else about the two runs is different.
  assert.deepEqual(posted()[0], {
    application: 'gavriq-test-engine',
    environment: 'engine-local',
    scope: { case_keys: ['TE-CASE-1'] },
    trigger_source: 'jira-worker',
    requested_by: 'jira-worker',
    metadata: { priority_tier: 3, auto_fix: { enabled: true, max_attempts: 3 } },
  });
  assert.deepEqual(posted()[1]?.metadata, { priority_tier: 3, auto_fix: { enabled: false } });
  // A Sand Bench case as before.
  seen.length = 0;
  assert.equal(await queue(['SB-CASE-1'], ...SB), 'run-4');
  assert.deepEqual(posted().map((b) => [b.application, b.environment]), [[...SB], [...SB]]);
  // Without both, nothing is asked of the engine: the cases are never queued on a place that was not chosen for them.
  seen.length = 0;
  const loose = queue as unknown as (keys: string[], app?: string, env?: string) => Promise<string>;
  for (const [app, env] of [[undefined, undefined], ['sand-bench', undefined], [undefined, 'sand-bench-local'], ['', 'sand-bench-local'], ['sand-bench', ' ']] as const) {
    await assert.rejects(() => loose(['A'], app, env), /needs the application and the environment/, JSON.stringify([app, env]));
  }
  assert.equal(seen.length, 0);
});

// ---------------------------------------------------------------- the spec status

test('impStatus maps the Sand Bench improvement folders on origin/main; a failed listing is in progress (fails closed); the listing is cached', () => {
  const calls: string[][] = [];
  let listing = [
    'improvements/IMP-001.md',
    'improvements/new/IMP-BUC034-land-registry.md',
    'improvements/in-progress/IMP-ASSIST004.md',
    'improvements/completed/IMP-A11Y104.md',
    'improvements/done/IMP-A11Y104.md',
    'improvements/incomplete/IMP-QW033.md',
    'improvements/library/completed/IMP-LIB1.md',
    'improvements/new/IMP-NEW1.md',
    'improvements/in-progress/IMP-NEW1.md',
  ].join('\n');
  let fail = false;
  const exec: Exec = (cmd, args, cwd) => {
    calls.push([cmd, ...args, cwd]);
    if (fail) throw new Error('fatal: not a git repository');
    return args[0] === 'ls-tree' ? listing : '';
  };
  let clock = 0;
  const status = makeImpStatus({ exec, cleanWorktree: 'D:/x/sbe-local-stack', now: () => new Date(clock), fetch: true, log: () => {} });
  assert.equal(status('IMP-BUC034'), 'new');
  assert.equal(status('IMP-ASSIST004'), 'in-progress');
  assert.equal(status('IMP-A11Y104'), 'completed');
  assert.equal(status('IMP-LIB1'), 'completed');
  assert.equal(status('IMP-NEW1'), 'in-progress', 'the furthest folder wins');
  assert.equal(status('IMP-QW033'), 'unknown', 'incomplete: the improvement loop gave up; neither in progress nor completed');
  assert.equal(status('IMP-001'), 'unknown', 'a spec outside the queue folders');
  assert.equal(status('IMP-BUC03'), 'unknown', 'a prefix of another id is not that id');
  assert.equal(status('IMP-NOPE'), 'unknown');
  assert.equal(status('IMP-../x'), 'unknown');
  const lsTree = calls.filter((c) => c[1] === 'ls-tree');
  assert.equal(lsTree.length, 1, 'one listing for many questions');
  assert.ok(lsTree[0]!.includes('origin/main'));
  assert.ok(calls.some((c) => c[1] === 'fetch'));
  assert.ok(calls.every((c) => c[c.length - 1] === 'D:/x/sbe-local-stack'), 'run in the clean worktree, never the real checkout');
  clock += 11 * 60_000;
  listing = 'improvements/completed/IMP-BUC034-land-registry.md';
  assert.equal(status('IMP-BUC034'), 'completed', 'read again after the cache time');
  fail = true;
  clock += 11 * 60_000;
  assert.equal(status('IMP-BUC034'), 'in-progress', 'a failed listing passes the issue over for now (never eligible on a guess)');
  assert.equal(status('IMP-ANYTHING'), 'in-progress');
  assert.equal(status('IMP-../x'), 'unknown', 'an invalid ref is still not a spec');
  fail = false;
  clock += 11 * 60_000;
  assert.equal(status('IMP-BUC034'), 'completed', 'a failed listing is not remembered past the cache time');
  // A dry run never fetches.
  const dryCalls: string[] = [];
  makeImpStatus({ exec: (_c, a) => { dryCalls.push(a[0]!); return ''; }, cleanWorktree: 'D:/x/c', now: () => new Date(0), fetch: false, log: () => {} })('IMP-1');
  assert.deepEqual(dryCalls, ['ls-tree']);
});

// ---------------------------------------------------------------- known defects

function knownDefectsWorld(mainText: string) {
  const root = tmp();
  const engineRoot = path.join(root, 'engine');
  fs.mkdirSync(path.join(engineRoot, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(engineRoot, 'scripts', 'link-known-defects.mjs'), 'live text');
  const calls: Array<{ cmd: string; args: string[]; cwd: string }> = [];
  const exec: Exec = (cmd, args, cwd) => {
    calls.push({ cmd, args, cwd });
    if (cmd === 'git' && args[0] === 'show') return mainText;
    if (cmd === 'git' && args[0] === 'worktree' && args[1] === 'list') return '';
    if (cmd === 'git' && args[0] === 'rev-parse') throw Object.assign(new Error('no branch'), { status: 1 });
    if (cmd === 'git' && args[0] === 'worktree' && args[1] === 'add') {
      const wt = args.includes('-b') ? args[4]! : args[2]!;
      fs.mkdirSync(path.join(wt, 'scripts'), { recursive: true });
      fs.writeFileSync(path.join(wt, 'scripts', 'link-known-defects.mjs'), mainText);
      return '';
    }
    if (cmd === 'git' && args[0] === 'rev-list') return '1\n';
    if (cmd === 'gh' && args[1] === 'list') return '[]';
    if (cmd === 'gh' && args[1] === 'create') return 'https://github.com/gavriq/gavriq-test-engine/pull/321\n';
    return '';
  };
  return { root, engineRoot, calls, exec };
}

const LISTED = "const LISTS = {\n  // why\n  'KAN-12': [\n    'CASE-ONE',\n  ],\n  'KAN-13': ['CASE-TWO'],\n};\n";

test('knownDefects.read reads the engine checkout\'s file; releaseAndOpenPr returns null and makes nothing when the issue has no lines', async () => {
  const w = knownDefectsWorld("const LISTS = {\n  'KAN-13': ['CASE-TWO'],\n};\n");
  const kd = makeKnownDefects({ exec: w.exec, engineRoot: w.engineRoot, log: () => {} });
  assert.equal(kd.read(), 'live text');
  assert.equal(await kd.releaseAndOpenPr('KAN-12'), null);
  assert.ok(!w.calls.some((c) => c.args.includes('add') || c.cmd === 'gh' || c.args[0] === 'commit' || c.args[0] === 'push'), w.calls.map((c) => `${c.cmd} ${c.args.join(' ')}`).join('\n'));
  await assert.rejects(kd.releaseAndOpenPr('kan-12; rm'), /Jira key/);
});

test('knownDefects.releaseAndOpenPr removes the issue\'s lines in its own engine worktree, commits, opens the PR and removes the worktree', async () => {
  const w = knownDefectsWorld(LISTED);
  const kd = makeKnownDefects({ exec: w.exec, engineRoot: w.engineRoot, log: () => {} });
  const pr = await kd.releaseAndOpenPr('KAN-12');
  assert.ok(pr);
  assert.equal(pr.repo, 'engine');
  assert.equal(pr.number, 321);
  assert.equal(pr.merged, false);
  const wt = path.join(w.root, 'gte-jw-kan-12-known-defects');
  const add = w.calls.find((c) => c.args[0] === 'worktree' && c.args[1] === 'add')!;
  assert.deepEqual(add.args, ['worktree', 'add', '-b', 'claude/jira-kan-12-release-known-defects', wt, 'origin/main']);
  assert.equal(add.cwd, w.engineRoot);
  const written = fs.readFileSync(path.join(wt, 'scripts', 'link-known-defects.mjs'), 'utf8');
  assert.ok(!written.includes('KAN-12') && !written.includes('CASE-ONE'));
  assert.ok(written.includes("'KAN-13': ['CASE-TWO']"), 'the other lists are untouched');
  const commit = w.calls.find((c) => c.args[0] === 'commit')!;
  assert.equal(commit.cwd, wt);
  assert.ok(w.calls.some((c) => c.args[0] === 'add' && c.args.includes('scripts/link-known-defects.mjs') && c.cwd === wt));
  const push = w.calls.find((c) => c.args[0] === 'push')!;
  assert.deepEqual(push.args, ['push', '-u', 'origin', 'claude/jira-kan-12-release-known-defects']);
  assert.ok(w.calls.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove' && c.args.includes(wt) && !c.args.includes('--force')));
  assert.ok(!w.calls.some((c) => c.args.includes('--force') || c.args.includes('merge') && c.cmd === 'gh'), 'never forced, never merged');
  assert.equal(fs.readFileSync(path.join(w.engineRoot, 'scripts', 'link-known-defects.mjs'), 'utf8'), 'live text', 'the engine checkout itself is never edited');
});

test('knownDefects: an unclosed list throws (the cycle parks)', async () => {
  const w = knownDefectsWorld("const LISTS = {\n  'KAN-12': [\n    'CASE-ONE',\n");
  const kd = makeKnownDefects({ exec: w.exec, engineRoot: w.engineRoot, log: () => {} });
  await assert.rejects(kd.releaseAndOpenPr('KAN-12'), /never closed/);
});

// ---------------------------------------------------------------- the issue-worktree exec

test('issueWorktreeExec runs only the cycle\'s git and test commands, only inside an issue worktree (either slash)', () => {
  const root = path.join(os.tmpdir(), 'jw-guard');
  const p = { sandBenchReal: path.join(root, 'sand-bench-enterprise'), sandBenchClean: path.join(root, 'sbe-local-stack'), engineRoot: path.join(root, 'gavriq-test-engine') };
  const ran: string[] = [];
  const guarded = issueWorktreeExec((cmd, args, cwd) => { ran.push(`${cmd} ${args.join(' ')} @ ${cwd}`); return 'ok'; }, p);
  const sb = path.join(root, 'sbe-wt-kan-1');
  const fwd = sb.replace(/\\/g, '/');
  const back = sb.replace(/\//g, '\\');
  for (const cwd of [sb, fwd, process.platform === 'win32' ? back : sb, path.join(root, 'gte-jw-kan-22')]) {
    assert.equal(guarded('git', ['diff', '--name-only', '--no-renames', 'origin/main...HEAD'], cwd), 'ok');
  }
  guarded('git', ['fetch', 'origin', 'main'], sb);
  guarded('git', ['merge', '--ff-only', 'origin/main'], sb);
  guarded('git', ['diff', '--quiet', 'origin/main', '--', 'a.ts'], sb);
  guarded('git', ['rev-parse', '--short', 'origin/main'], sb);
  guarded('node', ['--import', 'tsx', '--test', 'tests/x.test.ts'], sb);
  for (const cwd of [p.sandBenchReal, p.sandBenchClean, p.engineRoot, path.join(root, 'sbe-wt-pageauth'), path.join(root, 'sbe-wt-kan-1', 'apps'), `${fwd}/../sand-bench-enterprise`, path.join(root, 'other', 'sbe-wt-kan-1')]) {
    assert.throws(() => guarded('git', ['diff'], cwd), /issue worktree/, cwd);
  }
  for (const [cmd, args] of [
    ['git', ['push', 'origin', 'x']], ['git', ['merge', 'origin/main']], ['git', ['reset', '--hard']], ['git', ['checkout', '.']],
    ['node', ['-e', 'x']], ['node', ['--import', 'tsx', '--test']], ['gh', ['pr', 'merge']], ['docker', ['ps']], ['npx', ['tsx']],
  ] as Array<[string, string[]]>) {
    assert.throws(() => guarded(cmd, args, sb), /refus/i, `${cmd} ${args.join(' ')}`);
  }
  assert.equal(ran.length, 9);
});

test('issueWorktreeExec lets the type check through as the table has it, for its own repository only, and runs it under its own time limit', () => {
  const root = path.join(os.tmpdir(), 'jw-guard');
  const p = { sandBenchReal: path.join(root, 'sand-bench-enterprise'), sandBenchClean: path.join(root, 'sbe-local-stack'), engineRoot: path.join(root, 'gavriq-test-engine') };
  const ran: string[] = [];
  const guarded = issueWorktreeExec(
    (cmd, args, cwd) => { ran.push(`long ${cmd} ${args.join(' ')} @ ${path.basename(cwd)}`); return 'ok'; },
    p,
    (cmd, args, cwd) => { ran.push(`check ${cmd} ${args.join(' ')} @ ${path.basename(cwd)}`); return 'checked'; },
  );
  const sb = path.join(root, 'sbe-wt-kan-1');
  const en = path.join(root, 'gte-jw-kan-1');
  const sbCheck = TYPE_CHECK['sand-bench'];
  const enCheck = TYPE_CHECK.engine;
  assert.ok(sbCheck && enCheck, 'both repositories have a type check');
  // The compiler itself, started with node (npx cannot be started without a shell on Windows), and it writes nothing.
  for (const c of [sbCheck, enCheck]) {
    assert.equal(c.cmd, 'node');
    assert.deepEqual([...c.args], ['node_modules/typescript/bin/tsc', '--noEmit', '--pretty', 'false']);
  }
  assert.equal(guarded(sbCheck.cmd, [...sbCheck.args], sb), 'checked');
  assert.equal(guarded(enCheck.cmd, [...enCheck.args], en), 'checked');
  assert.equal(guarded('node', ['--import', 'tsx', '--test', 'tests/x.test.ts'], sb), 'ok', 'every other command keeps the long limit');
  assert.deepEqual(ran, [
    'check node node_modules/typescript/bin/tsc --noEmit --pretty false @ sbe-wt-kan-1',
    'check node node_modules/typescript/bin/tsc --noEmit --pretty false @ gte-jw-kan-1',
    'long node --import tsx --test tests/x.test.ts @ sbe-wt-kan-1',
  ]);
  // Nothing near it gets through: another script, more or other options, a project elsewhere, a build that writes files.
  ran.length = 0;
  for (const args of [
    ['node_modules/typescript/bin/tsc'], ['node_modules/typescript/bin/tsc', '--noEmit'], ['node_modules/typescript/bin/tsc', '--noEmit', '--pretty', 'false', '--outDir', 'x'],
    ['node_modules/typescript/bin/tsc', '--build', '--pretty', 'false'], ['node_modules/typescript/bin/tsc', '--noEmit', '-p', '../sand-bench-enterprise'],
    ['../x/node_modules/typescript/bin/tsc', '--noEmit', '--pretty', 'false'], ['node_modules/.bin/tsc', '--noEmit', '--pretty', 'false'],
  ]) {
    assert.throws(() => guarded('node', args, sb), /refus/i, args.join(' '));
  }
  assert.throws(() => guarded('npx', ['tsc', '--noEmit'], sb), /refus/i);
  // And never outside an issue worktree: not in the engine checkout, not in the real or the clean Sand Bench checkout.
  for (const cwd of [p.engineRoot, p.sandBenchReal, p.sandBenchClean]) assert.throws(() => guarded(enCheck.cmd, [...enCheck.args], cwd), /issue worktree/, cwd);
  assert.deepEqual(ran, []);
  // Without a type-check exec of its own (tests, older callers) the command still runs, through the one exec there is.
  const one = issueWorktreeExec((cmd, args) => `${cmd} ${args[0]}`, p);
  assert.equal(one(enCheck.cmd, [...enCheck.args], en), 'node node_modules/typescript/bin/tsc');
});

// ---------------------------------------------------------------- small pieces

test('sleepUnlessStopped sleeps in slices and stops at the first slice after the stop', async () => {
  const sleeps: number[] = [];
  let stop = false;
  await sleepUnlessStopped(12_000, { sleep: async (ms) => { sleeps.push(ms); }, stopRequested: () => stop, sliceMs: 5000 });
  assert.deepEqual(sleeps, [5000, 5000, 2000]);
  sleeps.length = 0;
  await sleepUnlessStopped(60_000, { sleep: async (ms) => { sleeps.push(ms); stop = true; }, stopRequested: () => stop, sliceMs: 5000 });
  assert.deepEqual(sleeps, [5000]);
  sleeps.length = 0;
  await sleepUnlessStopped(Number.NaN, { sleep: async (ms) => { sleeps.push(ms); }, stopRequested: () => false, sliceMs: 5000 });
  assert.deepEqual(sleeps, []);
});

test('makeLog writes one timestamped line to stdout and the log file, never a secret, never a line break', () => {
  const dir = tmp();
  const file = path.join(dir, 'logs', 'jira-worker.log');
  const printed: string[] = [];
  const log = makeLog({ print: (l) => printed.push(l), file, now: () => new Date('2026-12-24T10:00:00.000Z'), secrets: ['hunter22-password', 'abc'] });
  log('signed in with hunter22-password\nsecond line abc');
  assert.equal(printed.length, 1);
  assert.match(printed[0]!, /^2026-12-24T10:00:00\.000Z /);
  assert.ok(!printed[0]!.includes('hunter22-password'));
  assert.ok(printed[0]!.includes('***'));
  assert.ok(printed[0]!.includes('abc'), 'values shorter than 6 characters are not masked (too many false hits)');
  assert.ok(!printed[0]!.includes('\n'));
  assert.equal(fs.readFileSync(file, 'utf8'), `${printed[0]}\n`);
  // A stage change (live fix 3) reaches stdout and the file as the cycle wrote it, the arrow included.
  log('KAN-12: implementing → pr-open');
  assert.equal(printed[1], '2026-12-24T10:00:00.000Z KAN-12: implementing → pr-open');
  assert.ok(fs.readFileSync(file, 'utf8').endsWith('\n2026-12-24T10:00:00.000Z KAN-12: implementing → pr-open\n'));
});

test('pathsFor resolves every file against the engine root, with either slash', () => {
  const root = path.join(os.tmpdir(), 'jw-paths', 'gavriq-test-engine');
  const p = pathsFor(root, { stateFile: 'logs\\custom.state.json', stopFile: 'logs/custom.stop' });
  assert.equal(p.stateFile, path.join(root, 'logs', 'custom.state.json'));
  assert.equal(p.stopFile, path.join(root, 'logs', 'custom.stop'));
  assert.equal(p.lockFile, `${p.stateFile}.lock`);
  assert.equal(p.logFile, path.join(root, 'logs', 'jira-worker.log'));
  assert.equal(p.mergerLog, path.join(root, 'logs', 'pr-merger', 'poll.log'));
  assert.equal(p.sandBenchReal, path.join(path.dirname(root), 'sand-bench-enterprise'));
  assert.equal(p.sandBenchClean, path.join(path.dirname(root), 'sbe-local-stack'));
  assert.equal(path.dirname(p.deployLockFile), path.join(root, 'logs'));
  const abs = path.join(os.tmpdir(), 'elsewhere', 'state.json');
  assert.equal(pathsFor(root, { stateFile: abs, stopFile: abs.replace(/\\/g, '/') }).stopFile, abs);
  assert.equal(p.engineRoot, root);
});

test('pathsFor takes explicit Sand Bench checkouts; checkoutProblems names each of the three that is not a git checkout', () => {
  const base = tmp();
  const engine = path.join(base, '.worktrees', 'jira-worker');
  const real = path.join(base, 'sand-bench-enterprise');
  const clean = path.join(base, 'sbe-local-stack');
  const p = pathsFor(engine.replace(/\\/g, '/'), { stateFile: 'logs/s.json', stopFile: 'logs/s.stop', sandBenchReal: real.replace(/\\/g, '/'), sandBenchClean: clean });
  assert.equal(p.engineRoot, engine);
  assert.equal(p.sandBenchReal, real);
  assert.equal(p.sandBenchClean, clean);
  const fromWorktree = pathsFor(engine, { stateFile: 'logs/s.json', stopFile: 'logs/s.stop' });
  assert.equal(fromWorktree.sandBenchReal, path.join(base, '.worktrees', 'sand-bench-enterprise'), 'the default sits beside the engine root');
  const problems = checkoutProblems(fromWorktree);
  assert.equal(problems.length, 3);
  assert.ok(problems.every((x) => /is not a git checkout/.test(x)));
  assert.ok(problems.some((x) => x.includes(path.join(base, '.worktrees', 'sbe-local-stack'))));
  fs.mkdirSync(path.join(engine, '.git'), { recursive: true });
  fs.mkdirSync(path.join(real, '.git'), { recursive: true });
  fs.mkdirSync(clean, { recursive: true });
  assert.deepEqual(checkoutProblems(p), [`the clean Sand Bench worktree ${clean} is not a git checkout (no .git in it)`]);
  fs.writeFileSync(path.join(clean, '.git'), 'gitdir: D:/x/.git/worktrees/sbe-local-stack\n');
  assert.deepEqual(checkoutProblems(p), [], 'a worktree\'s .git file counts');
});

test('checkoutProblems compares real paths: a clean worktree that is, or lies inside, the real checkout is refused, also through a junction', () => {
  const base = tmp();
  const engine = path.join(base, 'engine');
  const real = path.join(base, 'sand-bench-enterprise');
  for (const d of [engine, real]) fs.mkdirSync(path.join(d, '.git'), { recursive: true });
  const files = { stateFile: 'logs/s.json', stopFile: 'logs/s.stop' };
  // The real checkout given twice, in another spelling.
  const same = checkoutProblems(pathsFor(engine, { ...files, sandBenchReal: real, sandBenchClean: real.toUpperCase().replace(/\\/g, '/') }));
  if (process.platform === 'win32') assert.match(same.join('\n'), /is the real Sand Bench checkout/);
  // A folder inside the real checkout.
  const inner = path.join(real, 'sub');
  fs.mkdirSync(path.join(inner, '.git'), { recursive: true });
  assert.match(checkoutProblems(pathsFor(engine, { ...files, sandBenchReal: real, sandBenchClean: inner })).join('\n'), /or inside it/);
  // The engine checkout given as a Sand Bench one.
  assert.match(checkoutProblems(pathsFor(engine, { ...files, sandBenchReal: engine, sandBenchClean: inner })).join('\n'), /is the engine checkout/);
  // A junction (or symbolic link) to the real checkout: the strings differ, the real paths do not.
  const alias = path.join(base, 'sbe-local-stack');
  fs.symlinkSync(real, alias, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    assert.ok(fs.existsSync(path.join(alias, '.git')), 'the alias looks like a checkout of its own');
    assert.equal(realPath(alias), realPath(real));
    const problems = checkoutProblems(pathsFor(engine, { ...files, sandBenchReal: real, sandBenchClean: alias }));
    assert.equal(problems.length, 1, problems.join('\n'));
    assert.match(problems[0]!, /compared as real paths/);
  } finally {
    fs.unlinkSync(alias); // the link only, never the folder it points at
  }
  assert.ok(fs.existsSync(path.join(real, '.git')));
  // Three separate checkouts: nothing to say.
  fs.mkdirSync(path.join(alias, '.git'), { recursive: true });
  assert.deepEqual(checkoutProblems(pathsFor(engine, { ...files, sandBenchReal: real, sandBenchClean: alias })), []);
});

// ---------------------------------------------------------------- buildDeps: writers wired, or refused in a dry run

function buildWorld(dryRun: boolean) {
  const root = tmp();
  const engineRoot = path.join(root, 'engine');
  // node_modules: an engine worktree is linked to the engine checkout's, and refused without it (R78).
  for (const d of [engineRoot, path.join(root, 'sand-bench-enterprise'), path.join(root, 'sbe-local-stack'), path.join(engineRoot, 'scripts'), path.join(engineRoot, 'node_modules')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(engineRoot, '.env'), 'SB_LOCAL_API_PORT=28787\nSB_LOCAL_WEB_PORT=28080\nSB_DEMO_PASSWORD=very-secret-value\n');
  fs.writeFileSync(path.join(engineRoot, 'scripts', 'link-known-defects.mjs'), LISTED);
  const touched: string[] = [];
  const exec: Exec = (cmd, args, cwd) => {
    touched.push(`exec ${cmd} ${args.join(' ')}`);
    if (cmd === 'git' && args[0] === 'worktree' && args[1] === 'list') return '';
    if (cmd === 'git' && args[0] === 'rev-parse' && args.includes('--verify')) throw Object.assign(new Error('no'), { status: 1 });
    if (cmd === 'git' && args[0] === 'show') return LISTED;
    if (cmd === 'git' && args[0] === 'worktree' && args[1] === 'add') {
      const wt = args.includes('-b') ? args[4]! : args.includes('--detach') ? args[3]! : args[2]!;
      fs.mkdirSync(path.join(wt, 'scripts'), { recursive: true });
      fs.writeFileSync(path.join(wt, 'scripts', 'link-known-defects.mjs'), LISTED);
      fs.writeFileSync(path.join(wt, '.git'), 'gitdir: elsewhere\n');
    }
    if (cmd === 'git' && args[0] === 'rev-list') return '1';
    if (cmd === 'gh' && args[1] === 'list') return '[]';
    if (cmd === 'gh' && args[1] === 'create') return 'https://github.com/o/r/pull/9';
    if (cmd === 'gh' && args[1] === 'view') return '{"state":"OPEN"}';
    void cwd;
    return '';
  };
  const quickExec: Exec = (cmd, args) => { touched.push(`quick ${cmd} ${args[0]}`); return cmd === 'docker' ? 'SET\n0\n' : ''; };
  // The faked local Sand Bench runs: docker names a container for a service and the image that container runs (R80).
  const dexec = deployExec((cmd, args) => {
    touched.push(`docker ${args.join(' ')}`);
    if (args[0] === 'compose' && args.includes('ps')) return `${'ab'.repeat(32)}\n`;
    if (args[0] === 'inspect') return `sha256:${'cd'.repeat(32)} sand-bench-enterprise-${touched.some((t) => / ps -q api$/.test(t)) ? 'api' : 'web'}\n`;
    return '';
  });
  const spawns: string[][] = [];
  /** The folder each claude run was started in. */
  const cwds: Array<string | undefined> = [];
  const spawn: SpawnLike = async (_c, args, opts) => { spawns.push(args); cwds.push(opts.cwd); touched.push('claude'); return { exitCode: 1, stdout: '', stderr: '' }; };
  /** The application and environment each POST named (undefined for one that names none). */
  const posted: Array<[unknown, unknown]> = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    touched.push(`fetch ${init?.method ?? 'GET'} ${url}`);
    if (init?.method === 'POST' && typeof init.body === 'string') {
      const body = JSON.parse(init.body) as { application?: unknown; environment?: unknown };
      posted.push([body.application, body.environment]);
    }
    if (url.includes('run-fix-loops')) return new Response('{"data":{"state":"converged"}}', { status: 200 });
    return new Response('{"data":{"run_id":"r1"}}', { status: 202 });
  }) as typeof fetch;
  const typeCheckExec: Exec = (cmd, args) => { touched.push(`typecheck ${cmd} ${args.join(' ')}`); return ''; };
  const io: WorkerIo = {
    exec, quickExec, typeCheckExec, deployExec: dexec, fetch: fetchFn, spawn, lookupClaude: () => 'claude-for-tests',
    now: () => new Date('2026-12-24T10:00:00.000Z'), sleep: async () => {}, print: () => {}, printErr: () => {},
    env: {}, pid: 1, isAlive: () => false, onSignal: () => {}, onExit: () => {}, exit: () => { throw new Error('exit'); },
  };
  const paths = pathsFor(engineRoot, { stateFile: 'logs/jira-worker.state.json', stopFile: 'logs/jira-worker.stop' });
  const config: WireConfig = {
    engineRoot, paths, engineBase: 'http://127.0.0.1:8797', dryRun, minIdleWorkers: 5, maxQueued: 20, runCeiling: 20, proofGapMin: 0, mergeWaitMin: 45,
    secrets: ['very-secret-value'], stopRequested: () => false,
  };
  const built = buildDeps(config, io);
  // A dry run's scratch folder is a temporary one of its own: removed with the other folders of this file.
  if (dryRun) made.push(built.scratchDir);
  return { root, engineRoot, io, config, touched, posted, spawns, cwds, built };
}

const CAND: Candidate = { key: 'KAN-12', type: 'Bug', priority: 'High', created: '2026-12-01', labels: [], summary: 'Broken page' };

test('buildDeps (not a dry run) wires every writer to the real machine through io', async () => {
  const w = buildWorld(false);
  const d = w.built.deps;
  await assert.rejects(d.stages.review(CAND));
  assert.ok(w.spawns.some((a) => a.some((t) => /editJiraIssue/.test(t))), 'the review run may write to Jira');
  w.touched.length = 0;
  await d.repos.create('engine', 'KAN-12', 'broken page');
  assert.ok(w.touched.some((t) => /worktree add -b claude\/jira-kan-12-broken-page/.test(t)), w.touched.join('\n'));
  const pr = await d.repos.openPr(path.join(w.root, 'gte-jw-kan-12'), { title: 'KAN-12: x', body: 'KAN-12', branch: 'claude/jira-kan-12-broken-page', repo: 'engine' });
  assert.equal(pr.number, 9);
  assert.ok(w.touched.some((t) => /exec git push -u origin/.test(t)));
  // Live fix 2: a later round's commits go to the pull request that exists, with the same plain push and nothing forced;
  // the look at main and the failed job's log are read-only gh commands in the pull request's repository.
  w.touched.length = 0;
  const engineWt = path.join(w.root, 'gte-jw-kan-12');
  await d.repos.pullBranch(engineWt, 'claude/jira-kan-12-broken-page');
  await d.repos.pushBranch(engineWt, 'claude/jira-kan-12-broken-page');
  assert.equal(await d.repos.baseChecksRed('https://github.com/o/r/pull/9', 'ci'), false);
  assert.equal(typeof (await d.repos.failedCheckLog('https://github.com/o/r/pull/9', '9001')), 'string');
  assert.deepEqual(w.touched, [
    'exec git pull --ff-only origin claude/jira-kan-12-broken-page',
    'exec git push -u origin claude/jira-kan-12-broken-page',
    'exec gh run list --repo o/r --branch main --workflow ci --status completed --limit 1 --json conclusion',
    'exec gh run view 9001 --repo o/r --log-failed',
  ]);
  assert.equal(w.touched.some((t) => /--force|--force-with-lease|--admin| -f\b|\+claude|pr (?:merge|close|edit|comment)|label/.test(t)), false, 'no forced push, no merge, no label, no close');
  await assert.rejects(async () => d.repos.pushBranch(engineWt, 'main'), /branch/i);
  w.touched.length = 0;
  assert.equal(await d.engine.queueRun(['CASE-ONE'], ...SB), 'r1');
  assert.ok(w.touched.some((t) => /fetch POST .*\/api\/v1\/runs$/.test(t)));
  w.touched.length = 0;
  w.posted.length = 0;
  assert.equal(await d.queueCaseFix(['CASE-ONE'], ...TE), 'r1');
  assert.equal(w.touched.filter((t) => /fetch POST/.test(t)).length, 2);
  assert.deepEqual(w.posted, [[...TE], [...TE]], 'the run with the fixer on and the run that verifies it go where the cycle said');
  w.touched.length = 0;
  const deployed = await d.deploy.deployLocal(['apps/web/public/x.js']);
  assert.deepEqual(deployed.deployed, ['web']);
  assert.ok(w.touched.some((t) => /^docker compose -p sand-bench-enterprise .* up -d --build --no-deps web$/.test(t)), w.touched.join('\n'));
  assert.ok(w.touched.some((t) => /^quick docker exec/.test(t)), 'the deployer waits for a quiet queue through the same query');
  w.touched.length = 0;
  assert.ok(await d.knownDefects.releaseAndOpenPr('KAN-12'));
  assert.ok(w.touched.some((t) => /exec gh pr create/.test(t)));
  // The cycle's own exec is the guarded one: never the real checkout.
  assert.throws(() => d.exec('git', ['diff'], path.join(w.root, 'sand-bench-enterprise')), /issue worktree/);
});

test('buildDeps: the type check before a pull request runs through its own exec (10 minutes on the real machine), with a heartbeat before and after', () => {
  const w = buildWorld(false);
  let beats = 0;
  const built = buildDeps({ ...w.config, heartbeat: () => { beats++; } }, w.io);
  const check = TYPE_CHECK.engine;
  assert.ok(check);
  w.touched.length = 0;
  beats = 0;
  built.deps.exec(check.cmd, [...check.args], path.join(w.root, 'gte-jw-kan-12'));
  assert.deepEqual(w.touched, ['typecheck node node_modules/typescript/bin/tsc --noEmit --pretty false'], 'not through the 30-minute exec');
  assert.equal(beats, 2, 'the lock is refreshed before and after it');
  // A unit test of the change keeps the long limit.
  w.touched.length = 0;
  built.deps.exec('node', ['--import', 'tsx', '--test', 'tests/x.test.ts'], path.join(w.root, 'sbe-wt-kan-12'));
  assert.deepEqual(w.touched, ['exec node --import tsx --test tests/x.test.ts']);
  // The limits on the real machine, read from the source: realIo is never run in a test.
  const source = fs.readFileSync(new URL('../apps/jira-worker/src/wire.ts', import.meta.url), 'utf8');
  assert.match(source, /typeCheckExec: makeDefaultExec\(10 \* MIN\),/);
  assert.match(source, /\n    exec: makeDefaultExec\(30 \* MIN\),/);
});

test('buildDeps in a dry run refuses every writer before it touches anything', async () => {
  const w = buildWorld(true);
  const d = w.built.deps;
  const writers: Array<[string, () => unknown]> = [
    ['review', () => d.stages.review(CAND)],
    ['claim', () => d.stages.claim(CAND, 'fix/kan-12-x')],
    ['note', () => d.stages.note(CAND, { comment: 'x', addLabels: [] })],
    ['close', () => d.stages.close(CAND)],
    ['postRecord', () => d.stages.postRecord(CAND, { prs: [], tests: [], changedFiles: [], fixedCases: [], verifiedOn: 'x' })],
    ['implementProduction', () => d.stages.implementProduction(CAND, { sandBench: 'x' }, { kind: 'change', repos: ['sand-bench'], complete: true, added: {}, scope: 'small', linkedCases: [] })],
    ['repos.create', () => d.repos.create('sand-bench', 'KAN-12', 'x')],
    ['repos.openPr', () => d.repos.openPr('x', { title: 'KAN-12', body: 'KAN-12', branch: 'fix/kan-12-x', repo: 'sand-bench' })],
    ['repos.remove', () => d.repos.remove('x')],
    ['repos.pushBranch', () => d.repos.pushBranch('x', 'fix/kan-12-x')],
    ['repos.pullBranch', () => d.repos.pullBranch('x', 'fix/kan-12-x')],
    ['repos.baseChecksRed', () => d.repos.baseChecksRed('https://github.com/o/r/pull/9', 'ci')],
    ['repos.failedCheckLog', () => d.repos.failedCheckLog('https://github.com/o/r/pull/9', '9001')],
    ['repos.prState', () => d.repos.prState('https://github.com/o/r/pull/9')],
    ['engine.queueRun', () => d.engine.queueRun(['A'], ...SB)],
    ['engine.clearTriage', () => d.engine.clearTriage('A')],
    ['queueCaseFix', () => d.queueCaseFix(['A'], ...SB)],
    ['deployLocal', () => d.deploy.deployLocal(['apps/web/x.js'])],
    ['registerCatalogue', () => d.deploy.registerCatalogue(['apps/api/src/catalog/x.ts'], [], 'x')],
    ['checkCatalogue', () => d.deploy.checkCatalogue('x')],
    ['environmentOk', () => d.environmentOk()],
    ['environmentAnswers', () => d.environmentAnswers('http://127.0.0.1:18797')],
    ['releaseAndOpenPr', () => d.knownDefects.releaseAndOpenPr('KAN-12')],
    ['recoverPaused', () => w.built.recoverPaused()],
    ['exec', () => d.exec('git', ['diff'], path.join(w.root, 'sbe-wt-kan-12'))],
  ];
  for (const [name, call] of writers) {
    await assert.rejects(async () => { await call(); }, /dry run/i, name);
  }
  assert.deepEqual(w.touched, [], 'nothing reached claude, git, gh, docker or the engine');
  d.save();
  assert.ok(!fs.existsSync(w.config.paths.stateFile), 'a dry run saves nothing');
});

test('buildDeps: the environment check asks the engine and the local Sand Bench api and web, and says what is down in the log (R80)', async () => {
  const w = buildWorld(false);
  const asked: string[] = [];
  let down = '';
  const fetchFn = (async (input: string | URL | Request) => {
    const url = String(input);
    asked.push(url);
    if (down && url.includes(down)) throw new TypeError('connect ECONNREFUSED');
    return new Response('ok', { status: 200 });
  }) as typeof fetch;
  const printed: string[] = [];
  const built = buildDeps(w.config, { ...w.io, fetch: fetchFn, print: (l) => printed.push(l) });
  assert.equal(await built.deps.environmentOk(), true);
  assert.deepEqual(asked, ['http://127.0.0.1:8797/health', 'http://127.0.0.1:28787/health', 'http://127.0.0.1:28080/'], 'the engine, then the api and the web on the ports of the engine\'s .env');
  assert.equal(printed.some((l) => /environment check/.test(l)), false, 'nothing is said when all is well');
  for (const [part, words] of [[':8797', /the engine at http:\/\/127\.0\.0\.1:8797 does not answer \/health/], [':28787', /the local Sand Bench api at .* did not answer/], [':28080', /the local Sand Bench web at .* did not answer/]] as const) {
    down = part;
    printed.length = 0;
    assert.equal(await built.deps.environmentOk(), false, part);
    assert.ok(printed.some((l) => /environment check: /.test(l) && words.test(l)), `${part}: ${printed.join(' | ')}`);
  }
  assert.equal(w.touched.some((t) => /^docker /.test(t)), false, 'a look, no command');
});

test('buildDeps: an environment of its own is asked at the address the cycle gives, and one that does not answer goes to the log', async () => {
  const w = buildWorld(false);
  const STAGING = 'http://127.0.0.1:18797';
  const asked: string[] = [];
  let status = 200;
  let refused = false;
  const fetchFn = (async (input: string | URL | Request) => {
    asked.push(String(input));
    if (refused) throw new TypeError('connect ECONNREFUSED');
    return new Response('ok', { status });
  }) as typeof fetch;
  const printed: string[] = [];
  const built = buildDeps(w.config, { ...w.io, fetch: fetchFn, print: (l) => printed.push(l) });
  assert.equal(await built.deps.environmentAnswers(STAGING), true);
  assert.equal(await built.deps.environmentAnswers(`${STAGING}/`), true, 'a slash at the end of the address is not doubled');
  assert.deepEqual(asked, [`${STAGING}/health`, `${STAGING}/health`], 'its own /health and nothing else: not the engine, not the local Sand Bench');
  assert.equal(printed.some((l) => /environment check/.test(l)), false, 'nothing is said when it answers');
  // An answer that is not a success, and no answer at all: both are "does not answer".
  status = 503;
  assert.equal(await built.deps.environmentAnswers(STAGING), false);
  assert.ok(printed.some((l) => /environment check: http:\/\/127\.0\.0\.1:18797 does not answer \/health/.test(l)), printed.join(' | '));
  status = 200;
  refused = true;
  printed.length = 0;
  assert.equal(await built.deps.environmentAnswers(STAGING), false);
  assert.ok(printed.some((l) => /environment check: http:\/\/127\.0\.0\.1:18797 does not answer \/health/.test(l)), printed.join(' | '));
  assert.equal(w.touched.some((t) => /^docker /.test(t)), false, 'a look, no command');
});

test('buildDeps feeds every stage run into the one breaker the cycle reads', async () => {
  const w = buildWorld(false);
  const d = w.built.deps;
  for (let i = 0; i < 3; i++) await assert.rejects(d.stages.pick(1));
  assert.equal(d.breaker.tripped, true, 'three empty failed pick runs trip the breaker runCycle is given');
  assert.ok(d.breaker instanceof CircuitBreaker);
});

test('buildDeps refuses an exec for the deployer that drops env and the time limit', () => {
  const w = buildWorld(false);
  const io = { ...w.io, deployExec: makeDefaultExec(1000) as unknown as WorkerIo['deployExec'] };
  assert.throws(() => buildDeps(w.config, io), /makeDeployExec/);
});

test('buildDeps: every wait sleeps through the heartbeat hook (waitMs and the case-fix wait), so a long wait keeps the lock fresh', async () => {
  const w = buildWorld(false);
  let beats = 0;
  let polls = 0;
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('run-fix-loops')) return new Response(JSON.stringify({ data: { state: ++polls < 4 ? 'running' : 'converged' } }), { status: 200 });
    void init;
    return new Response('{"data":{"run_id":"r1"}}', { status: 202 });
  }) as typeof fetch;
  const built = buildDeps({ ...w.config, heartbeat: () => { beats++; } }, { ...w.io, fetch: fetchFn });
  await built.deps.waitMs(60_000);
  assert.ok(beats >= 1, 'waitMs');
  const before = beats;
  assert.equal(await built.deps.queueCaseFix(['CASE-ONE'], ...SB), 'r1');
  assert.ok(beats - before >= 3, `the case-fix polls (${beats - before})`);
});

test('buildDeps: a Claude run or a synchronous command that takes past 3 hours still leaves a fresh lock (a heartbeat before and after each)', async () => {
  const w = buildWorld(false);
  let clock = Date.parse('2026-12-24T10:00:00.000Z');
  const lockFile = path.join(w.root, 'worker.lock');
  const lock = takeInstanceLock(lockFile, { pid: 4242, isAlive: () => true, now: () => new Date(clock) });
  const LONG = 3 * 3_600_000 + 60_000;
  const io: WorkerIo = {
    ...w.io,
    now: () => new Date(clock),
    spawn: async () => { clock += LONG; return { exitCode: 1, stdout: '', stderr: '' }; },
    exec: (cmd, args) => { if (cmd === 'git' && args[0] === 'worktree' && args[1] === 'list') clock += LONG; return w.io.exec(cmd, args, ''); },
    quickExec: () => { clock += LONG; return 'SET\n0\n'; },
    deployExec: deployExec(() => { clock += LONG; return ''; }),
  };
  const built = buildDeps({ ...w.config, heartbeat: () => { lock.refresh(); } }, io);
  let mark = clock;
  const secondStart = (): void => {
    assert.ok(clock - mark >= LONG, `the step took past 3 hours (${(clock - mark) / 60_000} min)`);
    mark = clock;
    assert.throws(() => takeInstanceLock(lockFile, { pid: 5555, isAlive: () => true, now: () => new Date(clock) }), InstanceLockError, `refused at ${new Date(clock).toISOString()}`);
  };
  await assert.rejects(built.deps.stages.pick(1));
  secondStart(); // after a Claude run
  await Promise.resolve().then(() => built.deps.repos.create('engine', 'KAN-12', 'x')).catch(() => {});
  secondStart(); // after a git command
  assert.equal(await built.deps.quietQueue(), true);
  secondStart(); // after the queue count
  await Promise.resolve().then(() => built.deps.deploy.deployLocal(['apps/web/x.js'])).catch(() => {});
  secondStart(); // after a docker command
  assert.equal(JSON.parse(fs.readFileSync(lockFile, 'utf8')).at, new Date(clock).toISOString(), 'refreshed when the last command returned');
  lock.release();
});

test('buildDeps: a stop requested during the case-fix wait does not end it (R68): the fix loop is waited for and the cases verified', async () => {
  const w = buildWorld(false);
  let polls = 0;
  const posts: string[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if ((init?.method ?? 'GET') === 'POST') posts.push(url);
    if (url.includes('run-fix-loops')) return new Response(JSON.stringify({ data: { state: ++polls < 4 ? 'running' : 'converged' } }), { status: 200 });
    return new Response(`{"data":{"run_id":"r${posts.length}"}}`, { status: 202 });
  }) as typeof fetch;
  const built = buildDeps({ ...w.config, stopRequested: () => true }, { ...w.io, fetch: fetchFn });
  assert.equal(await built.deps.queueCaseFix(['CASE-ONE'], ...SB), 'r2', 'the verifying run, not an error');
  assert.equal(polls, 4);
  assert.equal(posts.filter((u) => u.endsWith('/stop')).length, 0);
});

test('buildDeps: the run ceiling counts the hour; past it a run is not started', async () => {
  const w = buildWorld(false);
  const built = buildDeps({ ...w.config, runCeiling: 2 }, w.io);
  w.spawns.length = 0;
  for (let i = 0; i < 3; i++) await assert.rejects(built.deps.stages.pick(1));
  assert.equal(w.spawns.length, 2);
  assert.equal(built.deps.breaker.tripped, false, 'refused runs do not trip the breaker');
});

// ---------------------------------------------------------------- the entry point does not start on import

test('importing worker.ts starts nothing; isEntryPoint matches only the module itself', async () => {
  // This file never imports worker.ts statically, so this import is its first evaluation in this process.
  const before = process.exitCode;
  const mod = await import('../apps/jira-worker/src/worker.js');
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.equal(mod.mainStarted(), false, 'main() did not run');
  assert.equal(process.exitCode, before);
  const file = path.resolve('apps/jira-worker/src/worker.ts');
  const url = pathToFileURL(file).href;
  assert.equal(mod.isEntryPoint(file, url), true);
  assert.equal(mod.isEntryPoint(path.relative(process.cwd(), file), url), true);
  if (process.platform === 'win32') {
    assert.equal(mod.isEntryPoint(file.toUpperCase(), url), true);
    assert.equal(mod.isEntryPoint(file.replace(/\\/g, '/'), url), true);
  }
  assert.equal(mod.isEntryPoint(path.resolve('tests/jira-worker-wire.test.ts'), url), false);
  assert.equal(mod.isEntryPoint(undefined, url), false);
  // Started through a junction (Windows) or symbolic link to the source folder: still this module.
  const link = path.join(tmp(), 'src-link');
  fs.symlinkSync(path.dirname(file), link, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    assert.equal(mod.isEntryPoint(path.join(link, 'worker.ts'), url), true, 'compared as real paths');
    assert.equal(mod.isEntryPoint(path.join(link, 'wire.ts'), url), false);
  } finally {
    fs.unlinkSync(link); // the link only, never the source folder it points at
  }
  assert.ok(fs.existsSync(file));
});

// ---------------------------------------------------------------- final fix wave: where the Jira stages run (R76)

/** A fake git for the engine reference worktree: `worktree add` makes the folder with a `.git` file in it. */
function referenceWorld(o: { failOn?: (line: string) => boolean } = {}) {
  const root = tmp();
  const engineRoot = path.join(root, 'gavriq-test-engine');
  fs.mkdirSync(engineRoot, { recursive: true });
  const calls: string[] = [];
  const logs: string[] = [];
  const exec: Exec = (cmd, args, cwd) => {
    const line = `${cmd} ${args.join(' ')}`;
    calls.push(`${cwd} :: ${line}`);
    if (o.failOn?.(line)) throw new Error(`fatal: ${line} failed`);
    if (cmd === 'git' && args[0] === 'worktree' && args[1] === 'add') {
      fs.mkdirSync(args[3]!, { recursive: true });
      fs.writeFileSync(path.join(args[3]!, '.git'), 'gitdir: elsewhere\n');
    }
    return '';
  };
  const ref = makeEngineReference({ exec, engineRoot, log: (l) => logs.push(l) });
  return { root, engineRoot, calls, logs, ref };
}

test('the engine reference worktree is made detached at origin/main when missing and refreshed before each review, never the live checkout (R76)', () => {
  const w = referenceWorld();
  const ref = path.join(w.root, 'gte-jw-reference');
  assert.equal(w.ref.path, ref, 'beside the engine checkout');
  assert.notEqual(path.resolve(w.ref.path), path.resolve(w.engineRoot));
  w.ref.prepare();
  assert.deepEqual(w.calls, [
    `${w.engineRoot} :: git fetch origin main`,
    `${w.engineRoot} :: git worktree prune`,
    `${w.engineRoot} :: git worktree add --detach ${ref} origin/main`,
  ]);
  w.calls.length = 0;
  w.ref.prepare();
  w.ref.prepare();
  const refresh = [`${ref} :: git fetch origin main`, `${ref} :: git checkout --detach origin/main`];
  assert.deepEqual(w.calls, [...refresh, ...refresh], 'fetch and a detached checkout of origin/main, in the reference worktree only');
  // Nothing is ever checked out, merged, reset or cleaned in the live engine checkout.
  assert.ok(!w.calls.some((c) => c.startsWith(`${w.engineRoot} :: `)));
});

test('the engine reference worktree: a failed fetch uses the last fetched main; a failed checkout or a worktree that cannot be made is the machine\'s fault, not the issue\'s (R76, R90)', () => {
  const noNet = referenceWorld({ failOn: (l) => l === 'git fetch origin main' });
  noNet.ref.prepare(); // made from the last fetched main
  assert.ok(fs.existsSync(path.join(noNet.ref.path, '.git')));
  noNet.ref.prepare();
  assert.equal(noNet.logs.filter((l) => /fetch/.test(l) && /last fetched main/.test(l)).length, 2);
  assert.ok(noNet.calls.some((c) => c.endsWith('git checkout --detach origin/main')));

  /** What prepare() threw, or null. */
  const thrown = (w: ReturnType<typeof referenceWorld>): unknown => {
    try {
      w.ref.prepare();
      return null;
    } catch (e) {
      return e;
    }
  };
  // An EnvironmentFault, so the cycle counts no attempt against the issue under review (R90). It names the folder, what
  // git said, and what to do by hand; the worker itself removes nothing.
  const stuck = referenceWorld({ failOn: (l) => l.startsWith('git checkout') });
  stuck.ref.prepare();
  const notMoved = thrown(stuck);
  assert.ok(notMoved instanceof EnvironmentFault, String(notMoved));
  assert.equal(notMoved.name, 'EnvironmentFault');
  assert.match(notMoved.message, /reference worktree .*could not be brought to origin\/main/);
  assert.ok(notMoved.message.includes(stuck.ref.path), 'the folder is named');
  assert.ok(notMoved.message.includes('fatal: git checkout --detach origin/main failed'), 'what git said');
  assert.match(notMoved.message, /By hand: /);
  assert.match(notMoved.message, /git worktree prune/);
  assert.ok(notMoved.message.includes(stuck.engineRoot), 'where to run it: the engine checkout');
  assert.ok(!/[\r\n]/.test(notMoved.message), 'one line');

  const cannot = referenceWorld({ failOn: (l) => l.startsWith('git worktree add') });
  const notMade = thrown(cannot);
  assert.ok(notMade instanceof EnvironmentFault, String(notMade));
  assert.match(notMade.message, /reference worktree .*could not be made/);
  assert.ok(notMade.message.includes(cannot.ref.path), 'the folder is named');
  assert.ok(notMade.message.includes('fatal: git worktree add --detach'), 'what git said');
  assert.match(notMade.message, /By hand: /);
  assert.match(notMade.message, /git worktree prune/);
  assert.ok(notMade.message.includes(cannot.engineRoot));
  assert.ok(!/[\r\n]/.test(notMade.message), 'one line');
  assert.ok(!fs.existsSync(cannot.ref.path));
  // A failing `git worktree prune` (a lock in the engine checkout's git folder) is the same fault.
  const noPrune = referenceWorld({ failOn: (l) => l === 'git worktree prune' });
  assert.ok(thrown(noPrune) instanceof EnvironmentFault);
  // Nothing is removed, reset or cleaned by the worker to repair it: the commands are the same ones as before.
  for (const w of [stuck, cannot, noPrune]) {
    assert.ok(w.calls.every((c) => / :: git (fetch origin main|worktree prune|worktree add --detach .* origin\/main|checkout --detach origin\/main)$/.test(c)), w.calls.join('\n'));
  }
});

test('buildDeps: a review whose reference worktree cannot be prepared rejects with that EnvironmentFault, unwrapped, before any run starts (R90)', async () => {
  const w = buildWorld(false);
  const real = w.io.exec;
  let fail: 'add' | 'checkout' | null = 'add';
  w.io.exec = (cmd, args, cwd) => {
    if (cmd === 'git' && fail === 'add' && args[0] === 'worktree' && args[1] === 'add' && args.includes('--detach')) throw new Error('fatal: could not create work tree dir\nhint: more');
    if (cmd === 'git' && fail === 'checkout' && args[0] === 'checkout' && args.includes('--detach')) throw new Error("fatal: Unable to create 'index.lock': File exists.");
    return real(cmd, args, cwd);
  };
  const d = w.built.deps;
  const first = await d.stages.review(CAND).then(() => null, (e: unknown) => e);
  assert.ok(first instanceof EnvironmentFault, String(first));
  assert.match(first.message, /could not be made .*fatal: could not create work tree dir/);
  assert.equal(w.spawns.length, 0, 'no review run was started on a folder in an unknown state');
  // Made once it works, then a checkout that fails is the same kind of fault.
  fail = null;
  await assert.rejects(d.stages.review(CAND)); // the faked claude run fails; the worktree is there now
  assert.equal(w.spawns.length, 1);
  fail = 'checkout';
  const second = await d.stages.review(CAND).then(() => null, (e: unknown) => e);
  assert.ok(second instanceof EnvironmentFault, String(second));
  assert.match(second.message, /could not be brought to origin\/main .*index\.lock/);
  assert.equal(w.spawns.length, 1, 'again no run');
});

test('buildDeps: every Jira stage starts in an empty scratch folder beside the state file, and the review reads only the clean Sand Bench worktree and the engine reference (R76)', async () => {
  const w = buildWorld(false);
  const scratch = path.join(w.engineRoot, 'logs', 'jira-worker.scratch');
  assert.equal(w.config.paths.scratchDir, scratch);
  assert.deepEqual(fs.readdirSync(scratch), [], 'made at set-up, and empty');
  const d = w.built.deps;
  await assert.rejects(d.stages.pick(1));
  await assert.rejects(d.stages.review(CAND));
  await assert.rejects(d.stages.note(CAND, { comment: 'x', addLabels: [] }));
  assert.deepEqual(w.cwds, [scratch, scratch, scratch], 'pick, review and note all start in the scratch folder');
  const review = w.spawns[1]!;
  const added = review.flatMap((a, i) => (a === '--add-dir' ? [review[i + 1]!] : []));
  const reference = path.join(w.root, 'gte-jw-reference');
  assert.deepEqual(added, [path.join(w.root, 'sbe-local-stack'), reference]);
  assert.ok(!added.some((dir) => path.resolve(dir) === path.resolve(w.engineRoot)), 'never the live engine checkout, which holds .env and logs');
  assert.ok(fs.existsSync(path.join(reference, '.git')), 'the reference worktree was made for the review');
  assert.ok(w.touched.some((t) => t === `exec git worktree add --detach ${reference} origin/main`), w.touched.join('\n'));
  for (const other of [w.spawns[0]!, w.spawns[2]!]) assert.equal(other.includes('--add-dir'), false, 'pick and note get no folder');
  // The second review refreshes the reference instead of making it again.
  w.touched.length = 0;
  await assert.rejects(d.stages.review(CAND));
  assert.deepEqual(w.touched.filter((t) => t.startsWith('exec git')), ['exec git fetch origin main', 'exec git checkout --detach origin/main']);
  assert.deepEqual(fs.readdirSync(scratch), [], 'still empty');
});

test('buildDeps refuses to start when the scratch folder holds anything: a Jira run must find no file to read (R76)', () => {
  const w = buildWorld(false);
  const scratch = w.config.paths.scratchDir;
  fs.writeFileSync(path.join(scratch, 'notes.txt'), 'left here by hand');
  assert.throws(() => buildDeps(w.config, w.io), /scratch folder .* is not empty/);
  fs.rmSync(path.join(scratch, 'notes.txt'));
  buildDeps(w.config, w.io);
});

test('buildDeps in a dry run writes nothing under the engine checkout: its Jira runs start in an empty folder of the system temp folder (R76)', async () => {
  const w = buildWorld(true);
  const before = fs.readdirSync(w.engineRoot).sort();
  await assert.rejects(w.built.deps.stages.pick(1));
  assert.deepEqual(fs.readdirSync(w.engineRoot).sort(), before, 'no logs folder, no scratch folder');
  assert.equal(w.cwds.length, 1);
  const cwd = w.cwds[0]!;
  assert.ok(path.resolve(cwd).toLowerCase().startsWith(fs.realpathSync(os.tmpdir()).toLowerCase()) || path.resolve(cwd).toLowerCase().startsWith(path.resolve(os.tmpdir()).toLowerCase()), cwd);
  assert.ok(!path.resolve(cwd).toLowerCase().startsWith(path.resolve(w.root).toLowerCase()), 'not inside the checkouts');
  assert.deepEqual(fs.readdirSync(cwd), []);
  assert.equal(cwd, w.built.scratchDir);
});

// ---------------------------------------------------------------- minors of the final fix wave (R84)

test('R84: the cycle gets the same mask the log uses, so a reason posted to Jira never carries a value of the .env', () => {
  // The shorter value is given first: the longer one must still be taken out whole, not left as "***-password".
  const mask = makeMask(['abc', 'hunter22', 'hunter22-password', '']);
  assert.equal(mask('signed in with hunter22-password, then hunter22 again; abc stays'), 'signed in with ***, then *** again; abc stays');
  assert.equal(mask('nothing to hide'), 'nothing to hide');
  assert.equal(makeMask([])('hunter22-password'), 'hunter22-password');
  // The wiring hands the cycle a mask built from the same values as the log's.
  const w = buildWorld(false);
  assert.equal(typeof w.built.deps.mask, 'function');
  assert.equal(w.built.deps.mask!('the seed answered very-secret-value'), 'the seed answered ***');
  assert.equal(buildWorld(true).built.deps.mask!('very-secret-value'), '***', 'in a dry run too');
});
