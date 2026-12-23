import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReseedQueue } from '../apps/api/src/reseed-queue.js';

/** A reseed that waits until the test lets it finish. */
function gatedRun() {
  let runs = 0, active = 0, most = 0;
  const gates: Array<() => void> = [];
  const run = () => new Promise<void>((done) => { runs++; active++; most = Math.max(most, active); gates.push(() => { active--; done(); }); });
  const release = async () => { await new Promise((r) => setImmediate(r)); gates.shift()?.(); await new Promise((r) => setImmediate(r)); };
  return { run, release, get runs() { return runs; }, get most() { return most; } };
}

test('requests made while a reseed runs fold into one more run, never two at once', async () => {
  const g = gatedRun();
  const q = createReseedQueue(g.run);
  const idle = q.request();
  q.request(); q.request(); q.request();
  assert.equal(g.runs, 1, 'only one reseed starts');
  await g.release();
  assert.equal(g.runs, 2, 'one follow-up covers the three requests');
  await g.release();
  await idle;
  assert.equal(g.runs, 2);
  assert.equal(g.most, 1, 'never two at the same time');
  assert.equal(q.busy, false);
});

test('a failed reseed is reported and the queue keeps working', async () => {
  const errors: string[] = [];
  let calls = 0;
  const q = createReseedQueue(async () => { calls++; if (calls === 1) throw new Error('reseed exit 1'); }, (e) => errors.push(e.message));
  await q.request();
  await q.request();
  assert.deepEqual(errors, ['reseed exit 1']);
  assert.equal(calls, 2);
});
