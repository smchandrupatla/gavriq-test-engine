/**
 * The Jira worker's real dependencies: everything `runCycle` gets through `WorkerDeps`, built from the paths of this
 * machine and one `io` object that holds every thing that touches it (processes, the network, the clock). worker.ts calls
 * `buildDeps(config, realIo())`; tests call it with fakes.
 *
 * What is decided here (tests/jira-worker-wire.test.ts holds each one):
 * - One worker at a time: `takeInstanceLock` (a pid lock beside the state file) is taken before anything touches state,
 *   docker or Jira.
 * - Every Claude run goes through one runner that feeds the one `CircuitBreaker` the cycle reads, and that the hourly
 *   `RunBudget` limits; the binary is looked up on every run (`resolveClaudeBin`), never remembered.
 * - The quiet-queue check is one read-only count through `docker exec ... psql` (the route scripts/fix-case-loop.mjs uses),
 *   shared by the deployer and the cycle; a failed query is not quiet.
 * - The case-fix path is the engine's own auto-fix loop (`metadata.auto_fix` on, as scripts/fix-case-loop.mjs queues it);
 *   what the cycle then reads is a fresh run of the same cases, with the fixer off.
 * - The cycle's own `exec` runs only git and test commands and the type check of the worktree's repository, and only
 *   inside an issue worktree (`sbe-wt-<key>`, `gte-jw-<key>`). The type check has a time limit of its own (10 minutes).
 * - Every Jira stage starts in an empty scratch folder beside the state file (in a dry run: an empty folder of the system
 *   temp folder), and the review reads code only in the clean Sand Bench worktree and in the engine reference worktree
 *   `gte-jw-reference` (detached at origin/main, made when missing, refreshed before each review): never the live engine
 *   checkout, which holds `.env` and the logs.
 * - A dry run refuses every writer here, before it touches anything, on top of worker.ts never calling one.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveClaudeBin } from '../../fixer-agent/src/claude-bin.js';
import { CircuitBreaker, RunBudget, defaultSpawn, makeRunner, parseStageResult, type Runner, type SpawnLike, type StageName } from './claude-run.js';
import type { KnownDefects, WorkerDeps } from './cycle.js';
import { EnvironmentFault, deployExec, makeDeployExec, makeDeployer, type DeployExec } from './deploy.js';
import { engineBusy, makeEngine } from './engine.js';
import { casesWaitingOn, removeIssue } from './known-defects.js';
import type { Candidate, ImpStatus } from './pick.js';
import { readBackPrompt } from './prompts.js';
import {
  TYPE_CHECK,
  baseChecksRed,
  createWorktree,
  failedCheckLog,
  makeDefaultExec,
  onMain,
  openPr,
  prState,
  pullBranch,
  pushBranch,
  removeWorktree,
  type Exec,
  type RepoPaths,
} from './repos.js';
import { STAGE_TIMEOUT_MS, StageNotRunError, makeStages } from './stages.js';
import { loadState, saveState, type PrRecord, type RepoName } from './state.js';

/** The Atlassian site of project KAN (gavriqlabsglobal.atlassian.net). */
export const CLOUD_ID = 'c9f90e14-2bc3-40e4-833f-d3ce69fefb27';
/** The engine's database container (as scripts/fix-case-loop.mjs names it). */
export const DB_CONTAINER = 'gavriq-test-engine-sit-console-db-1';
/** What one Claude run of each stage may spend at most (`--max-budget-usd`). */
export const STAGE_BUDGETS_USD: Readonly<Record<StageName, number>> = {
  pick: 1,
  'read-back': 1,
  note: 1,
  claim: 1,
  record: 1,
  close: 1,
  review: 5,
  'diff-review': 3,
  implement: 15,
};

const MIN = 60_000;
/**
 * A live worker's lock that has not been refreshed for this long is stale. The running worker refreshes it before and after
 * every Claude run and every synchronous command and before every sleep, so its longest gap is one Claude run (45 minutes
 * for implement) or one command (30 minutes for a build or test run): 3 hours leaves a wide margin.
 */
export const LOCK_STALE_MS = 3 * 60 * MIN;
const FRESH_DAMAGED_LOCK_MS = MIN;
const JIRA_KEY = /^[A-Z][A-Z0-9]*-\d+$/;

/** Every thing that touches the machine, so tests can replace all of it. */
export interface WorkerIo {
  /** git, gh and the unit tests (a long time limit: a test run can take minutes). */
  exec: Exec;
  /** The queue count and the spec listing (a short time limit). */
  quickExec: Exec;
  /** The type check of an issue worktree before a pull request (its own time limit: 10 minutes). */
  typeCheckExec: Exec;
  /** docker and git for the rebuild (honours env and its own time limits). */
  deployExec: DeployExec;
  fetch: typeof fetch;
  spawn: SpawnLike;
  lookupClaude(): string;
  now(): Date;
  sleep(ms: number): Promise<void>;
  print(line: string): void;
  printErr(line: string): void;
  env: Record<string, string | undefined>;
  pid: number;
  isAlive(pid: number): boolean;
  onSignal(cb: (signal: string) => void): void;
  onExit(cb: () => void): void;
  exit(code: number): never | void;
}

/** True while a process with this pid exists (EPERM: it exists, owned by someone else). */
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function realIo(): WorkerIo {
  return {
    // 30 minutes: Sand Bench unit tests run in the issue worktree under this limit.
    exec: makeDefaultExec(30 * MIN),
    quickExec: makeDefaultExec(MIN),
    typeCheckExec: makeDefaultExec(10 * MIN),
    deployExec: makeDeployExec(),
    fetch: globalThis.fetch,
    spawn: defaultSpawn,
    lookupClaude: () => resolveClaudeBin(),
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    print: (line) => { process.stdout.write(`${line}\n`); },
    printErr: (line) => { process.stderr.write(`${line}\n`); },
    env: process.env,
    pid: process.pid,
    isAlive: pidAlive,
    onSignal: (cb) => {
      for (const sig of process.platform === 'win32' ? ['SIGINT', 'SIGTERM', 'SIGBREAK'] : ['SIGINT', 'SIGTERM']) process.on(sig, () => cb(sig));
    },
    onExit: (cb) => { process.on('exit', cb); },
    exit: (code) => process.exit(code),
  };
}

// ---------------------------------------------------------------- paths

