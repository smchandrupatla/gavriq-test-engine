import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrayElements, gateRewrite, measureSource, objectiveOf, objectiveProblem, scoreSource } from '../apps/api/src/catalog/quality-score.js';

const STRONG = `{
  key: 'SB-DEMO-STRONG', name: 'Health answers',
  steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }, { path: 'role', equals: 'api' }], description: 'health' }],
}`;

const STATUS_ONLY = `{
  key: 'SB-DEMO-WEAK', name: 'Health answers',
  steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'health' }],
}`;

const CREATES = `{
  key: 'SB-DEMO-CREATES', name: 'A draft is saved',
  steps: [
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/drafts', body: { name: 'x' }, expected_status: 201, expect_json: [{ path: 'id', exists: true }, { path: 'name', equals: 'x' }] },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/drafts/usr_0123456789abcdef0123', expected_status: 200, expect_json: [{ path: 'name', equals: 'x' }] },
  ],
}`;

test('arrayElements returns the top-level objects and ignores brackets inside strings', () => {
  const els = arrayElements(`{ steps: [ { a: '[}' }, { b: [1, { c: 2 }] } ], other: [ { z: 1 } ] }`, 'steps');
  assert.equal(els.length, 2);
  assert.match(els[1]!, /c: 2/);
});

test('a case with several JSON checks scores well and has no focus', () => {
  const m = measureSource(STRONG);
  assert.equal(m.key, 'SB-DEMO-STRONG');
  assert.equal(m.checkpoints, 3); // two json paths + the status
  const card = scoreSource(STRONG);
  assert.equal(card.score, 100);
  assert.equal(card.focus, null);
});

test('an agent assertion counts as a checkpoint and a thin case is nudged', () => {
  const thin = `{ key: 'K', steps: [{ action: 'navigate', value: '/' }, { action: 'agent_assert', value: 'the page is shown' }] }`;
  const card = scoreSource(thin);
  assert.equal(card.metrics.checkpoints, 1);
  assert.equal(card.score, 90);
  assert.equal(card.focus, 'checkpoints');
});

test('a status-only case is flagged and its focus is checkpoints', () => {
  const card = scoreSource(STATUS_ONLY);
  assert.equal(card.metrics.statusOnly, true);
  assert.equal(card.focus, 'checkpoints');
  assert.ok(card.score < 90);
});

test('a hard-coded record id and a create without cleanup are atomicity findings', () => {
  const card = scoreSource(CREATES);
  assert.equal(card.metrics.hardCodedIds, 1);
  assert.equal(card.metrics.createsWithoutCleanup, true);
  assert.equal(card.focus, 'atomicity');
});

test('login-style writes are not creations, and a cleanup step clears the finding', () => {
  const login = `{ key: 'K', steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', expected_status: 200, expect_json: [{ path: 'token', exists: true }] }] }`;
  assert.equal(measureSource(login).createsWithoutCleanup, false);
  const withCleanup = CREATES.replace('usr_0123456789abcdef0123', 'x').replace(/\n\}$/, `, cleanupSteps: [{ action: 'request', method: 'DELETE', url: '{{api}}/api/v1/drafts/x' }]\n}`);
  assert.equal(measureSource(withCleanup).createsWithoutCleanup, false);
});

test('fixed waits cost points and set the speed focus when nothing else is wrong', () => {
  const slow = `{ key: 'K', steps: [{ action: 'navigate', url: '{{web}}/' }, { action: 'wait', ms: 3000 }, { action: 'assert_text', selector: 'h1', text: 'Overview' }, { action: 'assert_title', text: 'Console' }, { action: 'assert_selector_count_min', selector: 'nav a', min: 3 }] }`;
  const card = scoreSource(slow);
  assert.equal(card.metrics.fixedSleeps, 1);
  assert.equal(card.focus, 'speed');
  assert.equal(card.score, 95);
});

