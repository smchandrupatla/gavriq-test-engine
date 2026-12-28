import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LOCAL_STACKS, engineBusy, localStackOf, makeEngine, stackOf, type CaseResult } from '../apps/jira-worker/src/engine.js';
import { casesWaitingOn, removeIssue } from '../apps/jira-worker/src/known-defects.js';

// Nothing here reaches the engine or the network: every test hands makeEngine a fake `fetch` that answers with real
// `Response` objects, and a fake clock (`sleep` moves `now` forward and returns at once), so no test waits.

const BASE = 'http://engine.test:8797';
/** Where the runs of these tests are queued, unless a test is about that. */
const APP = 'sand-bench';
const ENV = 'sand-bench-local';

interface Call {
  url: string;
  path: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  signal: AbortSignal | null;
}
type Make = () => Response | Promise<Response>;
/** `METHOD /path?query` -> one reply, or a list of replies used in turn (the last one repeats). */
type Table = Record<string, Make | Make[]>;

const json = (body: unknown, status = 200): Make => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const text = (body: string, status = 200): Make => () => new Response(body, { status });
const boom = (message = 'fetch failed'): Make => () => { throw new TypeError(message); };

/** A fake `fetch` over a table of replies. An unlisted request answers 404 "unexpected request" and is recorded. */
function server(table: Table): { fetchFn: typeof fetch; calls: Call[]; count: (key: string) => number } {
  const calls: Call[] = [];
  const hits = new Map<string, number>();
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const path = url.startsWith(BASE) ? url.slice(BASE.length) : url;
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({
      url,
      path,
      method,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === 'string' ? init.body : undefined,
      signal: init?.signal ?? null,
    });
    const key = `${method} ${path}`;
    const entry = table[key];
    if (!entry) return new Response(`unexpected request ${key}`, { status: 404 });
    const n = hits.get(key) ?? 0;
    hits.set(key, n + 1);
    const make = Array.isArray(entry) ? (entry[Math.min(n, entry.length - 1)] as Make) : entry;
    return make();
  }) as unknown as typeof fetch;
  return { fetchFn, calls, count: (key) => hits.get(key) ?? 0 };
}

/** A clock that only moves when the code sleeps, or when a test says a request took time. */
function clock(start = 1_000_000) {
  let t = start;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => { sleeps.push(ms); t += ms; },
    sleeps,
    advance: (ms: number) => { t += ms; },
    elapsed: () => t - start,
  };
}

function engineWith(table: Table, opts: { pollMs?: number; requestTimeoutMs?: number } = {}, clk = clock()) {
  const srv = server(table);
  const engine = makeEngine(`${BASE}/`, srv.fetchFn, { ...opts, sleep: clk.sleep, now: clk.now });
  return { engine, clk, ...srv };
}

const detailOf = (state: string, runId = 'run-1') => json({ data: { run_id: runId, state, verdict: null } });
const evidenceOf = (cases: Array<[key: string, status: unknown]>, runId = 'run-1') =>
  json({ data: { run_id: runId, evidence_items: 0, cases: cases.map(([case_key, status]) => ({ case_key, name: 'n', method: 'http', status, evidence: [] })) } });
const queued = (runId = 'run-1'): Make => json({ data: { run_id: runId, status_url: `/api/v1/runs/${runId}` } }, 202);

const D = 'GET /api/v1/runs/run-1';
const E = 'GET /api/v1/runs/run-1/evidence';
const byKey = (rs: CaseResult[]): Record<string, string> => Object.fromEntries(rs.map((r) => [r.key, r.status]));

interface Captured { detail: unknown; evidence: unknown }
const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/jira-worker-run.json', import.meta.url), 'utf8')) as { passed: Captured; failed: Captured };
const PASSED_RUN = 'run-mxztq1pv-c2227b';
const PASSED_KEY = 'SB-E2E-GUI-RESP-ULT-CFG-ONBOARDING-WK';
const FAILED_RUN = 'run-mxzvkvfb-0e9413';
const FAILED_KEY = 'SIT-241_SFS_SANCTIONS_DECISION_ROUND_TRIP-A-PAYMENT-SENT-OVER-KAFKA-IS-DECIDED-BY-SFS-AND-THE-DECISION-COMES-BACK-ON-THE';

// ---------------------------------------------------------------------------------------------------------------- queueRun

test('queueRun sends tier 3 and the jira-worker source', async () => {
  const { engine, calls } = engineWith({ 'POST /api/v1/runs': queued('run-77') });
  const runId = await engine.queueRun(['SB-A', 'SB-B'], APP, ENV);
  assert.equal(runId, 'run-77');
  assert.equal(calls.length, 1);
  const call = calls[0]!;
  assert.equal(call.url, `${BASE}/api/v1/runs`, 'the trailing slash of the base is trimmed');
  assert.equal(call.method, 'POST');
  assert.equal(call.headers['content-type'], 'application/json');
  assert.equal(call.headers['x-actor-id'], 'jira-worker');
  assert.deepEqual(JSON.parse(call.body ?? 'null'), {
    application: 'sand-bench',
    environment: 'sand-bench-local',
    scope: { case_keys: ['SB-A', 'SB-B'] },
    trigger_source: 'jira-worker',
    requested_by: 'jira-worker',
    metadata: { priority_tier: 3, auto_fix: { enabled: false } },
  });
});

test('queueRun has no application or environment of its own: without both it asks the engine nothing', async () => {
  const { engine, calls } = engineWith({ 'POST /api/v1/runs': queued() });
  const loose = engine.queueRun as unknown as (keys: string[], app?: string, env?: string) => Promise<string>;
  for (const [app, env] of [[undefined, undefined], [APP, undefined], [undefined, ENV], ['', ENV], [APP, ''], [' ', ENV]] as const) {
    await assert.rejects(() => loose(['K'], app, env), /needs the application and the environment/, JSON.stringify([app, env]));
  }
  assert.equal(calls.length, 0);
});

test('queueRun takes the application and environment it is given', async () => {
  const { engine, calls } = engineWith({ 'POST /api/v1/runs': queued() });
  await engine.queueRun(['K'], 'other-app', 'other-env');
  const body = JSON.parse(calls[0]!.body ?? 'null') as { application: string; environment: string };
  assert.equal(body.application, 'other-app');
  assert.equal(body.environment, 'other-env');
});

test('queueRun refuses an empty list of cases without asking the engine', async () => {
  const { engine, calls } = engineWith({});
  await assert.rejects(() => engine.queueRun([], APP, ENV), /at least one case/);
  assert.equal(calls.length, 0);
});

test('queueRun throws on a refusal, naming the status and the first 200 characters of the answer', async () => {
  const answer = `${'x'.repeat(200)}TAIL-NOT-SHOWN`;
  const { engine } = engineWith({ 'POST /api/v1/runs': text(answer, 500) });
  await assert.rejects(
    () => engine.queueRun(['K'], APP, ENV),
    (err: Error) => {
      assert.match(err.message, /500/);
      assert.ok(err.message.includes('x'.repeat(200)));
      assert.ok(!err.message.includes('TAIL-NOT-SHOWN'));
      return true;
    },
  );
});

test('queueRun throws when the engine accepts the run but sends no run id', async () => {
  for (const reply of [json({ data: {} }, 202), json({ message: 'ok' }), text('not json', 202), json({ data: { run_id: '' } }, 202), json({ data: { run_id: 5 } }, 202)]) {
    const { engine } = engineWith({ 'POST /api/v1/runs': reply });
    await assert.rejects(() => engine.queueRun(['K'], APP, ENV), /run id/);
  }
});

test('queueRun lets a network failure through as a failure', async () => {
  const { engine } = engineWith({ 'POST /api/v1/runs': boom('connect ECONNREFUSED') });
  await assert.rejects(() => engine.queueRun(['K'], APP, ENV), /ECONNREFUSED/);
});

// ---------------------------------------------------------------------------------------------------------------- waitRun

test('waitRun maps a completed run to per-case results from the fixture', async () => {
  const { engine, calls } = engineWith({
    'POST /api/v1/runs': [queued(PASSED_RUN), queued(FAILED_RUN)],
    [`GET /api/v1/runs/${PASSED_RUN}`]: json(fixture.passed.detail),
    [`GET /api/v1/runs/${PASSED_RUN}/evidence`]: json(fixture.passed.evidence),
    [`GET /api/v1/runs/${FAILED_RUN}`]: json(fixture.failed.detail),
    [`GET /api/v1/runs/${FAILED_RUN}/evidence`]: json(fixture.failed.evidence),
  });

  const passedId = await engine.queueRun([PASSED_KEY], APP, ENV);
  assert.equal(passedId, PASSED_RUN);
  assert.deepEqual(await engine.waitRun(passedId, 10), [{ key: PASSED_KEY, status: 'passed' }]);

  const failedId = await engine.queueRun([FAILED_KEY], APP, ENV);
  assert.equal(failedId, FAILED_RUN);
  assert.deepEqual(await engine.waitRun(failedId, 10), [{ key: FAILED_KEY, status: 'failed' }]);

  const order = calls.filter((c) => c.method === 'GET').map((c) => c.path);
  assert.deepEqual(order, [
    `/api/v1/runs/${PASSED_RUN}`,
    `/api/v1/runs/${PASSED_RUN}/evidence`,
    `/api/v1/runs/${FAILED_RUN}`,
    `/api/v1/runs/${FAILED_RUN}/evidence`,
  ], 'the run is read first, then its per-case evidence');
});

