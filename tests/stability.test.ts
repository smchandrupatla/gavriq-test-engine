import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_STEP_TIMEOUT_MS, assertionTokens, buildReport, describeEvidence, failureKind, failureSignature, familyOf, gateStability, isFlaky, summariseRuns,
} from '../apps/api/src/catalog/stability.js';

const CASE = `{
  key: 'SB-DEMO-STEADY', name: 'A draft is saved', objective: 'Checks that a draft the operator saves is kept and can be read back.',
  steps: [
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/drafts', body: { name: 'x' }, expected_status: 201, expect_json: [{ path: 'id', exists: true }, { path: 'name', equals: 'x' }], description: 'save' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/drafts/{{id}}', expected_status: 200, expect_json: [{ path: 'name', equals: 'x' }], description: 'read back' },
  ],
  cleanupSteps: [{ action: 'request', method: 'DELETE', url: '{{api}}/api/v1/drafts/{{id}}' }],
}`;

const run = (status: string, message = '', ms: number | null = null) => ({ status, message, ms });

test('the signature drops what changes between runs, so the same failure groups together', () => {
  const a = failureSignature('[chromium] step 4 (the page heading is visible): page.waitForSelector: Timeout 30000ms exceeded. Call log: - waiting for locator(\'h1\') 123');
  const b = failureSignature('[firefox] step 7 (the page heading is visible): page.waitForSelector: Timeout 45000ms exceeded. Call log: - something else');
  assert.equal(a, 'step N (the page heading is visible): page.waitforselector: timeout Nms exceeded.');
  assert.equal(a, b);
  assert.equal(failureSignature(null), '');
  assert.equal(failureSignature('record usr_0123456789ab was not found').includes('ID'), true);
});

test('failure kinds: a sign-in step that times out is load, not a credential problem', () => {
  const k = (m: string) => failureKind(failureSignature(m));
  assert.equal(k('[chromium] step 2 (sign in as the demo operator): page.goto: Timeout 90000ms exceeded.'), 'load');
  assert.equal(k('fetch failed (UND_ERR_CONNECT_TIMEOUT)'), 'load');
  assert.equal(k('step 1 (tenant admin login): expected status 200 got 401: {"error":{"code":"unauthorized","message":"Username, password or code is incorrect."}}'), 'sign-in');
  assert.equal(k('step 1 (administrator login): expected status 200 got 429: {"error":{"code":"rate_limited","message":"Too many failed sign-in attempts. Try again later."}}'), 'rate-limit');
  assert.equal(k('SLA violated: p95 812ms > 500ms | p95=812ms err=0% rps=9.1'), 'perf');
  assert.equal(k('step 3 (read it back): expect_json name: got "y", wanted "x"'), 'data');
  assert.equal(k('something odd happened'), 'other');
});

test('the summary counts passes and failures, groups the messages and notices a load-only record', () => {
  const rows = [
    run('passed', '', 40_000), run('passed', '', 44_000), run('failed', 'page.goto: Timeout 45000ms exceeded.', 50_000),
    run('timed_out', 'page.goto: Timeout 45000ms exceeded.', 52_000), run('failed', 'Timeout 30000ms exceeded waiting for selector', 31_000),
  ];
  const s = summariseRuns(rows);
  assert.equal(s.runs, 5); assert.equal(s.passed, 2); assert.equal(s.failed, 3); assert.equal(s.failRate, 0.6);
  assert.equal(s.signatures[0]!.count, 2);
  assert.equal(s.loadOnly, true);
  assert.equal(s.p50PassMs, 42_000);
  assert.equal(s.p50FailMs, 50_000);
  assert.match(describeEvidence(s), /2 of 5 recent runs passed, 3 failed/);

  const mixed = summariseRuns([run('passed'), run('failed', 'step 2: expect_json name: got "y", wanted "x"'), run('failed', 'Timeout 1000ms exceeded')]);
  assert.equal(mixed.loadOnly, false);
  const slow = summariseRuns([run('passed'), run('failed', 'SLA violated: p95 812ms > 500ms | p95=812ms err=0% rps=9.1'), run('failed', 'Timeout 1000ms exceeded')]);
  assert.equal(slow.loadOnly, true, 'a missed speed limit under load is the machine too');
  const shared = summariseRuns([run('passed'), run('failed', 'step 1 (administrator login): expected status 200 got 429: {"error":{"code":"rate_limited"}}')]);
  assert.equal(shared.loadOnly, false, 'a sign-in limit is shared state the case can avoid');
});

