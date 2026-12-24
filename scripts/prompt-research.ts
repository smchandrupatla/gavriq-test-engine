/**
 * Prompt research: an autoresearch-style loop (github.com/karpathy/autoresearch, adapted) that improves the fixer's
 * quality prompt against the fixed fixer-quality eval. Design: docs/superpowers/specs/2026-12-24-cookbook-evals-and-prompt-research-design.md
 *
 *   npx tsx scripts/prompt-research.ts fixer-quality --budget-usd <n> [--max-rounds 50] [--tag dec24] [--concurrency 2]
 *
 * - Works in its own worktree on a new branch prompt-research/<target>-<tag> made from origin/main (never local main).
 * - Each round, Claude proposes one edit to apps/fixer-agent/src/prompts/quality.ts (and nothing else); the driver applies
 *   it, checks the module still renders, commits, scores 40 dev cases, and keeps the commit only when the score beats the
 *   best by more than the noise of two baseline runs; otherwise it resets. Every attempt goes to results.tsv (untracked).
 * - Stops before a round that would not leave room for the final holdout within --budget-usd, at --max-rounds, or on Ctrl-C.
 * - Opens a DRAFT pull request only when the holdout beats the baseline by more than the margin. Never merges.
 * On the claude -p path the budget is the CLI's estimate at list prices (a stand-in for the shared login's usage).
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileTarget, runResearch, type ResearchDeps } from '../evals/lib/research.js';
import { callModel } from '../evals/lib/model.js';
import type { EvalRun } from '../evals/lib/runner.js';
import { psqlJson } from './evals/export.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGETS: Record<string, string> = { 'fixer-quality': 'apps/fixer-agent/src/prompts/quality.ts' };
const CO_AUTHOR = 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>';

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const target = args[0] ?? '';
const budgetUsd = Number(flag('budget-usd'));
const maxRounds = Number(flag('max-rounds') ?? 50);
const concurrency = Number(flag('concurrency') ?? 2);
const now = new Date();
const tag = flag('tag') ?? `${now.toLocaleString('en-US', { month: 'short' }).toLowerCase()}${now.getDate()}`;
const usage = 'usage: npx tsx scripts/prompt-research.ts fixer-quality --budget-usd <n> [--max-rounds 50] [--tag dec24] [--concurrency 2]';

function fail(message: string): never { console.error(message); process.exit(2); }
if (!TARGETS[target]) fail(`${usage}\nThe only target this round is fixer-quality.`);
if (!(budgetUsd > 0)) fail(`${usage}\n--budget-usd is required: the loop never runs without a spending limit.`);
if (!(maxRounds > 0) || !(concurrency > 0) || !/^[a-z0-9-]+$/.test(tag)) fail(usage);

const targetFile = TARGETS[target]!;
const branch = `prompt-research/${target}-${tag}`;
const dir = path.resolve(ROOT, '..', `gte-wt-research-${target}-${tag}`);
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
const gitOk = (cwd: string, ...a: string[]) => spawnSync('git', a, { cwd, stdio: 'ignore' }).status === 0;

git(ROOT, 'fetch', '-q', 'origin');
if (gitOk(ROOT, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`) || gitOk(ROOT, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`))
  fail(`Branch ${branch} already exists. Pick another --tag.`);
for (const needed of [targetFile, 'evals/fixer-quality/cases.jsonl', 'evals/program.md'])
  if (!gitOk(ROOT, 'cat-file', '-e', `origin/main:${needed}`))
    fail(`${needed} is not on origin/main yet. The loop starts from origin/main, so it can run only once the eval work is merged.`);
if (existsSync(dir)) fail(`${dir} already exists.`);

try {
  const busy = psqlJson<{ n: number }>('gavriq-test-engine-sit-console-db-1',
    `select json_build_object('n', count(*)) from fix_proposals where claimed_at > now() - interval '10 minutes'`);
  if (busy?.n) console.warn(`Note: the fixer agents claimed ${busy.n} proposal(s) in the last 10 minutes. They use the same claude login, so both will be slower.`);
} catch { /* the engine database is optional for the loop */ }

git(ROOT, 'worktree', 'add', '-q', '-b', branch, dir, 'origin/main');
symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
const tsv = path.join(dir, 'results.tsv');
writeFileSync(tsv, 'commit\tscore\tcost_usd\tstatus\tdescription\n');
const tsxCli = path.join(dir, 'node_modules/tsx/dist/cli.mjs');
const program = readFileSync(path.join(dir, 'evals/program.md'), 'utf8');

function tsxJson(scriptArgs: string[]): Promise<EvalRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [tsxCli, ...scriptArgs], { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => (out += String(d)));
    child.on('close', (code) => {
      const last = out.trim().split('\n').pop() ?? '';
      try { if (code) throw new Error(`exit ${code}`); resolve(JSON.parse(last) as EvalRun); } catch (e) { reject(new Error(`the eval failed (${(e as Error).message}): ${last.slice(0, 300)}`)); }
    });
  });
}
const score = (split: 'dev' | 'holdout') => tsxJson(['scripts/evals/run.ts', target, '--split', split, '--limit', '40', '--concurrency', String(concurrency), '--json']);

