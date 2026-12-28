/** Runs the signed-in `claude` command on one folder: read and edit there, nothing else. */
import { defaultSpawn, readRuleFor, SECRET_READS, type SpawnLike } from '../../jira-worker/src/claude-run.js';
import { resolveClaudeBin } from '../../fixer-agent/src/claude-bin.js';

export interface Ran { ok: boolean; text: string; stderr: string; exitCode: number }

export function argsFor(dir: string, budgetUsd: number, readOnly = false): string[] {
  const read = readRuleFor(dir);
  if (!read) throw new Error(`${dir} cannot be given to the fix writer`);
  return [
    '-p', '--permission-mode', 'dontAsk',
    '--allowedTools', read, ...(readOnly ? [] : [read.replace(/^Read/, 'Edit')]),
    '--disallowedTools', ...(readOnly ? ['Edit', 'Write'] : []), 'Bash', 'PowerShell', 'WebFetch', 'WebSearch', 'NotebookEdit', 'Task', 'mcp__claude_ai_Atlassian_MCP', 'Edit(//**/.git*)', 'Edit(//**/.git/**)', ...SECRET_READS,
    '--strict-mcp-config', '--setting-sources', 'user',
    '--max-budget-usd', String(budgetUsd),
  ];
}

export function makeClaude(spawn: SpawnLike = defaultSpawn, env = process.env): (dir: string, prompt: string, readOnly?: boolean) => Promise<Ran> {
  const budget = Math.max(0.5, Number(env.WORK_BUDGET_USD) || 5);
  const timeoutMs = Math.max(1, Number(env.WORK_WRITER_MINUTES) || 30) * 60_000;
  return async (dir, prompt, readOnly) => {
    // The writer needs its own sign-in, and nothing the builder holds for the engine or Jira.
    const own = Object.fromEntries(Object.entries(env).filter(([k]) => !/^(WORK_JIRA_|WORKER_API_KEY|JIRA_|DATABASE_URL|TRIGGER_API_KEYS|GH_TOKEN|GITHUB_TOKEN)/.test(k)));
    const r = await spawn(resolveClaudeBin(), argsFor(dir, budget, readOnly), { cwd: dir, timeoutMs, input: prompt, env: own });
    return { ok: r.exitCode === 0, text: r.stdout.trim(), stderr: r.stderr.trim(), exitCode: r.exitCode };
  };
}
