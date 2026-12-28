import { spawn as spawnChild, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { resolveClaudeBin } from '../../fixer-agent/src/claude-bin.js';

/**
 * How the Jira worker runs a headless Claude (`claude -p`).
 *
 * The worker itself holds no Jira credentials: Jira is reached only through the claude.ai Atlassian connector, from inside
 * a Claude run. So every stage that touches Jira or code is one `claude -p` process, and what that process may do is fixed
 * here by `toolsFor(stage)` and `disallowedFor(stage)`, not by anything written in a prompt (and so never by text that
 * came from a Jira issue). The Jira stages have no local tool at all; the review alone may read files, and only in the
 * two code folders it is given.
 *
 * Everything that starts a process or reads the clock is injectable, so no test starts a real Claude.
 */

export type StageName = 'pick' | 'review' | 'claim' | 'implement' | 'diff-review' | 'record' | 'close' | 'read-back' | 'note';

export interface RunResult {
  ok: boolean;
  /** Trimmed standard output. Empty after a timeout. */
  text: string;
  exitCode: number;
  /** Set when the run was refused (run ceiling reached) and no process was started. */
  notRun?: boolean;
  /** Why a run failed, when the process or the lookup said so: trimmed, at most 2000 characters, absent when empty. */
  stderr?: string;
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
  opts: { cwd?: string; timeoutMs: number; input: string; /** The process's whole environment; this one's when left out. */ env?: NodeJS.ProcessEnv },
) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

// ---------------------------------------------------------------- tool lists

const ATLASSIAN = 'mcp__claude_ai_Atlassian_MCP__';
const JIRA_READ = ['searchJiraIssuesUsingJql', 'getJiraIssue', 'listJiraIssueComments'].map((t) => ATLASSIAN + t);
const jira = (...writes: string[]): string[] => [...JIRA_READ, ...writes.map((t) => ATLASSIAN + t)];

/**
 * For the two stages that change the status: claim (to In Progress) and close (to Done). Labels are set only through
 * `editJiraIssue`, which replaces the whole list (so the code checks the list each of these runs returns).
 * `transitionJiraIssue` is given the status to land in and answers with the status the issue landed in. The connector
 * has no tool that lists an issue's transitions: `listJiraIssueTransitions` is only an operation behind its
 * `executeRead` tool, which no stage holds, so a run could never call it and it is not listed (checked against the real
 * connector on 2026-12-24). No other stage holds a transition tool: the record run only posts a comment and the note run
 * posts a comment and sets labels, so neither can move an issue to Done outside the closing check.
 */
const STATUS_AND_LABELS = ['addOrEditJiraIssueComment', 'transitionJiraIssue', 'editJiraIssue'];

const TOOLS: Record<StageName, readonly string[]> = {
  pick: jira(),
  'read-back': jira(),
  review: jira('editJiraIssue', 'addOrEditJiraIssueComment'),
  claim: jira(...STATUS_AND_LABELS),
  record: jira('addOrEditJiraIssueComment'),
  close: jira(...STATUS_AND_LABELS),
  note: jira('addOrEditJiraIssueComment', 'editJiraIssue'),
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

/**
 * Tools refused outright, passed as `--disallowedTools` alongside the allow-list. Defence in depth: `Bash(node:*)`,
 * `Bash(npx:*)` and `Bash(npm:*)` let the implement stage run arbitrary code, so the allow-list alone cannot fence it
 * (a residual risk, recorded in the operating note); these entries close the obvious routes out (publishing, the
 * network, other hosts, the Jira connector). A deny rule wins over an allow rule, and the server-level name
 * `mcp__claude_ai_Atlassian_MCP` blocks every tool of that server.
 */
const CODE_DENIED = [
  'Bash(git push:*)', 'Bash(gh:*)', 'Bash(docker:*)', 'Bash(curl:*)', 'Bash(wget:*)', 'Bash(ssh:*)',
  'mcp__claude_ai_Atlassian_MCP',
];
/**
 * A worktree's node_modules is a link (a junction on Windows) to its checkout's: the real Sand Bench checkout's for a Sand
 * Bench worktree, the engine checkout's for an engine worktree. An install, removal or link run there would write through
 * it into that checkout. Only the implement stage may run npm at all.
 */
const NPM_WRITES = [
  'Bash(npm install:*)', 'Bash(npm i:*)', 'Bash(npm ci:*)', 'Bash(npm uninstall:*)', 'Bash(npm update:*)', 'Bash(npm link:*)',
  // npm's aliases for the same commands, and the other commands that write node_modules.
  'Bash(npm add:*)', 'Bash(npm rm:*)', 'Bash(npm r:*)', 'Bash(npm un:*)', 'Bash(npm remove:*)', 'Bash(npm up:*)',
  'Bash(npm upgrade:*)', 'Bash(npm prune:*)', 'Bash(npm dedupe:*)', 'Bash(npm rebuild:*)', 'Bash(npm it:*)',
  'Bash(npm install-test:*)', 'Bash(npm install-ci-test:*)', 'Bash(npm cit:*)', 'Bash(npm ln:*)',
  'Bash(npm unlink:*)', 'Bash(npm in:*)', 'Bash(npm ins:*)', 'Bash(npm inst:*)', 'Bash(npm insta:*)', 'Bash(npm instal:*)',
  'Bash(npm isnt:*)', 'Bash(npm isnta:*)', 'Bash(npm isntal:*)', 'Bash(npm isntall:*)', 'Bash(npm udpate:*)',
  'Bash(npm clean-install:*)', 'Bash(npm ic:*)', 'Bash(npm install-clean:*)', 'Bash(npm isntall-clean:*)',
  'Bash(npm clean-install-test:*)', 'Bash(npm sit:*)', 'Bash(npm ddp:*)', 'Bash(npm rb:*)', 'Bash(npm audit fix:*)',
];
/**
 * The Jira stages read untrusted Jira text and (all but pick and read-back) hold Jira write tools, so they must not be able
 * to read a local file: in `dontAsk` mode file reads inside the working folders need no approval, and a read-only shell
 * command (`cat`, `Get-Content`) does not either. A bare tool name in a deny rule removes the tool from the run entirely.
 * These stages also start in an empty scratch folder (stages.ts), so there is nothing beside them to read in any case.
 */
const NO_LOCAL_TOOLS = ['Read', 'Grep', 'Glob', 'Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch'];
/**
 * Paths no file tool of the review may read, wherever they are: `.env` files, log folders, private keys and git's own
 * folder. Each is given twice: relative (any depth under the folders the run may read) and from the file system root on
 * every drive (`//**`), so the rule holds whatever folder the run starts in. A Read rule also covers Grep and Glob.
 */
export const SECRET_READS = [
  'Read(**/.env*)', 'Read(//**/.env*)',
  'Read(logs/**)', 'Read(//**/logs/**)',
  'Read(**/*.pem)', 'Read(//**/*.pem)',
  'Read(**/.git/**)', 'Read(//**/.git/**)',
];
const DENIED: Record<StageName, readonly string[]> = {
  implement: [...CODE_DENIED, ...NPM_WRITES],
  // `git diff --output=<file>` writes a file, which a read-only review must not do.
  'diff-review': [...CODE_DENIED, 'Bash(git diff --output:*)'],
  pick: NO_LOCAL_TOOLS,
  claim: NO_LOCAL_TOOLS,
  record: NO_LOCAL_TOOLS,
  close: NO_LOCAL_TOOLS,
  'read-back': NO_LOCAL_TOOLS,
  note: NO_LOCAL_TOOLS,
  // The review must read code, so it keeps Read, Grep and Glob (and nothing else local): only in the folders the runner
  // adds for it (the clean Sand Bench worktree and the engine reference worktree), and never the paths above.
  review: ['Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch', ...SECRET_READS],
};

/** The Jira stages that get no folder at all: the runner drops any `addDirs` handed to them. */
const NO_FOLDERS: ReadonlySet<StageName> = new Set<StageName>(['pick', 'claim', 'record', 'close', 'read-back', 'note']);

/**
 * The Read allow rule for one folder the review may read: `Read(//d/path/to/folder/**)` (an absolute path from the file
 * system root; a Windows drive letter becomes its lower-case first segment, as Claude Code normalises paths). The review's
 * allow-list holds no bare `Read`, `Grep` or `Glob`: a bare name would pre-approve reads outside the working folders too.
 * Null when the folder is not an absolute local path, is a whole drive, or holds a character a path pattern reads as
 * special: then no rule is written (the folder is still passed with `--add-dir`).
 */
export function readRuleFor(dir: string): string | null {
  if (typeof dir !== 'string') return null;
  const p = dir.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (p === '' || p.startsWith('//') || /[*?[\]!{}]/.test(p) || p.split('/').includes('..')) return null;
  const drive = /^([A-Za-z]):\/(.+)$/.exec(p);
  if (drive) return `Read(//${drive[1]!.toLowerCase()}/${drive[2]}/**)`;
  if (/^\/[^/]/.test(p)) return `Read(/${p}/**)`;
  return null;
}

/** The tools a stage is explicitly refused, as a fresh array each time. */
export function disallowedFor(stage: StageName): string[] {
  const denied = DENIED[stage];
  if (!denied) throw new Error(`unknown stage: ${String(stage)}`);
  return [...denied];
}

// ---------------------------------------------------------------- the real process

/** The exit code of a run that was killed for taking too long (the same number `timeout(1)` uses). */
const TIMEOUT_EXIT_CODE = 124;

/** A .cmd shim (an npm install of claude) can only start through the shell; quote every argument so `Bash(git add:*)` survives. */
const quote = (s: string): string => `"${s.replace(/"/g, '\\"')}"`;

/** Kills the process and, on Windows, its children; falls back to killing just the process if taskkill does not manage. */
function killTree(pid: number | undefined, kill: () => void): void {
  if (process.platform === 'win32' && pid !== undefined) {
    const r = spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    if (!r.error && r.status === 0) return;
  }
  kill();
}

/**
 * Starts `cmd`, writes `input` to its stdin and waits for it. Never rejects: a command that cannot start gives exit code
 * 127 with the reason in `stderr`; one still running after `timeoutMs` is killed (with its children) and gives exit code
 * 124 and no output. The timeout result is returned as soon as the kill has been issued, not when the process's pipes
 * close, because a grandchild that survives the kill can hold them open and the worker would wait on it for ever.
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
        ? spawnChild([cmd, ...args].map(quote).join(' '), { cwd: opts.cwd, env: opts.env, windowsHide: true, shell: true, stdio: ['pipe', 'pipe', 'pipe'] })
        : spawnChild(cmd, args, { cwd: opts.cwd, env: opts.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      return finish({ exitCode: 127, stdout: '', stderr: (e as Error).message });
    }
    let stdout = '';
    let stderr = '';
    timer = setTimeout(() => {
      try {
        killTree(child.pid, () => child.kill('SIGKILL'));
      } catch { /* settled below either way */ }
      finish({ exitCode: TIMEOUT_EXIT_CODE, stdout: '', stderr: `timed out after ${opts.timeoutMs} ms` });
      // Let go of the pipes, so a survivor holding them cannot keep this process busy.
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    }, opts.timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
    child.stdin.on('error', () => { /* the process ended before reading everything; its exit code says what happened */ });
    child.on('error', (e) => finish({ exitCode: 127, stdout: '', stderr: e.message }));
    child.on('close', (code) => finish({ exitCode: code ?? 1, stdout, stderr }));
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
 * An empty failure: the run was started, did not time out, ended with a non-zero exit and said nothing. The one sign this
 * code has that Claude itself is not working (a stale path, a logged-out connector, a usage limit), as opposed to a run
 * that worked on the issue and failed. The breaker counts these; the stages report one as an outage, not as the issue's
 * failed attempt.
 */
