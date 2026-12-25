/**
 * The prompt-research loop (karpathy/autoresearch, adapted; design 2026-12-24): one editable file, a fixed eval, keep an
 * edit only when the dev score beats the best by more than the noise, log every attempt, and stop within the budget.
 * Everything with side effects is a dependency, so the order of decisions can be tested on its own
 * (tests/prompt-research.test.ts). scripts/prompt-research.ts wires git, the eval and Claude to it.
 * An eval that lost more than one call in ten, or that reports no cost for replies it got, is not used: the first is
 * not a measurement of the prompt, the second would make the spending limit blind.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { measured, type EvalRun } from './runner.js';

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

/** The target file read with LF line ends (what the proposer sees and quotes) and written back with the file's own. */
export function fileTarget(file: string): Pick<ResearchDeps, 'readTarget' | 'writeTarget'> {
  return {
    readTarget: () => readFileSync(file, 'utf8').replace(/\r\n/g, '\n'),
    writeTarget: (text) => {
      const crlf = readFileSync(file, 'utf8').includes('\r\n');
      writeFileSync(file, crlf ? text.replace(/\r?\n/g, '\r\n') : text);
    },
  };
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
  /** unmeasured: the baseline lost too many calls; no-cost: an eval reported no cost for replies it got. */
  stopped: 'budget' | 'max-rounds' | 'signal' | 'unmeasured' | 'no-cost';
  kept: string[];
}

export const tsvRow = (commit: string, score: number, cost: number, status: string, description: string) =>
  [commit.slice(0, 7), score.toFixed(3), cost.toFixed(4), status, description.replace(/[\t\r\n]+/g, ' ').trim()].join('\t');

/** Why a run cannot be used, or null. */
function unusable(r: EvalRun): { stop: 'unmeasured' | 'no-cost'; why: string } | null {
  if (!measured(r)) return { stop: 'unmeasured', why: `not a measurement: ${r.errors} of ${r.n} calls failed` };
  if (r.n > r.errors && !(r.cost_usd > 0)) return { stop: 'no-cost', why: `the eval reported no cost for ${r.n - r.errors} replies, so the spending limit cannot see it` };
  return null;
}

const figures = (r: EvalRun) => {
  const o = r.outcomes ?? {};
  return `${o.rewrite ?? 0} / ${o.no_change ?? 0} / ${o.gate_failed ?? 0} | ${r.invented ?? 0} | ${(r.mean_gain ?? 0).toFixed(1)}`;
};

