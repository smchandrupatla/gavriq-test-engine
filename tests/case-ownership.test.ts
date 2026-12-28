import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextPassCount, ownerSlots, PASSES_TO_PROVE } from '../apps/api/src/case-ownership.ts';
import { decide, priorVerdict } from '../apps/api/src/run-fix-loop.ts';

const loop = (attempt: number, passes_in_row = 0, max_attempts = 5) => ({ attempt, max_attempts, case_keys: ['SB-1'], passes_in_row });
const fail = [{ case_key: 'SB-1', status: 'failed', classification: 'assertion_failure' }];

test('a case is proved by 3 passes in a row', () => {
  assert.equal(PASSES_TO_PROVE, 3);
});

test('at most half the live workers own a case', () => {
  assert.equal(ownerSlots(20, 0), 10);
  assert.equal(ownerSlots(20, 7), 3);
  assert.equal(ownerSlots(20, 10), 0);
  assert.equal(ownerSlots(20, 12), 0);
  assert.equal(ownerSlots(1, 0), 0);
});

test('a pass adds one to the run of passes; a failure starts it again', () => {
  assert.equal(nextPassCount(0, true), 1);
  assert.equal(nextPassCount(2, true), 3);
  assert.equal(nextPassCount(2, false), 0);
});

test('a loop that never failed converges at once', () => {
  assert.deepEqual(decide(loop(1), [], 'completed'), { action: 'converge' });
});

test('the first pass after a failure is the start of the proof, not the end', () => {
  assert.deepEqual(decide(loop(3, 0), [], 'completed'), { action: 'rerun', case_keys: ['SB-1'], need_redeploy: false, proving: true });
  assert.deepEqual(decide(loop(4, 1), [], 'completed'), { action: 'rerun', case_keys: ['SB-1'], need_redeploy: false, proving: true });
});

test('the third pass in a row converges', () => {
  assert.deepEqual(decide(loop(5, 2), [], 'completed'), { action: 'converge' });
});

test('the attempt cap does not park a loop whose cases are passing', () => {
  assert.equal(decide(loop(5, 1, 5), [], 'completed').action, 'rerun');
});

test('a failure while proving is a rerun to fix, or a park at the cap, as before', () => {
  assert.equal(decide(loop(3, 2), fail, 'completed').action, 'rerun');
  assert.equal((decide(loop(3, 2), fail, 'completed') as any).proving, undefined);
  assert.equal(decide(loop(5, 2, 5), fail, 'completed').action, 'park');
});

test('the proposal just answered for this attempt leads to the rerun, not to parking', () => {
  assert.equal(priorVerdict(undefined, 1), null);
  assert.equal(priorVerdict({ reason: 'applied', attempt: 2 }, 1), 'answered', 'made for attempt 2 while the loop is on attempt 1');
  assert.equal(priorVerdict({ reason: null, attempt: 2 }, 2), 'same_failure', 'the same failure came back after the attempt-2 fix');
  assert.equal(priorVerdict({ reason: 'No fixer agent took the proposal within 10 minutes.', attempt: 2 }, 1), 'no_fixer');
});