export interface WorkerPaths {
  /** This engine's checkout: logs, state, `.env`, the catalogue and the compose overlay live here. */
  engineRoot: string;
  stateFile: string;
  stopFile: string;
  /** The single-instance lock: `<stateFile>.lock`. */
  lockFile: string;
  logFile: string;
  /** The rebuild lock; the names of paused engine workers are kept beside it in `<deployLockFile>.paused`. */
  deployLockFile: string;
  deployLastFile: string;
  mergerLog: string;
  /** The empty folder the Jira stages are started in: `jira-worker.scratch` beside the state file. */
  scratchDir: string;
  sandBenchReal: string;
  /** The clean Sand Bench worktree the local stack is built from (`sbe-local-stack`). */
  sandBenchClean: string;
}

/** A path given on the command line, against the engine root; either slash is accepted. */
function resolveIn(root: string, p: string): string {
  return path.resolve(root, p.replace(/\\/g, '/'));
}

/**
 * Every file and checkout the worker uses. State and stop files are taken against the engine root; the two Sand Bench
 * checkouts default to the folders beside it (`sand-bench-enterprise`, `sbe-local-stack`) unless given. Either slash.
 */
export function pathsFor(
  engineRoot: string,
  files: { stateFile: string; stopFile: string; sandBenchReal?: string; sandBenchClean?: string },
): WorkerPaths {
  const root = path.resolve(engineRoot.replace(/\\/g, '/'));
  const stateFile = resolveIn(root, files.stateFile);
  const beside = (given: string | undefined, name: string): string => (given ? path.resolve(given.replace(/\\/g, '/')) : path.join(path.dirname(root), name));
  return {
    engineRoot: root,
    stateFile,
    stopFile: resolveIn(root, files.stopFile),
    lockFile: `${stateFile}.lock`,
    logFile: path.join(root, 'logs', 'jira-worker.log'),
    deployLockFile: path.join(root, 'logs', 'jira-worker.deploy.lock'),
    deployLastFile: path.join(root, 'logs', 'jira-worker.deploy.last'),
    mergerLog: path.join(root, 'logs', 'pr-merger', 'poll.log'),
    scratchDir: path.join(path.dirname(stateFile), 'jira-worker.scratch'),
    sandBenchReal: beside(files.sandBenchReal, 'sand-bench-enterprise'),
    sandBenchClean: beside(files.sandBenchClean, 'sbe-local-stack'),
  };
}

/**
 * Why the worker cannot work on this machine as configured: each of the engine checkout, the real Sand Bench checkout and
 * the clean Sand Bench worktree must be a git checkout (a `.git` folder or file). Empty when all three are.
 */
export function checkoutProblems(p: Pick<WorkerPaths, 'engineRoot' | 'sandBenchReal' | 'sandBenchClean'>): string[] {
  const out: string[] = [];
  for (const [what, dir] of [['the engine checkout', p.engineRoot], ['the real Sand Bench checkout', p.sandBenchReal], ['the clean Sand Bench worktree', p.sandBenchClean]] as const) {
    if (!fs.existsSync(path.join(dir, '.git'))) out.push(`${what} ${dir} is not a git checkout (no .git in it)`);
  }
  if (out.length) return out;
  const engine = realPath(p.engineRoot);
  const real = realPath(p.sandBenchReal);
  const clean = realPath(p.sandBenchClean);
  if (clean === real || isInside(clean, real)) out.push(`the clean Sand Bench worktree ${p.sandBenchClean} is the real Sand Bench checkout ${p.sandBenchReal} or inside it (compared as real paths); the rebuild would check out main there`);
  if (real === engine) out.push(`the real Sand Bench checkout ${p.sandBenchReal} is the engine checkout ${p.engineRoot} (compared as real paths)`);
  if (clean === engine) out.push(`the clean Sand Bench worktree ${p.sandBenchClean} is the engine checkout ${p.engineRoot} (compared as real paths)`);
  return out;
}

/** The path with every junction and link resolved (the resolved path when it cannot be), lower-cased on Windows. */
export function realPath(p: string): string {
  let r = path.resolve(p);
  try {
    r = fs.realpathSync.native(r);
  } catch {
    // not there: the resolved path
  }
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

const isInside = (child: string, parent: string): boolean => {
  const rel = path.relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

// ---------------------------------------------------------------- the single-instance lock

export class InstanceLockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InstanceLockError';
  }
}

const errCode = (e: unknown): string | undefined => (e as NodeJS.ErrnoException | null)?.code;

/** 'refreshed'; 'lost' when the lock file is gone or holds another lock; 'failed' when it could not be read or written but may still be ours. */
export type RefreshResult = 'refreshed' | 'lost' | 'failed';

export interface InstanceLock {
  release(): void;
  /** Rewrites the heartbeat when the lock is still this process's; writes nothing otherwise. */
  refresh(): RefreshResult;
}

/**
 * Takes the pid lock `file`, or throws InstanceLockError when another live worker holds it. The lock holds the pid, the
 * start time (`since`) and a heartbeat (`at`) that `refresh()` rewrites while the worker runs. A lock is taken over when
 * its pid is not alive, is this process's own pid (a reused pid after a crash), its heartbeat is older than LOCK_STALE_MS
 * (three hours: the worker hung or the pid was reused by another program), or it is dated in the future; a damaged lock only
 * when it is more than a minute old (it may be one being written right now). A live pid with a fresh heartbeat is always
 * refused, however long ago it started. The takeover moves the old lock aside with one rename, so only one of two starting
 * workers can win it. `refresh()` and `release()` act only while the lock is still this process's own.
 */
