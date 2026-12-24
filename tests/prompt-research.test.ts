import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyEdit, fileTarget, parseEdit, runResearch, type ResearchDeps } from '../evals/lib/research.js';
import type { EvalRun } from '../evals/lib/runner.js';

const ORIGINAL = 'line one\nRULES THAT MUST HOLD:\nline three\n';

function ev(score: number, cost = 0.1, n = 40, errors = 0): EvalRun {
  return { target: 'fixer-quality', split: 'dev', n, score, cost_usd: cost, cost_kind: 'estimate', by_label: {}, errors, worst: [{ id: 'A#checkpoints', points: 0, reason: 'gate' }], cases: [], model: 'm', started_at: '', seconds: 0,
    outcomes: { rewrite: 30, no_change: 10 }, invented: 3, mean_gain: 12.5 };
}
type Score = number | Partial<EvalRun> & { score: number };

/** In-memory target file and git: each commit remembers the file text. */
function fakes(dev: Score[], holdout: Score[], edits: string[], opts: { cost?: number; proposeCosts?: number[] } = {}) {
  let text = ORIGINAL, n = 0;
  const commits = new Map<string, string>([['c0', ORIGINAL]]);
  let head = 'c0';
  const rows: string[] = [];
  const calls = { propose: 0, dev: 0, holdout: 0, pr: [] as string[] };
  const run = (s: Score, split: 'dev' | 'holdout'): EvalRun => typeof s === 'number' ? { ...ev(s, opts.cost), split } : { ...ev(s.score, opts.cost), split, ...s };
  const deps: ResearchDeps = {
    readTarget: () => text,
    writeTarget: (t) => { text = t; },
    checkTarget: async () => (text.includes('RULES THAT MUST HOLD') ? null : 'the prompt lost its rules'),
    commit: () => { head = `c${++n}`; commits.set(head, text); return head; },
    resetTo: (c) => { head = c; text = commits.get(c)!; },
    head: () => head,
    scoreDev: async () => { calls.dev++; return run(dev.shift()!, 'dev'); },
    scoreHoldout: async () => { calls.holdout++; return run(holdout.shift()!, 'holdout'); },
    propose: async () => { calls.propose++; return { text: edits.shift()!, costUsd: opts.proposeCosts?.shift() ?? 0.05 }; },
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
  assert.deepEqual(f.rows.map((row) => row.split('\t')[3]), ['keep', 'keep', 'discard', 'crash', 'holdout']);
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

test('the baseline never starts an eval the budget cannot pay for', async () => {
  const a = fakes([0.5, 0.5], [0.4], [], { cost: 0.6 });
  const ra = await runResearch({ budgetUsd: 1, maxRounds: 10 }, a.deps);
  assert.equal(a.calls.dev, 1);
  assert.ok(ra.spent <= 1, `spent ${ra.spent}`);
  const b = fakes([0.5, 0.5], [0.4], [], { cost: 0.4 });
  const rb = await runResearch({ budgetUsd: 1, maxRounds: 10 }, b.deps);
  assert.equal(b.calls.dev, 2);
  assert.equal(b.calls.holdout, 0);
  assert.ok(rb.spent <= 1, `spent ${rb.spent}`);
  assert.equal(rb.stopped, 'budget');
});

test('the next round is estimated at the largest round so far', async () => {
  // baseline 3 x 1.0; round 1 costs 3 + 1, round 2 costs 0.05 + 1. After round 2: 8.05 spent. An average (2.525) would
  // start round 3 under a 12 budget; the largest round (4) plus the final holdout (1) does not fit.
  const f = fakes([0.5, 0.5, 0.6, 0.61, 0.7], [0.4, 0.5], [edit('line one', 'line uno'), edit('line three', 'line tres'), edit('line uno', 'line one')], { cost: 1, proposeCosts: [3, 0.05, 0.05] });
  const r = await runResearch({ budgetUsd: 12, maxRounds: 3 }, f.deps);
  assert.equal(r.rounds, 2);
  assert.equal(r.stopped, 'budget');
  assert.ok(r.spent <= 12, `spent ${r.spent}`);
});

test('a baseline with too many failed calls is not a measurement and nothing runs after it', async () => {
  const f = fakes([{ score: 0.1, errors: 20 }, 0.5], [0.4], [edit('line one', 'line uno')]);
  const r = await runResearch({ budgetUsd: 100, maxRounds: 5 }, f.deps);
  assert.equal(r.stopped, 'unmeasured');
  assert.equal(r.rounds, 0);
  assert.equal(f.calls.propose, 0);
  assert.match(f.rows.at(-1)!, /crash.*20 of 40 calls failed/);
});

test('a round whose eval mostly failed is a crash and is put back', async () => {
  const f = fakes([0.5, 0.5, { score: 0.9, errors: 5 }], [0.4], [edit('line one', 'line uno')]);
  const r = await runResearch({ budgetUsd: 100, maxRounds: 1 }, f.deps);
  assert.equal(f.rows[1]!.split('\t')[3], 'crash');
  assert.match(f.rows[1]!, /5 of 40 calls failed/);
  assert.equal(f.text(), ORIGINAL);
  assert.equal(r.best.dev, 0.5);
  assert.deepEqual(r.kept, []);
});

test('an eval that reports no cost for replies it got stops the loop, since the budget cannot see it', async () => {
  const f = fakes([0.5, 0.5, { score: 0.6, cost_usd: 0 }], [0.4], [edit('line one', 'line uno'), edit('line three', 'line tres')]);
  const r = await runResearch({ budgetUsd: 100, maxRounds: 5 }, f.deps);
  assert.equal(r.stopped, 'no-cost');
  assert.equal(r.rounds, 1);
  assert.equal(f.text(), ORIGINAL);
});

test('a final holdout that mostly failed opens no pull request', async () => {
  const f = fakes([0.5, 0.5, 0.7], [0.4, { score: 0.9, errors: 30 }], [edit('line one', 'line uno')]);
  const r = await runResearch({ budgetUsd: 100, maxRounds: 1 }, f.deps);
  assert.equal(r.prOpened, false);
  assert.equal(f.calls.pr.length, 0);
  assert.equal(r.best.holdout, null);
  assert.match(f.rows.at(-1)!, /crash.*30 of 40 calls failed/);
});

test('a final holdout that throws opens no pull request and the result still comes back', async () => {
  const f = fakes([0.5, 0.5, 0.7], [0.4], [edit('line one', 'line uno')]);
  f.deps.scoreHoldout = (() => { let n = 0; return async () => { if (n++) throw new Error('eval exit 1'); return { ...ev(0.4), split: 'holdout' as const }; }; })();
  const r = await runResearch({ budgetUsd: 100, maxRounds: 1 }, f.deps);
  assert.equal(r.prOpened, false);
  assert.equal(r.best.dev, 0.7);
  assert.equal(r.best.holdout, null);
  assert.match(f.rows.at(-1)!, /crash.*eval exit 1/);
});

test('the final holdout is a results row before the pull request, and the PR shows what changed', async () => {
  const f = fakes([0.5, 0.5, 0.7], [0.4, { score: 0.6, outcomes: { rewrite: 35, no_change: 5 }, invented: 1, mean_gain: 20 }], [edit('line one', 'line uno')]);
  let rowsAtPr = -1;
  f.deps.openDraftPr = async (summary) => { rowsAtPr = f.rows.length; f.calls.pr.push(summary); return true; };
  await runResearch({ budgetUsd: 100, maxRounds: 1 }, f.deps);
  const last = f.rows.at(-1)!.split('\t');
  assert.equal(last[3], 'holdout');
  assert.equal(last[1], '0.600');
  assert.equal(rowsAtPr, f.rows.length);
  const pr = f.calls.pr[0]!;
  assert.match(pr, /\| baseline \| 0\.500 \| 0\.400 \| 30 \/ 10 \/ 0 \| 3 \| 12\.5 \|/);
  assert.match(pr, /\| best \(c1\) \| 0\.700 \| 0\.600 \| 35 \/ 5 \/ 0 \| 1 \| 20\.0 \|/);
});

test('a CRLF target is read with LF line ends and written back with CRLF', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'research-target-')), 'quality.ts');
  writeFileSync(file, 'line one\r\nRULES THAT MUST HOLD:\r\nline three\r\n');
  const t = fileTarget(file);
  assert.equal(t.readTarget(), ORIGINAL);
  t.writeTarget(applyEdit(t.readTarget(), { description: '', before: 'line one\nRULES', after: 'line uno\nRULES' }));
  assert.equal(readFileSync(file, 'utf8'), 'line uno\r\nRULES THAT MUST HOLD:\r\nline three\r\n');
  const lf = path.join(path.dirname(file), 'lf.ts');
  writeFileSync(lf, ORIGINAL);
  fileTarget(lf).writeTarget('a\nb\n');
  assert.equal(readFileSync(lf, 'utf8'), 'a\nb\n');
});

test('a pull request step that throws (push or gh failed) leaves the result intact', async () => {
  const f = fakes([0.5, 0.5, 0.7], [0.4, 0.6], [edit('line one', 'line uno')]);
  f.deps.openDraftPr = async () => { throw new Error('gh: not logged in'); };
  const r = await runResearch({ budgetUsd: 100, maxRounds: 1 }, f.deps);
  assert.equal(r.prOpened, false);
  assert.equal(r.best.holdout, 0.6);
});