test('waitRun maps a run whose keys it does not know from the fixture evidence', async () => {
  const { engine } = engineWith({
    [`GET /api/v1/runs/${FAILED_RUN}`]: json(fixture.failed.detail),
    [`GET /api/v1/runs/${FAILED_RUN}/evidence`]: json(fixture.failed.evidence),
  });
  assert.deepEqual(await engine.waitRun(FAILED_RUN, 10), [{ key: FAILED_KEY, status: 'failed' }]);
});

test('waitRun treats a timeout as inconclusive, never passed', async () => {
  const { engine, clk, calls } = engineWith({ [D]: detailOf('running'), 'POST /api/v1/runs': queued() });
  const id = await engine.queueRun(['A', 'B'], APP, ENV);
  const results = await engine.waitRun(id, 1);
  assert.deepEqual(results, [{ key: 'A', status: 'inconclusive' }, { key: 'B', status: 'inconclusive' }]);
  assert.ok(clk.sleeps.length >= 9 && clk.sleeps.every((ms) => ms === 6000), 'it polled every 6 seconds (the default)');
  assert.ok(clk.elapsed() >= 60_000 && clk.elapsed() <= 66_000, `it gave up at the deadline, not long after (${clk.elapsed()} ms)`);
  assert.ok(!calls.some((c) => c.path.endsWith('/evidence')), 'an unfinished run is not read for results');
});

test('waitRun with keys it does not know returns nothing at the deadline', async () => {
  const { engine } = engineWith({ [D]: detailOf('queued') });
  assert.deepEqual(await engine.waitRun('run-1', 1), []);
});

test('waitRun takes the keys it is given in preference to the ones remembered from queueRun', async () => {
  const { engine } = engineWith({ 'POST /api/v1/runs': queued(), [D]: detailOf('running') });
  const id = await engine.queueRun(['REMEMBERED'], APP, ENV);
  assert.deepEqual(await engine.waitRun(id, 0.1, ['GIVEN-1', 'GIVEN-2']), [
    { key: 'GIVEN-1', status: 'inconclusive' },
    { key: 'GIVEN-2', status: 'inconclusive' },
  ]);
});

test('a skipped case is not passed', async () => {
  const { engine } = engineWith({ [D]: detailOf('completed'), [E]: evidenceOf([['SKIPPER', 'skipped'], ['DONE', 'passed']]) });
  const results = await engine.waitRun('run-1', 5, ['SKIPPER', 'DONE']);
  assert.deepEqual(results, [{ key: 'SKIPPER', status: 'skipped' }, { key: 'DONE', status: 'passed' }]);
  assert.notEqual(byKey(results)['SKIPPER'], 'passed');
});

test('a requested case with no result is inconclusive, and a result nobody asked for is ignored', async () => {
  const { engine } = engineWith({ [D]: detailOf('completed'), [E]: evidenceOf([['ASKED', 'passed'], ['NOT-ASKED', 'failed']]) });
  assert.deepEqual(await engine.waitRun('run-1', 5, ['ASKED', 'MISSING']), [
    { key: 'ASKED', status: 'passed' },
    { key: 'MISSING', status: 'inconclusive' },
  ]);
});

test('several results for one case combine worst-wins: failed, then inconclusive, then skipped, then passed', async () => {
  const table: Array<[string[], string]> = [
    [['passed'], 'passed'],
    [['passed', 'passed', 'passed'], 'passed'],
    [['passed', 'skipped'], 'skipped'],
    [['skipped', 'passed'], 'skipped'],
    [['passed', 'skipped', 'inconclusive'], 'inconclusive'],
    [['skipped', 'failed', 'passed'], 'failed'],
    [['failed', 'inconclusive'], 'failed'],
    [['inconclusive', 'failed', 'skipped', 'passed'], 'failed'],
    [['passed', 'cancelled'], 'inconclusive'],
    [['failed', 'running'], 'failed'],
  ];
  for (const [statuses, want] of table) {
    const { engine } = engineWith({ [D]: detailOf('completed'), [E]: evidenceOf(statuses.map((s) => ['K', s])) });
    assert.deepEqual(await engine.waitRun('run-1', 5, ['K']), [{ key: 'K', status: want }], statuses.join('+'));
  }
});

test('a status the engine sends that is not passed, failed or skipped is inconclusive', async () => {
  for (const odd of ['error', 'cancelled', 'queued', 'running', 'blocked', 'Passed', 'PASSED', ' passed', '', null, undefined, 7, true, {}]) {
    const { engine } = engineWith({ [D]: detailOf('completed'), [E]: evidenceOf([['K', odd]]) });
    assert.deepEqual(await engine.waitRun('run-1', 5, ['K']), [{ key: 'K', status: 'inconclusive' }], JSON.stringify(odd));
  }
});

test('the answer has one entry per requested key, in the requested order, with no duplicates', async () => {
  const { engine } = engineWith({
    [D]: detailOf('completed'),
    [E]: evidenceOf([['B', 'passed'], ['A', 'failed'], ['C', 'passed']]),
  });
  assert.deepEqual(await engine.waitRun('run-1', 5, ['C', 'A', 'C', 'B', 'A']), [
    { key: 'C', status: 'passed' },
    { key: 'A', status: 'failed' },
    { key: 'B', status: 'passed' },
  ]);
});

test('with no keys known the keys come from the evidence, once each, in the order the engine lists them', async () => {
  const { engine } = engineWith({
    [D]: detailOf('completed'),
    [E]: evidenceOf([['B', 'passed'], ['A', 'passed'], ['B', 'skipped']]),
  });
  assert.deepEqual(await engine.waitRun('run-1', 5), [{ key: 'B', status: 'skipped' }, { key: 'A', status: 'passed' }]);
});

test('a cancelled run maps what it has: finished cases keep their result, the rest are inconclusive', async () => {
  const { engine } = engineWith({
    [D]: detailOf('cancelled'),
    [E]: evidenceOf([['DONE', 'passed'], ['STOPPED', 'cancelled'], ['BROKE', 'failed']]),
  });
  assert.deepEqual(await engine.waitRun('run-1', 5, ['DONE', 'STOPPED', 'NEVER-STARTED', 'BROKE']), [
    { key: 'DONE', status: 'passed' },
    { key: 'STOPPED', status: 'inconclusive' },
    { key: 'NEVER-STARTED', status: 'inconclusive' },
    { key: 'BROKE', status: 'failed' },
  ]);
});

test('queued, running and stalled runs keep the wait going', async () => {
  const { engine, clk, count } = engineWith({
    [D]: [detailOf('queued'), detailOf('running'), detailOf('stalled'), detailOf('stalled'), detailOf('running'), detailOf('completed')],
    [E]: evidenceOf([['K', 'passed']]),
  });
  assert.deepEqual(await engine.waitRun('run-1', 30, ['K']), [{ key: 'K', status: 'passed' }]);
  assert.equal(count(D), 6);
  assert.deepEqual(clk.sleeps, [6000, 6000, 6000, 6000, 6000]);
});

test('the poll interval is the one given', async () => {
  const { engine, clk } = engineWith({ [D]: [detailOf('running'), detailOf('running'), detailOf('completed')], [E]: evidenceOf([['K', 'passed']]) }, { pollMs: 250 });
  await engine.waitRun('run-1', 5, ['K']);
  assert.deepEqual(clk.sleeps, [250, 250]);
});

test('three 404s in a row end the wait with every case inconclusive', async () => {
  const { engine, count, calls } = engineWith({ [D]: text('{"error":"Run not found"}', 404) });
  assert.deepEqual(await engine.waitRun('run-1', 30, ['A', 'B']), [
    { key: 'A', status: 'inconclusive' },
    { key: 'B', status: 'inconclusive' },
  ]);
  assert.equal(count(D), 3);
  assert.ok(!calls.some((c) => c.path.endsWith('/evidence')));
  assert.deepEqual(await engine.waitRun('run-1', 30), [], 'with keys unknown there is nothing to list');
});

test('404s that are not in a row do not end the wait', async () => {
  const notFound = text('{"error":"Run not found"}', 404);
  const { engine, count } = engineWith({
    [D]: [notFound, notFound, detailOf('running'), notFound, notFound, boom(), notFound, notFound, detailOf('completed')],
    [E]: evidenceOf([['K', 'passed']]),
  });
  assert.deepEqual(await engine.waitRun('run-1', 30, ['K']), [{ key: 'K', status: 'passed' }]);
  assert.equal(count(D), 9);
});

test('a network error, a 500 or a broken answer mid-poll counts as the engine being busy: the wait goes on and then succeeds', async () => {
  const { engine, count } = engineWith({
    [D]: [boom('fetch failed'), text('upstream down', 502), text('', 500), text('<html>not json</html>', 200), json({ data: null }), detailOf('running'), boom('socket hang up'), detailOf('completed')],
    [E]: evidenceOf([['K', 'passed']]),
  });
  assert.deepEqual(await engine.waitRun('run-1', 30, ['K']), [{ key: 'K', status: 'passed' }]);
  assert.equal(count(D), 8);
});

