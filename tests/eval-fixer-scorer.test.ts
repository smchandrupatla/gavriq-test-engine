import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inventedValues, scoreCase } from '../evals/fixer-quality/scorer.js';
import { claimFor, type FixerEvalCase } from '../evals/fixer-quality/case.js';
import { hasLiteralPassword } from '../scripts/evals/export.js';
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

test('a request path not in the case is invented, a templated url is not', () => {
  const after = BEFORE.replace(`url: '{{api}}/health',`, `url: '{{api}}/admin', path: '/admin',`);
  assert.deepEqual(inventedValues(BEFORE, after), ['/admin']);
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