test('the gate accepts a rewrite that adds checkpoints and keeps everything else', () => {
  const g = gateRewrite(STATUS_ONLY, STATUS_ONLY.replace('expected_status: 200,', `expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }],`));
  assert.equal(g.ok, true, g.reason);
  assert.ok(g.after.score > g.before.score);
});

test('the gate refuses a rewrite that changes the key, drops checkpoints or steps, or adds nothing', () => {
  assert.match(gateRewrite(STRONG, STRONG.replace('SB-DEMO-STRONG', 'SB-OTHER')).reason!, /key/);
  assert.match(gateRewrite(STRONG, STRONG.replace(`{ path: 'role', equals: 'api' }`, '')).reason!, /checkpoints/);
  assert.match(gateRewrite(CREATES, CREATES.replace(/\{ action: 'request', method: 'GET'[^}]*\},?/, '')).reason!, /steps/);
  assert.match(gateRewrite(STATUS_ONLY, STATUS_ONLY.replace('description', 'note')).reason!, /no measurable improvement/);
});

test('the gate refuses a rewrite that adds a hard-coded id or removes the cleanup', () => {
  const withCleanup = CREATES.replace('usr_0123456789abcdef0123', 'x').replace(/\n\}$/, `, cleanupSteps: [{ action: 'request', method: 'DELETE', url: '{{api}}/api/v1/drafts/x' }]\n}`);
  assert.match(gateRewrite(withCleanup, withCleanup.replace(/, cleanupSteps: \[[^\]]*\]/, '')).reason!, /cleanup/);
  assert.match(gateRewrite(STATUS_ONLY, STATUS_ONLY.replace('expected_status: 200,', `expected_status: 200, expect_json: [{ path: 'id', equals: 'usr_0123456789abcdef0123' }],`)).reason!, /hard-coded/);
});

test('a higher thin bar makes a case with a few checkpoints a candidate again', () => {
  const four = `{ key: 'K', steps: [{ action: 'request', method: 'GET', url: '{{api}}/x', expected_status: 200, expect_json: [{ path: 'a', exists: true }, { path: 'b', exists: true }, { path: 'c', exists: true }] }] }`;
  assert.equal(scoreSource(four).score, 100);
  assert.equal(scoreSource(four, {}, { thin: 7 }).score, 85);
  assert.equal(scoreSource(four, {}, { thin: 7 }).focus, 'checkpoints');
});

const WITH_OBJECTIVE = STATUS_ONLY.replace("key: 'SB-DEMO-WEAK',", "key: 'SB-DEMO-WEAK', objective: 'Check that the health answer says the service is fine.',");
const ADD_CHECK = `expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }],`;

test('the gate reads the objective and refuses a rewrite that turns it into an essay or fills it with jargon', () => {
  assert.equal(objectiveOf(WITH_OBJECTIVE), 'Check that the health answer says the service is fine.');
  assert.equal(objectiveOf(STATUS_ONLY), null);
  const better = WITH_OBJECTIVE.replace('expected_status: 200,', ADD_CHECK);
  assert.equal(gateRewrite(WITH_OBJECTIVE, better).ok, true);
  const essay = better.replace('the service is fine.', 'the service is fine. ' + 'It also checks one more small thing about the answer. '.repeat(12));
  assert.match(gateRewrite(WITH_OBJECTIVE, essay).reason!, /plain-language rule: it is an essay/);
  const jargon = better.replace('the service is fine.', 'the service is fine and answers 404 for unknown paths.');
  assert.match(gateRewrite(WITH_OBJECTIVE, jargon).reason!, /plain-language rule: it contains a bare status code/);
});

test('an objective the rewrite leaves alone is not judged, so older cases can still be improved', () => {
  const old = WITH_OBJECTIVE.replace('Check that the health answer says the service is fine.', 'Check the answer for 404 on unknown paths. ' + 'x '.repeat(300));
  assert.equal(gateRewrite(old, old.replace('expected_status: 200,', ADD_CHECK)).ok, true);
  assert.equal(objectiveProblem('Short.'), 'it is too short to explain anything');
});