test('waitRun never throws: an engine that never answers gives inconclusive at the deadline', async () => {
  const { engine } = engineWith({ [D]: boom('ECONNREFUSED') });
  assert.deepEqual(await engine.waitRun('run-1', 2, ['A']), [{ key: 'A', status: 'inconclusive' }]);
});

test('if the evidence cannot be read at once it is asked again within the same deadline', async () => {
  const { engine, count, clk } = engineWith({
    [D]: detailOf('completed'),
    [E]: [boom(), text('busy', 503), text('{"data":{"cases":"nope"}}', 200), text('garbage', 200), evidenceOf([['K', 'passed']])],
  });
  assert.deepEqual(await engine.waitRun('run-1', 5, ['K']), [{ key: 'K', status: 'passed' }]);
  assert.equal(count(E), 5);
  assert.equal(clk.sleeps.length, 4);
});

test('if the evidence is never readable the answer at the deadline is inconclusive for every case', async () => {
  const { engine, count } = engineWith({ [D]: detailOf('completed'), [E]: text('busy', 503) });
  assert.deepEqual(await engine.waitRun('run-1', 1, ['A', 'B']), [
    { key: 'A', status: 'inconclusive' },
    { key: 'B', status: 'inconclusive' },
  ]);
  assert.ok(count(E) >= 5);
});

test('a run that finishes while the deadline passes is still read, not thrown away', async () => {
  const clk = clock();
  const slow = (make: Make): Make => () => { clk.advance(90_000); return make(); }; // each request takes 90 s, longer than the whole wait
  const { engine } = engineWith({ [D]: slow(detailOf('completed')), [E]: slow(evidenceOf([['K', 'passed']])) }, {}, clk);
  assert.deepEqual(await engine.waitRun('run-1', 1, ['K']), [{ key: 'K', status: 'passed' }]);
  assert.deepEqual(clk.sleeps, [], 'and it did not sleep');
});

test('the last sleep is cut to the time left, so the deadline is passed by at most one request', async () => {
  const clk = clock();
  const slow = (make: Make): Make => () => { clk.advance(1000); return make(); }; // each request takes 1 s
  const { engine } = engineWith({ [D]: slow(detailOf('running')) }, {}, clk);
  assert.deepEqual(await engine.waitRun('run-1', 0.5, ['K']), [{ key: 'K', status: 'inconclusive' }]);
  assert.deepEqual(clk.sleeps, [6000, 6000, 6000, 6000, 1000], 'the fifth sleep is the 1 s that was left');
  assert.equal(clk.elapsed(), 31_000, 'the 30 s deadline plus the one request that was under way');
});

test('waiting to read the evidence is cut to the time left as well', async () => {
  const { engine, clk, count } = engineWith({ [D]: detailOf('completed'), [E]: text('busy', 503) });
  assert.deepEqual(await engine.waitRun('run-1', 0.15, ['K']), [{ key: 'K', status: 'inconclusive' }]);
  assert.deepEqual(clk.sleeps, [6000, 3000], 'the 9 s deadline is met, not passed by a whole poll');
  assert.equal(clk.elapsed(), 9000);
  assert.equal(count(E), 3);
});

test('a request that outlasts the whole deadline ends the wait without any sleep, and no sleep is ever negative', async () => {
  const clk = clock();
  const slow = (make: Make): Make => () => { clk.advance(200_000); return make(); };
  const a = engineWith({ [D]: slow(detailOf('running')) }, {}, clk);
  assert.deepEqual(await a.engine.waitRun('run-1', 1, ['K']), [{ key: 'K', status: 'inconclusive' }]);
  assert.deepEqual(clk.sleeps, []);
  const clk2 = clock();
  const slowFail = (make: Make): Make => () => { clk2.advance(200_000); return make(); };
  const b = engineWith({ [D]: detailOf('completed'), [E]: slowFail(text('busy', 503)) }, {}, clk2);
  assert.deepEqual(await b.engine.waitRun('run-1', 1, ['K']), [{ key: 'K', status: 'inconclusive' }]);
  assert.deepEqual(clk2.sleeps, []);
});

test('a poll interval that is not a positive number falls back to 6000', async () => {
  for (const bad of [0, -1, -6000, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '250' as unknown as number]) {
    const { engine, clk } = engineWith({ [D]: [detailOf('running'), detailOf('completed')], [E]: evidenceOf([['K', 'passed']]) }, { pollMs: bad });
    assert.deepEqual(await engine.waitRun('run-1', 5, ['K']), [{ key: 'K', status: 'passed' }]);
    assert.deepEqual(clk.sleeps, [6000], String(bad));
  }
});

test('an unusable timeout means one look, not a wait for ever', async () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -5, 0]) {
    const { engine, count } = engineWith({ [D]: detailOf('running') });
    assert.deepEqual(await engine.waitRun('run-1', bad, ['K']), [{ key: 'K', status: 'inconclusive' }]);
    assert.equal(count(D), 1, String(bad));
  }
});

test('run ids are encoded into the address', async () => {
  const { engine, calls } = engineWith({});
  await engine.waitRun('run a/b', 0, ['K']);
  assert.equal(calls[0]!.path, '/api/v1/runs/run%20a%2Fb');
});

// ---------------------------------------------------------------------------------------------------------------- request time limit

test('every request carries a time limit signal: 90 seconds unless set', async (t: TestContext) => {
  const timeout = t.mock.method(AbortSignal, 'timeout');
  const { engine, calls } = engineWith({
    'POST /api/v1/runs': queued(),
    [D]: detailOf('completed'),
    [E]: evidenceOf([['K', 'passed']]),
    ['GET /api/v1/test-cases?q=' + 'L'.repeat(95) + '&limit=5']: json({ data: [] }),
    ['PATCH /api/v1/test-cases/' + 'L'.repeat(95) + '/triage']: json({ data: {} }),
    'PATCH /api/v1/test-cases/K/triage': json({ data: {} }),
  });
  await engine.queueRun(['K'], APP, ENV);
  await engine.waitRun('run-1', 5, ['K']);
  await engine.clearTriage('K');
  await engine.clearTriage('L'.repeat(95));
  assert.equal(calls.length, 6, 'one to queue, two to wait, one short-key clear, a search and a patch for the long one');
  for (const c of calls) {
    assert.ok(c.signal instanceof AbortSignal, `${c.method} ${c.path} has a signal`);
    assert.equal(c.signal.aborted, false);
  }
  assert.equal(timeout.mock.calls.length, 6);
  assert.ok(timeout.mock.calls.every((c) => c.arguments[0] === 90_000));
});

test('the request time limit can be set', async (t: TestContext) => {
  const timeout = t.mock.method(AbortSignal, 'timeout');
  const { engine } = engineWith({ 'POST /api/v1/runs': queued() }, { requestTimeoutMs: 1234 });
  await engine.queueRun(['K'], APP, ENV);
  assert.equal(timeout.mock.calls[0]?.arguments[0], 1234);
});

test('a request that hangs past the limit is cut off and counted as the engine being busy', async () => {
  const aborted: string[] = [];
  // A fetch that never answers; only the engine's own time limit can end it.
  const fetchFn = ((_url: string, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => { aborted.push('abort'); reject(init.signal?.reason); });
    })) as unknown as typeof fetch;
  const clk = clock();
  const engine = makeEngine(BASE, fetchFn, { requestTimeoutMs: 15, sleep: clk.sleep, now: clk.now });
  const results = await engine.waitRun('run-1', 0.01, ['K']);
  assert.deepEqual(results, [{ key: 'K', status: 'inconclusive' }]);
  assert.ok(aborted.length >= 1, 'the signal fired');
});

// ---------------------------------------------------------------------------------------------------------------- clearTriage

const TRIAGE_BODY = '{"triageStatus":"None","linkedIssueUrl":""}';

test('clearTriage resets the triage of a short key by key, leaving the assignee alone', async () => {
  const { engine, calls } = engineWith({ 'PATCH /api/v1/test-cases/SB-UC-roles-EXC-1/triage': json({ data: { triage_status: 'None' } }) });
  await engine.clearTriage('SB-UC-roles-EXC-1');
  assert.equal(calls.length, 1, 'no search for a short key');
  const call = calls[0]!;
  assert.equal(call.method, 'PATCH');
  assert.equal(call.headers['content-type'], 'application/json');
  assert.equal(call.headers['x-actor-id'], 'jira-worker');
  assert.equal(call.body, TRIAGE_BODY);
  assert.ok(!('assignee' in JSON.parse(call.body ?? '{}')));
});

test('clearTriage encodes the key into the address', async () => {
  const { engine, calls } = engineWith({ ['PATCH /api/v1/test-cases/' + encodeURIComponent('A B/C?#') + '/triage']: json({}) });
  await engine.clearTriage('A B/C?#');
  assert.equal(calls[0]!.path, '/api/v1/test-cases/A%20B%2FC%3F%23/triage');
});

