/**
 * The builder's own copy of an application's repository. It never touches a checkout a person works in: it keeps a clone
 * under its work folder, makes a fresh worktree for each piece of work, and pushes a plain, never forced, commit.
 */
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { defaultSpawn } from '../../jira-worker/src/claude-run.js';
import { rootVariable } from '../../api/src/gpw-context.js';
import type { WorkPolicy } from '../../api/src/app-work.js';
import type { Change } from './guards.js';

/** Something a person or a later try has to deal with; `later` when the repository, not the work, was the trouble. */
export class RepoError extends Error {
  constructor(message: string, readonly kind: 'later' | 'needs_person' | 'failed' = 'needs_person') { super(message); }
}

/** Never let an address with a sign-in in it, or a token, reach a record. */
export const clean = (s: string): string =>
  s.replace(/(https?:\/\/)[^/\s@]+@/g, '$1').replace(/\b(?:gh[pousr]_|github_pat_|sk-|ATATT)[\w=-]{10,}/g, '[secret]').trim();

/** What a check command gets of this machine's environment: enough to run a toolchain, and no key, token or password. */
const PASS = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'TEMP', 'TMP', 'TMPDIR', 'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'PATHEXT',
  'APPDATA', 'LOCALAPPDATA', 'ProgramFiles', 'ProgramData', 'LANG', 'LC_ALL', 'TZ', 'USER', 'USERNAME', 'SHELL', 'GOPATH', 'GOCACHE', 'GOMODCACHE',
  'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'];
export function checkEnvironment(names: string[], env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { CI: '1', ...Object.fromEntries([...PASS, ...names].filter((n) => env[n] !== undefined).map((n) => [n, env[n]])) };
}

export interface Checked { ok: boolean; output: string }

export class Repo {
  readonly home: string;
  readonly remote: string;
  private readonly made: string[] = [];

  constructor(readonly application: string, readonly policy: WorkPolicy, workDir = process.env.WORK_DIR || join(tmpdir(), 'gavriq-work'), env = process.env) {
    if (!/^[\w.-]+$/.test(application)) throw new RepoError(`${application} is not a usable name`);
    this.home = join(workDir, application);
    // WORK_REMOTE_<KEY> points somewhere else, a mirror or a throwaway repository.
    this.remote = env[rootVariable(application).replace(/^GPW_(.*)_ROOT$/, 'WORK_REMOTE_$1')] || `https://github.com/${policy.repo}.git`;
  }

  async git(cwd: string, args: string[], input = '', timeoutMs = 300_000): Promise<string> {
    const r = await defaultSpawn('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', '-c', 'core.quotePath=false', ...args],
      { cwd, input, timeoutMs, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' } });
    if (r.exitCode !== 0) throw new Error(clean(`git ${args[0]} failed: ${r.stderr || r.stdout}`).slice(0, 1500));
    return r.stdout;
  }

  /** The newest commit of the branch work goes to. */
  async fetchBase(): Promise<string> {
    try {
      if (!existsSync(join(this.home, 'repo'))) {
        mkdirSync(this.home, { recursive: true });
        await this.git(this.home, ['clone', '--quiet', '--no-checkout', this.remote, 'repo'], '', 1_800_000);
      }
      const repo = join(this.home, 'repo');
      await this.git(repo, ['remote', 'set-url', 'origin', this.remote]);
      await this.git(repo, ['fetch', '--quiet', '--prune', 'origin', `+refs/heads/${this.policy.branch}:refs/remotes/origin/${this.policy.branch}`], '', 900_000);
      return (await this.git(repo, ['rev-parse', `refs/remotes/origin/${this.policy.branch}`])).trim();
    } catch (err) {
      throw new RepoError(`The repository ${this.policy.repo} could not be read: ${(err as Error).message}`, 'later');
    }
  }

  /** The newest commit on the branch that carries this mark, or null. */
  async newestWith(mark: string): Promise<string | null> {
    const log = await this.git(join(this.home, 'repo'), ['log', '-1', '--format=%H', '--fixed-strings', `--grep=${mark}`, '--since=60.days', `refs/remotes/origin/${this.policy.branch}`]);
    return log.trim() || null;
  }

  async worktree(base: string): Promise<string> {
    const dir = join(this.home, `wt-${randomUUID().slice(0, 8)}`);
    await this.git(join(this.home, 'repo'), ['worktree', 'add', '--quiet', '--detach', dir, base]);
    this.made.push(dir);
    return dir;
  }

  /** Everything changed in a worktree, staged, as a list and as one patch. */
  async changes(dir: string): Promise<{ changes: Change[]; patch: string }> {
    await this.git(dir, ['add', '--all']);
    const raw = (await this.git(dir, ['diff', '--cached', '--raw', '--no-renames', '--abbrev=40', '-z'])).split('\0').filter(Boolean);
    const changes: Change[] = [];
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const [, mode, , , status] = raw[i]!.split(' ');
      changes.push({ status: status![0]!, path: raw[i + 1]!, mode: mode! });
    }
    return { changes, patch: await this.git(dir, ['diff', '--cached', '--no-renames', '--no-ext-diff', '--no-color', '--full-index']) };
  }