export function takeInstanceLock(
  file: string,
  o: { pid: number; isAlive(pid: number): boolean; now(): Date },
): InstanceLock {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const since = o.now().toISOString();
  let mine = JSON.stringify({ pid: o.pid, since, at: since });
  const release = (): void => {
    try {
      if (fs.readFileSync(file, 'utf8') === mine) fs.rmSync(file, { force: true });
    } catch {
      // gone already
    }
  };
  /** Is the lock file still this process's? null when it could not be read (a transient error). */
  const stillMine = (): boolean | null => {
    try {
      return fs.readFileSync(file, 'utf8') === mine;
    } catch (e) {
      return errCode(e) === 'ENOENT' ? false : null;
    }
  };
  const refresh = (): RefreshResult => {
    const held = stillMine();
    if (held === false) return 'lost';
    if (held === null) return 'failed';
    const next = JSON.stringify({ pid: o.pid, since, at: o.now().toISOString() });
    try {
      fs.writeFileSync(file, next);
      mine = next;
      return 'refreshed';
    } catch {
      // A write that failed (EBUSY, EPERM on Windows) may have left the old content: still ours means try again later.
      return stillMine() === false ? 'lost' : 'failed';
    }
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.writeFileSync(file, mine, { flag: 'wx' });
      return { release, refresh };
    } catch (e) {
      if (errCode(e) !== 'EEXIST') throw e;
    }
    let raw: string;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch (e) {
      if (errCode(e) === 'ENOENT') continue;
      throw e;
    }
    let held: { pid?: unknown; at?: unknown } | null = null;
    try {
      held = JSON.parse(raw) as { pid?: unknown; at?: unknown } | null;
    } catch {
      held = null;
    }
    const now = o.now().getTime();
    const pid = typeof held?.pid === 'number' && Number.isInteger(held.pid) && held.pid > 0 ? held.pid : null;
    const at = typeof held?.at === 'string' ? Date.parse(held.at) : NaN;
    if (pid === null || !Number.isFinite(at)) {
      let age = 0;
      try {
        age = now - fs.statSync(file).mtimeMs;
      } catch {
        continue;
      }
      if (age < FRESH_DAMAGED_LOCK_MS) throw new InstanceLockError(`the lock ${file} is unreadable and new; another Jira worker may be starting. Try again in a minute.`);
    } else if (pid !== o.pid && o.isAlive(pid) && now - at <= LOCK_STALE_MS && at <= now + 5 * MIN) {
      throw new InstanceLockError(`another Jira worker is running (pid ${pid}, last heartbeat ${new Date(at).toISOString()}); stop it first (its stop file), or remove ${file} if that pid is not a Jira worker.`);
    }
    // Stale: move it aside atomically, check it is the lock that was read, then take the lock again.
    const aside = `${file}.stale-${o.pid}-${now}`;
    try {
      fs.renameSync(file, aside);
    } catch (e) {
      if (errCode(e) === 'ENOENT') continue;
      throw e;
    }
    let moved = '';
    try {
      moved = fs.readFileSync(aside, 'utf8');
    } catch {
      moved = '';
    }
    if (moved !== raw) {
      try {
        fs.renameSync(aside, file);
      } catch {
        // the new holder's lock stays aside; it is not ours to remove
      }
      throw new InstanceLockError(`another Jira worker took the lock ${file} at the same moment`);
    }
    fs.rmSync(aside, { force: true });
  }
  throw new InstanceLockError(`could not take the lock ${file}`);
}

// ---------------------------------------------------------------- runners

/** Every run's result goes into the breaker (a not-run result is ignored by the breaker itself), then back to the caller. */
export function feedBreaker(run: Runner, breaker: CircuitBreaker): Runner {
  return async (o) => {
    const r = await run(o);
    breaker.record(r);
    return r;
  };
}

const READ_ONLY_STAGES: ReadonlySet<StageName> = new Set<StageName>(['pick', 'read-back']);

/** A dry run's runner: pick and read-back only; any other stage is refused before a process starts. */
export function readOnlyRunner(run: Runner): Runner {
  return async (o) => {
    if (!READ_ONLY_STAGES.has(o.stage)) throw new Error(`dry run: the ${o.stage} stage can change Jira or code, so it is never run`);
    return run(o);
  };
}

// ---------------------------------------------------------------- the queue

/**
 * True when no execution other than the worker's own is queued, preparing or running: one count in the engine database,
 * through `docker exec <db> psql` as scripts/fix-case-loop.mjs reads it. A failed query or an answer that is not a plain
 * number is not quiet.
 */
export function makeQuietQueue(exec: Exec, cwd: string, container: string): () => Promise<boolean> {
  const sql =
    "set search_path=test_engine; select count(*) from executions where status in ('queued','preparing','running') and trigger_source <> 'jira-worker'";
  return async () => {
    try {
      const out = exec('docker', ['exec', container, 'psql', '-U', 'sitconsole', '-d', 'sitconsole', '-At', '-c', sql], cwd);
      const last = out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '').pop() ?? '';
      return /^\d+$/.test(last) && Number(last) === 0;
    } catch {
      return false;
    }
  };
}

// ---------------------------------------------------------------- sleeping

/** Sleeps `ms` in slices of at most `sliceMs`, and returns at the first slice after a stop request. */
export async function sleepUnlessStopped(ms: number, o: { sleep(ms: number): Promise<void>; stopRequested(): boolean; sliceMs?: number }): Promise<void> {
  const slice = o.sliceMs ?? 5000;
  let left = Number.isFinite(ms) ? ms : 0;
  while (left > 0) {
    if (o.stopRequested()) return;
    const step = Math.min(slice, left);
    await o.sleep(step);
    left -= step;
  }
}

// ---------------------------------------------------------------- the case-fix path

interface EngineCall {
  base: string;
  fetchFn: typeof fetch;
  requestTimeoutMs?: number;
}

/**
 * Queues the cases with the engine's auto-fix loop on (as scripts/fix-case-loop.mjs does), at priority tier 3, on the
 * application and environment the caller names: the ones the cases belong to, never a pair of its own.
 */