test('a key of 91 or more characters is found by search and patched by id', async () => {
  assert.ok(FAILED_KEY.length > 90, 'the fixture key is a long one');
  const { engine, calls } = engineWith({
    ['GET /api/v1/test-cases?q=' + encodeURIComponent(FAILED_KEY) + '&limit=5']: json({
      data: [
        { id: 'id-other', key: FAILED_KEY + '-LONGER' },
        { id: 'id/with space', key: FAILED_KEY },
        { id: 'id-late', key: FAILED_KEY },
      ],
    }),
    ['PATCH /api/v1/test-cases/' + encodeURIComponent('id/with space') + '/triage']: json({ data: {} }),
  });
  await engine.clearTriage(FAILED_KEY);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.method, 'GET');
  assert.equal(calls[1]!.method, 'PATCH');
  assert.equal(calls[1]!.headers['x-actor-id'], 'jira-worker');
  assert.equal(calls[1]!.body, TRIAGE_BODY);
});

test('a key of exactly 90 characters is patched by key, and 91 goes through the search', async () => {
  const k90 = 'K'.repeat(90);
  const k91 = 'K'.repeat(91);
  const { engine, calls } = engineWith({
    [`PATCH /api/v1/test-cases/${k90}/triage`]: json({}),
    [`GET /api/v1/test-cases?q=${k91}&limit=5`]: json({ data: [{ id: 'the-id', key: k91 }] }),
    'PATCH /api/v1/test-cases/the-id/triage': json({}),
  });
  await engine.clearTriage(k90);
  assert.deepEqual(calls.map((c) => c.method), ['PATCH']);
  await engine.clearTriage(k91);
  assert.deepEqual(calls.map((c) => c.method), ['PATCH', 'GET', 'PATCH']);
});

test('a long key the search does not find is patched by its own key and the PATCH answers', async () => {
  const key = 'N'.repeat(120);
  const { engine, calls } = engineWith({
    [`GET /api/v1/test-cases?q=${key}&limit=5`]: json({ data: [{ id: 'x', key: 'something else' }] }),
    [`PATCH /api/v1/test-cases/${key}/triage`]: json({}),
  });
  await engine.clearTriage(key);
  assert.equal(calls[1]!.path, `/api/v1/test-cases/${key}/triage`);
  const empty = engineWith({
    [`GET /api/v1/test-cases?q=${key}&limit=5`]: json({}),
    [`PATCH /api/v1/test-cases/${key}/triage`]: json({}),
  });
  await empty.engine.clearTriage(key);
  assert.equal(empty.calls[1]!.path, `/api/v1/test-cases/${key}/triage`);
});

test('a search that fails is an error, not a quiet success', async () => {
  const key = 'F'.repeat(100);
  const { engine, calls } = engineWith({ [`GET /api/v1/test-cases?q=${key}&limit=5`]: text('db down', 500) });
  await assert.rejects(() => engine.clearTriage(key), /500/);
  assert.equal(calls.length, 1, 'nothing was patched');
  const garbled = engineWith({ [`GET /api/v1/test-cases?q=${key}&limit=5`]: text('<html>', 200) });
  await assert.rejects(() => garbled.engine.clearTriage(key));
});

test('clearTriage on a case that no longer exists returns quietly', async () => {
  const { engine } = engineWith({ 'PATCH /api/v1/test-cases/GONE/triage': json({ error: 'Test case not found' }, 404) });
  assert.equal(await engine.clearTriage('GONE'), undefined);
});

test('clearTriage throws on any other refusal, with the status and the first 200 characters of the answer', async () => {
  const answer = `${'y'.repeat(200)}TAIL-NOT-SHOWN`;
  for (const status of [400, 412, 500, 503]) {
    const { engine } = engineWith({ 'PATCH /api/v1/test-cases/K/triage': text(answer, status) });
    await assert.rejects(
      () => engine.clearTriage('K'),
      (err: Error) => {
        assert.ok(err.message.includes(String(status)));
        assert.ok(err.message.includes('y'.repeat(200)));
        assert.ok(!err.message.includes('TAIL-NOT-SHOWN'));
        return true;
      },
    );
  }
});

// ---------------------------------------------------------------------------------------------------------------- homeOf and the local stacks

const TE_CASE = 'TE-CHAOS-REFUSED-CASE-SAVED';
/** The part of the engine's answer for one case that is read here (the real one holds the whole case). */
const caseOf = (key: string, application: unknown, ...environment: [unknown?]): Make =>
  json({ data: { id: 'id-1', key, name: 'n', versions: [], suites: [], application, ...(environment.length ? { environment: environment[0] } : {}) } });
const message = (want: string) => (err: Error): boolean => {
  assert.equal(err.message, want);
  return true;
};

