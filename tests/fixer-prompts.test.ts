import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQualityPrompt, buildStabilityPrompt, type ClaimPayload } from '../apps/fixer-agent/src/prompts/quality.js';
import { extractLiteral } from '../apps/fixer-agent/src/output.js';

const SOURCE = "{\n  key: 'SB-X', name: 'Health answers',\n  steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'health' }],\n}";

function claim(rationale_inputs: ClaimPayload['rationale_inputs']): ClaimPayload {
  return {
    id: 'p1', case_key: 'SB-X', source_file: 'x.ts',
    source: { case_key: 'SB-X', file: 'x.ts', text: SOURCE, start_line: 1, end_line: 4, file_text: SOURCE },
    failure: null, evidence: [],
    guidance: { source_of_truth: 'prod', max_diff_lines: 40, atomic_rule: '' },
    rationale_inputs,
  };
}

test('quality prompt carries the case, the cap and the markers', () => {
  const p = buildQualityPrompt(claim({ source: 'quality_review', focus: 'checkpoints', thin: 3, score: 55, reasons: ['thin'] }));
  const order = ['Hard cap: 40 changed lines', 'CASE KEY: SB-X', 'CURRENT CASE SOURCE:', SOURCE].map((s) => p.indexOf(s));
  assert.ok(order.every((i) => i >= 0), `every marker is present: ${order}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'markers appear in order');
});

test('stability prompt says load-only means NO_CHANGE', () => {
  const p = buildStabilityPrompt(claim({ source: 'quality_review', focus: 'stability', flaky: { runs: 10, passed: 3, failed: 7, loadOnly: true } }));
  assert.match(p, /Answer NO_CHANGE/);
  assert.match(p, /EVIDENCE: 3 of the last 10 runs passed/);
});

test('extractLiteral keeps its contract', () => {
  assert.equal(extractLiteral('NO_CHANGE'), 'NO_CHANGE');
  assert.equal(extractLiteral('PROD_DEFECT'), null);
  assert.equal(extractLiteral('FALSE_POSITIVE because the run timed out once'), 'FALSE_POSITIVE');
  assert.equal(extractLiteral('CHANGES: x\n{ key: 1 }'), '{ key: 1 }');
  assert.throws(() => extractLiteral('no braces'));
});