async function postFixRun(e: EngineCall, keys: string[], app: string, env: string): Promise<string> {
  const res = await e.fetchFn(`${e.base}/api/v1/runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-actor-id': 'jira-worker' },
    body: JSON.stringify({
      application: app,
      environment: env,
      scope: { case_keys: keys },
      trigger_source: 'jira-worker',
      requested_by: 'jira-worker',
      metadata: { priority_tier: 3, auto_fix: { enabled: true, max_attempts: 3 } },
    }),
    signal: AbortSignal.timeout(e.requestTimeoutMs ?? 90_000),
  });
  const text = await res.text().catch(() => '');
  if (!res.ok) throw new Error(`the engine did not queue the run: HTTP ${res.status} ${text.slice(0, 200)}`);
  let id: unknown;
  try {
    id = (JSON.parse(text) as { data?: { run_id?: unknown } } | null)?.data?.run_id;
  } catch {
    id = undefined;
  }
  if (typeof id !== 'string' || id === '') throw new Error(`the engine queued the run but sent no run id: ${text.slice(0, 200)}`);
  return id;
}

async function getData(e: EngineCall, route: string): Promise<{ status: number; data: Record<string, unknown> | null }> {
  try {
    const res = await e.fetchFn(`${e.base}${route}`, { signal: AbortSignal.timeout(e.requestTimeoutMs ?? 90_000) });
    const text = await res.text().catch(() => '');
    let data: unknown = null;
    try {
      data = (JSON.parse(text) as { data?: unknown } | null)?.data ?? null;
    } catch {
      data = null;
    }
    return { status: res.status, data: data !== null && typeof data === 'object' ? (data as Record<string, unknown>) : null };
  } catch {
    return { status: 0, data: null };
  }
}

/**
 * The cases through the engine's case-fix path, on the application and environment they belong to (the cycle names
 * both, see `LOCAL_STACKS` in engine.ts; without them nothing is queued): a run with `metadata.auto_fix` on (the
 * engine opens its fix loop, the fixer agents patch wrong cases, the loop reruns them), then, once that loop has
 * ended, a fresh run of the same cases with the fixer off. Its id is returned: the fix loop's reruns are runs of
 * their own, so the first run's results never show a fix, and the fresh run (`queueRun`: engine.ts, fixer off) shows
 * the cases as they are now. No fix loop two minutes after the first run ended means the engine opened none: the
 * fresh run is queued at once.
 *
 * The wait is bounded by `waitMin` and is NOT ended by a stop request (as the other engine waits): a stop here would make
 * the cycle record the cases as failing and count a failed proof. A loop still running after `waitMin` is asked to stop
 * (`POST /api/v1/run-fix-loops/:id/stop`, best effort, so its reruns do not keep the queue busy) and this throws; the
 * cycle then keeps the cases as they were.
 */
export function makeQueueCaseFix(o: {
  base: string;
  fetchFn: typeof fetch;
  /** The verifying run: engine.queueRun (auto-fix off, tier 3, trigger_source jira-worker), on the same pair. */
  queueRun(keys: string[], app: string, env: string): Promise<string>;
  now(): Date;
  sleep(ms: number): Promise<void>;
  waitMin: number;
  pollMs?: number;
  log?(line: string): void;
}): (caseKeys: string[], app: string, env: string) => Promise<string> {
  const e: EngineCall = { base: o.base.replace(/\/+$/, ''), fetchFn: o.fetchFn };
  const pollMs = o.pollMs ?? 30_000;
  const named = (value: unknown): boolean => typeof value === 'string' && value.trim() !== '';
  return async (caseKeys, app, env) => {
    const keys = [...new Set(caseKeys)];
    if (!keys.length) throw new Error('queueCaseFix needs at least one case key');
    if (!named(app) || !named(env)) throw new Error('queueCaseFix needs the application and the environment the cases run on');
    const runId = await postFixRun(e, keys, app, env);
    const deadline = o.now().getTime() + o.waitMin * MIN;
    let endedAt: number | null = null;
    for (;;) {
      const loop = await getData(e, `/api/v1/run-fix-loops/${encodeURIComponent(runId)}`);
      const state = loop.status === 200 ? loop.data?.state : undefined;
      if (typeof state === 'string' && state !== 'running') break;
      if (loop.status === 404) {
        const run = await getData(e, `/api/v1/runs/${encodeURIComponent(runId)}`);
        const done = run.data?.state === 'completed' || run.data?.state === 'cancelled';
        if (done) {
          endedAt ??= o.now().getTime();
          if (o.now().getTime() - endedAt > 2 * MIN) break;
        }
      }
      if (o.now().getTime() >= deadline) {
        try {
          const res = await e.fetchFn(`${e.base}/api/v1/run-fix-loops/${encodeURIComponent(runId)}/stop`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-actor-id': 'jira-worker' },
            body: '{}',
            signal: AbortSignal.timeout(e.requestTimeoutMs ?? 90_000),
          });
          await res.text().catch(() => '');
          if (!res.ok) o.log?.(`the engine's fix loop for run ${runId} could not be stopped: HTTP ${res.status}`);
        } catch (err) {
          o.log?.(`the engine's fix loop for run ${runId} could not be stopped: ${(err as Error).message}`);
        }
        throw new Error(`the engine's fix loop for run ${runId} had not ended after ${o.waitMin} minutes; it was asked to stop`);
      }
      await o.sleep(Math.min(pollMs, Math.max(1, deadline - o.now().getTime())));
    }
    return o.queueRun(keys, app, env);
  };
}

// ---------------------------------------------------------------- the spec status

const IMP_REF = /^IMP-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const FOLDER_STATUS: Record<string, Exclude<ImpStatus, 'unknown'>> = {
  completed: 'completed',
  done: 'completed',
  'library/completed': 'completed',
  'in-progress': 'in-progress',
  'library/in-progress': 'in-progress',
  new: 'new',
  'library/new': 'new',
};
const STATUS_RANK: Record<ImpStatus, number> = { unknown: 0, new: 1, 'in-progress': 2, completed: 3 };

/**
 * Where Sand Bench's own improvement loop (scripts/improvement-loop.mjs in the Sand Bench repository) keeps a spec on
 * origin/main: `improvements/new/` is waiting, `in-progress/` is claimed, `completed/` (and `done/`, `library/completed/`)
 * is finished. `incomplete/` (the loop gave up), a spec outside these folders and one that is not there are 'unknown'.
 * Read with `git ls-tree` in the clean Sand Bench worktree (it shares the repository's refs; its files are not touched),
 * after a `git fetch` unless `fetch` is false (a dry run); one listing serves for ten minutes. A failed listing is
 * 'in-progress' for every valid ref: those issues are passed over until a listing works (only 'completed' is remembered as
 * skipped, so nothing is set aside for good).
 */
export function makeImpStatus(o: { exec: Exec; cleanWorktree: string; now(): Date; fetch: boolean; log(line: string): void; ttlMs?: number }): (ref: string) => ImpStatus {
  const ttl = o.ttlMs ?? 10 * MIN;
  let cache: { at: number; files: string[] | null } | undefined;
  const listing = (): string[] | null => {
    const now = o.now().getTime();
    if (cache && now - cache.at < ttl) return cache.files;
    if (o.fetch) {
      try {
        o.exec('git', ['fetch', 'origin', 'main'], o.cleanWorktree);
      } catch (e) {
        o.log(`spec status: git fetch in ${o.cleanWorktree} failed (${(e as Error).message.split('\n')[0]}); using the last fetched main`);
      }
    }
    let files: string[] | null;
    try {
      files = o.exec('git', ['ls-tree', '-r', '--name-only', 'origin/main', '--', 'improvements/'], o.cleanWorktree).split(/\r?\n/).filter((l) => l.trim() !== '');
    } catch (e) {
      o.log(`spec status: the improvement specs on Sand Bench main could not be listed (${(e as Error).message.split('\n')[0]}); every [IMP-…] spec counts as in progress (skipped for now) until a listing works`);
      files = null;
    }
    cache = { at: now, files };
    return files;
  };
  return (ref) => {
    if (typeof ref !== 'string' || !IMP_REF.test(ref)) return 'unknown';
    const files = listing();
    if (!files) return 'in-progress';
    let best: ImpStatus = 'unknown';
    for (const file of files) {
      const parts = file.trim().split('/');
      if (parts[0] !== 'improvements' || parts.length < 3) continue;
      const base = parts[parts.length - 1]!;
      if (base !== `${ref}.md` && !(base.startsWith(`${ref}-`) && base.endsWith('.md'))) continue;
      const status = FOLDER_STATUS[parts.slice(1, -1).join('/')];
      if (status && STATUS_RANK[status] > STATUS_RANK[best]) best = status;
    }
    return best;
  };
}