test('homeOf asks the engine for the case and gives the key of its application', async () => {
  const { engine, calls } = engineWith({ [`GET /api/v1/test-cases/${TE_CASE}`]: caseOf(TE_CASE, { id: 'app-2', key: 'gavriq-test-engine', name: 'GAVRIQ Test Engine' }) });
  assert.deepEqual(await engine.homeOf(TE_CASE), { application: 'gavriq-test-engine' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.method, 'GET');
  assert.equal(calls[0]!.body, undefined, 'a read: nothing is sent');
  assert.ok(calls[0]!.signal, 'with the time limit every request has');
  // The key is encoded into the address.
  const odd = engineWith({ ['GET /api/v1/test-cases/' + encodeURIComponent('A B/C?#')]: caseOf('A B/C?#', { key: 'sand-bench' }) });
  assert.deepEqual(await odd.engine.homeOf('A B/C?#'), { application: 'sand-bench' });
  assert.equal(odd.calls[0]!.path, '/api/v1/test-cases/A%20B%2FC%3F%23');
});

test('homeOf: a case the engine does not know is an error that names the case', async () => {
  const { engine } = engineWith({ 'GET /api/v1/test-cases/NO-SUCH-CASE': json({ error: 'Test case not found' }, 404) });
  await assert.rejects(() => engine.homeOf('NO-SUCH-CASE'), message('the engine does not know the case NO-SUCH-CASE, so the application it belongs to is not known'));
});

test('homeOf: an answer that names no application is an error that names the case', async () => {
  const replies = [caseOf('K', null), caseOf('K', {}), caseOf('K', { key: '' }), caseOf('K', { key: '  ' }), caseOf('K', { key: 7 }), caseOf('K', 'sand-bench'), json({ data: null }), json({}), json(null), text('not json')];
  for (const reply of replies) {
    const { engine } = engineWith({ 'GET /api/v1/test-cases/K': reply });
    await assert.rejects(() => engine.homeOf('K'), message("the engine's answer for the case K names no application"));
  }
});

test('homeOf: an engine that fails or does not answer is an error that names the case and what happened', async () => {
  const answer = `${'x'.repeat(200)}TAIL-NOT-SHOWN`;
  const failing = engineWith({ 'GET /api/v1/test-cases/K': text(answer, 500) });
  await assert.rejects(() => failing.engine.homeOf('K'), message(`the application of the case K could not be read from the engine: HTTP 500 ${'x'.repeat(200)}`));
  const silent = engineWith({ 'GET /api/v1/test-cases/K': boom('connect ECONNREFUSED') });
  await assert.rejects(() => silent.engine.homeOf('K'), message('the application of the case K could not be read from the engine: connect ECONNREFUSED'));
});

test('homeOf: an answer whose body cannot be read is "could not be read", not an answer without an application', async () => {
  // The connection is cut, or the read runs into its time limit, after the status line has arrived.
  const cut = (status: number): Make => () =>
    new Response(new ReadableStream({ start: (c) => c.error(new Error('terminated')) }), { status });
  const ok = engineWith({ 'GET /api/v1/test-cases/K': cut(200) });
  await assert.rejects(() => ok.engine.homeOf('K'), message('the application of the case K could not be read from the engine: HTTP 200, and the body of the answer could not be read'));
  // An answer that was read and is empty is still an answer without an application.
  const empty = engineWith({ 'GET /api/v1/test-cases/K': text('') });
  await assert.rejects(() => empty.engine.homeOf('K'), message("the engine's answer for the case K names no application"));
  // The status says enough for a case the engine does not know, whatever became of the body.
  const gone = engineWith({ 'GET /api/v1/test-cases/K': cut(404) });
  await assert.rejects(() => gone.engine.homeOf('K'), message('the engine does not know the case K, so the application it belongs to is not known'));
  const failing = engineWith({ 'GET /api/v1/test-cases/K': cut(500) });
  await assert.rejects(() => failing.engine.homeOf('K'), message('the application of the case K could not be read from the engine: HTTP 500 '));
  // The other requests do with such a body what they did: the status is reported, with no text after it.
  const refused = engineWith({ 'POST /api/v1/runs': cut(500) });
  await assert.rejects(() => refused.engine.queueRun(['A'], APP, ENV), message('the engine did not queue the run: HTTP 500 '));
});

test('homeOf: a key too long for the address is found by search and asked for by id', async () => {
  const search = 'GET /api/v1/test-cases?q=' + encodeURIComponent(FAILED_KEY) + '&limit=5';
  const { engine, calls } = engineWith({
    [search]: json({ data: [{ id: 'id-other', key: FAILED_KEY + '-LONGER' }, { id: 'id/with space', key: FAILED_KEY }] }),
    ['GET /api/v1/test-cases/' + encodeURIComponent('id/with space')]: caseOf(FAILED_KEY, { key: 'sand-bench' }),
  });
  assert.deepEqual(await engine.homeOf(FAILED_KEY), { application: 'sand-bench' });
  assert.deepEqual(calls.map((c) => c.path), ['/api/v1/test-cases?q=' + encodeURIComponent(FAILED_KEY) + '&limit=5', '/api/v1/test-cases/id%2Fwith%20space']);
  // Not in the search: the engine does not know it, and the long key itself never goes into the address.
  const none = engineWith({ [search]: json({ data: [{ id: 'id-other', key: FAILED_KEY + '-LONGER' }] }) });
  await assert.rejects(() => none.engine.homeOf(FAILED_KEY), message(`the engine does not know the case ${FAILED_KEY}, so the application it belongs to is not known`));
  assert.equal(none.calls.length, 1);
  // A search that fails is an error of its own, not "unknown".
  const broken = engineWith({ [search]: text('boom', 503) });
  await assert.rejects(
    () => broken.engine.homeOf(FAILED_KEY),
    message(`the application of the case ${FAILED_KEY} could not be read from the engine: could not look up ${FAILED_KEY.slice(0, 60)}...: HTTP 503 boom`),
  );
  const silentSearch = engineWith({ [search]: boom('connect ECONNREFUSED') });
  await assert.rejects(
    () => silentSearch.engine.homeOf(FAILED_KEY),
    message(`the application of the case ${FAILED_KEY} could not be read from the engine: connect ECONNREFUSED`),
  );
  // 90 characters go into the address, 91 through the search.
  const k90 = 'K'.repeat(90);
  const k91 = 'K'.repeat(91);
  const edge = engineWith({
    [`GET /api/v1/test-cases/${k90}`]: caseOf(k90, { key: 'sand-bench' }),
    [`GET /api/v1/test-cases?q=${k91}&limit=5`]: json({ data: [{ id: 'the-id', key: k91 }] }),
    'GET /api/v1/test-cases/the-id': caseOf(k91, { key: 'gavriq-test-engine' }),
  });
  assert.deepEqual(await edge.engine.homeOf(k90), { application: 'sand-bench' });
  assert.equal(edge.calls.length, 1);
  assert.deepEqual(await edge.engine.homeOf(k91), { application: 'gavriq-test-engine' });
  assert.equal(edge.calls.length, 3);
});

test('the stacks the worker may use: Sand Bench cases on sand-bench-local only; the test engine\'s own on engine-local, or on engine-staging when they name it', () => {
  // One row for each place; the first row of an application is its default.
  assert.deepEqual(LOCAL_STACKS, [
    { application: 'sand-bench', environment: 'sand-bench-local', name: 'the local Sand Bench' },
    { application: 'gavriq-test-engine', environment: 'engine-local', name: 'the local Test Engine' },
    { application: 'gavriq-test-engine', environment: 'engine-staging', name: 'the staging copy of the Test Engine', deploy: 'node deploy/engine-staging/deploy.mjs deploy' },
  ]);
  assert.equal(localStackOf('sand-bench')?.environment, 'sand-bench-local');
  assert.equal(localStackOf('gavriq-test-engine')?.environment, 'engine-local', 'the default is the first row, not the staging copy');
  for (const other of ['', 'payments-hub', 'Sand-Bench', 'sand-bench ', 'engine', 'constructor', 'toString', '__proto__']) assert.equal(localStackOf(other), undefined, other);
  // A pair is found only as the table has it.
  assert.equal(stackOf('sand-bench', 'sand-bench-local')?.name, 'the local Sand Bench');
  assert.equal(stackOf('gavriq-test-engine', 'engine-local')?.name, 'the local Test Engine');
  assert.equal(stackOf('gavriq-test-engine', 'engine-staging')?.name, 'the staging copy of the Test Engine');
  const never: Array<[string, string]> = [
    ['sand-bench', 'sand-bench-render'],
    ['sand-bench', 'sand-bench-staging'],
    ['sand-bench', 'engine-staging'],
    ['sand-bench', 'engine-local'],
    ['gavriq-test-engine', 'sand-bench-local'],
    ['gavriq-test-engine', 'sand-bench-render'],
    ['gavriq-test-engine', 'Engine-Staging'],
    ['gavriq-test-engine', 'engine-staging '],
    ['gavriq-test-engine', ''],
    ['payments-hub', 'engine-staging'],
    ['constructor', 'constructor'],
  ];
  for (const [app, env] of never) assert.equal(stackOf(app, env), undefined, `${app} / ${env}`);
  // The hosted Sand Bench is in no row: the worker cannot choose it, whatever a case names.
  assert.equal(LOCAL_STACKS.some((s) => s.environment === 'sand-bench-render'), false);
});

test('homeOf gives the environment the case names for itself with its application, from the same one request', async () => {
  const { engine, calls } = engineWith({ [`GET /api/v1/test-cases/${TE_CASE}`]: caseOf(TE_CASE, { id: 'app-2', key: 'gavriq-test-engine', name: 'GAVRIQ Test Engine' }, 'engine-staging') });
  assert.deepEqual(await engine.homeOf(TE_CASE), { application: 'gavriq-test-engine', environment: 'engine-staging' });
  assert.equal(calls.length, 1, 'no second request for the environment');
  // Spaces around the name are not part of it.
  const spaced = engineWith({ 'GET /api/v1/test-cases/K': caseOf('K', { key: 'sand-bench' }, '  sand-bench-staging\n') });
  assert.deepEqual(await spaced.engine.homeOf('K'), { application: 'sand-bench', environment: 'sand-bench-staging' });
  // A long key: the search, then the case by its id, and the environment comes from that second answer.
  const search = 'GET /api/v1/test-cases?q=' + encodeURIComponent(FAILED_KEY) + '&limit=5';
  const long = engineWith({
    [search]: json({ data: [{ id: 'the-id', key: FAILED_KEY, environment: 'not-read-from-the-search' }] }),
    'GET /api/v1/test-cases/the-id': caseOf(FAILED_KEY, { key: 'gavriq-test-engine' }, 'engine-staging'),
  });
  assert.deepEqual(await long.engine.homeOf(FAILED_KEY), { application: 'gavriq-test-engine', environment: 'engine-staging' });
  assert.equal(long.calls.length, 2);
});

test('homeOf: an environment that is absent, null, empty or not a text means the case names none', async () => {
  const none: Array<[string, Make]> = [
    ['absent', caseOf('K', { key: 'gavriq-test-engine' })],
    ['null', caseOf('K', { key: 'gavriq-test-engine' }, null)],
    ['empty', caseOf('K', { key: 'gavriq-test-engine' }, '')],
    ['blank', caseOf('K', { key: 'gavriq-test-engine' }, '   ')],
    ['a number', caseOf('K', { key: 'gavriq-test-engine' }, 7)],
    ['true', caseOf('K', { key: 'gavriq-test-engine' }, true)],
    ['an object', caseOf('K', { key: 'gavriq-test-engine' }, { key: 'engine-staging' })],
    ['a list', caseOf('K', { key: 'gavriq-test-engine' }, ['engine-staging'])],
  ];
  for (const [what, reply] of none) {
    const { engine } = engineWith({ 'GET /api/v1/test-cases/K': reply });
    assert.deepEqual(await engine.homeOf('K'), { application: 'gavriq-test-engine' }, what);
  }
  // The environment does not stand in for an application that is missing.
  const { engine } = engineWith({ 'GET /api/v1/test-cases/K': caseOf('K', null, 'engine-staging') });
  await assert.rejects(() => engine.homeOf('K'), message("the engine's answer for the case K names no application"));
});

// ---------------------------------------------------------------------------------------------------------------- environments

const ENVIRONMENTS = 'GET /api/v1/environments';
/** One row of the engine's list as it is read here (the real one holds the whole environment, its settings included). */
const envRow = (key: unknown, status: unknown, base_url?: unknown): Record<string, unknown> => ({
  id: 'env-id',
  key,
  name: 'n',
  env_type: 'staging',
  status,
  ...(base_url === undefined ? {} : { base_url }),
  config: { vars: { engine: 'http://127.0.0.1:18797' }, secret_env: { TOKEN: 'NOT-FOR-THE-WORKER' } },
});

test('environments reads the key, the status and the address of every environment the engine lists, in one request', async () => {
  const { engine, calls } = engineWith({
    [ENVIRONMENTS]: json({
      data: [
        envRow('gate-trial', 'retired', null),
        envRow('sand-bench-render', 'active', 'https://sand-bench.example/'),
        envRow('engine-local', 'active', 'http://127.0.0.1:8797'),
        envRow('engine-staging', 'active', 'http://127.0.0.1:18797///'),
      ],
    }),
  });
  assert.deepEqual(await engine.environments(), [
    { key: 'gate-trial', status: 'retired' },
    { key: 'sand-bench-render', status: 'active', baseUrl: 'https://sand-bench.example' },
    { key: 'engine-local', status: 'active', baseUrl: 'http://127.0.0.1:8797' },
    { key: 'engine-staging', status: 'active', baseUrl: 'http://127.0.0.1:18797' },
  ]);
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), [ENVIRONMENTS]);
  assert.equal(calls[0]!.body, undefined, 'a read: nothing is sent');
  assert.ok(calls[0]!.signal, 'with the time limit every request has');
});

