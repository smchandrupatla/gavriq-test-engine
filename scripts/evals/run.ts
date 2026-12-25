/**
 * Scores a prompt on an eval and prints one summary line.
 *   npx tsx scripts/evals/run.ts <fixer-quality|insights-review> --split dev|holdout [--limit 40|all] [--concurrency 2]
 *                                [--prompt-module path] [--json]
 * The full result goes to evals/runs/<target>-<split>-<time>.json (git-ignored). With --json the last line printed is
 * the summary as JSON (everything but the per-case list), which is what scripts/prompt-research.ts reads.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runFixerEval, runInsightsEval, type EvalRun } from '../../evals/lib/runner.js';
import type { Split } from '../../evals/lib/split.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const flag = (name: string, dflt: string) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1]! : dflt; };
const target = args[0] ?? '';
const split = flag('split', 'dev') as Split;
const limitArg = flag('limit', '40');
const limit = limitArg === 'all' ? 'all' as const : Number(limitArg);
const concurrency = Number(flag('concurrency', '2'));
const promptModule = args.includes('--prompt-module') ? flag('prompt-module', '') : undefined;

const RUNNERS: Record<string, () => Promise<EvalRun>> = {
  'fixer-quality': () => runFixerEval({ split, limit, concurrency, promptModule }),
  'insights-review': () => runInsightsEval({ split, limit, concurrency }),
};

const run = RUNNERS[target];
if (!run || !['dev', 'holdout'].includes(split) || (limit !== 'all' && !(limit > 0)) || !(concurrency > 0)) {
  console.error(`usage: npx tsx scripts/evals/run.ts <${Object.keys(RUNNERS).join('|')}> --split dev|holdout [--limit 40|all] [--concurrency 2] [--prompt-module path] [--json]`);
  process.exit(2);
}
const result = await run().catch((e: Error) => { console.error(e.message); process.exit(1); });
const dir = path.join(ROOT, 'evals/runs');
mkdirSync(dir, { recursive: true });
const file = path.join(dir, `${target}-${split}-${result.started_at.replace(/[:.]/g, '-')}.json`);
writeFileSync(file, JSON.stringify(result, null, 2));
const { cases: _cases, ...summary } = result;
if (args.includes('--json')) console.log(JSON.stringify({ ...summary, file }));
else console.log(`score=${result.score.toFixed(3)} n=${result.n} errors=${result.errors}${result.outcomes ? ` outcomes=${Object.entries(result.outcomes).map(([k, v]) => `${k}:${v}`).join(',')} invented=${result.invented} mean_gain=${result.mean_gain!.toFixed(1)}` : ''} cost_usd=${result.cost_usd.toFixed(2)} (${result.cost_kind}) model=${result.model} seconds=${result.seconds} file=${path.relative(ROOT, file)}`);