// ---------------------------------------------------------------- known defects

const KNOWN_DEFECTS_FILE = 'scripts/link-known-defects.mjs';

function registeredWorktrees(output: string): Array<{ path: string; branch?: string }> {
  const out: Array<{ path: string; branch?: string }> = [];
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) out.push({ path: line.slice('worktree '.length) });
    else if (line.startsWith('branch ') && out.length) out[out.length - 1]!.branch = line.slice('branch '.length);
  }
  return out;
}

const samePath = (a: string, b: string): boolean => {
  const n = (p: string): string => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return n(a) === n(b);
};

/**
 * `read()` is the engine checkout's own file (read only). `releaseAndOpenPr(key)` takes the issue's lists out in a follow-up
 * pull request of its own: when origin/main lists nothing for the key it returns null and makes nothing; otherwise a
 * worktree `gte-jw-<key>-known-defects` on `claude/jira-<key>-release-known-defects` off origin/main (found again after a
 * crash), `removeIssue` on the file there, a commit, `openPr` (a plain push, never forced, never merged), and the worktree
 * is removed again (the branch and the PR stay). An unclosed list throws, as `casesWaitingOn` does.
 */
export function makeKnownDefects(o: { exec: Exec; engineRoot: string; log(line: string): void }): KnownDefects {
  const root = path.resolve(o.engineRoot);
  return {
    read: () => fs.readFileSync(path.join(root, KNOWN_DEFECTS_FILE), 'utf8'),
    async releaseAndOpenPr(issueKey: string): Promise<PrRecord | null> {
      if (typeof issueKey !== 'string' || !JIRA_KEY.test(issueKey)) throw new Error(`not a Jira key: ${JSON.stringify(String(issueKey).slice(0, 40))}`);
      o.exec('git', ['fetch', 'origin', 'main'], root);
      const onMainText = o.exec('git', ['show', `origin/main:${KNOWN_DEFECTS_FILE}`], root);
      if (!casesWaitingOn(onMainText, issueKey).length) return null;
      const lower = issueKey.toLowerCase();
      const branch = `claude/jira-${lower}-release-known-defects`;
      const wt = path.join(path.dirname(root), `gte-jw-${lower}-known-defects`);
      o.exec('git', ['worktree', 'prune'], root);
      const found = registeredWorktrees(o.exec('git', ['worktree', 'list', '--porcelain'], root)).find((w) => samePath(w.path, wt));
      if (found && found.branch !== `refs/heads/${branch}`) throw new Error(`${wt} is already a worktree, on ${found.branch ?? 'no branch'} rather than ${branch}`);
      if (!found) {
        let exists = true;
        try {
          o.exec('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], root);
        } catch (e) {
          if ((e as { status?: unknown }).status !== 1) throw e;
          exists = false;
        }
        o.exec('git', exists ? ['worktree', 'add', wt, branch] : ['worktree', 'add', '-b', branch, wt, 'origin/main'], root);
      }
      try {
        const file = path.join(wt, ...KNOWN_DEFECTS_FILE.split('/'));
        const text = fs.readFileSync(file, 'utf8');
        const next = removeIssue(text, issueKey);
        if (next !== text) {
          fs.writeFileSync(file, next);
          o.exec('git', ['add', '--', KNOWN_DEFECTS_FILE], wt);
          o.exec('git', ['commit', '-m', `${issueKey}: release the known-defect lines (the issue is fixed and its cases pass)`], wt);
        }
        if (o.exec('git', ['rev-list', '--count', 'origin/main..HEAD'], wt).trim() === '0') return null;
        return openPr(
          wt,
          {
            title: `${issueKey}: release the known-defect lines`,
            body: [
              `The Jira worker closed the loop on ${issueKey}: the cases that waited on it pass on the rebuilt local Sand Bench, so its lists come out of ${KNOWN_DEFECTS_FILE}.`,
              '',
              'Only that file changes. Opened by the Jira worker; merged by the PR merger, never by the worker.',
            ].join('\n'),
            branch,
            repo: 'engine',
          },
          o.exec,
        );
      } finally {
        try {
          o.exec('git', ['worktree', 'remove', wt], root);
        } catch (e) {
          o.log(`${issueKey}: the follow-up worktree ${wt} was not removed (${(e as Error).message.split('\n')[0]}); it is left for the operator`);
        }
      }
    },
  };
}

// ---------------------------------------------------------------- the cycle's exec

const ISSUE_WORKTREE: Array<{ repo: RepoName; name: RegExp; beside: (p: RepoPaths) => string }> = [
  { repo: 'sand-bench', name: /^sbe-wt-[a-z][a-z0-9]*-\d+$/i, beside: (p) => p.sandBenchReal },
  { repo: 'engine', name: /^gte-jw-[a-z][a-z0-9]*-\d+$/i, beside: (p) => p.engineRoot },
];

/** True for exactly the type-check command the table in repos.ts has for this repository: no other script, no other option. */
function isTypeCheck(repo: RepoName, cmd: string, args: string[]): boolean {
  const check = TYPE_CHECK[repo];
  return check !== null && cmd === check.cmd && args.length === check.args.length && check.args.every((a, i) => args[i] === a);
}

/** The git and node commands the cycle runs in an issue worktree, in the shapes cycle.ts uses (the type check apart: `isTypeCheck`). */
function allowedInWorktree(cmd: string, args: string[]): boolean {
  const is = (...want: string[]): boolean => args.length === want.length && want.every((w, i) => args[i] === w);
  if (cmd === 'git') {
    if (is('fetch', 'origin', 'main') || is('merge', '--ff-only', 'origin/main') || is('rev-parse', '--short', 'origin/main')) return true;
    return args[0] === 'diff' && !args.some((a) => /^--(?:output|ext-diff|textconv)/.test(a));
  }
  if (cmd === 'node') return args.length === 4 && args[0] === '--import' && args[1] === 'tsx' && args[2] === '--test' && !args[3]!.startsWith('-');
  return false;
}

/**
 * The exec the cycle gets: only `git fetch|merge --ff-only|diff|rev-parse`, `node --import tsx --test <file>` and the type
 * check of the worktree's own repository (the command in `TYPE_CHECK`, word for word), and only with an issue worktree as
 * the folder (`sbe-wt-<key>` beside the Sand Bench checkout, `gte-jw-<key>` beside the engine). Anything else throws
 * before it runs: never the real checkout, the clean one or the engine checkout itself. The type check runs through
 * `typeCheckExec` when one is given (its own, shorter time limit); everything else through `exec`.
 */
export function issueWorktreeExec(exec: Exec, p: RepoPaths, typeCheckExec: Exec = exec): Exec {
  return (cmd, args, cwd) => {
    const target = path.resolve(String(cwd).replace(/\\/g, '/'));
    const name = path.basename(target);
    const worktree = ISSUE_WORKTREE.find((w) => w.name.test(name) && samePath(path.dirname(target), path.dirname(path.resolve(w.beside(p)))));
    if (!worktree) throw new Error(`refusing to run ${cmd} in ${cwd}: the cycle runs commands only in an issue worktree`);
    if (isTypeCheck(worktree.repo, cmd, args)) return typeCheckExec(cmd, args, cwd);
    if (!allowedInWorktree(cmd, args)) throw new Error(`refusing to run ${cmd} ${args.join(' ').slice(0, 120)}: not a command the cycle runs in a worktree`);
    return exec(cmd, args, cwd);
  };
}

// ---------------------------------------------------------------- where the Jira stages run

/**
 * Makes the scratch folder when it is missing and checks that it is empty. The Jira stages start in it so that a run
 * which reads Jira text has no file beside it; anything found there (left by hand, or by a tool) is a reason not to start.
 * The worker itself never writes into it and never deletes from it.
 */
export function ensureScratch(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const found = fs.readdirSync(dir);
  if (found.length) {
    throw new Error(`the scratch folder ${dir} is not empty (${found.slice(0, 5).join(', ')}${found.length > 5 ? ', …' : ''}): the Jira runs start there so that they find no file to read. Empty it and start again.`);
  }
  return dir;
}

/** A dry run writes nothing under the engine checkout: its scratch folder is a new empty folder of the system temp folder. */
function dryRunScratch(io: Pick<WorkerIo, 'onExit'>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-worker-dry-'));
  io.onExit(() => {
    try {
      fs.rmdirSync(dir); // only when still empty: never a recursive delete
    } catch {
      // left for the system's own clean-up
    }
  });
  return dir;
}

export interface EngineReference {
  /** `gte-jw-reference` beside the engine checkout. */
  path: string;
  /** Makes the worktree when it is missing, otherwise brings it to origin/main. Called before every review. */
  prepare(): void;
}

/**
 * The engine code the review may read: a worktree of this repository of its own, detached at origin/main, beside the
 * engine checkout (`gte-jw-reference`; the name is not an issue worktree's, so the cycle's exec and `removeWorktree` both
 * refuse it). The live engine checkout is never given to a Jira run: it holds `.env` and the logs.
 *
 * `prepare()` runs exactly these commands and nothing else. Missing: `git fetch origin main`, `git worktree prune` and
 * `git worktree add --detach <path> origin/main`, in the engine checkout (none of them touches its files). There already:
 * `git fetch origin main` and `git checkout --detach origin/main`, in the reference worktree. A fetch that fails is logged
 * and the last fetched main is used; a worktree that cannot be made or brought to origin/main throws, so the review does
 * not run on a folder in an unknown state. What it throws is an `EnvironmentFault`: a stale `index.lock`, a half-made
 * folder or a checkout git refuses is the machine's trouble, so the cycle counts no attempt against the issue under
 * review. The message says what to do by hand; nothing here removes a lock, a folder or a file to repair it.
 */
export function makeEngineReference(o: { exec: Exec; engineRoot: string; log(line: string): void }): EngineReference {
  const root = path.resolve(o.engineRoot);
  const ref = path.join(path.dirname(root), 'gte-jw-reference');
  if (samePath(ref, root)) throw new Error(`the engine checkout ${root} cannot itself be the reference worktree`);
  /**
   * The first line of what git said, kept short so the line about what to do by hand still fits behind it in the worker's
   * log. `--status` shows only the first 400 characters of the reason, so there that line can be cut off.
   */
  const first = (e: unknown): string => ((e instanceof Error ? e.message : String(e)).split(/\r?\n/)[0] ?? '').trim().slice(0, 300);
  const byHand = `No review was started. By hand: remove the lock file git names if no git command is running, or remove the folder ${ref} and run "git worktree prune" in ${root}; the worker makes the folder again.`;
  const fetch = (cwd: string): void => {
    try {
      o.exec('git', ['fetch', 'origin', 'main'], cwd);
    } catch (e) {
      o.log(`engine reference: git fetch in ${cwd} failed (${first(e)}); using the last fetched main`);
    }
  };
  return {
    path: ref,
    prepare(): void {
      if (!fs.existsSync(path.join(ref, '.git'))) {
        fetch(root);
        try {
          o.exec('git', ['worktree', 'prune'], root);
          o.exec('git', ['worktree', 'add', '--detach', ref, 'origin/main'], root);
        } catch (e) {
          throw new EnvironmentFault(`the engine reference worktree ${ref} could not be made (git worktree add --detach, from origin/main): ${first(e)}. ${byHand}`);
        }
        return;
      }
      fetch(ref);
      try {
        o.exec('git', ['checkout', '--detach', 'origin/main'], ref);
      } catch (e) {
        throw new EnvironmentFault(`the engine reference worktree ${ref} could not be brought to origin/main (git checkout --detach): ${first(e)}. ${byHand}`);
      }
    },
  };
}

// ---------------------------------------------------------------- the log

/**
 * Every secret of 6 or more characters becomes `***` (shorter values would hit ordinary words), the longest first, so a
 * secret that holds another one is taken out whole. One rule for the log and for the reasons the cycle posts to Jira.
 */
export function makeMask(secrets: string[]): (text: string) => string {
  const known = secrets.filter((s) => typeof s === 'string' && s.length >= 6).sort((a, b) => b.length - a.length);
  return (text) => known.reduce((t, s) => t.split(s).join('***'), String(text));
}

/**
 * One timestamped line to stdout and, when `file` is given, to the log file. Line breaks become " | " and every secret of
 * 6 or more characters becomes `***`, so a `.env` value that reached an error message never reaches the log.
 */
export function makeLog(o: { print(line: string): void; file?: string; now(): Date; secrets: string[] }): (line: string) => void {
  const mask = makeMask(o.secrets);
  return (line) => {
    const masked = mask(String(line));
    const one = masked.replace(/\r?\n|\r/g, ' | ');
    const text = `${o.now().toISOString()} ${one.length > 4000 ? `${one.slice(0, 3999)}…` : one}`;
    o.print(text);
    if (o.file) {
      try {
        fs.mkdirSync(path.dirname(o.file), { recursive: true });
        fs.appendFileSync(o.file, `${text}\n`);
      } catch {
        // stdout still has it
      }
    }
  };
}

/** The values of a `.env` file (no shell expansion), to keep them out of the log. */
export function dotEnvValues(file: string): string[] {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=(.*)$/.exec(line);
    if (!m) continue;
    let v = (m[1] ?? '').trim();
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.endsWith(v[0])) v = v.slice(1, -1);
    if (v) out.push(v);
  }
  return out;
}