test('environments: a row without a key is left out, a status that is no text is empty, and only an http or https address is kept', async () => {
  const { engine } = engineWith({
    [ENVIRONMENTS]: json({
      data: [
        null,
        'engine-staging',
        envRow('', 'active', 'http://a.test'),
        envRow(7, 'active', 'http://a.test'),
        envRow('no-status', undefined, 'http://a.test'),
        envRow('odd-status', 5, 'http://a.test'),
        envRow('no-address', 'active'),
        envRow('empty-address', 'active', '  '),
        envRow('number-address', 'active', 18797),
        envRow('not-an-address', 'active', 'staging'),
        envRow('file-address', 'active', 'file:///c:/windows'),
        // An address that carries a login, a query or a fragment is not kept: it would be saved and logged as it is.
        envRow('login-address', 'active', 'http://user:NOT-FOR-THE-WORKER@a.test'),
        envRow('user-address', 'active', 'http://user@a.test'),
        envRow('password-address', 'active', 'http://:NOT-FOR-THE-WORKER@a.test'),
        envRow('query-address', 'active', 'http://a.test/?token=NOT-FOR-THE-WORKER'),
        envRow('fragment-address', 'active', 'http://a.test/#NOT-FOR-THE-WORKER'),
        envRow('spaced', 'active', '  https://b.test/base/  '),
      ],
    }),
  });
  assert.deepEqual(await engine.environments(), [
    { key: 'no-status', status: '', baseUrl: 'http://a.test' },
    { key: 'odd-status', status: '', baseUrl: 'http://a.test' },
    { key: 'no-address', status: 'active' },
    { key: 'empty-address', status: 'active' },
    { key: 'number-address', status: 'active' },
    { key: 'not-an-address', status: 'active' },
    { key: 'file-address', status: 'active' },
    { key: 'login-address', status: 'active' },
    { key: 'user-address', status: 'active' },
    { key: 'password-address', status: 'active' },
    { key: 'query-address', status: 'active' },
    { key: 'fragment-address', status: 'active' },
    { key: 'spaced', status: 'active', baseUrl: 'https://b.test/base' },
  ]);
  const empty = engineWith({ [ENVIRONMENTS]: json({ data: [] }) });
  assert.deepEqual(await empty.engine.environments(), [], 'an empty list is a list');
});

test('environments: a list that cannot be read is an error that says so, and never quotes an answer that may hold settings', async () => {
  const answer = `${'x'.repeat(200)}TAIL-NOT-SHOWN`;
  const failing = engineWith({ [ENVIRONMENTS]: text(answer, 500) });
  await assert.rejects(() => failing.engine.environments(), message(`the engine's list of environments could not be read: HTTP 500 ${'x'.repeat(200)}`));
  const silent = engineWith({ [ENVIRONMENTS]: boom('connect ECONNREFUSED') });
  await assert.rejects(() => silent.engine.environments(), message("the engine's list of environments could not be read: connect ECONNREFUSED"));
  const cut = engineWith({ [ENVIRONMENTS]: () => new Response(new ReadableStream({ start: (c) => c.error(new Error('terminated')) }), { status: 200 }) });
  await assert.rejects(() => cut.engine.environments(), message("the engine's list of environments could not be read: HTTP 200, and the body of the answer could not be read"));
  // An answer that was read and holds no list: it is said, and nothing of the answer is repeated.
  for (const reply of [json({ data: { secret_env: { TOKEN: 'NOT-FOR-THE-WORKER' } } }), json({ data: null }), json({}), json(null), text('NOT-FOR-THE-WORKER'), text('')]) {
    const odd = engineWith({ [ENVIRONMENTS]: reply });
    await assert.rejects(() => odd.engine.environments(), message("the engine's list of environments could not be read: HTTP 200, and the answer holds no list of environments"));
  }
});

test('environments also reads where the engine has a stack it looks after itself (config.deployment.state), as a text and nothing else of the settings', async () => {
  /** An entry as `deploy/engine-staging/deploy.mjs register` writes it, with the given `config.deployment`. */
  const managed = (key: string, deployment: unknown): Record<string, unknown> => ({
    ...envRow(key, 'active', 'http://a.test'),
    config: {
      vars: { engine: 'http://127.0.0.1:18797' },
      secret_env: { TOKEN: 'NOT-FOR-THE-WORKER' },
      infra: { driver: 'compose', script: 'deploy/engine-staging/deploy.mjs', state: 'NOT-THE-STATE' },
      state: 'NOT-THE-STATE',
      deployment,
    },
  });
  const { engine, calls } = engineWith({
    [ENVIRONMENTS]: json({
      data: [
        managed('is-up', { state: 'up', ref: 'main', commit: 'NOT-FOR-THE-WORKER', compose_project: 'gavriq-test-engine-staging' }),
        managed('is-down', { state: 'down', torn_down_at: '2026-12-24T10:00:00Z' }),
        managed('going-down', { state: '  tearing_down  ' }),
        managed('coming-up', { state: 'deploying' }),
        // No state, or one that is not a text with something in it: the entry says nothing about where the stack is.
        managed('no-state', { ref: 'main' }),
        managed('blank-state', { state: '  ' }),
        managed('number-state', { state: 1 }),
        managed('null-state', { state: null }),
        managed('no-deployment', undefined),
        managed('null-deployment', null),
        managed('text-deployment', 'down'),
        { ...envRow('null-config', 'active', 'http://a.test'), config: null },
        { ...envRow('text-config', 'active', 'http://a.test'), config: 'down' },
        { key: 'no-config', status: 'active', base_url: 'http://a.test' },
      ],
    }),
  });
  const listed = await engine.environments();
  const at = { status: 'active', baseUrl: 'http://a.test' };
  assert.deepEqual(listed, [
    { key: 'is-up', ...at, state: 'up' },
    { key: 'is-down', ...at, state: 'down' },
    { key: 'going-down', ...at, state: 'tearing_down' },
    { key: 'coming-up', ...at, state: 'deploying' },
    { key: 'no-state', ...at },
    { key: 'blank-state', ...at },
    { key: 'number-state', ...at },
    { key: 'null-state', ...at },
    { key: 'no-deployment', ...at },
    { key: 'null-deployment', ...at },
    { key: 'text-deployment', ...at },
    { key: 'null-config', ...at },
    { key: 'text-config', ...at },
    { key: 'no-config', ...at },
  ]);
  assert.ok(!JSON.stringify(listed).includes('NOT-'), 'nothing else of an entry\'s settings is taken');
  assert.equal(calls.length, 1, 'from the same one request');
});

// ---------------------------------------------------------------------------------------------------------------- known defects: the live script

// scripts/link-known-defects.mjs changes all the time: people link cases to issues by hand, and every release by this worker
// removes an issue from it. So nothing in this part may name an issue, a case key, a count or a comment of the LIVE file. These
// checks hold for ANY content of it and fail only when the file's FORMAT drifts away from what known-defects.ts can read.
// Everything that does depend on content (which issue lists which cases, how many lines a removal takes) is pinned in the
// snapshot part further down, on a frozen copy.

const live = fs.readFileSync(new URL('../scripts/link-known-defects.mjs', import.meta.url), 'utf8');
const linesOf = (t: string): string[] => t.split('\n'); // keeps any carriage return on its line
const listLines = (t: string): string[] => linesOf(t).filter((l) => /^\s*'KAN-\d+[a-z]?':/.test(l));
const baseOf = (listName: string): string => listName.replace(/[a-z]$/, ''); // 'KAN-1833b' is a second list of KAN-1833
const OBJECT_MARK = 'KNOWN_DEFECTS = {';
const headOf = (t: string): string => t.slice(0, t.indexOf(OBJECT_MARK));
const tailOf = (t: string): string => t.slice(t.indexOf('\n};', t.indexOf(OBJECT_MARK)));

/** The object literal of a script text, evaluated as data: an independent reading to compare the scanner with. */
function objectOf(text: string): Record<string, string[]> {
  const open = text.indexOf('{', text.indexOf(OBJECT_MARK));
  const end = text.indexOf('\n};', open);
  assert.ok(open > 0 && end > open, 'the KNOWN_DEFECTS object literal is where the tests expect it');
  return new Function(`return (${text.slice(open, end + 2)})`)() as Record<string, string[]>;
}

/** Issues one of whose list names is written more than once: the evaluated object keeps only the last such list. */
function listedTwice(text: string): Set<string> {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const line of listLines(text)) {
    const name = /'(KAN-\d+[a-z]?)'/.exec(line)?.[1] ?? '';
    if (seen.has(name)) twice.add(baseOf(name));
    seen.add(name);
  }
  return twice;
}

/** Every issue the text lists, read from its evaluated object. */
const issuesIn = (text: string): string[] => [...new Set(Object.keys(objectOf(text)).map(baseOf))];

/** casesWaitingOn against the evaluated object, issue by issue; returns the issues found. */
function checkAgainstObject(text: string): string[] {
  const groups = new Map<string, string[]>();
  for (const [name, keys] of Object.entries(objectOf(text))) groups.set(baseOf(name), [...(groups.get(baseOf(name)) ?? []), ...keys]);
  const doubled = listedTwice(text);
  for (const [issue, keys] of groups) {
    const found = casesWaitingOn(text, issue);
    if (doubled.has(issue)) {
      for (const key of keys) assert.ok(found.includes(key), `${issue}: ${key}`); // the object kept only the last of its lists
    } else {
      assert.deepEqual(found, keys, issue);
    }
  }
  return [...groups.keys()];
}

