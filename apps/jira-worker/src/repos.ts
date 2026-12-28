/**
 * Worktrees, pull requests and the merge policy of the Jira worker.
 *
 * Policy (enforced by tests/jira-worker-repos.test.ts, which records every command each function here runs):
 * - This module never merges a pull request and never runs `gh pr merge`, `--admin` or `--auto`. The merge agents merge:
 *   Sand Bench's own merge agent for Sand Bench PRs, `scripts/pr-merger/poll.mjs` for this repository's PRs.
 * - It never force-pushes. The only push is `git push -u origin <branch>` of one branch this app made (`fix/<key>-<slug>` or
 *   `claude/jira-<key>-<slug>`; never main, never an option or a `+refspec`), and no force flag. The one `--force` is on
 *   `git worktree remove`, which deletes a worktree folder this app made; it cannot touch a remote.
 * - A pull request is opened, read and pushed to, and nothing else: it is never closed, reopened, edited, commented on or
 *   labelled (the labels the merge agents read, `needs-operator`, `hold`, `wip` and `do-not-merge`, are a person's to add
 *   or remove). When a later round adds commits to a branch whose pull request exists, `pushBranch` makes the same plain
 *   push; a push GitHub rejects is an error.
 *   `pullBranch` first brings that branch up to what GitHub has (the merge agent may have merged main into it there), by
 *   fast-forward only: no rebase, no reset, no merge commit of this app's making.
 * - It never works in the real Sand Bench checkout (`sandBenchReal`) or the clean one (`sandBenchClean`). Each issue gets a
 *   fresh worktree beside the repository. The real checkout's repository is only asked to `fetch`, `rev-parse` and
 *   `worktree list|prune|add|remove`, which never touch its working tree. A worktree path inside either checkout throws.
 * - Each worktree gets a `node_modules` link to the `node_modules` of the checkout it was made from (the real Sand Bench
 *   checkout, the engine checkout), so tests can run in it without an install. An engine worktree is refused, before any
 *   command, when the engine checkout has no `node_modules`: its catalogue checks could not run.
 * - `removeWorktree` removes only a worktree this app made. Its folder must be named exactly as `createWorktree` names it
 *   (`sbe-wt-<key>` or `gte-jw-<key>`, so the operator's own `sbe-wt-pageauth` and the like never qualify) and sit in the
 *   folder `createWorktree` uses; otherwise it throws before running anything. Then git must list it as a registered worktree
 *   on a branch this app names for that key; if git does not, `removeWorktree` does NOTHING (no command beyond the list, no
 *   link removal) and returns false without throwing. Only then is the `node_modules` link unhooked, without following it,
 *   so the real checkout's `node_modules` is never deleted through it, and the worktree removed.
 * - Callers give `onMain` a worktree or the clean checkout, never the real checkout.
 * - Every command runs without a prompt (`makeDefaultExec`: no stdin, git and gh prompts switched off) and with a time limit,
 *   so a credential prompt or a network stall cannot hold the worker for ever.
 *
 * Everything runs through an injectable `Exec`, so tests use a recording fake and never run git, gh or the network.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { PrRecord, RepoName } from './state.js';

export interface Exec {
  (cmd: string, args: string[], cwd: string): string;
}

export interface RepoPaths {
  /** The operator's real Sand Bench checkout. Never worked in; only its repository is asked to make worktrees. */
  sandBenchReal: string;
  /** A clean Sand Bench checkout, also never worked in. */
  sandBenchClean: string;
  engineRoot: string;
}

/** A check of a pull request's head commit that ended badly. */
export interface FailedCheck {
  /** The check's name as GitHub shows it (one line, at most 100 characters). */
  name: string;
  /** FAILURE, TIMED_OUT, CANCELLED, ACTION_REQUIRED or STARTUP_FAILURE. */
  conclusion: string;
  /** The GitHub Actions workflow the check belongs to, when GitHub names one. */
  workflow?: string;
  /** The GitHub Actions run behind the check, when its link names one. */
  runId?: string;
}

export interface PrStatus {
  state: 'open' | 'merged' | 'closed';
  mergeCommit?: string;
  /** The commit the pull request's branch stands at on GitHub. */
  headSha?: string;
  /** The checks of that commit that failed; left out when none did (checks still under way are never listed). */
  failedChecks?: FailedCheck[];
}

/**
 * An Exec that runs a command without a shell and returns its standard output. A non-zero exit throws an error with `status`;
 * a command still running after `timeoutMs` is killed and throws with `status` null (so `onMain` rethrows it rather than
 * reading it as "not on main"). It has no stdin and git, gh and the Windows credential helper are told never to prompt.
 */
