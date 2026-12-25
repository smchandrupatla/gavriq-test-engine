/**
 * The fixed scorer of the insights-review eval. Half grounding, half usefulness:
 *   grounding    every case key, environment key and number the review cites appears in the snapshot
 *                (the system prompt: "Every number, case key and environment key you cite must appear in it")
 *   usefulness   a grader's 1-5 marks on the five things the system prompt says a useful review does (rubric.md)
 */
import { z } from 'zod';
import type { Analysis } from '../../apps/api/src/insights/analysis.js';

export function grounding(snapshot: unknown, analysis: Analysis): { score: number; unknown: string[] } {
  const text = JSON.stringify(snapshot);
  const unknown: string[] = [];
  const ratio = (cited: string[], found: (v: string) => boolean) => {
    const uniq = [...new Set(cited)];
    if (!uniq.length) return 1;
    let ok = 0;
    for (const v of uniq) { if (found(v)) ok++; else if (!unknown.includes(v)) unknown.push(v); }
    return ok / uniq.length;
  };
  const quoted = (v: string) => text.includes(JSON.stringify(v));
  const cases = ratio([...analysis.findings.flatMap((f) => f.case_keys), ...analysis.failure_themes.flatMap((t) => t.case_keys)], quoted);
  const envs = ratio([...analysis.findings.flatMap((f) => (f.environment ? [f.environment] : [])), ...analysis.environments.map((e) => e.key)], quoted);
  const numbers = ratio(analysis.findings.flatMap((f) => f.evidence.flatMap((e) => [...e.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]).filter((n) => n.length >= 2))), (n) => text.includes(n));
  return { score: (cases + envs + numbers) / 3, unknown };
}

const mark = z.number().int().min(1).max(5);
export const RubricMarks = z.object({
  product_vs_tests: mark.describe('Judges the product and the tests separately, using classifications and failure signatures.'),
  per_environment: mark.describe('Treats each environment on its own terms and gives every environment an entry.'),
  tests_themselves: mark.describe('Looks at the tests: always failing, flaky, single status-code checks, never run, cadence.'),
  build_traceability: mark.describe('Says which build the results describe and flags results not tied to a build hash.'),
  actionable_suggestions: mark.describe('Ends in suggestions someone could act on this week, most valuable first, naming cases or environments.'),
});
export type RubricMarks = z.infer<typeof RubricMarks>;

export function usefulness(m: RubricMarks): number {
  const v = Object.values(m);
  return (v.reduce((s, x) => s + x, 0) / v.length - 1) / 4;
}