  async reset(dir: string, to = 'HEAD'): Promise<void> {
    await this.git(dir, ['reset', '--quiet', '--hard', to]);
    await this.git(dir, ['clean', '-fdq']);
  }

  /** Put a patch, or only its part for some files, onto a clean worktree. */
  async apply(dir: string, patch: string, only?: string[]): Promise<void> {
    await this.git(dir, ['apply', '--index', '--whitespace=nowarn', ...(only ?? []).map((p) => `--include=${p.replace(/[\\*?[\]]/g, '\\$&')}`), '-'], patch);
  }

  async run(dir: string, commands: string[][]): Promise<Checked> {
    const env = checkEnvironment(this.policy.pass_env);
    for (const [cmd, ...args] of commands) {
      const r = await defaultSpawn(cmd!, args, { cwd: dir, env, input: '', timeoutMs: this.policy.check_minutes * 60_000 });
      if (r.exitCode !== 0) return { ok: false, output: clean(`${[cmd, ...args].join(' ')} ended with ${r.exitCode}\n${(r.stdout + '\n' + r.stderr).slice(-6000)}`) };
    }
    return { ok: true, output: '' };
  }

  async commit(dir: string, message: string): Promise<string> {
    const name = process.env.WORK_GIT_NAME || 'GAVRIQ Test Engine worker';
    const email = process.env.WORK_GIT_EMAIL || 'test-engine-worker@users.noreply.github.com';
    await this.git(dir, ['-c', `user.name=${name}`, '-c', `user.email=${email}`, 'commit', '--quiet', '--no-verify', '-F', '-'], message);
    await this.git(dir, ['reset', '--quiet', '--hard', 'HEAD']); // what the checks left behind must not stand in a rebase's way
    return (await this.git(dir, ['rev-parse', 'HEAD'])).trim();
  }

  async rebase(dir: string, onto: string): Promise<string> {
    const name = process.env.WORK_GIT_NAME || 'GAVRIQ Test Engine worker';
    const email = process.env.WORK_GIT_EMAIL || 'test-engine-worker@users.noreply.github.com';
    try {
      await this.git(dir, ['-c', `user.name=${name}`, '-c', `user.email=${email}`, 'rebase', '--quiet', onto]);
    } catch (err) {
      await this.git(dir, ['rebase', '--abort']).catch(() => {});
      throw new RepoError(`Someone else changed the same lines meanwhile: ${(err as Error).message}`, 'failed');
    }
    return (await this.git(dir, ['rev-parse', 'HEAD'])).trim();
  }

  /** True when it went in, false when the branch moved first. Anything else is a refusal a person has to see. */
  async push(dir: string): Promise<boolean> {
    try {
      await this.git(dir, ['push', '--quiet', 'origin', `HEAD:refs/heads/${this.policy.branch}`]);
      return true;
    } catch (err) {
      const why = (err as Error).message;
      if (/non-fast-forward|fetch first|cannot lock ref|failed to update ref/i.test(why)) return false;
      throw new RepoError(`${this.policy.repo} refused the check-in to ${this.policy.branch}: ${why}`);
    }
  }

  async tidy(): Promise<void> {
    for (const dir of this.made.splice(0)) {
      await this.git(join(this.home, 'repo'), ['worktree', 'remove', '--force', dir]).catch(() => rmSync(dir, { recursive: true, force: true }));
    }
  }
}
