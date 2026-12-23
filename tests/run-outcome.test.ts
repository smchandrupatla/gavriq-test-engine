import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runOutcome } from '../apps/worker/src/run-outcome.js';

test('a run whose cases all skipped is reported skipped, not passed', () => {
  assert.equal(runOutcome(['skipped']), 'skipped');
  assert.equal(runOutcome(['skipped', 'skipped']), 'skipped');
});

test('a run with at least one pass and no failure passes; any other status fails it', () => {
  assert.equal(runOutcome(['passed', 'skipped']), 'passed');
  assert.equal(runOutcome(['passed']), 'passed');
  assert.equal(runOutcome(['passed', 'failed', 'skipped']), 'failed');
  assert.equal(runOutcome(['timed_out']), 'failed');
  assert.equal(runOutcome(['skipped', 'error']), 'failed');
});

test('a run that recorded no case keeps the old answer, passed', () => {
  assert.equal(runOutcome([]), 'passed');
});
