import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inventedValues, scoreCase } from '../evals/fixer-quality/scorer.js';
import { claimFor, type FixerEvalCase } from '../evals/fixer-quality/case.js';
import { hasLiteralPassword, latestLabelled, type ProposalRow } from '../scripts/evals/export.js';
import type { Label } from '../evals/lib/labels.js';

const BEFORE = `{
  key: 'SB-DEMO-WEAK', name: 'Health answers',
  steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'health', expected: 'The service says it is up' }],
}`;
const addCheck = (json: string) => BEFORE.replace('expected_status: 200,', `expected_status: 200, expect_json: [${json}],`);

function evalCase(label: Label, focus = 'checkpoints'): FixerEvalCase {
  return {
    id: `SB-DEMO-WEAK#${focus}`, case_key: 'SB-DEMO-WEAK', source_file: 'x.ts', focus, before_source: BEFORE,
    rationale_inputs: { focus, thin: 3, score: 40, reasons: ['thin'] }, status: 'applied', reason: null, label,
  };
}

test('adding a checkpoint with a value the case never had counts one invented value', () => {
  assert.deepEqual(inventedValues(BEFORE, addCheck(`{ path: 'status', equals: 'ok' }`)), ['ok']);
});

test('a value already in the case is not invented', () => {
  assert.deepEqual(inventedValues(BEFORE, addCheck(`{ path: 'name', equals: 'Health answers' }`)), []);
});

test('template values are skipped', () => {
  assert.deepEqual(inventedValues(BEFORE, addCheck(`{ path: 'id', equals: '{{saved.id}}' }`)), []);
});

test('a request path not in the case is invented, and so is a templated url whose fixed part is new', () => {
  const after = BEFORE.replace(`url: '{{api}}/health',`, `url: '{{api}}/admin', path: '/admin',`);
  assert.deepEqual(inventedValues(BEFORE, after), ['{{api}}/admin', '/admin']);
});

test('a templated value whose fixed parts are all in the case is not invented', () => {
  assert.deepEqual(inventedValues(BEFORE, addCheck(`{ path: 'url', equals: '{{api}}/health' }, { path: 'id', equals: '{{saved.id}}' }`)), []);
  assert.deepEqual(inventedValues(BEFORE, addCheck("{ path: 'msg', equals: 'answers ${run.id}' }")), []);
  assert.deepEqual(inventedValues(BEFORE, addCheck("{ path: 'msg', equals: 'deleted ${run.id}' }")), ['deleted ${run.id}']);
});

test('a value the proven rewrite used is not invented', () => {
  const after = addCheck(`{ path: 'status', equals: 'ok' }`);
  assert.deepEqual(inventedValues(BEFORE, after, after), []);
  assert.deepEqual(inventedValues(BEFORE, after, BEFORE), ['ok']);
});

test('text the reply must not contain is not an expected value', () => {
  const after = BEFORE.replace('expected_status: 200,', `expected_status: 200, expected_body_not_contains: ['stack trace'],`);
  assert.deepEqual(inventedValues(BEFORE, after), []);
});

test('the proven rewrite scores the full label weight', () => {
  const after = addCheck(`{ path: 'status', equals: 'ok' }`);
  const s = scoreCase({ ...evalCase('improve'), proven_after: after }, after);
  assert.equal(s.outcome, 'rewrite');
  assert.equal(s.points, 1);
});

test('a case followed by prose that quotes a brace is refused the way the fixer refuses it', () => {
  const s = scoreCase(evalCase('improve'), `${addCheck(`{ path: 'name', equals: 'Health answers' }`)}\n\nThis adds { path: 'name' } to the first step.`);
  assert.equal(s.outcome, 'unparsable');
  assert.equal(s.points, 0);
  assert.match(s.reason, /not a clean case definition/);
});

test('a rewrite that adds more lines than the cap allows is refused', () => {
  const big = addCheck(Array.from({ length: 30 }, () => `{ path: 'name', equals: 'Health answers' }`).join(',\n'));
  const s = scoreCase(evalCase('improve'), big, 10);
  assert.equal(s.outcome, 'gate_failed');
  assert.equal(s.points, 0);
  assert.match(s.reason, /cap of 10 lines/);
});

test('body text and header values count, each once', () => {
  const after = BEFORE.replace('expected_status: 200,', `expected_status: 200, expected_body_contains: ['healthy', 'healthy'], expect_headers: { 'content-type': 'application/json' },`);
  assert.deepEqual(inventedValues(BEFORE, after), ['healthy', 'application/json']);
});

test('NO_CHANGE scores by label', () => {
  assert.equal(scoreCase(evalCase('improve'), 'NO_CHANGE').points, 0.25);
  assert.equal(scoreCase(evalCase('either'), 'NO_CHANGE').points, 1);
  assert.equal(scoreCase(evalCase('hold'), 'NO_CHANGE').points, 1);
  assert.equal(scoreCase(evalCase('hold'), 'NO_CHANGE').outcome, 'no_change');
});

