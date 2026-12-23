import { spawn as spawnChild, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { resolveClaudeBin } from '../../fixer-agent/src/claude-bin.js';

/**
 * How the Jira worker runs a headless Claude (`claude -p`).
 *
 * The worker itself holds no Jira credentials: Jira is reached only through the claude.ai Atlassian connector, from inside
 * a Claude run. So every stage that touches Jira or code is one `claude -p` process, and what that process may do is fixed
 * here by `toolsFor(stage)`, not by anything written in a prompt (and so never by text that came from a Jira issue).
 *
 * Everything that starts a process or reads the clock is injectable, so no test starts a real Claude.
 */

export type StageName = 'pick' | 'review' | 'claim' | 'implement' | 'diff-review' | 'record' | 'close' | 'read-back';

export interface RunResult {
  ok: boolean;
  /** Trimmed standard output. Empty after a timeout. */
  text: string;
  exitCode: number;
  /** Set when the run was refused (run ceiling reached) and no process was started. */
  notRun?: boolean;
}

export type Runner = (o: {
  stage: StageName;
  prompt: string;
  cwd?: string;
  addDirs?: string[];
  budgetUsd: number;
  timeoutMs: number;
}) => Promise<RunResult>;

export type SpawnLike = (
  cmd: string,
  args: string[],
  opts: { cwd?: string; timeoutMs: number; input: string },
) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

// ---------------------------------------------------------------- tool lists

const ATLASSIAN = 'mcp__claude_ai_Atlassian_MCP__';
const JIRA_READ = ['searchJiraIssuesUsingJql', 'getJiraIssue', 'listJiraIssueComments'].map((t) => ATLASSIAN + t);
const jira = (...writes: string[]): string[] => [...JIRA_READ, ...writes.map((t) => ATLASSIAN + t)];

const TOOLS: Record<StageName, readonly string[]> = {
  pick: jira(),
  'read-back': jira(),
  review: jira('editJiraIssue', 'addOrEditJiraIssueComment'),
  claim: jira('addOrEditJiraIssueComment', 'transitionJiraIssue'),
  record: jira('addOrEditJiraIssueComment', 'transitionJiraIssue'),
  close: jira('addOrEditJiraIssueComment', 'transitionJiraIssue'),
  // The code stages never see Jira, never push, and have no gh or docker: only the loop opens pull requests.
  implement: [
    'Read', 'Edit', 'Write', 'Grep', 'Glob',
    'Bash(git add:*)', 'Bash(git commit:*)', 'Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)',
    'Bash(npm:*)', 'Bash(npx:*)', 'Bash(node:*)',
  ],
  'diff-review': ['Read', 'Grep', 'Glob', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)'],
};

/** The tools a stage may use, as a fresh array each time. */
export function toolsFor(stage: StageName): string[] {
  const tools = TOOLS[stage];
  if (!tools) throw new Error(`unknown stage: ${String(stage)}`);
  return [...tools];
}

// ---------------------------------------------------------------- the real process

/** The exit code of a run that was killed for taking too long (the same number `timeout(1)` uses). */
const TIMEOUT_EXIT_CODE = 124;

/** A .cmd shim (an npm install of claude) can only start through the shell; quote every argument so `Bash(git add:*)` survives. */
const quote = (s: string): string => `"${s.replace(/"/g, '\\"')}"`;

function killTree(pid: number | undefined, kill: () => void): void {
  if (process.platform === 'win32' && pid !== undefined) {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    kill();
  }
}

/**
 * Starts `cmd`, writes `input` to its stdin and waits for it. Never rejects: a command that cannot start gives exit code
 * 127 with the reason in `stderr`; one still running after `timeoutMs` is killed (with its children) and gives exit code
 * 124 and no output.
 */
export const defaultSpawn: SpawnLike = (cmd, args, opts) =>
  new Promise((resolve) => {
    let timer: NodeJS.Timeout | undefined;
    let finished = false;
    const finish = (r: { exitCode: number; stdout: string; stderr: string }): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(r);
    };
    const shell = process.platform === 'win32' && !/\.exe$/i.test(cmd);
    let child: ChildProcessWithoutNullStreams;
    try {
      // Through the shell the command line is built here, quoted, rather than handed over as args (Node warns about that).
      child = shell
        ? spawnChild([cmd, ...args].map(quote).join(' '), { cwd: opts.cwd, windowsHide: true, shell: true, stdio: ['pipe', 'pipe', 'pipe'] })
        : spawnChild(cmd, args, { cwd: opts.cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      return finish({ exitCode: 127, stdout: '', stderr: (e as Error).message });
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid, () => child.kill('SIGKILL'));
    }, opts.timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
    child.stdin.on('error', () => { /* the process ended before reading everything; its exit code says what happened */ });
    child.on('error', (e) => finish({ exitCode: 127, stdout: '', stderr: e.message }));
    child.on('close', (code) => {
      if (timedOut) finish({ exitCode: TIMEOUT_EXIT_CODE, stdout: '', stderr: `timed out after ${opts.timeoutMs} ms` });
      else finish({ exitCode: code ?? 1, stdout, stderr });
    });
    child.stdin.end(opts.input);
  });

// ---------------------------------------------------------------- budget and breaker

const HOUR_MS = 60 * 60 * 1000;

/** At most `maxPerHour` Claude runs in any rolling 60 minutes (the `--run-ceiling` option). */
export class RunBudget {
  private readonly noted: number[] = [];

  constructor(readonly maxPerHour: number, private readonly now: () => Date = () => new Date()) {}

  /** True while fewer than `maxPerHour` runs were noted in the last 60 minutes. */
  allow(): boolean {
    this.prune();
    return this.noted.length < this.maxPerHour;
  }

  /** Records one run, as of now. */
  note(): void {
    this.prune();
    this.noted.push(this.now().getTime());
  }

  private prune(): void {
    const cutoff = this.now().getTime() - HOUR_MS;
    while (this.noted.length > 0 && this.noted[0]! <= cutoff) this.noted.shift();
  }
}

/**
 * Trips after three consecutive empty failures: a non-zero exit and nothing said. That pattern means Claude itself is not
 * working (a stale path, a logged-out connector), so the whole worker stops instead of burning every issue's attempts.
 * A run that succeeded, or failed but said something, ends the streak. A run that was never started and a timeout are
 * ignored (they neither count nor reset): three slow runs in a row say nothing about Claude being broken, and the
 * per-issue attempt cap already parks an issue that keeps timing out.
 */
export class CircuitBreaker {
  static readonly LIMIT = 3;
  private empty = 0;

  record(r: RunResult): void {
    if (r.notRun || r.exitCode === TIMEOUT_EXIT_CODE) return;
    if (r.exitCode !== 0 && r.text.trim() === '') this.empty++;
    else this.empty = 0;
  }

  get tripped(): boolean {
    return this.empty >= CircuitBreaker.LIMIT;
  }
}

// ---------------------------------------------------------------- the runner

/**
 * Builds the function the stages call to run Claude. The prompt goes on stdin (as an argument the Windows shell splits it
 * and a long one can exceed the command-line limit). The binary is looked up on every run, never remembered: the editor
 * deletes the folder an old path points into when it updates. When `budget` says the hour is spent, no process is started
 * and the result is marked `notRun`.
 */
export function makeRunner(
  o: { spawn?: SpawnLike; lookup?: () => string; budget?: RunBudget } = {},
): Runner {
  const spawn = o.spawn ?? defaultSpawn;
  const lookup = o.lookup ?? (() => resolveClaudeBin());
  return async ({ stage, prompt, cwd, addDirs, budgetUsd, timeoutMs }) => {
    if (o.budget && !o.budget.allow()) return { ok: false, text: '', exitCode: -1, notRun: true };
    o.budget?.note();
    const args = [
      '-p',
      '--permission-mode', 'dontAsk',
      '--allowedTools', ...toolsFor(stage),
      '--max-budget-usd', String(budgetUsd),
      ...(addDirs ?? []).flatMap((d) => ['--add-dir', d]),
    ];
    try {
      const r = await spawn(lookup(), args, { cwd, timeoutMs, input: prompt });
      return { ok: r.exitCode === 0, text: r.stdout.trim(), exitCode: r.exitCode };
    } catch {
      return { ok: false, text: '', exitCode: 127 };
    }
  };
}

// ---------------------------------------------------------------- stage results

export class StageResultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StageResultError';
  }
}

/**
 * The JSON inside the last `<result>…</result>` block of a stage's output. Models often wrap it in a markdown code fence,
 * so one surrounding fence (``` or ```json) is tolerated; anything else that is not JSON throws.
 */
export function parseStageResult<T>(text: string): T {
  const blocks = [...text.matchAll(/<result>([\s\S]*?)<\/result>/g)];
  const last = blocks[blocks.length - 1];
  if (!last) throw new StageResultError('no <result> block in the stage output');
  const body = last[1]!.trim();
  const fenced = /^```(?:json)?[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*```$/i.exec(body);
  try {
    return JSON.parse(fenced ? fenced[1]! : body) as T;
  } catch (e) {
    throw new StageResultError(`the last <result> block is not valid JSON: ${(e as Error).message}`);
  }
}
