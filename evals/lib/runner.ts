/**
 * Runs an eval: renders each case's prompt with the prompt module under test, asks the model with bounded parallelism,
 * scores every reply, and sums up. A case whose call fails scores 0 with the reason; the run goes on.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { callModel, type ModelReply } from './model.js';
import { sample, splitOf, type Split } from './split.js';
import { claimFor, type FixerEvalCase } from '../fixer-quality/case.js';
import { scoreCase, type CaseScore } from '../fixer-quality/scorer.js';
import type { ClaimPayload } from '../../apps/fixer-agent/src/prompts/quality.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export interface EvalRun {
  target: string; split: Split; n: number; score: number;
  cost_usd: number; cost_kind: 'estimate' | 'billed';
  by_label: Record<string, { n: number; score: number }>;
  worst: Array<{ id: string; points: number; reason: string }>;
  cases: CaseScore[];
  model: string; started_at: string; seconds: number;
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

export function summarise(target: string, split: Split, cases: CaseScore[], replies: Array<ModelReply | null>, started: number): EvalRun {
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
    worst: [...cases].sort((a, b) => a.points - b.points || (a.id < b.id ? -1 : 1)).slice(0, 5).map(({ id, points, reason }) => ({ id, points, reason })),
    cases,
    model: [...models.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'unknown',
    started_at: new Date(started).toISOString(),
    seconds: Math.round((Date.now() - started) / 1000),
  };
}

export async function runFixerEval(opts: {
  split: Split; limit: number | 'all'; concurrency: number; promptModule?: string;
  call?: (prompt: string) => Promise<ModelReply>; casesPath?: string;
}): Promise<EvalRun> {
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
  return summarise('fixer-quality', opts.split, results.map((r) => r.score), results.map((r) => r.reply), started);
}