export function makeDefaultExec(timeoutMs: number): Exec {
  return (cmd, args, cwd) =>
    execFileSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
      timeout: timeoutMs,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', GCM_INTERACTIVE: 'never' },
    });
}

/** The Exec used when none is given: five minutes per command. */
export const defaultExec: Exec = makeDefaultExec(300_000);

export interface TypeCheckCommand {
  cmd: string;
  args: readonly string[];
}

/**
 * How each repository is type-checked before the worker opens a pull request (the gate is in cycle.ts, `localGates`). Both
 * repositories check with `tsc --noEmit`: that is their own `typecheck` script in package.json, and what this
 * repository's CI runs. The compiler is started with `node`, not `npx`: the worker runs commands without a shell, and
 * on Windows `npx` cannot be started without one. `--pretty false` keeps the output to one `path(line,col): error TSnnnn:
 * message` line per error. A repository with no type check stands here as `null`: it is skipped with one log line, and
 * no command is made up for it. This table is the only place the command is written.
 */
export const TYPE_CHECK: Readonly<Record<RepoName, TypeCheckCommand | null>> = {
  'sand-bench': { cmd: 'node', args: ['node_modules/typescript/bin/tsc', '--noEmit', '--pretty', 'false'] },
  engine: { cmd: 'node', args: ['node_modules/typescript/bin/tsc', '--noEmit', '--pretty', 'false'] },
};

const SAND_BENCH_NAME = /^sbe-wt-([a-z][a-z0-9]*-\d+)$/;
const ENGINE_NAME = /^gte-jw-([a-z][a-z0-9]*-\d+)$/;
const SAND_BENCH_PREFIX = 'sbe-wt-';
const ENGINE_PREFIX = 'gte-jw-';
const JIRA_KEY = /^[A-Z][A-Z0-9]*-\d+$/;
/** The only two branch shapes `createWorktree` makes; capture 1 is the lower-case Jira key. */
const SAND_BENCH_BRANCH = /^fix\/([a-z][a-z0-9]*-\d+)-[a-z0-9-]*$/;
const ENGINE_BRANCH = /^claude\/jira-([a-z][a-z0-9]*-\d+)-[a-z0-9-]*$/;
const COMMIT_ID = /^[0-9a-f]{7,40}$/i;
/** A GitHub pull request URL: https, a host, owner, repository, `/pull/<number>`. */
const PR_URL = /^https:\/\/[^/\s]+\/[^/\s]+\/[^/\s]+\/pull\/(\d+)$/;
/** The host, owner and repository of such a URL, each a plain name (never one that starts like an option). */
const PR_URL_PARTS = /^https:\/\/([A-Za-z0-9][A-Za-z0-9.-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*)\/pull\/\d+$/;
/** The branch every pull request of this app goes into (`openPr` passes it as `--base`). */
const BASE_BRANCH = 'main';
/** The conclusions that make a check failed, as scripts/pr-merger/poll.mjs counts them. */
const FAILED_CONCLUSIONS = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);
/** The conclusions of a run on main that mean main itself is red. A cancelled run says nothing about main. */
const BASE_RED_CONCLUSIONS = new Set(['failure', 'timed_out', 'startup_failure']);
/** A workflow name or file as it may be handed to gh: plain characters, at most 100, never starting like an option. */
const WORKFLOW_NAME = /^[A-Za-z0-9._][A-Za-z0-9 ._()/-]{0,99}$/;
const RUN_ID = /^\d{1,20}$/;
const CHECK_NAME_MAX = 100;
const SLUG_MAX = 40;
/** `gh pr create --body` rides the command line, which Windows limits to about 32 KB. */
const PR_TEXT_MAX = 30_000;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** The exit status of a failed command, or undefined when the error is not a non-zero exit (for example, git is missing). */
function exitStatus(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null && 'status' in err) {
    const status = (err as { status: unknown }).status;
    if (typeof status === 'number') return status;
  }
  return undefined;
}