export function isEmptyFailure(r: RunResult): boolean {
  return !r.notRun && r.exitCode !== TIMEOUT_EXIT_CODE && r.exitCode !== 0 && r.text.trim() === '';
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
    if (isEmptyFailure(r)) this.empty++;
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
    // Only the review and the code stages are given folders; the review also gets one Read rule per folder.
    const dirs = NO_FOLDERS.has(stage) ? [] : (addDirs ?? []);
    const readRules = stage === 'review' ? dirs.map(readRuleFor).filter((r): r is string => r !== null) : [];
    const args = [
      '-p',
      '--permission-mode', 'dontAsk',
      '--allowedTools', ...toolsFor(stage), ...readRules,
      '--disallowedTools', ...disallowedFor(stage),
      '--max-budget-usd', String(budgetUsd),
      ...dirs.flatMap((d) => ['--add-dir', d]),
    ];
    try {
      const r = await spawn(lookup(), args, { cwd, timeoutMs, input: prompt });
      return { ok: r.exitCode === 0, text: r.stdout.trim(), exitCode: r.exitCode, ...reason(r.stderr) };
    } catch (e) {
      return { ok: false, text: '', exitCode: 127, ...reason(e instanceof Error ? e.message : String(e)) };
    }
  };
}

const STDERR_MAX = 2000;

/** `{stderr}` for a result, trimmed and capped; nothing at all when there is nothing to say. */
function reason(stderr: string): { stderr?: string } {
  const s = stderr.trim().slice(0, STDERR_MAX);
  return s === '' ? {} : { stderr: s };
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
  // The last closing tag, then the nearest opening tag before it: a `<result>` mentioned in prose earlier is skipped.
  const end = text.lastIndexOf('</result>');
  const start = end < 0 ? -1 : text.lastIndexOf('<result>', end);
  if (start < 0) throw new StageResultError('no <result> block in the stage output');
  const body = text.slice(start + '<result>'.length, end).trim();
  const fenced = /^```(?:json)?[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*```$/i.exec(body);
  try {
    return JSON.parse(fenced ? fenced[1]! : body) as T;
  } catch (e) {
    throw new StageResultError(`the last <result> block is not valid JSON: ${(e as Error).message}`);
  }
}

