import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEdit, parseEdit, runResearch, type ResearchDeps } from '../evals/lib/research.js';
import type { EvalRun } from '../evals/lib/runner.js';

const ORIGINAL = 'line one\nRULES THAT MUST HOLD:\nline three\n';

function ev(score: number, cost = 0.1, n = 40): EvalRun {
  return { target: 'fixer-quality', split: 'dev', n, score, cost_usd: cost, cost_kind: 'estimate', by_label: {}, worst: [{ id: 'A#checkpoints', points: 0, reason: 'gate' }], cases: [], model: 'm', started_at: '', seconds: 0 };
}

/** In-memory target file and git: each commit remembers the file text. */
function fakes(dev: number[], holdout: number[], edits: string[], opts: { cost?: number } = {}) {
  let text = ORIGINAL, n = 0;
  const commits = new Map<string, string>([['c0', ORIGINAL]]);
  let head = 'c0';
  const rows: string[] = [];
  const calls = { propose: 0, pr: [] as string[] };
  const deps: ResearchDeps = {
    readTarget: () => text,
    writeTarget: (t) => { text = t; },
    checkTarget: async () => (text.includes('RULES THAT MUST HOLD') ? null : 'the prompt lost its rules'),
    commit: () => { head = `c${++n}`; commits.set(head, text); return head; },
    resetTo: (c) => { head = c; text = commits.get(c)!; },
    head: () => head,
    scoreDev: async () => ev(dev.shift()!, opts.cost),
    scoreHoldout: async () => ({ ...ev(holdout.shift()!, opts.cost), split: 'holdout' }),
    propose: async () => { calls.propose++; return { text: edits.shift()!, costUsd: 0.05 }; },
    appendTsv: (row) => rows.push(row),
    tsvTail: () => rows.slice(-20).join('\n'),
    log: () => {},
    openDraftPr: async (summary) => { calls.pr.push(summary); return true; },
  };
  return { deps, rows, calls, text: () => text };
}

const edit = (before: string, after: string, description = 'tighten the rules') => JSON.stringify({ description, before, after });

test('baseline first, then keep, then discard, then crash', async () => {
  const f = fakes([0.5, 0.52, 0.6, 0.61], [0.4, 0.5], [
    edit('line one', 'line one, sharper', 'sharpen line one'),
    edit('line three', 'line three, longer', 'lengthen line three'),
    edit('no such text', 'x', 'edit that does not match'),
  ]);
  const r = await runResearch({ budgetUsd: 100, maxRounds: 3 }, f.deps);
  assert.deepEqual(f.rows.map((row) => row.split('\t')[3]), ['keep', 'keep', 'discard', 'crash']);
  assert.equal(f.rows[0]!.split('\t')[4], 'baseline');
  assert.equal(f.rows[1]!.split('\t')[4], 'sharpen line one');
  assert.match(f.rows[3]!.split('\t')[4]!, /must match exactly once/);
  assert.equal(f.text(), 'line one, sharper\nRULES THAT MUST HOLD:\nline three\n');
  assert.equal(r.margin, 0.025);
  assert.equal(r.best.dev, 0.6);
  assert.equal(r.rounds, 3);
  assert.equal(r.stopped, 'max-rounds');
  assert.equal(r.prOpened, true);
  assert.equal(f.calls.pr.length, 1);
});

test('identical baselines give a margin of one case', async () => {
  const f = fakes([0.5, 0.5, 0.52], [0.4], [edit('line one', 'line uno')]);
  const r = await runResearch({ budgetUsd: 100, maxRounds: 1 }, f.deps);
  assert.equal(r.margin, 0.025);
  assert.equal(f.rows[1]!.split('\t')[3], 'discard');
  assert.equal(f.text(), ORIGINAL);
  assert.equal(r.prOpened, false);
});

test('budget reached during the baseline stops before any round', async () => {
  const f = fakes([0.5, 0.5], [0.4], [], { cost: 0.6 });
  const r = await runResearch({ budgetUsd: 1, maxRounds: 10 }, f.deps);
  assert.equal(r.stopped, 'budget');
  assert.equal(r.rounds, 0);
  assert.equal(r.prOpened, false);
  assert.equal(f.calls.propose, 0);
  assert.equal(r.baseline.dev, 0.5);
});