/** A path resolved, and lower-cased on Windows, so two spellings of one place compare equal. */
function normalise(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** True when `child` is `parent` or lies inside it. Compares whole path segments, so `/a/sbe-wt-1` is not inside `/a/sbe`. */
function isSameOrInside(child: string, parent: string): boolean {
  const rel = path.relative(normalise(parent), normalise(child));
  if (rel === '') return true;
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** Anything at the path, including a link whose target is gone (lstat does not follow it). */
function pathExists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/** A slug fit for a branch name: lower-case a-z0-9 and single dashes, at most 40 characters, never empty. */
export function sanitizeSlug(raw: string): string {
  const slug = String(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, '');
  return slug === '' ? 'change' : slug;
}

// ---------------------------------------------------------------------------
// Worktrees
// ---------------------------------------------------------------------------

/** Links `linkPath` to the folder `target`: a directory junction on Windows (no admin rights needed), a directory symlink elsewhere. */
export function linkDirectory(target: string, linkPath: string): void {
  fs.symlinkSync(path.resolve(target), linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}

/**
 * Removes the `node_modules` link inside a worktree, and only the link: it is looked at with lstat and removed with an
 * unlink, never a delete that walks into folders, so the folder it points to (the real checkout's node_modules) is left
 * alone; the same for an engine worktree and the engine checkout's node_modules. A real folder (not a link) is left for
 * `git worktree remove`. Returns true when a link was removed.
 */
export function removeNodeModulesLink(worktreePath: string): boolean {
  const link = path.join(worktreePath, 'node_modules');
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(link);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT' || (err as NodeJS.ErrnoException).code === 'ENOTDIR') return false;
    throw err;
  }
  if (!stat.isSymbolicLink()) return false;
  try {
    fs.unlinkSync(link);
  } catch {
    fs.rmdirSync(link); // removes a directory link, and refuses a real folder that has files in it
  }
  return true;
}

interface RegisteredWorktree {
  path: string;
  branch?: string;
  prunable: boolean;
}

/** Reads `git worktree list --porcelain`: blocks of `worktree <path>`, `branch refs/heads/<name>` and `prunable <why>` lines. */
function parseWorktreeList(output: string): RegisteredWorktree[] {
  const found: RegisteredWorktree[] = [];
  let current: RegisteredWorktree | undefined;
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) {
      current = { path: line.slice('worktree '.length), prunable: false };
      found.push(current);
    } else if (current && line.startsWith('branch ')) {
      current.branch = line.slice('branch '.length);
    } else if (current && (line === 'prunable' || line.startsWith('prunable '))) {
      current.prunable = true;
    }
  }
  return found;
}

/**
 * Creates (or finds again) the worktree for one issue in one repository and returns where it is and its branch.
 *
 * Sand Bench: `<parent of sandBenchReal>/sbe-wt-<key>` on `fix/<key>-<slug>`; engine: `<parent of engineRoot>/gte-jw-<key>` on
 * `claude/jira-<key>-<slug>` (key in lower case). Created off `origin/main`. After a crash the same call finds the worktree
 * again (registered with git on that branch) and returns it without adding another; a branch that already exists is
 * checked out into the new worktree rather than created again.
 *
 * The worktree's `node_modules` is linked to its checkout's (`sandBenchReal/node_modules`, `engineRoot/node_modules`) when
 * the worktree has none yet. A Sand Bench checkout without `node_modules` gets no link. An engine worktree that would be
 * left without one is refused before any command runs: the catalogue checks before the pull request run in it and need
 * `tsx` and `typescript` from there.
 */