// ---------------------------------------------------------------- buildDeps

export interface WireConfig {
  engineRoot: string;
  paths: WorkerPaths;
  engineBase: string;
  dryRun: boolean;
  /** A new issue is taken only while the engine has at least this many idle workers... */
  minIdleWorkers: number;
  /** ...and at most this many runs queued. */
  maxQueued: number;
  runCeiling: number;
  proofGapMin: number;
  mergeWaitMin: number;
  /** How long one engine run may take. Default 90. */
  runWaitMin?: number;
  /** Time between two looks at the PRs. Default 5 minutes. */
  mergePollMs?: number;
  /** The owner's Atlassian account id (JIRA_WORKER_ACCOUNT_ID). */
  me?: string;
  seedToken?: string;
  /** Values that must never reach the log (the engine's `.env`). */
  secrets: string[];
  /** The stop file exists, or a signal was received. */
  stopRequested(): boolean;
  /**
   * Refreshes the single-instance lock's heartbeat (throttled by the caller): before and after every Claude run and every
   * synchronous command (git, gh, tests, docker, the queue count), and before every sleep of every wait.
   */
  heartbeat?(): void;
}

export interface Built {
  deps: WorkerDeps;
  /** Unpauses engine workers an earlier crash left paused (refused in a dry run). */
  recoverPaused(): Promise<void>;
  /** The issue's description as it is now, through one read-only read-back run. */
  readDescription(c: Candidate): Promise<string>;
  engineReachable(): Promise<boolean>;
  log(line: string): void;
  /** The empty folder the Jira stages start in (in a dry run: a temporary one, removed again when the dry run ends). */
  scratchDir: string;
}

