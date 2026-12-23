/**
 * Worktrees, pull requests and the merge policy of the Jira worker.
 *
 * Policy (enforced by tests/jira-worker-repos.test.ts, which records every command each function here runs):
 * - This module never merges a pull request and never runs `gh pr merge`, `--admin` or `--auto`. The merge agents merge:
 *   Sand Bench's own merge agent for Sand Bench PRs, `scripts/pr-merger/poll.mjs` for this repository's PRs.
 * - It never force-pushes. The only push is `git push -u origin <branch>` of one plain branch name (no `+refspec`, no
 *   force flag). The one `--force` is on `git worktree remove`, which deletes a worktree folder this app made; it cannot
 *   touch a remote.
 * - It never works in the real Sand Bench checkout (`sandBenchReal`) or the clean one (`sandBenchClean`). Each issue gets a
 *   fresh worktree beside the repository. The real checkout's repository is only asked to `fetch`, `rev-parse` and
 *   `worktree list|prune|add|remove`, which never touch its working tree. A worktree path inside either checkout throws.
 * - `removeWorktree` removes only folders named `sbe-wt-*` or `gte-jw-*`, and unhooks the `node_modules` link first, without
 *   following it, so the real checkout's `node_modules` is never deleted through it.
 * - Callers give `onMain` a worktree or the clean checkout, never the real checkout.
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

export interface PrStatus {
  state: 'open' | 'merged' | 'closed';
  mergeCommit?: string;
}

/** Runs a command without a shell and returns its standard output. A non-zero exit throws an error with `status`. */
export const defaultExec: Exec = (cmd, args, cwd) =>
  execFileSync(cmd, args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 10 * 1024 * 1024 });

const SAND_BENCH_PREFIX = 'sbe-wt-';
const ENGINE_PREFIX = 'gte-jw-';
const JIRA_KEY = /^[A-Z][A-Z0-9]*-\d+$/;
const JIRA_KEY_IN_TEXT = /\b[A-Z][A-Z0-9]*-\d+\b/;
const COMMIT_ID = /^[0-9a-f]{7,40}$/i;
const SAFE_BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const PR_URL_LINE = /^https?:\/\/\S+\/pull\/(\d+)$/;
const SLUG_MAX = 40;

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
 * unlink, never a recursive delete, so the folder it points to (the real checkout's node_modules) is left alone. A real
 * folder (not a link) is left for `git worktree remove`. Returns true when a link was removed.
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
    fs.rmdirSync(link); // non-recursive: removes a directory link, and refuses a real folder that has files in it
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

  if (repo === 'sand-bench') {
    const realModules = path.join(p.sandBenchReal, 'node_modules');
    const linkPath = path.join(worktreePath, 'node_modules');
    if (pathExists(realModules) && !pathExists(linkPath)) link(realModules, linkPath);
  }
  return { path: worktreePath, branch };
}

/**
 * Removes a worktree this app made (a folder named `sbe-wt-*` or `gte-jw-*`), with the repository it belongs to. For Sand
 * Bench the `node_modules` link is removed first, without following it. Any other path, and anything in or equal to the real
 * or clean Sand Bench checkout or the engine repository, is refused.
 */
export function removeWorktree(p: RepoPaths, worktreePath: string, exec: Exec = defaultExec): void {
  const target = path.resolve(worktreePath);
  for (const protectedRoot of [p.sandBenchReal, p.sandBenchClean, p.engineRoot]) {
    if (isSameOrInside(target, protectedRoot)) throw new Error(`refusing to remove ${target}: it is a repository checkout or inside one`);
  }
  const name = path.basename(target);
  if (name.startsWith(SAND_BENCH_PREFIX)) {
    removeNodeModulesLink(target);
    exec('git', ['worktree', 'remove', '--force', target], p.sandBenchReal);
  } else if (name.startsWith(ENGINE_PREFIX)) {
    exec('git', ['worktree', 'remove', '--force', target], p.engineRoot);
  } else {
    throw new Error(`refusing to remove ${target}: this app only removes worktrees named ${SAND_BENCH_PREFIX}* or ${ENGINE_PREFIX}*`);
  }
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
 * Pushes the branch (a plain `git push -u origin <branch>`, never forced) and opens the pull request into main, unless the
 * branch already has an open or merged one, which is returned instead: after a crash, a second PR is never opened. The
 * title and the body must both carry the Jira key. The loop script pushes, not the model.
 */
export function openPr(
  cwd: string,
  o: { title: string; body: string; branch: string; repo: RepoName },
  exec: Exec = defaultExec,
): PrRecord {
  if (!JIRA_KEY_IN_TEXT.test(o.title)) throw new Error('the pull request title must contain the Jira key');
  if (!JIRA_KEY_IN_TEXT.test(o.body)) throw new Error('the pull request body must contain the Jira key');
  if (!SAFE_BRANCH.test(o.branch) || o.branch.includes('..')) throw new Error(`not a plain branch name: ${JSON.stringify(o.branch)}`);

  exec('git', ['push', '-u', 'origin', o.branch], cwd);

  const existing = parsePrList(exec('gh', ['pr', 'list', '--head', o.branch, '--state', 'all', '--json', 'number,url,state'], cwd));
  const reuse = existing.find((pr) => pr.state === 'OPEN') ?? existing.find((pr) => pr.state === 'MERGED');
  if (reuse) return { repo: o.repo, number: reuse.number, url: reuse.url, merged: reuse.state === 'MERGED' };

  const printed = exec('gh', ['pr', 'create', '--base', 'main', '--head', o.branch, '--title', o.title, '--body', o.body], cwd);
  const lines = printed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '');
  const url = lines[lines.length - 1] ?? '';
  const match = PR_URL_LINE.exec(url);
  if (!match || match[1] === undefined) throw new Error(`gh pr create did not print a pull request URL ending in /pull/<number>: ${JSON.stringify(url)}`);
  return { repo: o.repo, number: Number(match[1]), url, merged: false };
}

/** Asks GitHub for the state of a pull request, and its merge commit once it is merged. */
export function prState(url: string, exec: Exec = defaultExec): PrStatus {
  if (!/^https?:\/\//.test(url)) throw new Error(`not a pull request URL: ${JSON.stringify(url)}`);
  const printed = exec('gh', ['pr', 'view', url, '--json', 'state,mergeCommit'], process.cwd());
  let parsed: unknown;
  try {
    parsed = JSON.parse(printed);
  } catch {
    throw new Error('gh pr view printed something that is not JSON, so the pull request state is unknown');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('gh pr view did not print a pull request state');
  const { state, mergeCommit } = parsed as { state?: unknown; mergeCommit?: unknown };
  const mapped = state === 'OPEN' ? 'open' : state === 'MERGED' ? 'merged' : state === 'CLOSED' ? 'closed' : undefined;
  if (mapped === undefined) throw new Error(`unknown pull request state: ${JSON.stringify(state)}`);
  const oid = typeof mergeCommit === 'object' && mergeCommit !== null ? (mergeCommit as { oid?: unknown }).oid : undefined;
  return typeof oid === 'string' && oid !== '' ? { state: mapped, mergeCommit: oid } : { state: mapped };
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
