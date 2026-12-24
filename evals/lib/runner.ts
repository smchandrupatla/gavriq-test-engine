/**
 * Runs an eval: renders each case's prompt with the prompt module under test, asks the model with bounded parallelism,
 * scores every reply, and sums up. A case whose call fails scores 0 with the reason and counts as an error; the run
 * goes on. A run with more than one error in ten is not a measurement of the prompt (see measured()).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { callModel, type ModelReply } from './model.js';
import { sample, splitOf, type Split } from './split.js';
import { claimFor, type FixerEvalCase } from '../fixer-quality/case.js';
import { scoreCase, type CaseScore } from '../fixer-quality/scorer.js';
import type { ClaimPayload } from '../../apps/fixer-agent/src/prompts/quality.js';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { analystRequest } from '../../apps/api/src/insights/analyst.js';
import type { PreviousReview } from '../../apps/api/src/insights/analysis.js';
import type { Snapshot } from '../../apps/api/src/insights/snapshot.js';
import { grounding, RubricMarks, usefulness } from '../insights-review/scorer.js';
import { costFromUsage } from './model.js';
import type { Label } from './labels.js';

/** What every eval's per-case result has in common. */
export interface Scored { id: string; label: Label; points: number; reason: string }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export interface EvalRun<C extends Scored = Scored> {
  target: string; split: Split; n: number; score: number;
  cost_usd: number; cost_kind: 'estimate' | 'billed';
  by_label: Record<string, { n: number; score: number }>;
  /** Cases whose model call failed; they score 0 and are left out of worst. */
  errors: number;
  /** The lowest-scoring cases whose call succeeded: what the prompt got wrong. */
  worst: Array<{ id: string; points: number; reason: string }>;
  /** fixer-quality only: how the replies ended, values invented across all rewrites, mean quality-score gain of rewrites. */
  outcomes?: Record<string, number>; invented?: number; mean_gain?: number;
  cases: C[];
  model: string; started_at: string; seconds: number;
}

export const MAX_ERROR_SHARE = 0.1;

/** Whether the run measured the prompt: at most one case in ten lost to a failed call. */
export function measured(run: Pick<EvalRun, 'n' | 'errors'>): boolean {
  return run.n > 0 && run.errors <= run.n * MAX_ERROR_SHARE;
}

export function readJsonl<T>(file: string): T[] {
  return readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as T);
}

/** Runs fn over items with at most `limit` in flight, keeping the order of results. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]!); } };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

export function summarise<C extends Scored>(target: string, split: Split, cases: C[], replies: Array<ModelReply | null>, started: number): EvalRun<C> {
  const by_label: EvalRun['by_label'] = {};
  for (const c of cases) {
    const b = (by_label[c.label] ??= { n: 0, score: 0 });
    b.score = (b.score * b.n + c.points) / (b.n + 1);
    b.n++;
  }
  const got = replies.filter((r): r is ModelReply => r !== null);
  const models = new Map<string, number>();
  for (const r of got) models.set(r.model, (models.get(r.model) ?? 0) + 1);
  return {
    target, split, n: cases.length,
    score: cases.length ? cases.reduce((s, c) => s + c.points, 0) / cases.length : 0,
    cost_usd: got.reduce((s, r) => s + r.costUsd, 0),
    cost_kind: got.some((r) => r.costKind === 'billed') ? 'billed' : 'estimate',
    by_label,
    errors: replies.filter((r) => r === null).length,
    worst: cases.filter((_, i) => replies[i] !== null).sort((a, b) => a.points - b.points || (a.id < b.id ? -1 : 1)).slice(0, 5).map(({ id, points, reason }) => ({ id, points, reason })),
    cases,
    model: [...models.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'unknown',
    started_at: new Date(started).toISOString(),
    seconds: Math.round((Date.now() - started) / 1000),
  };
}

export async function runFixerEval(opts: {
  split: Split; limit: number | 'all'; concurrency: number; promptModule?: string;
  call?: (prompt: string) => Promise<ModelReply>; casesPath?: string;
}): Promise<EvalRun<CaseScore>> {
  const started = Date.now();
  const all = readJsonl<FixerEvalCase>(opts.casesPath ?? path.join(ROOT, 'evals/fixer-quality/cases.jsonl'));
  const chosen = opts.limit === 'all' ? all.filter((c) => splitOf(c.id) === opts.split) : sample(all, opts.split, opts.limit);
  const mod = await import(pathToFileURL(path.resolve(opts.promptModule ?? path.join(ROOT, 'apps/fixer-agent/src/prompts/quality.ts'))).href) as {
    buildQualityPrompt: (c: ClaimPayload) => string; buildStabilityPrompt: (c: ClaimPayload) => string;
  };
  const call = opts.call ?? ((p: string) => callModel(p));
  const results = await mapLimit(chosen, opts.concurrency, async (c) => {
    const claim = claimFor(c);
    try {
      const prompt = c.focus === 'stability' ? mod.buildStabilityPrompt(claim) : mod.buildQualityPrompt(claim);
      const reply = await call(prompt);
      return { score: scoreCase(c, reply.text), reply };
    } catch (e) {
      const score: CaseScore = { id: c.id, label: c.label, outcome: 'error', points: 0, reason: (e as Error).message.slice(0, 300), invented: [], gain: 0 };
      return { score, reply: null };
    }
  });
  const run = summarise('fixer-quality', opts.split, results.map((r) => r.score), results.map((r) => r.reply), started);
  const outcomes: Record<string, number> = {};
  for (const c of run.cases) outcomes[c.outcome] = (outcomes[c.outcome] ?? 0) + 1;
  const rewrites = run.cases.filter((c) => c.outcome === 'rewrite');
  return {
    ...run, outcomes,
    invented: run.cases.reduce((n, c) => n + c.invented.length, 0),
    mean_gain: rewrites.length ? rewrites.reduce((g, c) => g + c.gain, 0) / rewrites.length : 0,
  };
}

export interface InsightsEvalCase { id: string; label: Label; focus: string; snapshot: Snapshot; previous: PreviousReview | null }

const GRADER_MODEL = 'claude-opus-5-5';

/**
 * Production writes the review through the API with structured output and a separate system prompt, so this eval does too;
 * an imitation through `claude -p` would mostly measure JSON formatting.
 */
