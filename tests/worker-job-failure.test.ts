import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failedJobCompletion } from '../apps/worker/src/job-failure.js';

test('a job that throws is closed as an error with the reason', () => {
  const out = failedJobCompletion(new Error('connection reset'));
  assert.equal(out.status, 'error');
  assert.equal(out.metadata.runner_error, 'connection reset');
});

test('an empty engine answer gets a plain-words reason, not "{}"', () => {
  assert.match(failedJobCompletion(new Error('{}')).metadata.runner_error, /could not finish/);
  assert.match(failedJobCompletion(undefined).metadata.runner_error, /could not finish/);
});

test('a very long reason is cut', () => {
  assert.equal(failedJobCompletion(new Error('x'.repeat(2000))).metadata.runner_error.length, 500);
});