test('flaky means mixed results with enough runs behind them', () => {
  assert.equal(isFlaky(summariseRuns([run('passed'), run('failed', 'x'), run('passed'), run('passed')])), true);
  assert.equal(isFlaky(summariseRuns([run('passed'), run('failed', 'x')])), false, 'two results are not enough to call it flaky');
  assert.equal(isFlaky(summariseRuns([run('failed', 'x'), run('failed', 'x'), run('failed', 'x'), run('failed', 'x')])), false, 'always failing belongs to the fix loop');
  assert.equal(isFlaky(summariseRuns([run('passed'), run('passed'), run('passed'), run('passed')])), false);
});

test('families: SIT mirrors and generated screens are not rewritten one by one', () => {
  assert.equal(familyOf('SIT-124'), 'sit');
  assert.equal(familyOf('SB-E2E-GUI-RESP-LAP-DF-CURRENT-RUNS-FF'), 'generated-gui');
  assert.equal(familyOf('SB-E2E-GUI-VISUAL-X'), 'generated-gui');
  assert.equal(familyOf('SB-KAFKA-PORTAL-INVALID-SEND-REJECTED'), 'catalogue');
  assert.equal(familyOf('SB-E2E-GUI-LOGIN-HAPPY'), 'catalogue');
});

test('the report finds the shared cause: many cases failing the same way show as one line', () => {
  const rows: Array<{ key: string; status: string; message?: string }> = [];
  for (let i = 0; i < 6; i++) {
    const key = `SB-E2E-GUI-RESP-PAGE-${i}`;
    rows.push({ key, status: 'passed' }, { key, status: 'passed' }, { key, status: 'passed' }, { key, status: 'failed', message: `page.goto: Timeout ${45000 + i}ms exceeded. waiting until "load"` });
  }
  for (let i = 0; i < 3; i++) rows.push({ key: 'SB-CASE-A', status: 'passed' }, { key: 'SB-CASE-A', status: 'failed', message: 'step 2: expect_json name: got "y", wanted "x"' });
  rows.push({ key: 'SB-CASE-B', status: 'failed', message: 'x' }, { key: 'SB-CASE-B', status: 'failed', message: 'x' }, { key: 'SB-CASE-B', status: 'failed', message: 'x' }, { key: 'SB-CASE-B', status: 'failed', message: 'x' });
  rows.push({ key: 'SB-CASE-C', status: 'passed' }, { key: 'SB-CASE-C', status: 'failed', message: 'y' }); // too few results to judge
  const r = buildReport(rows);
  assert.equal(r.measured, 8);
  assert.equal(r.flaky, 7);
  assert.equal(r.alwaysFailing, 1);
  assert.equal(r.byFamily['generated-gui'].flaky, 6);
  assert.equal(r.byFamily.catalogue.flaky, 1);
  assert.equal(r.topSignatures[0]!.cases, 6);
  assert.equal(r.topSignatures[0]!.kind, 'load');
  assert.equal(r.topSignatures[0]!.family, 'generated-gui');
  assert.equal(r.loadShare, 0.67); // 6 of 9 failures
});

test('assertion tokens list what a case asserts on', () => {
  const tokens = assertionTokens(CASE);
  assert.ok(tokens.includes('expected_status=201'));
  assert.ok(tokens.includes("equals='x'"));
  assert.equal(tokens.filter((t) => t.startsWith('expected_status=')).length, 2);
});