export async function runInsightsEval(opts: { split: Split; limit: number | 'all'; concurrency?: number; casesPath?: string }): Promise<EvalRun> {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('The insights eval needs ANTHROPIC_API_KEY: production runs it through the API with structured output.');
  const started = Date.now();
  const all = readJsonl<InsightsEvalCase>(opts.casesPath ?? path.join(ROOT, 'evals/insights-review/cases.jsonl'));
  const chosen = opts.limit === 'all' ? all.filter((c) => splitOf(c.id) === opts.split) : sample(all, opts.split, opts.limit);
  const rubric = readFileSync(path.join(ROOT, 'evals/insights-review/rubric.md'), 'utf8');
  const client = new Anthropic();
  const results = await mapLimit(chosen, opts.concurrency ?? 2, async (c) => {
    try {
      const response = await client.beta.messages.parse(analystRequest(c.snapshot, c.previous));
      let cost = costFromUsage(response.model, response.usage);
      const reply = (costUsd: number): ModelReply => ({ text: '', costUsd, model: response.model, costKind: 'billed' });
      if (response.stop_reason !== 'end_turn' || !response.parsed_output)
        return { score: { id: c.id, label: c.label, points: 0, reason: `no usable review (stop reason ${response.stop_reason})` }, reply: reply(cost) };
      const g = grounding(c.snapshot, response.parsed_output);
      const graded = await client.beta.messages.parse({
        model: GRADER_MODEL, max_tokens: 4000,
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
        system: [{ type: 'text', text: rubric, cache_control: { type: 'ephemeral' } }],
        output_config: { effort: 'medium', format: betaZodOutputFormat(RubricMarks) },
        messages: [{ role: 'user', content: `<snapshot>\n${JSON.stringify(c.snapshot)}\n</snapshot>\n\n<review>\n${JSON.stringify(response.parsed_output)}\n</review>\n\nMark the review.` }],
      });
      cost += costFromUsage(graded.model, graded.usage);
      if (!graded.parsed_output) return { score: { id: c.id, label: c.label, points: 0.5 * g.score, reason: 'the grader gave no marks' }, reply: reply(cost) };
      const u = usefulness(graded.parsed_output);
      return {
        score: { id: c.id, label: c.label, points: 0.5 * g.score + 0.5 * u, reason: `grounding ${g.score.toFixed(2)}${g.unknown.length ? ` (not in the snapshot: ${g.unknown.slice(0, 5).join(', ')})` : ''}, usefulness ${u.toFixed(2)}` },
        reply: reply(cost),
      };
    } catch (e) {
      return { score: { id: c.id, label: c.label, points: 0, reason: (e as Error).message.slice(0, 300) }, reply: null };
    }
  });
  return summarise('insights-review', opts.split, results.map((r) => r.score), results.map((r) => r.reply), started);
}