const deps: ResearchDeps = {
  // The checkout has CRLF line ends on Windows; the proposer sees and quotes LF text, and the file keeps its own.
  ...fileTarget(path.join(dir, targetFile)),
  checkTarget: async () => {
    const probe = `import { readFileSync } from 'node:fs';
      import { pathToFileURL } from 'node:url';
      import { claimFor } from '../fixer-quality/case.ts';
      const m = await import(pathToFileURL(${JSON.stringify(path.join(dir, targetFile))}).href);
      const c = JSON.parse(readFileSync('evals/fixer-quality/cases.jsonl', 'utf8').split('\\n')[0]);
      for (const p of [m.buildQualityPrompt(claimFor(c)), m.buildStabilityPrompt(claimFor({ ...c, focus: 'stability' }))])
        if (!p.includes('\\nCASE KEY:') || !p.includes('CURRENT CASE SOURCE:')) throw new Error('the prompt lost CASE KEY: or CURRENT CASE SOURCE:');`;
    const probeFile = path.join(dir, 'evals/runs/check-target.mts');
    mkdirSync(path.dirname(probeFile), { recursive: true });
    writeFileSync(probeFile, probe);
    const r = spawnSync(process.execPath, [tsxCli, probeFile], { cwd: dir, encoding: 'utf8' });
    return r.status === 0 ? null : `the edited prompt does not load or render: ${(r.stderr || r.stdout).trim().split('\n').slice(-3).join(' ').slice(0, 300)}`;
  },
  commit: (message) => { git(dir, 'add', '--', targetFile); git(dir, 'commit', '-q', '-m', `${message}\n\n${CO_AUTHOR}`); return git(dir, 'rev-parse', 'HEAD'); },
  resetTo: (commit) => { git(dir, 'reset', '-q', '--hard', commit); },
  head: () => git(dir, 'rev-parse', 'HEAD'),
  scoreDev: () => score('dev'),
  scoreHoldout: () => score('holdout'),
  propose: async ({ target: text, tsvTail, worst }) => {
    const reply = await callModel([
      `TARGET FILE (${targetFile}):`, text, '',
      'RESULTS SO FAR (results.tsv, newest last):', tsvTail || '(none yet)', '',
      'WHAT WENT WRONG ON THE CURRENT BEST PROMPT (lowest-scoring cases):',
      ...worst.map((w) => `- ${w.id}: ${w.points} points: ${w.reason}`), '',
      'Propose ONE edit now, as the JSON object described in your instructions.',
    ].join('\n'), { system: program, timeoutMs: 300_000 });
    return { text: reply.text, costUsd: reply.costUsd };
  },
  appendTsv: (row) => appendFileSync(tsv, row + '\n'),
  tsvTail: (lines) => readFileSync(tsv, 'utf8').trim().split('\n').slice(1).slice(-lines).join('\n'),
  log: (line) => console.log(`[prompt-research] ${new Date().toISOString()} ${line}`),
  // Any failure here (type check, push, gh) means no pull request; runResearch logs the reason and keeps the result.
  openDraftPr: async (summary) => {
    const check = spawnSync('npm', ['run', 'typecheck'], { cwd: dir, encoding: 'utf8', shell: process.platform === 'win32' });
    if (check.status !== 0) throw new Error('the type check failed on the best commit; the branch is kept locally');
    git(dir, 'push', '-q', '-u', 'origin', branch);
    const title = `Prompt research: fixer quality prompt (${tag})`;
    const body = `Kept edits to \`${targetFile}\` from \`scripts/prompt-research.ts\`, scored on the fixed fixer-quality eval (\`evals/fixer-quality/\`).\n\n${summary}\n\nThis is a draft on purpose: read the prompt change and mark it ready when it should reach the live fixer.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)`;
    console.log(execFileSync('gh', ['pr', 'create', '--draft', '--base', 'main', '--head', branch, '--title', title, '--body', body], { cwd: dir, encoding: 'utf8' }).trim());
    return true;
  },
};

const ac = new AbortController();
process.on('SIGINT', () => { console.log('Stopping after the current step.'); ac.abort(); });
deps.log(`worktree ${dir}, branch ${branch}, budget $${budgetUsd}, at most ${maxRounds} rounds`);
const result = await runResearch({ budgetUsd, maxRounds, signal: ac.signal }, deps).catch((e: Error) => { console.error(e.message); process.exit(1); });
console.log(JSON.stringify(result, null, 2));
const why: Record<string, string> = {
  unmeasured: 'the baseline lost more than one call in ten, so it measured nothing (see results.tsv)',
  'no-cost': 'an eval reported no cost for replies it got, so the spending limit could not see it',
};
console.log(result.prOpened ? 'A draft pull request is open.'
  : `No pull request: ${why[result.stopped] ?? (result.kept.length ? 'the final holdout did not beat the baseline by more than the margin, could not be scored, or the pull request step failed (see the log above and results.tsv)' : 'no edit was kept')}. The branch stays local in ${dir}.`);
