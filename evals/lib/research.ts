/**
 * The prompt-research loop (karpathy/autoresearch, adapted; design 2026-12-24): one editable file, a fixed eval, keep an
 * edit only when the dev score beats the best by more than the noise, log every attempt, and stop within the budget.
 * Everything with side effects is a dependency, so the order of decisions can be tested on its own
 * (tests/prompt-research.test.ts). scripts/prompt-research.ts wires git, the eval and Claude to it.
 */
import type { EvalRun } from './runner.js';

export interface Edit { description: string; before: string; after: string }

export function parseEdit(text: string): Edit {
  const first = text.indexOf('{'), last = text.lastIndexOf('}');
  if (first < 0 || last <= first) throw new Error('the reply held no JSON edit');
  const e = JSON.parse(text.slice(first, last + 1)) as Partial<Edit>;
  if (typeof e.description !== 'string' || typeof e.before !== 'string' || typeof e.after !== 'string' || !e.before)
    throw new Error('the edit needs description, before (not empty) and after, all text');
  return { description: e.description, before: e.before, after: e.after };
}

export function applyEdit(fileText: string, e: Edit): string {
  if (fileText.split(e.before).length !== 2) throw new Error('the edit must match exactly once');
  const out = fileText.replace(e.before, () => e.after);
  if (out === fileText) throw new Error('the edit changes nothing');
  return out;
}

export interface ResearchDeps {
  readTarget(): string;
  writeTarget(text: string): void;
  /** null when the edited prompt module still loads and renders; otherwise what is wrong. */
  checkTarget(): Promise<string | null>;
  commit(message: string): string;
  resetTo(commit: string): void;
  head(): string;
  scoreDev(): Promise<EvalRun>;
  scoreHoldout(): Promise<EvalRun>;
  propose(ctx: { target: string; tsvTail: string; worst: EvalRun['worst'] }): Promise<{ text: string; costUsd: number }>;
  appendTsv(row: string): void;
  tsvTail(lines: number): string;
  log(line: string): void;
  /** true when a draft pull request was opened. */
  openDraftPr(summary: string): Promise<boolean>;
}

export interface ResearchResult {
  baseline: { dev: number; holdout: number | null };
  best: { commit: string; dev: number; holdout: number | null };
  margin: number;
  rounds: number;
  spent: number;
  prOpened: boolean;
  stopped: 'budget' | 'max-rounds' | 'signal';
  kept: string[];
}

export const tsvRow = (commit: string, score: number, cost: number, status: string, description: string) =>
  [commit.slice(0, 7), score.toFixed(3), cost.toFixed(4), status, description.replace(/[\t\r\n]+/g, ' ').trim()].join('\t');

export async function runResearch(opts: { budgetUsd: number; maxRounds: number; signal?: AbortSignal }, deps: ResearchDeps): Promise<ResearchResult> {
  const base = deps.head();
  let spent = 0;
  const result: ResearchResult = {
    baseline: { dev: 0, holdout: null }, best: { commit: base, dev: 0, holdout: null },
    margin: 0, rounds: 0, spent: 0, prOpened: false, stopped: 'budget', kept: [],
  };
  const done = (stopped: ResearchResult['stopped']) => ({ ...result, spent, stopped });

  // Baseline: dev twice (their spread is the noise), holdout once.
  const d1 = await deps.scoreDev(); spent += d1.cost_usd;
  result.baseline.dev = d1.score;
  if (spent >= opts.budgetUsd) return done('budget');
  const d2 = await deps.scoreDev(); spent += d2.cost_usd;
  result.baseline.dev = (d1.score + d2.score) / 2;
  result.margin = Math.max(Math.abs(d1.score - d2.score), 1 / Math.max(1, d1.n));
  if (spent >= opts.budgetUsd) return done('budget');
  const h0 = await deps.scoreHoldout(); spent += h0.cost_usd;
  result.baseline.holdout = h0.score;
  const baselineCost = d1.cost_usd + d2.cost_usd + h0.cost_usd;
  deps.appendTsv(tsvRow(base, result.baseline.dev, baselineCost, 'keep', 'baseline'));
  deps.log(`baseline dev ${result.baseline.dev.toFixed(3)} (margin ${result.margin.toFixed(3)}), holdout ${h0.score.toFixed(3)}, spent ${spent.toFixed(2)}`);
  if (spent >= opts.budgetUsd) return done('budget');

  let best = result.baseline.dev, bestCommit = base, worst = d1.worst.length ? d1.worst : d2.worst;
  const roundCosts: number[] = [];
  let stopped: ResearchResult['stopped'];
  for (;;) {
    if (opts.signal?.aborted) { stopped = 'signal'; break; }
    if (result.rounds >= opts.maxRounds) { stopped = 'max-rounds'; break; }
    // The final holdout must still fit, so a round starts only if it and the holdout fit in what is left.
    const nextRound = roundCosts.length ? roundCosts.reduce((s, c) => s + c, 0) / roundCosts.length : d1.cost_usd;
    if (spent + nextRound + h0.cost_usd > opts.budgetUsd) { stopped = 'budget'; break; }
    result.rounds++;
    let cost = 0;
    try {
      const proposal = await deps.propose({ target: deps.readTarget(), tsvTail: deps.tsvTail(20), worst });
      cost += proposal.costUsd;
      const e = parseEdit(proposal.text);
      deps.writeTarget(applyEdit(deps.readTarget(), e));
      const problem = await deps.checkTarget();
      if (problem) throw new Error(problem);
      const commit = deps.commit(e.description);
      const run = await deps.scoreDev();
      cost += run.cost_usd;
      if (run.score > best + result.margin) {
        best = run.score; bestCommit = commit; worst = run.worst;
        result.kept.push(e.description);
        deps.appendTsv(tsvRow(commit, run.score, cost, 'keep', e.description));
      } else {
        deps.resetTo(bestCommit);
        deps.appendTsv(tsvRow(commit, run.score, cost, 'discard', e.description));
      }
      deps.log(`round ${result.rounds}: ${run.score.toFixed(3)} (best ${best.toFixed(3)}) ${e.description}`);
    } catch (err) {
      deps.resetTo(bestCommit);
      deps.appendTsv(tsvRow(deps.head(), 0, cost, 'crash', (err as Error).message));
      deps.log(`round ${result.rounds}: crash: ${(err as Error).message}`);
    }
    spent += cost;
    roundCosts.push(cost);
  }

  result.best = { commit: bestCommit, dev: best, holdout: null };
  if (bestCommit !== base) {
    const h = await deps.scoreHoldout(); spent += h.cost_usd;
    result.best.holdout = h.score;
    if (h.score > h0.score + result.margin) {
      result.prOpened = await deps.openDraftPr([
        '| | dev | holdout |', '|---|---|---|',
        `| baseline | ${result.baseline.dev.toFixed(3)} | ${h0.score.toFixed(3)} |`,
        `| best (${bestCommit.slice(0, 7)}) | ${best.toFixed(3)} | ${h.score.toFixed(3)} |`,
        '', `Noise margin ${result.margin.toFixed(3)} · ${result.rounds} rounds · spent $${spent.toFixed(2)} (${d1.cost_kind === 'billed' ? 'billed by the API' : "the CLI's estimate at list prices, not money spent"})`,
        '', 'Kept edits:', ...result.kept.map((k) => `- ${k}`),
      ].join('\n'));
    }
  }
  return { ...result, spent, stopped };
}
