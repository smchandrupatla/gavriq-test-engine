import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelFor, type Label } from '../evals/lib/labels.js';
import { sample, splitOf } from '../evals/lib/split.js';

test('an applied rewrite is a case to improve', () => {
  assert.equal(labelFor('applied', null, 'checkpoints'), 'improve');
});

test('a declined case accepts either answer; a declined stability case holds only when every failure was the machine being busy', () => {
  assert.equal(labelFor('no_change', null, 'checkpoints'), 'either');
  assert.equal(labelFor('no_change', null, 'stability'), 'either');
  assert.equal(labelFor('no_change', null, 'stability', false), 'either');
  assert.equal(labelFor('no_change', null, 'stability', true), 'hold');
});

test('a rewrite put back because a real run failed or got slower means hold', () => {
  assert.equal(labelFor('rejected', 'run 1 of 3 did not pass: expected 200 got 404', 'checkpoints'), 'hold');
  assert.equal(labelFor('rejected', 'run time went from 12s to 30s', 'checkpoints'), 'hold');
});

test('rejections for reasons outside the rewrite carry no label', () => {
  for (const reason of [
    'run 2 of 3 did not pass: no result in 40 minutes',
    'run 1 of 3 did not pass: not queued: HTTP 503',
    'after the runs: check unavailable',
    'The quality loop was restarted before this was applied',
    'The quality loop stopped before the proving runs finished',
  ]) assert.equal(labelFor('rejected', reason, 'checkpoints'), null, reason);
  assert.equal(labelFor('rejected', null, 'checkpoints'), null);
});

test('failed and pending proposals carry no label', () => {
  assert.equal(labelFor('failed', 'claude CLI timed out', 'checkpoints'), null);
  assert.equal(labelFor('pending', null, 'checkpoints'), null);
});

test('the split is stable and about 70% dev', () => {
  const ids = Array.from({ length: 1000 }, (_, i) => `SB-CASE-${i}#checkpoints`);
  assert.deepEqual(ids.map(splitOf), ids.map(splitOf));
  const dev = ids.filter((id) => splitOf(id) === 'dev').length / ids.length;
  assert.ok(dev > 0.65 && dev < 0.75, `dev share ${dev}`);
});

const cases = Array.from({ length: 300 }, (_, i) => ({
  id: `SB-${i}#${['checkpoints', 'stability', 'atomicity'][i % 3]}`,
  label: (['improve', 'either', 'hold'] as Label[])[i % 4 === 0 ? 2 : i % 2]!,
  focus: ['checkpoints', 'stability', 'atomicity'][i % 3]!,
}));

test('the sample takes n cases of one split, the same way every time', () => {
  const a = sample(cases, 'dev', 40), b = sample(cases, 'dev', 40);
  assert.equal(a.length, 40);
  assert.deepEqual(a.map((c) => c.id), b.map((c) => c.id));
  assert.ok(a.every((c) => splitOf(c.id) === 'dev'));
});

test('the sample includes every label and focus group', () => {
  const groups = new Set(cases.filter((c) => splitOf(c.id) === 'holdout').map((c) => `${c.label}/${c.focus}`));
  const got = new Set(sample(cases, 'holdout', 40).map((c) => `${c.label}/${c.focus}`));
  assert.deepEqual([...got].sort(), [...groups].sort());
});

test('asking for more than the split holds returns the whole split', () => {
  const all = cases.filter((c) => splitOf(c.id) === 'holdout').length;
  assert.equal(sample(cases, 'holdout', 10_000).length, all);
});
