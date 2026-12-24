import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grounding, usefulness } from '../evals/insights-review/scorer.js';
import { runInsightsEval } from '../evals/lib/runner.js';
import type { Analysis } from '../apps/api/src/insights/analysis.js';

const snapshot = {
  application: { key: 'sandbench', name: 'Sand Bench' },
  environments: [{ key: 'local', runs: 128, pass_rate: 91.4 }],
  cases: [{ key: 'TC-SB-LOGIN' }, { key: 'TC-SB-NAV' }],
};

function review(over: Partial<Analysis['findings'][number]> = {}, envKey = 'local'): Analysis {
  return {
    headline: 'h', verdict: 'watch', summary: [], changes_since_last: [],
    findings: [{ severity: 'high', area: 'reliability', title: 't', detail: 'd', evidence: ['128 runs, 91.4% passed'], recommendation: 'r', environment: 'local', case_keys: ['TC-SB-LOGIN'], ...over }],
    failure_themes: [{ title: 't', nature: 'test_defect', count: 3, detail: 'd', case_keys: ['TC-SB-NAV'] }],
    environments: [{ key: envKey, verdict: 'watch', assessment: 'a', actions: [] }],
    test_quality: { assessment: 'a', strengths: [], weaknesses: [] }, coverage: { assessment: 'a', gaps: [] }, suggestions: [],
  };
}

test('a review that cites only what is in the snapshot is fully grounded', () => {
  assert.deepEqual(grounding(snapshot, review()), { score: 1, unknown: [] });
});

test('an unknown case key is reported and lowers the score', () => {
  const g = grounding(snapshot, review({ case_keys: ['TC-SB-LOGIN', 'NOPE-1'] }));
  assert.deepEqual(g.unknown, ['NOPE-1']);
  assert.ok(g.score < 1);
});

test('an unknown environment and an unknown number are reported', () => {
  const g = grounding(snapshot, review({ evidence: ['73.5% passed on 128 runs'] }, 'staging'));
  assert.deepEqual(g.unknown.sort(), ['73.5', 'staging']);
});

test('single digits are not checked', () => {
  assert.deepEqual(grounding(snapshot, review({ evidence: ['3 cases fail, 128 runs'] })).unknown, []);
});

test('usefulness runs from 0 for all ones to 1 for all fives', () => {
  const all = (n: number) => ({ product_vs_tests: n, per_environment: n, tests_themselves: n, build_traceability: n, actionable_suggestions: n });
  assert.equal(usefulness(all(5)), 1);
  assert.equal(usefulness(all(1)), 0);
  assert.equal(usefulness(all(3)), 0.5);
});

test('the insights eval refuses to run without an API key', async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    await assert.rejects(runInsightsEval({ split: 'dev', limit: 'all' }), /The insights eval needs ANTHROPIC_API_KEY/);
  } finally {
    if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  }
});