test('a round that would leave no room for the final holdout is not started', async () => {
  // baseline: 3 evals at 1.0 = 3.0; a round is estimated at one dev run (1.0) and the final holdout needs 1.0: 3 + 1 + 1 > 4.9
  const f = fakes([0.5, 0.5], [0.4], [], { cost: 1 });
  const r = await runResearch({ budgetUsd: 4.9, maxRounds: 10 }, f.deps);
  assert.equal(r.stopped, 'budget');
  assert.equal(r.rounds, 0);
  assert.ok(r.spent <= 4.9);
});

test('no PR when the holdout does not beat the margin', async () => {
  const f = fakes([0.5, 0.5, 0.7], [0.4, 0.41], [edit('line one', 'line uno')]);
  const r = await runResearch({ budgetUsd: 100, maxRounds: 1 }, f.deps);
  assert.equal(f.rows[1]!.split('\t')[3], 'keep');
  assert.equal(r.best.holdout, 0.41);
  assert.equal(r.prOpened, false);
  assert.equal(f.calls.pr.length, 0);
});

test('an edit that breaks the prompt is a crash and is put back', async () => {
  const f = fakes([0.5, 0.5], [0.4], [edit('RULES THAT MUST HOLD:', 'nothing')]);
  await runResearch({ budgetUsd: 100, maxRounds: 1 }, f.deps);
  assert.equal(f.rows[1]!.split('\t')[3], 'crash');
  assert.match(f.rows[1]!, /lost its rules/);
  assert.equal(f.text(), ORIGINAL);
});

test('an aborted signal stops at the next round', async () => {
  const ac = new AbortController();
  ac.abort();
  const f = fakes([0.5, 0.5], [0.4], []);
  const r = await runResearch({ budgetUsd: 100, maxRounds: 10, signal: ac.signal }, f.deps);
  assert.equal(r.stopped, 'signal');
  assert.equal(r.rounds, 0);
});

test('parseEdit takes the JSON object out of the reply and checks it', () => {
  assert.deepEqual(parseEdit('Here it is:\n{"description":"d","before":"a","after":"b"}\nthanks'), { description: 'd', before: 'a', after: 'b' });
  assert.throws(() => parseEdit('no json here'));
  assert.throws(() => parseEdit('{"description":"d","before":"","after":"b"}'));
  assert.throws(() => parseEdit('{"description":"d","before":"a"}'));
});

test('applyEdit needs exactly one match and a real change', () => {
  assert.equal(applyEdit('a b c', { description: '', before: 'b', after: 'B' }), 'a B c');
  assert.throws(() => applyEdit('a b c', { description: '', before: 'z', after: 'Z' }), /exactly once/);
  assert.throws(() => applyEdit('b b', { description: '', before: 'b', after: 'B' }), /exactly once/);
  assert.throws(() => applyEdit('a b', { description: '', before: 'b', after: 'b' }));
});

test('TSV rows have five columns with tabs and newlines removed from the description', async () => {
  const f = fakes([0.5, 0.5, 0.6], [0.4, 0.45], [edit('line one', 'line uno', 'two\tparts\nhere')]);
  await runResearch({ budgetUsd: 100, maxRounds: 1 }, f.deps);
  const cols = f.rows[1]!.split('\t');
  assert.equal(cols.length, 5);
  assert.equal(cols[4], 'two parts here');
  assert.equal(cols[1], '0.600');
  assert.match(cols[2]!, /^\d+\.\d{4}$/);
});

test('when the pull request cannot be opened the result says so', async () => {
  const f = fakes([0.5, 0.5, 0.7], [0.4, 0.6], [edit('line one', 'line uno')]);
  f.deps.openDraftPr = async () => false;
  const r = await runResearch({ budgetUsd: 100, maxRounds: 1 }, f.deps);
  assert.equal(r.best.holdout, 0.6);
  assert.equal(r.prOpened, false);
});