/** Removing each listed issue changes only lines, leaves everything outside the object alone and a valid object behind. */
function checkEveryRemoval(text: string): number {
  const original = objectOf(text);
  const issues = issuesIn(text);
  for (const issue of issues) {
    const out = removeIssue(text, issue);
    assert.notEqual(out, text, `${issue} is listed, so a removal takes something out`);
    assert.deepEqual(Object.entries(objectOf(out)), Object.entries(original).filter(([name]) => baseOf(name) !== issue), `${issue}: the object that is left`);
    assert.equal(headOf(out), headOf(text), `${issue}: everything above the object is untouched`);
    assert.equal(tailOf(out), tailOf(text), `${issue}: everything below the object is untouched`);
    assert.deepEqual(casesWaitingOn(out, issue), [], `${issue}: nothing is left of it`);
    let at = 0;
    const kept = linesOf(out);
    for (const line of linesOf(text)) if (at < kept.length && line === kept[at]) at++;
    assert.equal(at, kept.length, `${issue}: what is left is the original lines, in order, minus removed ones`);
  }
  return issues.length;
}

/** Removal gives the same lines for LF and for CRLF text, and never mixes the two. */
function checkLineEndings(text: string): void {
  const lf = text.replace(/\r\n/g, '\n');
  const crlf = lf.replace(/\n/g, '\r\n');
  for (const issue of issuesIn(lf)) {
    const fromLf = removeIssue(lf, issue);
    const fromCrlf = removeIssue(crlf, issue);
    assert.notEqual(fromLf, lf, issue);
    assert.equal(fromCrlf.replace(/\r\n/g, '\n'), fromLf, issue);
    assert.ok(!/(^|[^\r])\n/.test(fromCrlf), `${issue}: no bare line feed in the CRLF result`);
    assert.ok(!fromLf.includes('\r'), `${issue}: no carriage return in the LF result`);
  }
}

// ---------------------------------------------------------------------------------------------------------------- known defects: the snapshot

// tests/fixtures/link-known-defects.snapshot.mjs.txt is a frozen copy of scripts/link-known-defects.mjs (the stored text, LF
// line endings; a .txt so nothing runs or lints it). Facts about particular issues are pinned on it and not on the live script,
// because the live one loses an issue every time the worker releases one: a test that named KAN-1833 would then fail the
// worker's own pull request. Refresh the snapshot only to cover a new shape of the file. The generic checks right below run on
// the live script as well as on the snapshot: they are what catches the live script drifting away from the format.
const snapshot = fs.readFileSync(new URL('./fixtures/link-known-defects.snapshot.mjs.txt', import.meta.url), 'utf8');

for (const [label, text, atLeast] of [['the live script', live, 0], ['the snapshot', snapshot, 21]] as const) {
  test(`${label}: casesWaitingOn agrees with the evaluated object on every issue it lists`, () => {
    const issues = checkAgainstObject(text);
    assert.ok(issues.length >= atLeast, `${issues.length} issues`);
  });

  test(`${label}: removing any issue leaves valid JavaScript whose object is the original minus that issue`, () => {
    assert.ok(checkEveryRemoval(text) >= atLeast);
  });

  test(`${label} loses the same lines whether it uses LF or CRLF line endings`, () => {
    checkLineEndings(text);
  });
}

test('casesWaitingOn finds single-line and multi-line lists and the b variant', () => {
  assert.deepEqual(casesWaitingOn(snapshot, 'KAN-1810'), ['SB-UC-roleCreate-EXC-1', 'SB-UC-roles-EXC-2'], 'a one-line list with a trailing comment');
  assert.deepEqual(casesWaitingOn(snapshot, 'KAN-1815'), ['SB-VS-CORS-NOT-REFLECTED']);
  const kan1833 = casesWaitingOn(snapshot, 'KAN-1833');
  assert.equal(kan1833.length, 10, 'five in KAN-1833 and five in KAN-1833b');
  assert.ok(kan1833[0]!.startsWith('BUC-BUC11-'), 'the multi-line list comes first, in file order');
  assert.ok(kan1833[4]!.startsWith('BUC-BUC15-'));
  assert.ok(kan1833[5]!.startsWith('SIT-115_BUSINESS-USE-CASE-BUC16-CORE-BANKING'), 'then the b list');
  assert.ok(kan1833[9]!.startsWith('SIT-119_'));
  assert.deepEqual(casesWaitingOn(snapshot, 'KAN-1833b'), [], 'the b list is reached through its issue, not by its own name');
});

test('casesWaitingOn does not mistake one issue number for another that starts with it', () => {
  assert.deepEqual(casesWaitingOn(snapshot, 'KAN-18'), []);
  assert.deepEqual(casesWaitingOn(snapshot, 'KAN-183'), []);
  assert.deepEqual(casesWaitingOn(snapshot, 'KAN-9999'), []);
  assert.deepEqual(casesWaitingOn(snapshot, 'OTHER-1833'), []);
});

test('casesWaitingOn reads every block of an issue the snapshot lists twice', () => {
  assert.deepEqual(listedTwice(snapshot), new Set(['KAN-1834']), 'the snapshot lists KAN-1834 in two places');
  const kan1834 = casesWaitingOn(snapshot, 'KAN-1834');
  assert.equal(kan1834.length, 15, '12 in the first block, 3 in the second');
  assert.ok(kan1834[0]!.startsWith('SIT-101_BUSINESS_USE_CASE_CARD_PAYMENTS'));
  assert.ok(kan1834[11]!.startsWith('SIT-72_SELENIUM_BUSINESS_E2E-E2E-J4'));
  assert.ok(kan1834[12]!.startsWith('SIT-74B_SELENIUM_SAVED_DEFINITIONS-SD1'));
});

test('removeIssue removes KAN-1833 and KAN-1833b and their comments and leaves other issues untouched', () => {
  const out = removeIssue(snapshot, 'KAN-1833');
  const before = linesOf(snapshot);
  const after = linesOf(out);

  const object = (t: string): string => t.slice(0, t.indexOf('let failed = 0;')); // the script's own code below mentions KAN-1833b in a comment
  assert.ok(!object(out).includes("'KAN-1833'") && !object(out).includes("'KAN-1833b'"), 'both blocks are gone');
  assert.ok(!out.includes('upstream SIT files drive the removed #screen-action form'), 'the comment above KAN-1833 is gone');
  assert.ok(!out.includes('more SIT files still fill the removed #screen-action form'), 'the comment above KAN-1833b is gone');
  assert.ok(!out.includes('BUC-BUC11-') && !out.includes('SIT-119_BUSINESS-USE-CASE-BUC20-MSSP'), 'their keys are gone');

  assert.deepEqual(listLines(out), listLines(snapshot).filter((l) => !/'KAN-1833b?':/.test(l)), 'every other issue line is still there, unchanged');

  const first = before.findIndex((l) => l.includes('upstream SIT files drive the removed #screen-action form'));
  const next = before.findIndex((l) => l.includes('Message Designer: Publish never enables'));
  assert.ok(first > 0 && next > first);
  assert.equal(next - first, 16, 'two comments and two blocks of seven lines');
  assert.deepEqual(after, [...before.slice(0, first), ...before.slice(next)], 'the text differs from the original only by those lines');

  const mark = 'let failed = 0;';
  assert.equal(out.slice(out.indexOf(mark)), snapshot.slice(snapshot.indexOf(mark)), 'the code below the object is identical');
  const head = 'export const KNOWN_DEFECTS';
  assert.equal(out.slice(0, out.indexOf(head)), snapshot.slice(0, snapshot.indexOf(head)), 'so is everything above it');
  assert.equal(snapshot.includes('\r\n'), out.includes('\r\n'), 'the line ending style is kept');
  assert.deepEqual(casesWaitingOn(out, 'KAN-1833'), []);
  assert.equal(removeIssue(out, 'KAN-1833'), out, 'a second removal changes nothing');
});

test('after removing KAN-1833 the snapshot still evaluates, to its object minus the KAN-1833 and KAN-1833b lists', () => {
  const original = objectOf(snapshot);
  assert.ok('KAN-1833' in original && 'KAN-1833b' in original);
  const expected = Object.entries(original).filter(([name]) => name !== 'KAN-1833' && name !== 'KAN-1833b');
  assert.equal(expected.length, Object.keys(original).length - 2);
  assert.deepEqual(Object.entries(objectOf(removeIssue(snapshot, 'KAN-1833'))), expected);
});

test('removeIssue removes both blocks of an issue the snapshot lists twice, and only the comment that sits directly above a block', () => {
  const out = removeIssue(snapshot, 'KAN-1834');
  assert.ok(!out.includes("'KAN-1834'"));
  assert.ok(!out.includes('Message Designer: Publish never enables'), 'the comment above the first block goes');
  assert.ok(out.includes('upstream SIT files drive the removed #screen-action form'), 'the one above KAN-1833 stays');
  assert.ok(out.includes('Rule Bench Existing rules steps search the row text'), 'the one above KAN-1835 stays');
  assert.deepEqual(listLines(out), listLines(snapshot).filter((l) => !/'KAN-1834':/.test(l)));
  assert.equal(linesOf(snapshot).length - linesOf(out).length, 15 + 5, 'the comment and the 14 lines of the first block, then the 5 lines of the second block');
});