export function createWorktree(
  p: RepoPaths,
  repo: RepoName,
  key: string,
  slug: string,
  exec: Exec = defaultExec,
  link: (target: string, linkPath: string) => void = linkDirectory,
): { path: string; branch: string } {
  if (!JIRA_KEY.test(key)) throw new Error(`not a Jira key: ${JSON.stringify(key)}`);
  const lowerKey = key.toLowerCase();
  const cleanSlug = sanitizeSlug(slug);
  const repoRoot = repo === 'sand-bench' ? p.sandBenchReal : p.engineRoot;
  const worktreePath =
    repo === 'sand-bench'
      ? path.join(path.dirname(path.resolve(p.sandBenchReal)), `${SAND_BENCH_PREFIX}${lowerKey}`)
      : path.join(path.dirname(path.resolve(p.engineRoot)), `${ENGINE_PREFIX}${lowerKey}`);
  const branch = repo === 'sand-bench' ? `fix/${lowerKey}-${cleanSlug}` : `claude/jira-${lowerKey}-${cleanSlug}`;

  // Checked before any command runs, even a read.
  if (isSameOrInside(worktreePath, p.sandBenchReal)) {
    throw new Error(`refusing to create a worktree at ${worktreePath}: it is the real Sand Bench checkout or inside it`);
  }
  if (isSameOrInside(worktreePath, p.sandBenchClean)) {
    throw new Error(`refusing to create a worktree at ${worktreePath}: it is the clean Sand Bench checkout or inside it`);
  }
  const modules = path.join(repoRoot, 'node_modules');
  const linkPath = path.join(worktreePath, 'node_modules');
  if (repo === 'engine' && !pathExists(linkPath) && !pathExists(modules)) {
    throw new Error(
      `refusing to make the engine worktree ${worktreePath}: ${modules} is missing, so the catalogue checks could not run in the worktree (it is linked to that folder). Run npm ci in ${path.resolve(p.engineRoot)} and start again.`,
    );
  }

  const registered = parseWorktreeList(exec('git', ['worktree', 'list', '--porcelain'], repoRoot)).find(
    (w) => !w.prunable && normalise(w.path) === normalise(worktreePath),
  );
  if (registered) {
    if (registered.branch !== `refs/heads/${branch}`) {
      throw new Error(`${worktreePath} is already a worktree, on ${registered.branch ?? 'no branch'} rather than ${branch}`);
    }
  } else {
    exec('git', ['fetch', 'origin', 'main'], repoRoot);
    exec('git', ['worktree', 'prune'], repoRoot);
    let branchExists: boolean;
    try {
      exec('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], repoRoot);
      branchExists = true;
    } catch (err) {
      if (exitStatus(err) !== 1) throw err;
      branchExists = false;
    }
    exec('git', branchExists ? ['worktree', 'add', worktreePath, branch] : ['worktree', 'add', '-b', branch, worktreePath, 'origin/main'], repoRoot);
  }

  if (pathExists(modules) && !pathExists(linkPath)) link(modules, linkPath);
  return { path: worktreePath, branch };
}

/** Which app branch a name is, and for which key: `fix/kan-123-x` is Sand Bench, `claude/jira-kan-123-x` the engine. */
function appBranch(branch: string): { repo: RepoName; key: string } | undefined {
  const sandBench = SAND_BENCH_BRANCH.exec(branch);
  if (sandBench?.[1] !== undefined) return { repo: 'sand-bench', key: sandBench[1] };
  const engine = ENGINE_BRANCH.exec(branch);
  if (engine?.[1] !== undefined) return { repo: 'engine', key: engine[1] };
  return undefined;
}

/**
 * Removes a worktree this app made, and nothing else. Returns true when it was removed, false when it was left alone.
 *
 * The path is checked before any command: it must not be in or equal to a repository checkout, its folder name must be
 * exactly what `createWorktree` makes (`sbe-wt-<key>` for Sand Bench, `gte-jw-<key>` for the engine, so the operator's own
 * `sbe-wt-pageauth` never qualifies) and it must sit in the folder `createWorktree` uses (beside sandBenchReal, beside
 * engineRoot); otherwise this throws. Then git is asked (`git worktree list --porcelain` in the owning repository) and the
 * path must be a registered worktree on a branch this app names for that key (`fix/<key>-...` for Sand Bench,
 * `claude/jira-<key>-...` for the engine). If it is not, nothing more runs (no link removal, no remove) and this returns
 * false without throwing. A worktree with uncommitted changes (`git status --porcelain`) is kept: this throws, naming it.
 * Only then is the worktree's `node_modules` link removed (Sand Bench's and the engine's alike),
 * without following it, and the worktree removed with `git worktree remove --force`.
 */
export function removeWorktree(p: RepoPaths, worktreePath: string, exec: Exec = defaultExec): boolean {
  const target = path.resolve(worktreePath);
  for (const protectedRoot of [p.sandBenchReal, p.sandBenchClean, p.engineRoot]) {
    if (isSameOrInside(target, protectedRoot)) throw new Error(`refusing to remove ${target}: it is a repository checkout or inside one`);
  }
  const name = path.basename(target);
  const sandBenchName = SAND_BENCH_NAME.exec(name);
  const engineName = ENGINE_NAME.exec(name);
  const key = sandBenchName?.[1] ?? engineName?.[1];
  if (key === undefined) {
    throw new Error(`refusing to remove ${target}: this app only removes worktrees named ${SAND_BENCH_PREFIX}<key> or ${ENGINE_PREFIX}<key> (for example ${SAND_BENCH_PREFIX}kan-123)`);
  }
  const repo: RepoName = sandBenchName ? 'sand-bench' : 'engine';
  const repoRoot = repo === 'sand-bench' ? p.sandBenchReal : p.engineRoot;
  if (normalise(path.dirname(target)) !== normalise(path.dirname(path.resolve(repoRoot)))) {
    throw new Error(`refusing to remove ${target}: this app makes ${repo === 'sand-bench' ? SAND_BENCH_PREFIX : ENGINE_PREFIX}* worktrees beside ${repoRoot}, not here`);
  }

  const registered = parseWorktreeList(exec('git', ['worktree', 'list', '--porcelain'], repoRoot)).find(
    (w) => !w.prunable && normalise(w.path) === normalise(target),
  );
  const made = registered?.branch?.startsWith('refs/heads/') ? appBranch(registered.branch.slice('refs/heads/'.length)) : undefined;
  if (!made || made.repo !== repo || made.key !== key) return false;

  // Uncommitted work is never thrown away: the worktree is kept for the operator (and `--retry` finds it again).
  // autocrlf=true for this look only: these checkouts mix CRLF and LF, and line endings alone are not work.
  const dirty = exec('git', ['-c', 'core.autocrlf=true', 'status', '--porcelain'], target).trim();
  if (dirty) throw new Error(`kept ${target}: it has uncommitted changes (${dirty.split(/\r?\n/).length} path${dirty.includes('\n') ? 's' : ''})`);

  // Before the forced remove, for either repository: git must never meet the link, or it could delete through it.
  removeNodeModulesLink(target);
  exec('git', ['worktree', 'remove', '--force', target], repoRoot);
  return true;
}

// ---------------------------------------------------------------------------
// What the worker's pull request into this repository (the test engine) may change
// ---------------------------------------------------------------------------

/**
 * Modules in the catalogue folder that are logic other cases and the engine itself import, not case files. `types.ts` and
 * `plain-language.ts` are named by the ruling (R74); the others are the same kind of file. A new shared module put into the
 * catalogue folder must be added here (tests/jira-worker-repos.test.ts fails until it is).
 */
const CATALOGUE_LOGIC = new Set([
  'types.ts',
  'plain-language.ts',
  'engine-case-kit.ts',
  'literal-check.ts',
  'patient-timeouts.ts',
  'quality-score.ts',
  'sandbench-cleanup.ts',
  'sandbench-identity.ts',
  'sandbench-require-sign-in.ts',
  'stability.ts',
  'user-edits.ts',
  'user-pool.ts',
]);

/** A catalogue file: directly inside the catalogue folder, `.ts` or `.json`. */
const CATALOGUE_PATH = /^apps\/api\/src\/catalog\/([^/]+\.(?:ts|json))$/;

/**
 * Never in the worker's engine pull request, whatever the kind of work and whatever else would let the path through (a
 * markdown file, a test, a doc). Read without regard to case: on Windows `Scripts/x` is the folder `scripts`.
 */
const ENGINE_NEVER: Array<[RegExp, string]> = [
  [/(?:^|\/)\.[^/]*/, 'a folder or file whose name starts with a dot (workflows, agent instructions, settings, .env files)'],
  [/^apps\/jira-worker\//i, "the Jira worker's own code"],
  [/^tests\/jira-worker-/i, "the Jira worker's own tests"],
  [/^scripts\//i, 'a script (the merge script is one of them)'],
  [/(?:^|\/)(?:claude|agents)\.md$/i, 'instructions for agents'],
  [/(?:^|\/)package\.json$/i, 'a package file'],
  [/(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|[^/]*\.lockb?)$/i, 'a lock file'],
  [/^apps\/api\/src\/(?!catalog\/)/i, 'engine code'],
  [/^deploy\//i, 'a deployment file'],
  [/(?:^|\/)docker[^/]*/i, 'a docker file'],
];

/** The rule in one line of plain words: for the engine prompt, the failure comment and the next round's notes. */
export const ENGINE_FILES_RULE =
  'In the test engine repository the change may touch only: case files directly inside apps/api/src/catalog/ (.ts or .json; not types.ts, plain-language.ts or the other shared modules there), ' +
  'tests under tests/ (never tests/jira-worker-*), documentation under docs/ (not docs/api/) and .md files. ' +
  'Never, whatever the work: apps/jira-worker/, scripts/, .github/ or anything else whose name starts with a dot (.env files among them), CLAUDE.md, AGENTS.md, package.json, lock files, deploy/, docker files, ' +
  'and engine code under apps/api/src/ outside the catalogue folder.';

/**
 * Why the worker's pull request into the test engine may not change this file (a path relative to the repository, as git
 * prints it), or null when it may. One list for every kind of work (R74): case files of the catalogue, tests, documentation.
 * Anything that is not a plain relative path (empty, absolute, with `..`, quoted by git) is refused.
 */
export function engineFileRefusal(file: string): string | null {
  if (typeof file !== 'string') return 'not a file path';
  const f = file.replace(/\\/g, '/');
  if (f === '' || f !== f.trim() || /^\/|^[A-Za-z]:|"|(?:^|\/)\.{1,2}(?:\/|$)|\/\/|\/$/.test(f)) return 'not a plain path inside the repository';
  for (const [never, what] of ENGINE_NEVER) if (never.test(f)) return what;
  const catalogue = CATALOGUE_PATH.exec(f);
  if (catalogue?.[1] !== undefined) return CATALOGUE_LOGIC.has(catalogue[1].toLowerCase()) ? 'a shared module of the catalogue, not a case file' : null;
  if (/^tests\//.test(f)) return null;
  if (/^docs\//.test(f) && !/^docs\/api\//i.test(f)) return null;
  if (/\.md$/i.test(f)) return null;
  return 'not a case file, a test or documentation';
}

// ---------------------------------------------------------------------------
// Pull requests
// ---------------------------------------------------------------------------

interface ListedPr {
  number: number;
  url: string;
  state: string;
}

function parsePrList(output: string): ListedPr[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    throw new Error('gh pr list printed something that is not JSON, so it is not known whether a pull request already exists');
  }
  if (!Array.isArray(parsed)) throw new Error('gh pr list did not print a list of pull requests');
  return parsed.map((item: unknown): ListedPr => {
    const o = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
    if (typeof o.number !== 'number' || typeof o.url !== 'string' || typeof o.state !== 'string') {
      throw new Error('gh pr list printed a pull request without a number, url and state');
    }
    return { number: o.number, url: o.url, state: o.state };
  });
}

/**
 * Opens the pull request into main for a branch this app made, and publishes the branch with a plain
 * `git push -u origin <branch>` (never forced) when that is needed. The loop script pushes, not the model.
 *
 * Checked first, before any command: the branch must be `fix/<key>-<slug>` or `claude/jira-<key>-<slug>` (never main or an
 * option), the text must be under 30,000 characters (Windows' command-line limit), and the title AND the body must both
 * contain that branch's own Jira key. Then the branch's pull requests are listed, and a crash-resume never opens a second one:
 * a MERGED PR is returned with no push (the work is on main, there is nothing to publish); an OPEN one is returned after a
 * push (so commits made since reach it); none, or only a CLOSED one, gets a push and then a new PR.
 */
export function openPr(
  cwd: string,
  o: { title: string; body: string; branch: string; repo: RepoName },
  exec: Exec = defaultExec,
): PrRecord {
  const made = appBranch(o.branch);
  if (!made) throw new Error(`not a branch this app makes (fix/<key>-<slug> or claude/jira-<key>-<slug>): ${JSON.stringify(o.branch)}`);
  const key = made.key.toUpperCase();
  const keyInText = new RegExp(`\\b${key}\\b`);
  if (!keyInText.test(o.title)) throw new Error(`the pull request title must contain the Jira key ${key}`);
  if (!keyInText.test(o.body)) throw new Error(`the pull request body must contain the Jira key ${key}`);
  const textLength = o.title.length + o.body.length;
  if (textLength > PR_TEXT_MAX) {
    throw new Error(`PR text too long: the title and body together are ${textLength} characters and the limit is ${PR_TEXT_MAX}; shorten the pull request text`);
  }

  const existing = parsePrList(exec('gh', ['pr', 'list', '--head', o.branch, '--state', 'all', '--json', 'number,url,state'], cwd));
  const open = existing.find((pr) => pr.state === 'OPEN');
  const merged = existing.find((pr) => pr.state === 'MERGED');
  const push = (): void => {
    exec('git', ['push', '-u', 'origin', o.branch], cwd);
  };
  if (open) {
    push();
    return { repo: o.repo, number: open.number, url: open.url, merged: false };
  }
  if (merged) return { repo: o.repo, number: merged.number, url: merged.url, merged: true };

  push();
  const printed = exec('gh', ['pr', 'create', '--base', 'main', '--head', o.branch, '--title', o.title, '--body', o.body], cwd);
  const lines = printed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '');
  const url = lines[lines.length - 1] ?? '';
  const match = PR_URL.exec(url);
  if (!match || match[1] === undefined) throw new Error(`gh pr create did not print a pull request URL ending in /pull/<number>: ${JSON.stringify(url)}`);
  return { repo: o.repo, number: Number(match[1]), url, merged: false };
}

/**
 * Publishes the commits a later round added to a branch whose pull request already exists: the same plain
 * `git push -u origin <branch>` `openPr` makes, under the same rule (only `fix/<key>-<slug>` or `claude/jira-<key>-<slug>`,
 * checked before any command). Never forced: a push GitHub rejects throws, and nothing is tried after it. It lists and
 * creates nothing, so it can never open a second pull request.
 */
export function pushBranch(cwd: string, branch: string, exec: Exec = defaultExec): void {
  if (!appBranch(branch)) throw new Error(`not a branch this app makes (fix/<key>-<slug> or claude/jira-<key>-<slug>): ${JSON.stringify(branch)}`);
  exec('git', ['push', '-u', 'origin', branch], cwd);
}

/**
 * Brings a branch this app made up to what GitHub has, before a later round adds commits to it: the merge agent may have
 * merged main into the pull request's branch there (`gh pr update-branch`), and a push from a branch without that commit
 * would be rejected. Fast-forward only (`git pull --ff-only origin <branch>`): a branch that has gone two ways throws.
 */
export function pullBranch(cwd: string, branch: string, exec: Exec = defaultExec): void {
  if (!appBranch(branch)) throw new Error(`not a branch this app makes (fix/<key>-<slug> or claude/jira-<key>-<slug>): ${JSON.stringify(branch)}`);
  exec('git', ['pull', '--ff-only', 'origin', branch], cwd);
}

/** `[HOST/]OWNER/REPO` as gh's `--repo` takes it, from a pull request URL; anything else throws before a command runs. */
function ghRepoOf(prUrl: string): string {
  const m = typeof prUrl === 'string' ? PR_URL_PARTS.exec(prUrl) : null;
  if (!m || m[1] === undefined || m[2] === undefined || m[3] === undefined) {
    throw new Error(`not a pull request URL (https://<host>/<owner>/<repo>/pull/<number>): ${JSON.stringify(prUrl)}`);
  }
  return m[1].toLowerCase() === 'github.com' ? `${m[2]}/${m[3]}` : `${m[1]}/${m[2]}/${m[3]}`;
}

/**
 * Is main itself red? Reads the newest completed run on main in the pull request's repository: of the named workflow
 * when the failed check belongs to one, of any workflow otherwise. True for a run that failed, timed out or could not
 * start; false for any other conclusion and when no such run exists. One read-only `gh run list`.
 */
export function baseChecksRed(prUrl: string, workflow: string | undefined, exec: Exec = defaultExec): boolean {
  const repo = ghRepoOf(prUrl);
  if (workflow !== undefined && !WORKFLOW_NAME.test(workflow)) throw new Error(`not a workflow name this app passes to gh: ${JSON.stringify(workflow)}`);
  const args = ['run', 'list', '--repo', repo, '--branch', BASE_BRANCH, ...(workflow === undefined ? [] : ['--workflow', workflow]), '--status', 'completed', '--limit', '1', '--json', 'conclusion'];
  const printed = exec('gh', args, process.cwd());
  let parsed: unknown;
  try {
    parsed = JSON.parse(printed);
  } catch {
    throw new Error(`gh run list printed something that is not JSON, so the checks of ${BASE_BRANCH} are unknown`);
  }
  if (!Array.isArray(parsed)) throw new Error(`gh run list did not print a list of runs, so the checks of ${BASE_BRANCH} are unknown`);
  if (!parsed.length) return false;
  const first: unknown = parsed[0];
  const conclusion = typeof first === 'object' && first !== null ? (first as { conclusion?: unknown }).conclusion : undefined;
  if (typeof conclusion !== 'string') throw new Error(`gh run list printed a run without a conclusion, so the checks of ${BASE_BRANCH} are unknown`);
  return BASE_RED_CONCLUSIONS.has(conclusion.toLowerCase());
}

/**
 * What the failed jobs of one GitHub Actions run wrote (`gh run view <id> --log-failed`): all of it, as it is. The
 * caller clears the whole text of secrets and then keeps the step that failed (`failedStepText` in cycle.ts), which
 * can stand anywhere in the log: in the one real log read the job wrote its clean-up behind it, and the last 100,000
 * characters of a longer log, all that was read before, could hold nothing else. The only limit is the one every command of this module has: an output of more than
 * 10 MB makes the command fail (`makeDefaultExec`), and the caller then has no log. One read-only command.
 */
export function failedCheckLog(prUrl: string, runId: string, exec: Exec = defaultExec): string {
  const repo = ghRepoOf(prUrl);
  if (typeof runId !== 'string' || !RUN_ID.test(runId)) throw new Error(`not a run id (digits only): ${JSON.stringify(runId)}`);
  return exec('gh', ['run', 'view', runId, '--repo', repo, '--log-failed'], process.cwd());
}

/** The failed checks in `statusCheckRollup`, read the way scripts/pr-merger/poll.mjs reads it; anything unreadable is skipped. */
function failedChecksOf(rollup: unknown): FailedCheck[] {
  if (!Array.isArray(rollup)) return [];
  const text = (v: unknown): string => (typeof v === 'string' ? v : '');
  const found: FailedCheck[] = [];
  for (const item of rollup as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const o = item as Record<string, unknown>;
    // The conclusion, or the status while there is none yet: a check still under way is never in the failed set.
    const conclusion = (text(o.conclusion) || text(o.status)).toUpperCase();
    if (!FAILED_CONCLUSIONS.has(conclusion)) continue;
    const name = (text(o.name) || text(o.context)).replace(/\s+/g, ' ').trim().slice(0, CHECK_NAME_MAX) || 'a check without a name';
    const workflow = text(o.workflowName);
    const runId = /\/actions\/runs\/(\d{1,20})(?:\/|$)/.exec(text(o.detailsUrl))?.[1];
    found.push({ name, conclusion, ...(WORKFLOW_NAME.test(workflow) ? { workflow } : {}), ...(runId !== undefined ? { runId } : {}) });
  }
  return found;
}

/**
 * Asks GitHub for the state of a pull request, its merge commit once it is merged, the commit its branch stands at and
 * the checks of that commit that failed.
 */
export function prState(url: string, exec: Exec = defaultExec): PrStatus {
  if (!PR_URL.test(url)) throw new Error(`not a pull request URL (https://<host>/<owner>/<repo>/pull/<number>): ${JSON.stringify(url)}`);
  const printed = exec('gh', ['pr', 'view', url, '--json', 'state,mergeCommit,headRefOid,statusCheckRollup'], process.cwd());
  let parsed: unknown;
  try {
    parsed = JSON.parse(printed);
  } catch {
    throw new Error('gh pr view printed something that is not JSON, so the pull request state is unknown');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('gh pr view did not print a pull request state');
  const { state, mergeCommit, headRefOid, statusCheckRollup } = parsed as { state?: unknown; mergeCommit?: unknown; headRefOid?: unknown; statusCheckRollup?: unknown };
  const mapped = state === 'OPEN' ? 'open' : state === 'MERGED' ? 'merged' : state === 'CLOSED' ? 'closed' : undefined;
  if (mapped === undefined) throw new Error(`unknown pull request state: ${JSON.stringify(state)}`);
  const oid = typeof mergeCommit === 'object' && mergeCommit !== null ? (mergeCommit as { oid?: unknown }).oid : undefined;
  const failedChecks = failedChecksOf(statusCheckRollup);
  return {
    state: mapped,
    ...(typeof oid === 'string' && oid !== '' ? { mergeCommit: oid } : {}),
    ...(typeof headRefOid === 'string' && COMMIT_ID.test(headRefOid) ? { headSha: headRefOid } : {}),
    ...(failedChecks.length ? { failedChecks } : {}),
  };
}

/**
 * Is the commit on origin/main? Fetches main first, then asks git. Anything that is not a 7 to 40 character hex commit id
 * is answered false without running a command (so a value like `--upload-pack=x` never reaches git). Exit 1 means "not an
 * ancestor"; any other failure, including a failed fetch, is an error and is not read as "not on main".
 */
export function onMain(repoPath: string, sha: string, exec: Exec = defaultExec): boolean {
  if (!COMMIT_ID.test(sha)) return false;
  exec('git', ['fetch', 'origin', 'main'], repoPath);
  try {
    exec('git', ['merge-base', '--is-ancestor', sha, 'origin/main'], repoPath);
    return true;
  } catch (err) {
    if (exitStatus(err) === 1) return false;
    throw err;
  }
}

/** True when the PR merger's log was written within `maxAgeMin` minutes of `now`; a missing or unreadable log is not fresh. */
export function mergerFresh(logFile: string, maxAgeMin: number, now: Date): boolean {
  let modified: number;
  try {
    modified = fs.statSync(logFile).mtimeMs;
  } catch {
    return false;
  }
  return now.getTime() - modified <= maxAgeMin * 60_000;
}
