import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  advance,
  awaitingProof,
  current,
  loadState,
  saveState,
  skip,
  startIssue,
  type PrRecord,
  type TestRecord,
  type WorkerState,
} from '../apps/jira-worker/src/state.js';

const empty = (): WorkerState => ({ version: 1, issues: {}, skipped: {} });

function inTempDir(run: (dir: string) => void): void {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'jira-worker-state-'));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('state round-trips through a file', () => {
  inTempDir((dir) => {
    const file = path.join(dir, 'state.json');
    const s = empty();
    const rec = startIssue(s, 'KAN-1', 'Bug');
    advance(s, 'KAN-1', 'implementing', {
      branch: 'jira-worker/KAN-1',
      worktrees: { 'sand-bench': 'D:/w/sb' },
      prs: [{ repo: 'sand-bench', number: 7, url: 'https://example.test/pr/7', merged: false }],
      tests: [{ name: 'login keeps the user in', kind: 'unit', path: 'tests/login.test.ts', status: 'passed' }],
      fixedCases: ['TC-1'],
    });
    skip(s, 'KAN-2', 'duplicate of KAN-1');
    saveState(file, s);
    assert.deepEqual(loadState(file), s);
    assert.equal(rec.key, 'KAN-1');
  });
});

test('the environment state and the proof counters survive a save and a load; a damaged environment entry is dropped (R80, R81)', () => {
  inTempDir((dir) => {
    const file = path.join(dir, 'state.json');
    const s = empty();
    startIssue(s, 'KAN-1', 'Bug');
    advance(s, 'KAN-1', 'parked', { parkedReason: '3 proof attempts failed', parkedFrom: 'deployed', proofAttempts: 3, attempts: 1 });
    s.env = { faults: 2, backoffUntil: '2026-12-24T10:10:00.000Z', reason: 'the rebuild was refused', halted: { at: '2026-12-24T09:00:00.000Z', reason: 'five in a row' } };
    saveState(file, s);
    const back = loadState(file);
    assert.deepEqual(back, s);
    assert.equal(back.issues['KAN-1']!.parkedFrom, 'deployed');
    assert.equal(back.issues['KAN-1']!.proofAttempts, 3);
    assert.equal(back.issues['KAN-1']!.attempts, 1);

    // No environment entry: none is made up.
    saveState(file, empty());
    assert.equal('env' in loadState(file), false);
    // An entry that is not an object with a count is dropped, so a hand-edited file cannot make the cycle wait or stop.
    for (const bad of ['"soon"', '7', 'null', '[]', '{}', '{"faults":"many"}', '{"faults":null,"backoffUntil":"2999-01-01T00:00:00.000Z"}']) {
      writeFileSync(file, `{"version":1,"issues":{},"skipped":{},"env":${bad}}`);
      assert.deepEqual(loadState(file), empty(), bad);
    }
  });
});

test('a missing file loads as empty state', () => {
  inTempDir((dir) => {
    assert.deepEqual(loadState(path.join(dir, 'nope.json')), { version: 1, issues: {}, skipped: {} });
  });
});

test('a damaged file is an error and is not silently reset to empty', () => {
  inTempDir((dir) => {
    const file = path.join(dir, 'state.json');
    writeFileSync(file, '{"version": 1, "issues": {');
    assert.throws(() => loadState(file));
    writeFileSync(file, JSON.stringify({ version: 2, issues: {}, skipped: {} }));
    assert.throws(() => loadState(file), /version/);
  });
});

test('saveState leaves no temp file behind', () => {
  inTempDir((dir) => {
    const file = path.join(dir, 'state.json');
    const s = empty();
    startIssue(s, 'KAN-1', 'Bug');
    saveState(file, s);
    saveState(file, s);
    assert.deepEqual(readdirSync(dir), ['state.json']);
  });
});

test('saveState creates the folder it is saving into', () => {
  inTempDir((dir) => {
    const file = path.join(dir, 'logs', 'jira-worker', 'state.json');
    saveState(file, empty());
    assert.deepEqual(loadState(file), empty());
  });
});

test('startIssue records a new issue as picked, with nothing done yet', () => {
  const s = empty();
  const rec = startIssue(s, 'KAN-5', 'Task');
  assert.equal(s.issues['KAN-5'], rec);
  assert.equal(rec.key, 'KAN-5');
  assert.equal(rec.type, 'Task');
  assert.equal(rec.stage, 'picked');
  assert.equal(rec.attempts, 0);
  assert.deepEqual(rec.worktrees, {});
  assert.deepEqual(rec.prs, []);
  assert.deepEqual(rec.tests, []);
  assert.deepEqual(rec.fixedCases, []);
  assert.equal(Number.isNaN(Date.parse(rec.updatedAt)), false);
});

test('starting an issue that is already recorded keeps its progress, so a restart reuses the worktree and open PR', () => {
  const s = empty();
  startIssue(s, 'KAN-5', 'Bug');
  const pr: PrRecord = { repo: 'sand-bench', number: 9, url: 'https://example.test/pr/9', merged: false };
  advance(s, 'KAN-5', 'pr-open', { prs: [pr], worktrees: { 'sand-bench': 'D:/w/sb' }, attempts: 1 });
  const again = startIssue(s, 'KAN-5', 'Bug');
  assert.equal(again.stage, 'pr-open');
  assert.equal(again.attempts, 1);
  assert.deepEqual(again.prs, [pr]);
  assert.deepEqual(again.worktrees, { 'sand-bench': 'D:/w/sb' });
});