test('removeIssue on an issue that is not in the snapshot returns the text unchanged', () => {
  assert.equal(removeIssue(snapshot, 'KAN-9999'), snapshot);
  assert.equal(removeIssue(snapshot, 'KAN-18'), snapshot);
  assert.equal(removeIssue(snapshot, 'KAN-1833b'), snapshot, 'the b name is not an issue key');
});

test('known-defects.ts imports nothing, so the script and its network loop can never run from it', () => {
  const source = fs.readFileSync(new URL('../apps/jira-worker/src/known-defects.ts', import.meta.url), 'utf8');
  assert.ok(!/^\s*import[\s{*(]/m.test(source), 'no import statement');
  assert.ok(!/\bimport\s*\(/.test(source), 'no dynamic import');
  assert.ok(!/\brequire\s*\(/.test(source), 'no require');
});

// ---------------------------------------------------------------------------------------------------------------- known defects: small texts

test('a ] inside a comment or inside a string does not end a list', () => {
  const src = [
    'const D = {',
    "  'KAN-5': [ // opens ] with a bracket in its comment",
    "    'A', // a ] in a comment",
    "    'B]C', // [ and another ]",
    '    "D[E]F",',
    "    'it\\'s ] fine',",
    '    // ] on a line of its own',
    "    'G',",
    '  ], // closes',
    "  'KAN-6': ['H'],",
    '};',
    '',
  ].join('\n');
  assert.deepEqual(casesWaitingOn(src, 'KAN-5'), ['A', 'B]C', 'D[E]F', "it's ] fine", 'G']);
  assert.deepEqual(casesWaitingOn(src, 'KAN-6'), ['H']);
  assert.equal(removeIssue(src, 'KAN-5'), ['const D = {', "  'KAN-6': ['H'],", '};', ''].join('\n'));
});

test('a // inside a string is part of the string, not a comment', () => {
  const src = "const D = {\n  'KAN-5': ['http://x/y', 'B'], // c\n  'KAN-6': ['C'],\n};\n";
  assert.deepEqual(casesWaitingOn(src, 'KAN-5'), ['http://x/y', 'B']);
  assert.equal(removeIssue(src, 'KAN-5'), "const D = {\n  'KAN-6': ['C'],\n};\n");
});

test('a one-line block with a trailing comment is removed whole, and its direct comment lines with it', () => {
  const src = [
    '{',
    "  // keep: a blank line separates this from the block",
    '',
    '  // why KAN-9 is red',
    '  // second line of why',
    "  'KAN-9': ['X', 'Y'], // answers 500, documented 409",
    "  'KAN-10': ['Z'],",
    '}',
  ].join('\n');
  assert.deepEqual(casesWaitingOn(src, 'KAN-9'), ['X', 'Y']);
  assert.equal(removeIssue(src, 'KAN-9'), ['{', '  // keep: a blank line separates this from the block', '', "  'KAN-10': ['Z'],", '}'].join('\n'));
});

test('comment lines stop being taken at the first line that is not a comment', () => {
  const src = ["{", "  'KAN-1': ['A'], // keep", '  // keep: belongs to the line above, not to KAN-2', '  // nor this', "  'KAN-2': ['B'],", '}'].join('\n');
  assert.equal(removeIssue(src, 'KAN-2'), ['{', "  'KAN-1': ['A'], // keep", '}'].join('\n'), 'the comments directly above go, the entry above them stays');
  const withCode = ["{", "  'KAN-1': ['A'],", "  'x': 1, // not a comment-only line", "  'KAN-2': ['B'],", '}'].join('\n');
  assert.equal(removeIssue(withCode, 'KAN-2'), ["{", "  'KAN-1': ['A'],", "  'x': 1, // not a comment-only line", '}'].join('\n'));
});

test('CRLF text keeps its CRLF line endings', () => {
  const src = ['const D = {', "  // note", "  'KAN-5': [", "    'A',", "    'B',", '  ], // c', "  'KAN-6': ['C'],", '};', ''].join('\r\n');
  assert.deepEqual(casesWaitingOn(src, 'KAN-5'), ['A', 'B']);
  const out = removeIssue(src, 'KAN-5');
  assert.equal(out, ['const D = {', "  'KAN-6': ['C'],", '};', ''].join('\r\n'));
  assert.ok(!/(^|[^\r])\n/.test(out), 'no bare line feed appeared');
  assert.equal(removeIssue(src, 'KAN-6'), ['const D = {', "  // note", "  'KAN-5': [", "    'A',", "    'B',", '  ], // c', '};', ''].join('\r\n'));
});

test('KAN-18 is not KAN-1833: neither the reading nor the removal crosses from one to the other', () => {
  const src = ["{", "  'KAN-1833': ['LONG'],", "  'KAN-18': ['SHORT'],", "  'KAN-18b': ['SHORT-TWO'],", "  'KAN-183': ['MID'],", '}'].join('\n');
  assert.deepEqual(casesWaitingOn(src, 'KAN-18'), ['SHORT', 'SHORT-TWO']);
  assert.deepEqual(casesWaitingOn(src, 'KAN-1833'), ['LONG']);
  assert.deepEqual(casesWaitingOn(src, 'KAN-183'), ['MID']);
  assert.equal(removeIssue(src, 'KAN-18'), ["{", "  'KAN-1833': ['LONG'],", "  'KAN-183': ['MID'],", '}'].join('\n'));
});

test('a text without a final line ending loses a last block cleanly', () => {
  const src = "{\n  'KAN-1': ['A'],\n  'KAN-2': ['B'],";
  assert.equal(removeIssue(src, 'KAN-2'), "{\n  'KAN-1': ['A'],\n");
  assert.equal(removeIssue(src, 'KAN-1'), "{\n  'KAN-2': ['B'],");
});

test('an issue key that is not an issue key finds nothing and removes nothing', () => {
  const src = "{\n  'KAN-1': ['A'],\n  'KAN-1b': ['B'],\n}\n";
  for (const bad of ['', 'kan-1', 'KAN-', 'KAN-1b', 'KAN1', 'KAN-1 ', ' KAN-1', "KAN-1'", 'KAN-1.*', '1-1', 'KAN-1\n']) {
    assert.deepEqual(casesWaitingOn(src, bad), [], JSON.stringify(bad));
    assert.equal(removeIssue(src, bad), src, JSON.stringify(bad));
  }
  assert.deepEqual(casesWaitingOn(src, 'KAN-1'), ['A', 'B']);
});

test('a list that does not start its line is not seen: its cases stay linked', () => {
  const src = "{\n  'KAN-1': ['A'], 'KAN-2': ['B'],\n  'KAN-3': ['C'],\n}\n";
  assert.deepEqual(casesWaitingOn(src, 'KAN-2'), [], 'the second entry of a line is not read');
  assert.equal(removeIssue(src, 'KAN-2'), src, 'and not removed');
  assert.deepEqual(casesWaitingOn(src, 'KAN-3'), ['C'], 'the line after it is read as usual');
  assert.equal(removeIssue(src, 'KAN-3'), "{\n  'KAN-1': ['A'], 'KAN-2': ['B'],\n}\n");
});

test('removeIssue refuses a list it cannot cut out by whole lines', () => {
  assert.throws(() => removeIssue("{\n  'KAN-1': ['A'], 'KAN-2': ['B'],\n}\n", 'KAN-1'), /KAN-1/);
  assert.throws(() => removeIssue("{\n  'KAN-1': [\n    'A',\n", 'KAN-1'), /KAN-1/);
  assert.deepEqual(casesWaitingOn("{\n  'KAN-1': ['A'], 'KAN-2': ['B'],\n}\n", 'KAN-1'), ['A'], 'reading it is fine');
  assert.equal(removeIssue("{\n  'KAN-1': [\n    'A',\n", 'KAN-2'), "{\n  'KAN-1': [\n    'A',\n", 'another issue is not affected by it');
});

test('a very long list is read in one pass', () => {
  const keys = Array.from({ length: 50_000 }, (_, i) => `SB-CASE-${i}`);
  const src = `{\n  'KAN-1': [\n${keys.map((k) => `    '${k}',`).join('\n')}\n  ],\n  'KAN-2': ['Z'],\n}\n`;
  assert.deepEqual(casesWaitingOn(src, 'KAN-1'), keys);
  assert.equal(removeIssue(src, 'KAN-1'), "{\n  'KAN-2': ['Z'],\n}\n");
});
test('engineBusy: room only with enough idle workers and a short queue; an engine that cannot be asked has none', async () => {
  const ask = (make: Make) => engineBusy(BASE, server({ 'GET /api/v1/workers/allocation': make }).fetchFn, 5, 20);
  assert.equal(await ask(json({ data: { idle: 5, queued: 20 } })), null);
  assert.match((await ask(json({ data: { idle: 4, queued: 0 } }))) ?? '', /4 idle workers, fewer than 5/);
  assert.match((await ask(json({ data: { idle: 30, queued: 21 } }))) ?? '', /21 runs queued, more than 20/);
  assert.match((await ask(json({ data: {} }))) ?? '', /no idle and queued counts/);
  assert.match((await ask(text('down', 503))) ?? '', /HTTP 503/);
  assert.match((await ask(boom())) ?? '', /could not be read: fetch failed/);
});