test('gate: a rewrite that waits for the right thing and keeps every check passes', () => {
  const after = CASE.replace(`{ action: 'request', method: 'GET', url: '{{api}}/api/v1/drafts/{{id}}', expected_status: 200`, `{ action: 'wait_for', url: '{{api}}/api/v1/drafts/{{id}}', timeout_ms: 60000, expected_status: 200`);
  const g = gateStability(CASE, after);
  assert.equal(g.ok, true, g.reason);
});

test('gate: nothing changed is refused', () => {
  const g = gateStability(CASE, CASE.replace(/ {2}/g, ' '));
  assert.equal(g.ok, false);
  assert.match(g.reason!, /changed nothing/);
});

test('gate: a case is not made steady by checking less', () => {
  const loosened = CASE.replace('expected_status: 200', 'expected_status: [200, 404]');
  const g = gateStability(CASE, loosened);
  assert.equal(g.ok, false);
  assert.match(g.reason!, /dropped or loosened a check/);
  const dropped = CASE.replace(", expect_json: [{ path: 'name', equals: 'x' }], description: 'read back'", ", description: 'read back'");
  assert.equal(gateStability(CASE, dropped).ok, false);
});

test('gate: it must keep the key, every step and the cleanup, and add no fixed wait or hard-coded id', () => {
  assert.match(gateStability(CASE, CASE.replace("key: 'SB-DEMO-STEADY'", "key: 'SB-OTHER'")).reason!, /key/);
  assert.match(gateStability(CASE, CASE.replace(/,\n {2}cleanupSteps: \[[^\]]*\]/, '').replace("name: 'A draft is saved'", "name: 'A draft is kept'")).reason!, /cleanup/);
  const oneStep = CASE.replace(/\n {4}\{ action: 'request', method: 'GET'[^\n]*/, '').replace("name: 'A draft is saved'", "name: 'A draft is kept'");
  assert.match(gateStability(CASE, oneStep).reason!, /removed steps|removed checkpoints/);
  const sleepy = CASE.replace("description: 'save' },", "description: 'save' },\n    { action: 'wait', ms: 5000 },");
  assert.match(gateStability(CASE, sleepy).reason!, /fixed wait/);
  const hard = CASE.replace('{{id}}/api', '{{id}}/api').replace("url: '{{api}}/api/v1/drafts/{{id}}', expected_status: 200", "url: '{{api}}/api/v1/drafts/usr_0123456789abcdef0123', expected_status: 200");
  assert.match(gateStability(CASE, hard).reason!, /hard-coded/);
});

test('gate: a limit may not be raised and a wait may not be absurd', () => {
  const perf = `{ key: 'SB-PERF', name: 'Speed', objective: 'Checks that the home page answers quickly under a small crowd.', validationRules: { url: '{{web}}/', requests: 40, sla: { p95_ms: 500, error_rate_pct: 0 } }, steps: [{ action: 'request', method: 'GET', url: '{{web}}/', expected_status: 200 }] }`;
  const looser = perf.replace('p95_ms: 500', 'p95_ms: 5000');
  assert.match(gateStability(perf, looser).reason!, /loosened a limit/);
  const patient = CASE.replace("expected_status: 200, expect_json: [{ path: 'name', equals: 'x' }], description: 'read back'", `expected_status: 200, timeout_ms: ${MAX_STEP_TIMEOUT_MS + 1000}, expect_json: [{ path: 'name', equals: 'x' }], description: 'read back'`);
  assert.match(gateStability(CASE, patient).reason!, /at most 180 seconds/);
});

test('gate: the objective may not get harder to read', () => {
  const after = CASE.replace("objective: 'Checks that a draft the operator saves is kept and can be read back.'", "objective: 'POST /api/v1/drafts returns 201 and the payload is persisted via the REST endpoint.'")
    .replace("url: '{{api}}/api/v1/drafts/{{id}}', expected_status: 200", "url: '{{api}}/api/v1/drafts/{{id}}', timeout_ms: 60000, expected_status: 200");
  const g = gateStability(CASE, after);
  assert.equal(g.ok, false);
  assert.match(g.reason!, /plain-language/);
});