test('current returns the in-flight issue and ignores closed, parked, planned and merged ones', () => {
  const s = empty();
  for (const [key, stage] of [
    ['KAN-1', 'closed'],
    ['KAN-2', 'parked'],
    ['KAN-3', 'planned'],
    ['KAN-4', 'merged'],
    ['KAN-5', 'deployed'],
    ['KAN-6', 'proved'],
  ] as const) {
    startIssue(s, key, 'Bug');
    advance(s, key, stage);
  }
  assert.equal(current(s), undefined);

  startIssue(s, 'KAN-7', 'Bug');
  advance(s, 'KAN-7', 'implementing');
  startIssue(s, 'KAN-8', 'Bug');
  assert.equal(current(s)?.key, 'KAN-7');
});

test('current counts every stage between picked and pr-open as in flight', () => {
  for (const stage of ['picked', 'reviewed', 'claimed', 'implementing', 'pr-open'] as const) {
    const s = empty();
    startIssue(s, 'KAN-1', 'Bug');
    advance(s, 'KAN-1', stage);
    assert.equal(current(s)?.stage, stage);
  }
});

test('awaitingProof lists merged, deployed and proved issues', () => {
  const s = empty();
  for (const [key, stage] of [
    ['KAN-1', 'implementing'],
    ['KAN-2', 'merged'],
    ['KAN-3', 'closed'],
    ['KAN-4', 'deployed'],
    ['KAN-5', 'proved'],
    ['KAN-6', 'parked'],
    ['KAN-7', 'pr-open'],
  ] as const) {
    startIssue(s, key, 'Bug');
    advance(s, key, stage);
  }
  assert.deepEqual(awaitingProof(s).map((r) => r.key), ['KAN-2', 'KAN-4', 'KAN-5']);
});

test('advance keeps prs and tests it was not given', () => {
  const s = empty();
  startIssue(s, 'KAN-1', 'Bug');
  const pr: PrRecord = { repo: 'engine', number: 3, url: 'https://example.test/pr/3', merged: false };
  const test1: TestRecord = { name: 'a', kind: 'catalogue', path: 'apps/api/x.ts', status: 'deferred', how: 'waits for SIT' };
  advance(s, 'KAN-1', 'pr-open', {
    prs: [pr],
    tests: [test1],
    fixedCases: ['TC-9'],
    review: { reproduced: true },
    changedFiles: ['src/a.ts'],
    catalogueFiles: ['apps/api/x.ts'],
    newCaseKeys: ['TC-100'],
    linkedCases: ['TC-9'],
    followUpPrs: [pr],
  });

  const next = advance(s, 'KAN-1', 'merged', { parkedReason: undefined, attempts: 2 });
  assert.equal(next.stage, 'merged');
  assert.equal(next.attempts, 2);
  assert.deepEqual(next.prs, [pr]);
  assert.deepEqual(next.tests, [test1]);
  assert.deepEqual(next.fixedCases, ['TC-9']);
  assert.deepEqual(next.review, { reproduced: true });
  assert.deepEqual(next.changedFiles, ['src/a.ts']);
  assert.deepEqual(next.catalogueFiles, ['apps/api/x.ts']);
  assert.deepEqual(next.newCaseKeys, ['TC-100']);
  assert.deepEqual(next.linkedCases, ['TC-9']);
  assert.deepEqual(next.followUpPrs, [pr]);
  assert.equal(s.issues['KAN-1'], next);
});

test('advance replaces a field the patch names and stamps updatedAt', () => {
  const s = empty();
  const rec = startIssue(s, 'KAN-1', 'Bug');
  rec.updatedAt = '2020-01-01T00:00:00.000Z';
  const pr: PrRecord = { repo: 'sand-bench', number: 4, url: 'https://example.test/pr/4', merged: false };
  advance(s, 'KAN-1', 'pr-open', { prs: [pr] });
  const merged = advance(s, 'KAN-1', 'merged', { prs: [{ ...pr, merged: true, mergeCommit: 'abc123' }] });
  assert.deepEqual(merged.prs, [{ ...pr, merged: true, mergeCommit: 'abc123' }]);
  assert.notEqual(merged.updatedAt, '2020-01-01T00:00:00.000Z');
});

test('advance parks with a reason and the stage it is given always wins over the patch', () => {
  const s = empty();
  startIssue(s, 'KAN-1', 'Bug');
  const parked = advance(s, 'KAN-1', 'parked', { parkedReason: 'three attempts used', stage: 'closed', key: 'KAN-99' });
  assert.equal(parked.stage, 'parked');
  assert.equal(parked.key, 'KAN-1');
  assert.equal(parked.parkedReason, 'three attempts used');
});

test('advance on an issue that was never started is an error', () => {
  assert.throws(() => advance(empty(), 'KAN-404', 'reviewed'), /KAN-404/);
});

test('a skipped issue is remembered with its reason', () => {
  inTempDir((dir) => {
    const file = path.join(dir, 'state.json');
    const s = empty();
    skip(s, 'KAN-3', 'cannot be reproduced');
    assert.deepEqual(s.skipped, { 'KAN-3': 'cannot be reproduced' });
    saveState(file, s);
    assert.equal(loadState(file).skipped['KAN-3'], 'cannot be reproduced');
  });
});
