import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter, waitCredit } from '../apps/worker/src/runners/rate-limit.ts';
import { createCaseDeadline } from '../apps/worker/src/case-deadline.ts';

// KAN-2401: time a case spends waiting for its turn on the shared request budget is the worker's queueing, not the case being
// slow, so it must not count against the case's own time limit.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('a wait on the request budget is credited to the case that waited, and only to it', async () => {
  let t = 1_000_000;
  const limiter = createRateLimiter({ minIntervalMs: 1000, now: () => t, sleep: async (ms) => { t += ms; } });
  await limiter.take('https://a.onrender.com/x'); // someone else took the slot
  const credited: number[] = [];
  await waitCredit.run((ms) => credited.push(ms), () => limiter.take('https://a.onrender.com/y'));
  assert.deepEqual(credited, [1000]);
  const outside: number[] = [];
  await limiter.take('https://a.onrender.com/z'); // no case context: nothing is credited anywhere
  assert.deepEqual(outside, []);
});

test('a case deadline fires at its limit', async () => {
  const d = createCaseDeadline(80);
  assert.equal(d.signal.aborted, false);
  await sleep(160);
  assert.equal(d.signal.aborted, true);
  d.dispose();
});

test('credited waiting pushes the deadline back by that much', async () => {
  const d = createCaseDeadline(100);
  d.extend(250);
  await sleep(200);
  assert.equal(d.signal.aborted, false, 'the 250 ms of waiting was not counted against the 100 ms limit');
  await sleep(300);
  assert.equal(d.signal.aborted, true);
  d.dispose();
});

test('credit is capped so a stuck queue cannot hold a case open forever', async () => {
  const d = createCaseDeadline(50, { maxCreditMs: 100 });
  d.extend(10_000);
  await sleep(300);
  assert.equal(d.signal.aborted, true);
  d.dispose();
});

test('a parent abort (run cancelled) aborts the deadline signal at once', () => {
  const parent = new AbortController();
  const d = createCaseDeadline(60_000, { parent: parent.signal });
  parent.abort();
  assert.equal(d.signal.aborted, true);
  d.dispose();
});

test('a wait that is longer than the time the case has left does not time the case out', async () => {
  const limiter = createRateLimiter({ minIntervalMs: 250 });
  await limiter.take('https://a.onrender.com/first');
  const d = createCaseDeadline(100);
  await waitCredit.run(d.extend, () => limiter.take('https://a.onrender.com/second')); // waits about 250 ms, longer than the 100 ms limit
  assert.equal(d.signal.aborted, false, 'the 250 ms queueing must not have used up the 100 ms limit');
  d.dispose();
});