export async function runResearch(opts: { budgetUsd: number; maxRounds: number; signal?: AbortSignal }, deps: ResearchDeps): Promise<ResearchResult> {
  const base = deps.head();
  let spent = 0;
  const result: ResearchResult = {
    baseline: { dev: 0, holdout: null }, best: { commit: base, dev: 0, holdout: null },
    margin: 0, rounds: 0, spent: 0, prOpened: false, stopped: 'budget', kept: [],
  };
  const done = (stopped: ResearchResult['stopped']) => ({ ...result, spent, stopped });

  const fits = (estimate: number) => spent + estimate <= opts.budgetUsd;
  const baselineStep = async (label: string, score: () => Promise<EvalRun>) => {
    const r = await score(); spent += r.cost_usd;
    const bad = unusable(r);
    if (bad) { deps.appendTsv(tsvRow(base, r.score, r.cost_usd, 'crash', `${label}: ${bad.why}`)); deps.log(`${label}: ${bad.why}`); }
    return { r, bad };
  };

  // Baseline: dev twice (their spread is the noise), holdout once (also 40 cases, so estimated at one dev run).
  // Each eval starts only if the budget can pay for it.
  const s1 = await baselineStep('baseline dev', deps.scoreDev);
  if (s1.bad) return done(s1.bad.stop);
  const d1 = s1.r;
  result.baseline.dev = d1.score;
  if (!fits(d1.cost_usd)) return done('budget');
  const s2 = await baselineStep('baseline dev', deps.scoreDev);
  if (s2.bad) return done(s2.bad.stop);
  const d2 = s2.r;
  result.baseline.dev = (d1.score + d2.score) / 2;
  result.margin = Math.max(Math.abs(d1.score - d2.score), 1 / Math.max(1, d1.n));
  if (!fits(d1.cost_usd)) return done('budget');
  const s3 = await baselineStep('baseline holdout', deps.scoreHoldout);
  if (s3.bad) return done(s3.bad.stop);
  const h0 = s3.r;
  result.baseline.holdout = h0.score;
  const baselineCost = d1.cost_usd + d2.cost_usd + h0.cost_usd;
  deps.appendTsv(tsvRow(base, result.baseline.dev, baselineCost, 'keep', 'baseline'));
  deps.log(`baseline dev ${result.baseline.dev.toFixed(3)} (margin ${result.margin.toFixed(3)}), holdout ${h0.score.toFixed(3)}, spent ${spent.toFixed(2)}`);

  let best = result.baseline.dev, bestCommit = base, bestRun = d1, worst = d1.worst.length ? d1.worst : d2.worst;
  const roundCosts: number[] = [];
  let stopped: ResearchResult['stopped'];
  for (;;) {
    if (opts.signal?.aborted) { stopped = 'signal'; break; }
    if (result.rounds >= opts.maxRounds) { stopped = 'max-rounds'; break; }
    // The final holdout must still fit, so a round starts only if it and the holdout fit in what is left. A round is
    // estimated at the largest one so far (never less than one dev run): an average lets one long proposal overspend.
    const nextRound = Math.max(d1.cost_usd, ...roundCosts);
    if (!fits(nextRound + h0.cost_usd)) { stopped = 'budget'; break; }
    result.rounds++;
    let cost = 0;
    let stopNow: ResearchResult['stopped'] | null = null;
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
      const bad = unusable(run);
      if (bad) { if (bad.stop === 'no-cost') stopNow = 'no-cost'; throw new Error(bad.why); }
      if (run.score > best + result.margin) {
        best = run.score; bestCommit = commit; bestRun = run; worst = run.worst;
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
    if (stopNow) { stopped = stopNow; break; }
  }

  result.best = { commit: bestCommit, dev: best, holdout: null };
  if (bestCommit !== base) {
    // The final holdout decides the pull request; whatever happens to it is a results row before anything else.
    let h: EvalRun | null = null;
    try {
      h = await deps.scoreHoldout(); spent += h.cost_usd;
      const bad = unusable(h);
      if (bad) { deps.appendTsv(tsvRow(bestCommit, h.score, h.cost_usd, 'crash', `final holdout: ${bad.why}`)); deps.log(`final holdout: ${bad.why}`); h = null; }
    } catch (err) {
      deps.appendTsv(tsvRow(bestCommit, 0, 0, 'crash', `final holdout: ${(err as Error).message}`));
      deps.log(`final holdout: crash: ${(err as Error).message}`);
    }
    if (h) {
      result.best.holdout = h.score;
      const beats = h.score > h0.score + result.margin;
      deps.appendTsv(tsvRow(bestCommit, h.score, h.cost_usd, 'holdout', `final holdout of the best commit (baseline ${h0.score.toFixed(3)}, margin ${result.margin.toFixed(3)}): ${beats ? 'beats it' : 'does not beat it'}`));
      deps.log(`final holdout ${h.score.toFixed(3)} against baseline ${h0.score.toFixed(3)} + margin ${result.margin.toFixed(3)}`);
      if (beats) {
        result.prOpened = await deps.openDraftPr([
          '| | dev | holdout | holdout replies: rewrite / NO_CHANGE / gate failed | invented values | mean quality gain |',
          '|---|---|---|---|---|---|',
          `| baseline | ${result.baseline.dev.toFixed(3)} | ${h0.score.toFixed(3)} | ${figures(h0)} |`,
          `| best (${bestCommit.slice(0, 7)}) | ${best.toFixed(3)} | ${h.score.toFixed(3)} | ${figures(h)} |`,
          '', `On dev, the best commit's run: ${figures(bestRun).replace(/ \| /g, ' · ')} (rewrite / NO_CHANGE / gate failed · invented · mean gain).`,
          '', `Noise margin ${result.margin.toFixed(3)} · ${result.rounds} rounds · spent $${spent.toFixed(2)} (${d1.cost_kind === 'billed' ? 'billed by the API' : "the CLI's estimate at list prices, not money spent"})`,
          '', 'Kept edits:', ...result.kept.map((k) => `- ${k}`),
        ].join('\n')).catch((err: Error) => { deps.log(`no pull request: ${err.message}`); return false; });
      }
    }
  }
  return { ...result, spent, stopped };
}
