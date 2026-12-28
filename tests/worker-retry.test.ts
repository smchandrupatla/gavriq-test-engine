import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withRetry } from '../apps/worker/src/retry.ts';

const status = (s: number) => Object.assign(new Error(`HTTP ${s}`), { status: s });

test('an engine that is down for a while is asked again with longer and longer waits, for about two minutes in all', async () => {
  const waits: number[] = [];
  let calls = 0;
  await assert.rejects(withRetry(async () => { calls++; throw status(503); }, 120_000, async (ms) => { waits.push(ms); }, () => 0.5));
  assert.deepEqual(waits.slice(0, 5), [1000, 2000, 4000, 8000, 16_000]);
  assert.equal(Math.round(waits.reduce((a, b) => a + b, 0)), 120_000, 'all the waiting together is the budget');
  assert.equal(calls, waits.length + 1);
});

test('the waits are spread at random so workers do not ask again in step', async () => {
  const waits: number[] = [];
  await assert.rejects(withRetry(async () => { throw new Error('fetch failed'); }, 3000, async (ms) => { waits.push(ms); }, () => 0));
  assert.equal(waits[0], 500, 'half the base wait when the spread is at its lowest');
});

test('an answer that will never change, such as a 409, is given up on at once; a 429 is tried again', async () => {
  let calls = 0;
  await assert.rejects(withRetry(async () => { calls++; throw status(409); }, 120_000, async () => {}), /409/);
  assert.equal(calls, 1);
  calls = 0;
  assert.equal(await withRetry(async () => { if (++calls < 3) throw status(429); return 'ok'; }, 120_000, async () => {}), 'ok');
  assert.equal(calls, 3);
});