const refuse = (what: string) => (): never => {
  throw new Error(`dry run: ${what} is never called`);
};
const refuseAsync = (what: string) => async (): Promise<never> => refuse(what)();

/**
 * Everything `runCycle` needs, wired to this machine through `io`. In a dry run every writer is replaced by one that throws
 * before it touches anything (Jira-writing stages, worktrees, PRs, engine runs and triage, the case-fix path, rebuilds,
 * catalogue roll-outs, the environment check, the known-defect follow-up, the cycle's exec and saving the state), and the runner itself refuses
 * every stage but pick and read-back.
 */
export function buildDeps(config: WireConfig, io: WorkerIo): Built {
  const p = config.paths;
  const engineRoot = path.resolve(config.engineRoot);
  const engineBase = config.engineBase.replace(/\/+$/, '');
  const log = makeLog({ print: io.print, ...(config.dryRun ? {} : { file: p.logFile }), now: () => io.now(), secrets: config.secrets });
  const state = loadState(p.stateFile);
  const breaker = new CircuitBreaker();
  const budget = new RunBudget(config.runCeiling, () => io.now());
  /** Runs `f` with a heartbeat before and after it, so no Claude run or command leaves the lock unrefreshed for long. */
  const beat = (): void => config.heartbeat?.();
  const around = <T>(f: () => T): T => {
    beat();
    try {
      return f();
    } finally {
      beat();
    }
  };
  const fed = feedBreaker(makeRunner({ spawn: io.spawn, lookup: () => io.lookupClaude(), budget }), breaker);
  const beating: Runner = async (o) => {
    beat();
    try {
      return await fed(o);
    } finally {
      beat();
    }
  };
  const runner = config.dryRun ? readOnlyRunner(beating) : beating;
  const exec: Exec = (cmd, args, cwd) => around(() => io.exec(cmd, args, cwd));
  const quickExec: Exec = (cmd, args, cwd) => around(() => io.quickExec(cmd, args, cwd));
  const typeCheckExec: Exec = (cmd, args, cwd) => around(() => io.typeCheckExec(cmd, args, cwd));
  // Wrapped only when it carries the brand, so an exec that drops env and the time limit is still refused by makeDeployer.
  const dexec: DeployExec =
    (io.deployExec as { honoursEnvAndTimeout?: unknown } | null)?.honoursEnvAndTimeout === true
      ? deployExec((cmd, args, cwd, env, timeoutMs) => around(() => io.deployExec(cmd, args, cwd, env, timeoutMs)))
      : io.deployExec;
  // Where the Jira stages start: an empty folder, so a run that reads Jira text has no file beside it.
  const scratchDir = config.dryRun ? dryRunScratch(io) : ensureScratch(p.scratchDir);
  // The engine code the review reads: a reference worktree at origin/main, never this live checkout.
  const reference = makeEngineReference({ exec, engineRoot, log });
  const made = makeStages(runner, {
    cloudId: CLOUD_ID,
    budgets: { ...STAGE_BUDGETS_USD },
    today: () => io.now().toISOString().slice(0, 10),
    scratchDir,
    dirs: { sandBench: p.sandBenchClean, engine: reference.path },
  });
  const stages: typeof made = {
    ...made,
    review: async (...args) => {
      reference.prepare();
      return made.review(...args);
    },
  };
  const repoPaths: RepoPaths = { sandBenchReal: p.sandBenchReal, sandBenchClean: p.sandBenchClean, engineRoot };
  const quietQueue = makeQuietQueue(quickExec, engineRoot, DB_CONTAINER);
  /** Every wait sleeps through this, so the lock's heartbeat stays fresh during long engine runs and rebuild waits. */
  const sleep = (ms: number): Promise<void> => {
    config.heartbeat?.();
    return io.sleep(ms);
  };
  const deployer = makeDeployer({
    engineRoot,
    cleanWorktree: p.sandBenchClean,
    sandBenchReal: p.sandBenchReal,
    lockFile: p.deployLockFile,
    lastFile: p.deployLastFile,
    minGapMin: config.proofGapMin,
    quietQueue,
    engineBase,
    exec: dexec,
    fetchFn: io.fetch,
    now: () => io.now(),
    sleep,
    log,
    ...(config.seedToken ? { seedToken: config.seedToken } : {}),
  });
  const engine = makeEngine(engineBase, io.fetch, { sleep, now: () => io.now().getTime() });
  const runWaitMin = config.runWaitMin ?? 90;
  const waitMs = (ms: number): Promise<void> => sleepUnlessStopped(ms, { sleep, stopRequested: config.stopRequested });
  // Not stop-aware (R68): a stop during the fix loop would be recorded as a failed proof. Bounded by runWaitMin.
  const queueCaseFix = makeQueueCaseFix({ base: engineBase, fetchFn: io.fetch, queueRun: (keys, app, env) => engine.queueRun(keys, app, env), now: () => io.now(), sleep, waitMin: runWaitMin, log });
  const knownDefects = makeKnownDefects({ exec, engineRoot, log });
  const impStatus = makeImpStatus({ exec: quickExec, cleanWorktree: p.sandBenchClean, now: () => io.now(), fetch: !config.dryRun, log });

  const readDescription = async (c: Candidate): Promise<string> => {
    const r = await runner({ stage: 'read-back', prompt: readBackPrompt(c, { cloudId: CLOUD_ID }), cwd: scratchDir, budgetUsd: STAGE_BUDGETS_USD['read-back'], timeoutMs: STAGE_TIMEOUT_MS['read-back'] });
    if (r.notRun) throw new StageNotRunError('read-back');
    if (!r.ok) throw new Error(`the read-back run failed with exit code ${r.exitCode}${r.stderr ? `: ${r.stderr}` : ''}`);
    const out = parseStageResult<{ description?: unknown } | null>(r.text);
    if (typeof out?.description !== 'string') throw new Error('the read-back run returned no description');
    return out.description;
  };

  /** True when `<base>/health` answers with a success; an error answer and no answer at all are both a no. */
  const answersHealth = async (base: string): Promise<boolean> => {
    try {
      const res = await io.fetch(`${base}/health`, { signal: AbortSignal.timeout(10_000) });
      await res.text().catch(() => '');
      return res.ok;
    } catch {
      return false;
    }
  };
  const engineReachable = (): Promise<boolean> => answersHealth(engineBase);
  /**
   * An environment that is not its application's default (the staging copy of the Test Engine) is asked at its own
   * address, the one the engine's list of environments gives it. `environmentOk` below does not cover it; like that
   * check, this one is a look and starts nothing.
   */
  const environmentAnswers = async (baseUrl: string): Promise<boolean> => {
    const base = baseUrl.replace(/\/+$/, '');
    const up = await answersHealth(base);
    if (!up) log(`environment check: ${base} does not answer /health`);
    return up;
  };
  /**
   * The engine (`/health`) and the local Sand Bench (its api and web, on the ports of the engine's `.env`) answer. The
   * cycle asks before it reruns anything; what does not answer goes to the log, since the answer itself is yes or no.
   */
  const environmentOk = async (): Promise<boolean> => {
    const down: string[] = [];
    if (!(await engineReachable())) down.push(`the engine at ${engineBase} does not answer /health`);
    try {
      down.push(...(await deployer.localStackDown()));
    } catch (e) {
      down.push(`the local Sand Bench could not be asked: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (down.length) log(`environment check: ${down.join('; ')}`);
    return down.length === 0;
  };

  const dry = config.dryRun;
  const deps: WorkerDeps = {
    state,
    save: dry ? () => {} : () => saveState(p.stateFile, state),
    stages: dry
      ? {
          ...stages,
          review: refuseAsync('the review stage'),
          claim: refuseAsync('the claim stage'),
          note: refuseAsync('the note stage'),
          postRecord: refuseAsync('the record stage'),
          close: refuseAsync('the close stage'),
          implementProduction: refuseAsync('the implement stage'),
          implementCatalogue: refuseAsync('the implement stage'),
          reviewDiff: refuseAsync('the diff review'),
        }
      : stages,
    repos: dry
      ? {
          create: refuseAsync('createWorktree'),
          remove: refuseAsync('removeWorktree'),
          openPr: refuseAsync('openPr'),
          prState: refuseAsync('prState'),
          pushBranch: refuseAsync('pushBranch'),
          pullBranch: refuseAsync('pullBranch'),
          baseChecksRed: refuseAsync('baseChecksRed'),
          failedCheckLog: refuseAsync('failedCheckLog'),
          onMain: refuseAsync('onMain'),
        }
      : {
          create: (repo, key, slug) => createWorktree(repoPaths, repo, key, slug, exec),
          remove: (wt) => removeWorktree(repoPaths, wt, exec),
          openPr: (cwd, o) => openPr(cwd, o, exec),
          prState: (url) => prState(url, exec),
          pushBranch: (cwd, branch) => pushBranch(cwd, branch, exec),
          pullBranch: (cwd, branch) => pullBranch(cwd, branch, exec),
          baseChecksRed: (url, workflow) => baseChecksRed(url, workflow, exec),
          failedCheckLog: (url, runId) => failedCheckLog(url, runId, exec),
          onMain: (repoPath, sha) => onMain(repoPath, sha, exec),
        },
    exec: dry ? refuse("the cycle's exec") : issueWorktreeExec(exec, repoPaths, typeCheckExec),
    engine: dry ? { ...engine, queueRun: refuseAsync('engine.queueRun'), clearTriage: refuseAsync('engine.clearTriage') } : engine,
    deploy: dry
      ? { windowOpen: refuseAsync('windowOpen'), deployLocal: refuseAsync('deployLocal'), registerCatalogue: refuseAsync('registerCatalogue'), checkCatalogue: refuse('checkCatalogue') }
      : deployer,
    quietQueue: dry ? refuseAsync('quietQueue') : quietQueue,
    environmentOk: dry ? refuseAsync('environmentOk') : environmentOk,
    environmentAnswers: dry ? refuseAsync('environmentAnswers') : environmentAnswers,
    queueCaseFix: dry ? refuseAsync('queueCaseFix') : queueCaseFix,
    knownDefects: dry ? { read: knownDefects.read, releaseAndOpenPr: refuseAsync('releaseAndOpenPr') } : knownDefects,
    impStatus,
    stopRequested: config.stopRequested,
    breaker,
    now: () => io.now(),
    mask: makeMask(config.secrets),
    mergeWaitMin: config.mergeWaitMin,
    waitMs,
    engineBusy: () => engineBusy(engineBase, io.fetch, config.minIdleWorkers, config.maxQueued),
    ...(config.me ? { me: config.me } : {}),
    runWaitMin,
    mergePollMs: config.mergePollMs ?? 5 * MIN,
    log,
  };

  return {
    deps,
    recoverPaused: dry ? refuseAsync('recoverPaused') : () => deployer.recoverPaused(),
    readDescription,
    engineReachable,
    log,
    scratchDir,
  };
}
