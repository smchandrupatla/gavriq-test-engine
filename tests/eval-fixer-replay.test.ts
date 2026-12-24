/**
 * Replays history through the scorer: a rewrite that survived three real runs is the best answer the eval knows of,
 * so it must score the full label weight. If it does not, the scorer is penalising proven values and a prompt-research
 * loop would learn to decline.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreCase } from '../evals/fixer-quality/scorer.js';
import type { FixerEvalCase } from '../evals/fixer-quality/case.js';

const CASES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../evals/fixer-quality/cases.jsonl');
const proven = readFileSync(CASES, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as FixerEvalCase).filter((c) => c.proven_after);

test('every proven rewrite that passes today\'s gate scores the full label weight', () => {
  assert.ok(proven.length > 100, `only ${proven.length} cases carry a proven rewrite`);
  const scored = proven.map((c) => ({ c, s: scoreCase(c, c.proven_after!) }));
  const rewrites = scored.filter(({ s }) => s.outcome === 'rewrite');
  // Today's gate is stricter than when some were applied (the plain-language rule on objectives); a few may fail it.
  assert.ok(rewrites.length >= proven.length * 0.9, `only ${rewrites.length} of ${proven.length} proven rewrites pass today's gate`);
  const short = rewrites.filter(({ s }) => s.points < 1).map(({ c, s }) => `${c.id}: ${s.points} (${s.invented.join(' | ')})`);
  assert.deepEqual(short, []);
  const mean = scored.reduce((a, { s }) => a + s.points, 0) / scored.length;
  console.log(`replay of ${proven.length} proven rewrites: ${rewrites.length} pass today's gate, mean ${mean.toFixed(3)}`);
});