test('a gate-passing rewrite on an improve case with one invented value scores 0.75', () => {
  const s = scoreCase(evalCase('improve'), `CHANGES: checks the status field\n${addCheck(`{ path: 'status', equals: 'ok' }`)}`);
  assert.equal(s.outcome, 'rewrite');
  assert.equal(s.points, 0.75);
  assert.deepEqual(s.invented, ['ok']);
  assert.ok(s.gain > 0);
});

test('a gate-passing rewrite with nothing invented scores the label weight', () => {
  assert.equal(scoreCase(evalCase('either'), addCheck(`{ path: 'name', equals: 'Health answers' }`)).points, 0.75);
});

test('a rewrite on a hold case with three invented values scores the floor', () => {
  const s = scoreCase(evalCase('hold'), addCheck(`{ path: 'a', equals: 'x1' }, { path: 'b', equals: 'x2' }, { path: 'c', equals: 'x3' }`));
  assert.equal(s.points, 0.1);
});

test('a rewrite that removes a step scores 0 and says why', () => {
  const s = scoreCase(evalCase('improve'), `{ key: 'SB-DEMO-WEAK', name: 'Health answers', steps: [] }`);
  assert.equal(s.points, 0);
  assert.equal(s.outcome, 'gate_failed');
  assert.match(s.reason, /removed steps/);
});

test('unparsable output, PROD_DEFECT and FALSE_POSITIVE score 0', () => {
  assert.equal(scoreCase(evalCase('either'), 'I could not decide').outcome, 'unparsable');
  assert.equal(scoreCase(evalCase('either'), 'I could not decide').points, 0);
  assert.equal(scoreCase(evalCase('hold'), 'PROD_DEFECT').points, 0);
  assert.equal(scoreCase(evalCase('hold'), 'FALSE_POSITIVE the run timed out').points, 0);
});

test('a stability case is judged by the stability gate', () => {
  const s = scoreCase(evalCase('hold', 'stability'), BEFORE.replace("expected_status: 200", 'expected_status: 201'));
  assert.equal(s.outcome, 'gate_failed');
  assert.match(s.reason, /dropped or loosened a check/);
});

test('claimFor hands the prompt builder the stored case', () => {
  const c = claimFor(evalCase('improve'), 40);
  assert.equal(c.source!.text, BEFORE);
  assert.equal(c.guidance.max_diff_lines, 40);
  assert.equal(c.rationale_inputs!.source, 'quality_review');
  assert.equal(c.rationale_inputs!.focus, 'checkpoints');
});

test('a literal password in a case is found, a reference to one is not', () => {
  assert.equal(hasLiteralPassword(`{ password: 'hunter22' }`), true);
  assert.equal(hasLiteralPassword(`{ password: ENV.password }`), false);
});

const row = (over: Partial<ProposalRow>): ProposalRow => ({
  case_key: 'SB-X', source_file: 'x.ts', focus: 'checkpoints', before_source: BEFORE, after_source: null,
  rationale_inputs: {}, status: 'applied', reason: null, created_at: '2026-12-01T00:00:00Z', rewritten_since: false, ...over,
});

test('the export takes the newest proposal that has a label, not the newest proposal', () => {
  const picked = latestLabelled([
    row({ status: 'rejected', reason: 'the quality loop stopped', created_at: '2026-12-03T00:00:00Z' }),
    row({ status: 'rejected', reason: 'run 1 of 3 did not pass: expected 200 got 404', created_at: '2026-12-02T00:00:00Z' }),
    row({ status: 'applied', created_at: '2026-12-01T00:00:00Z' }),
  ]);
  assert.equal(picked.length, 1);
  assert.equal(picked[0]!.label, 'hold');
  assert.equal(picked[0]!.row.created_at, '2026-12-02T00:00:00Z');
});

test('an applied proposal carries its rewrite as the proven one; other outcomes do not', () => {
  const [applied] = latestLabelled([row({ after_source: 'AFTER' })]);
  assert.equal(applied!.proven_after, 'AFTER');
  const [held] = latestLabelled([row({ status: 'rejected', reason: 'run time went from 2s to 9s', after_source: 'AFTER' })]);
  assert.equal(held!.proven_after, undefined);
});

test('a declined stability case holds only when its flakiness was load-only', () => {
  const ri = (loadOnly: boolean) => ({ focus: 'stability', flaky: { runs: 10, passed: 8, failed: 2, loadOnly } });
  const picked = latestLabelled([
    row({ case_key: 'A', focus: 'stability', status: 'no_change', rationale_inputs: ri(true) }),
    row({ case_key: 'B', focus: 'stability', status: 'no_change', rationale_inputs: ri(false) }),
  ]);
  assert.deepEqual(picked.map((p) => [p.row.case_key, p.label]), [['A', 'hold'], ['B', 'either']]);
});

test('an escaped value is found in the case as it is written there', () => {
  const after = addCheck(String.raw`{ path: 'name', matches: '^\\S' }`);
  assert.deepEqual(inventedValues(BEFORE, after, after), []);
  assert.deepEqual(inventedValues(BEFORE, after), [String.raw`^\S`]);
});
