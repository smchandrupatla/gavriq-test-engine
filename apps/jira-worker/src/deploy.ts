/**
 * Rebuilding the local Sand Bench and rolling new catalogue cases into the engine, for the Jira worker.
 *
 * Policy (enforced by tests/jira-worker-deploy.test.ts, which records every command and every request made here):
 * - Only the local Sand Bench (compose project `sand-bench-enterprise`) and this engine are touched. Every `docker compose` call
 *   carries `-p sand-bench-enterprise`; the only docker subcommands are `compose up`, `compose exec`, `ps`, `pause`, `unpause`,
 *   `cp` and `restart`; git runs only `fetch` and `checkout --detach` in the clean worktree. Nothing here ever runs `down`, `rm`,
 *   `stop`, `kill`, `volume` or any `prune`, and nothing names the other stack (`gavriq-sfs-platform`, ports 8787, 8080, 5432).
 * - The rebuild takes the Sand Bench source from the clean worktree (`origin/main`), never from the operator's real checkout,
 *   which is only named as the place secrets and state live (`--env-file`, `SBE_HOST_STATE_DIR`). The clean worktree may not be
 *   the real checkout, the engine checkout or inside either.
 * - Before a rebuild the engine's `.env` must put the rebuilt service on its own host port (`SB_LOCAL_API_PORT` for api,
 *   `SB_LOCAL_WEB_PORT` for web): the overlay `deploy/sandbench-local/compose.ports.yaml` otherwise falls back to 8787 and 8080,
 *   the other stack's ports, and a recreate would take the running service down and fail to bring it back.
 * - Values from `.env` (passwords) go to the child process only. Error text carries the last 2,000 characters of what the
 *   command wrote, with every `.env` value of 6 or more characters replaced by `***`.
 * - registerCatalogue never touches SIT cases: it takes only files directly inside `apps/api/src/catalog/` and refuses
 *   everything else before running any command. Whatever happens after the workers are paused, they are unpaused.
 * - Rebuilds are serialised by an exclusive lock file and spaced by a gap that counts from the END of the last attempt, so a
 *   failing rebuild does not fire again on the next cycle.
 *
 * Everything external is injected (exec, fetch, clock, sleep, file existence), so tests run without docker, git or a network.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Runs a command without a shell and returns its standard output; a non-zero exit or a time-out throws (the error carries
 * `status`, `stdout` and `stderr` as `execFileSync` sets them). `env` is added to the process environment. `timeoutMs`
 * overrides the default of the exec for this one call.
 */
export type DeployExec = (cmd: string, args: string[], cwd: string, env?: Record<string, string>, timeoutMs?: number) => string;

/** A DeployExec on `execFileSync` with no stdin; docker builds are slow, so the default limit is 30 minutes. */
export function makeDeployExec(defaultTimeoutMs = 30 * 60_000): DeployExec {
  return (cmd, args, cwd, env, timeoutMs) =>
    execFileSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
      timeout: timeoutMs ?? defaultTimeoutMs,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
}

type Target = 'api' | 'web';

const MIN = 60_000;
const COMPOSE_PROJECT = 'sand-bench-enterprise';
const PORTS_OVERLAY = 'deploy/sandbench-local/compose.ports.yaml';
const ENGINE_CONTAINER = 'gavriq-test-engine-test-engine-1';
const WORKER_PREFIX = 'gavriq-test-engine-test-engine-worker-';
/** Where the engine image keeps the repository (`WORKDIR /app` in Dockerfile). */
const CONTAINER_APP_DIR = '/app';
const CATALOGUE_DIR = 'apps/api/src/catalog';
/** The ports the other stack on this machine (gavriq-sfs-platform) holds; compose.ports.yaml falls back to them when unset. */
const OTHER_STACK_PORTS = new Set(['8787', '8080', '5432']);
const PORT_SETTING: Record<Target, string> = { api: 'SB_LOCAL_API_PORT', web: 'SB_LOCAL_WEB_PORT' };
const SEED_ATTEMPTS = 5;
/** The seed fails this way while the workers poll the database: `migrate()` deadlocks, and the route answers "seed exit 1". */
const SEED_RETRY = /deadlock detected|seed exit 1\b/i;
const OUTPUT_TAIL = 2000;

// How long each kind of command may run before it is killed.
const GIT_MS = 5 * MIN;
const DOCKER_QUICK_MS = 2 * MIN;
const BUILD_MS = 30 * MIN;
const MIGRATE_MS = 10 * MIN;
const CHECK_MS = 10 * MIN;

// ---------------------------------------------------------------------------------------------------- rebuildTargets

/** Top-level folders whose files never change what the running stack does. */
const NO_RUNTIME_EFFECT = new Set(['tests', 'sit', 'docs', 'improvements', '.github']);

/**
 * A repository-relative path in forward-slash form without `.` or empty parts, or null for a blank entry.
 * Throws for an absolute path (a drive letter, a leading slash or backslash) and for any `..`.
 */
function cleanRelative(raw: string): string | null {
  const p = String(raw).trim().replace(/\\/g, '/');
  if (p === '') return null;
  const shown = JSON.stringify(p.slice(0, 200));
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) throw new Error(`a changed path must be relative to the repository: ${shown}`);
  const parts = p.split('/').filter((s) => s !== '' && s !== '.');
  if (parts.includes('..')) throw new Error(`a changed path must not contain "..": ${shown}`);
  return parts.length ? parts.join('/') : null;
}

function classify(rel: string): Target | 'both' | 'none' {
  const p = rel.toLowerCase();
  if (p.endsWith('.md')) return 'none';
  // The api image serves docs/api (the OpenAPI files) at run time; the rest of docs is only documentation.
  if (p.startsWith('docs/api/')) return 'api';
  if (NO_RUNTIME_EFFECT.has(p.split('/')[0] ?? '')) return 'none';
  if (p.startsWith('apps/api/') || p.startsWith('db/')) return 'api';
  if (p.startsWith('apps/web/')) return 'web';
  if (/\.(html|css|js)$/.test(p)) return 'web';
  return 'both';
}

/**
 * Which images a change needs rebuilt. api: `apps/api/`, `db/`, the OpenAPI files in `docs/api/`. web: `apps/web/` and static
 * page files. Both for anything else (root config, package files, Dockerfiles, compose files, folders it does not know), because
 * a rebuild nobody needed costs minutes and a missing one leaves the proof running against an old build. Tests, SIT, docs,
 * improvements, `.github` and markdown files change nothing at run time and are ignored; when every file is of that kind
 * the answer is `[]`. Throws for an absolute path or one with `..`.
 */
export function rebuildTargets(changedFiles: string[]): Target[] {
  let api = false;
  let web = false;
  for (const raw of changedFiles) {
    const p = cleanRelative(raw);
    if (p === null) continue;
    const kind = classify(p);
    if (kind === 'api' || kind === 'both') api = true;
    if (kind === 'web' || kind === 'both') web = true;
  }
  return [...(api ? (['api'] as const) : []), ...(web ? (['web'] as const) : [])];
}

// ----------------------------------------------------------------------------------------------------- small helpers

const forwardSlashes = (p: string): string => p.replace(/\\/g, '/');

/** A path resolved, and lower-cased on Windows, so two spellings of one place compare equal. */
function normalise(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** True when `child` is `parent` or lies inside it (whole path segments). */
function isSameOrInside(child: string, parent: string): boolean {
  const rel = path.relative(normalise(parent), normalise(child));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/**
 * The arguments every `docker compose` call of the local Sand Bench starts with, as in deploy/sandbench-local/README.md. The
 * command runs with the engine checkout as its folder, so the other checkouts are named relative to it.
 */
export function composeProjectArgs(engineRoot: string, cleanWorktree: string, sandBenchReal: string): string[] {
  const rel = (to: string): string => forwardSlashes(path.relative(path.resolve(engineRoot), path.resolve(to)));
  const clean = rel(cleanWorktree);
  return [
    'compose', '-p', COMPOSE_PROJECT,
    '--project-directory', clean,
    '--env-file', `${rel(sandBenchReal)}/.env`,
    '-f', `${clean}/docker-compose.yml`,
    '-f', PORTS_OVERLAY,
  ];
}

/** `KEY=VALUE` lines of a `.env` file: no shell expansion, `#` comments and blank lines skipped, one pair of quotes stripped. */
function parseDotEnv(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of content.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!m) continue;
    let value = (m[2] ?? '').trim();
    const quote = value[0];
    if (value.length >= 2 && (quote === '"' || quote === "'") && value.endsWith(quote)) value = value.slice(1, -1);
    out[m[1]!] = value;
  }
  return out;
}

/** What a command wrote (standard output, then standard error), or the error's own text when it wrote nothing. */
function outputOf(err: unknown): string {
  const asText = (v: unknown): string => (typeof v === 'string' ? v : v instanceof Uint8Array ? Buffer.from(v).toString('utf8') : '');
  const e = (err ?? {}) as { stdout?: unknown; stderr?: unknown; message?: unknown };
  const written = [asText(e.stdout), asText(e.stderr)].filter((s) => s.trim() !== '').join('\n');
  return written || (typeof e.message === 'string' ? e.message : String(err));
}

const tail = (text: string, n = OUTPUT_TAIL): string => (text.length > n ? text.slice(-n) : text);
const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const unique = <T>(items: T[]): T[] => [...new Set(items)];

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function readText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '';
  }
}

// -------------------------------------------------------------------------------------------------------- the deployer

export interface DeployerOptions {
  /** This repository's main checkout: the folder compose runs in, the `.env` is read from, and files are copied from by default. */
  engineRoot: string;
  /** The clean Sand Bench worktree the stack is built from (`../sbe-local-stack`). Never the real checkout. */
  cleanWorktree: string;
  lockFile: string;
  /** Holds the ISO time the last deploy attempt ended. */
  lastFile: string;
  /** Minutes between the end of one deploy and the next window. 0 means the window is open whenever the queue is quiet. */
  minGapMin: number;
  now?: () => Date;
  exec?: DeployExec;
  /** True when no run is in flight. A rejection counts as "not quiet". */
  quietQueue: () => Promise<boolean>;
  sleep?: (ms: number) => Promise<void>;

  /** The operator's real Sand Bench checkout (secrets and state live there). Default: the folder `sand-bench-enterprise` beside the engine. */
  sandBenchReal?: string;
  /** Give up waiting for the deploy lock after this many minutes. Default 60. */
  maxLockWaitMin?: number;
  /** A lock older than this is taken over. Default 90. */
  staleLockMin?: number;
  lockPollMs?: number;
  /** Give up waiting for a quiet queue after this many minutes. Default 45. */
  maxQuietWaitMin?: number;
  quietPollMs?: number;

  /** The engine's HTTP address. Default `http://127.0.0.1:8797`. */
  engineBase?: string;
  fetchFn?: typeof fetch;
  engineContainer?: string;
  /** Names starting with this are the workers that are paused during a seed. */
  workerPrefix?: string;
  /** Give up waiting for the restarted engine after this many minutes. Default 10. */
  healthWaitMin?: number;
  healthPollMs?: number;
  /** Pause between two seed tries after a deadlock. Default 10 000. */
  seedBackoffMs?: number;
  /** Sent as `x-seed-token` when the engine has a SEED_TOKEN. */
  seedToken?: string;
  /** Time limit of every request to the engine. Default 90 000. */
  requestTimeoutMs?: number;

  /** Default `fs.existsSync`. */
  exists?: (p: string) => boolean;
  /** The settings the compose file also reads from the process environment. Default `process.env`. */
  baseEnv?: Record<string, string | undefined>;
  /** Progress lines. They never carry a secret. Default: none. */
  log?: (line: string) => void;
}

export interface Deployer {
  /** True when `minGapMin` minutes have passed since the last deploy attempt ended and the queue is quiet. */
  windowOpen(): Promise<boolean>;
  /**
   * Brings the local Sand Bench to origin/main: waits for the lock and a quiet queue, fetches, checks out, rebuilds what
   * `rebuildTargets(changedFiles)` names (and migrates after an api rebuild), writes the end time and releases the lock.
   * An empty target list does nothing at all.
   */
  deployLocal(changedFiles: string[]): Promise<void>;
  /**
   * Rolls catalogue files into the running engine: pauses the workers, copies the files, restarts the engine, seeds
   * (retrying a deadlock), unpauses the workers whatever happened, then confirms every key in `caseKeys` exists.
   * `files` are paths under `apps/api/src/catalog/` relative to `sourceRoot` (default the engine checkout; give the worktree
   * that holds the merged files). An empty `files` does nothing.
   */
  registerCatalogue(files: string[], caseKeys?: string[], sourceRoot?: string): Promise<void>;
  /** Runs the plain-language catalogue test and the catalogue syntax check in `engineWt`; throws with both outputs' tails if either fails. */
  checkCatalogue(engineWt: string): void;
}

export function makeDeployer(o: DeployerOptions): Deployer {
  const now = o.now ?? (() => new Date());
  const exec = o.exec ?? makeDeployExec();
  const sleep = o.sleep ?? realSleep;
  const exists = o.exists ?? fs.existsSync;
  const log = o.log ?? (() => {});
  const baseEnv = o.baseEnv ?? process.env;
  const engineRoot = o.engineRoot;
  const sandBenchReal = o.sandBenchReal ?? path.resolve(engineRoot, '..', 'sand-bench-enterprise');
  const { cleanWorktree, lockFile, lastFile } = o;
  const engineContainer = o.engineContainer ?? ENGINE_CONTAINER;
  const workerPrefix = o.workerPrefix ?? WORKER_PREFIX;
  const engineBase = (o.engineBase ?? 'http://127.0.0.1:8797').replace(/\/+$/, '');
  const fetchFn = o.fetchFn ?? fetch;
  const requestTimeoutMs = o.requestTimeoutMs ?? 90_000;
  const maxLockWaitMs = (o.maxLockWaitMin ?? 60) * MIN;
  const staleLockMs = (o.staleLockMin ?? 90) * MIN;
  const lockPollMs = o.lockPollMs ?? 5000;
  const maxQuietWaitMs = (o.maxQuietWaitMin ?? 45) * MIN;
  const quietPollMs = o.quietPollMs ?? 30_000;
  const healthWaitMs = (o.healthWaitMin ?? 10) * MIN;
  const healthPollMs = o.healthPollMs ?? 5000;
  const seedBackoffMs = o.seedBackoffMs ?? 10_000;
  const dotEnvPath = path.join(engineRoot, '.env');
  const dockerEnv = { MSYS_NO_PATHCONV: '1' };

  if (isSameOrInside(cleanWorktree, sandBenchReal) || isSameOrInside(cleanWorktree, engineRoot)) {
    throw new Error(`the clean Sand Bench worktree ${cleanWorktree} must be a folder of its own: not the real checkout, not this engine checkout, not inside either`);
  }
  if (normalise(sandBenchReal) === normalise(engineRoot)) throw new Error('the real Sand Bench checkout cannot be the engine checkout');

  const readDotEnv = (): Record<string, string> => {
    try {
      return parseDotEnv(fs.readFileSync(dotEnvPath, 'utf8'));
    } catch {
      return {};
    }
  };

  /** `text` with every `.env` value of 6 or more characters (and the seed token) replaced by `***`, longest first. */
  const mask = (text: string): string => {
    const secrets = [...Object.values(readDotEnv()), o.seedToken ?? ''].filter((v) => v.length >= 6).sort((a, b) => b.length - a.length);
    return secrets.reduce((acc, secret) => acc.split(secret).join('***'), text);
  };
  const failed = (label: string, err: unknown): Error => new Error(`${label} failed: ${mask(tail(outputOf(err)))}`);

  /** Runs one command; a failure becomes an Error that names the command and carries the masked tail of its output. */
  const run = (label: string, cmd: string, args: string[], cwd: string, timeoutMs: number, env?: Record<string, string>): string => {
    try {
      return exec(cmd, args, cwd, env, timeoutMs);
    } catch (err) {
      throw failed(label, err);
    }
  };

  const request = (p: string, init: RequestInit = {}): Promise<Response> =>
    fetchFn(`${engineBase}${p}`, { ...init, signal: AbortSignal.timeout(requestTimeoutMs) });

  // ------------------------------------------------------------------------------------------------------- the lock

  /** The time the lock was taken: from its text, else from the file's own time; null when the file is gone. */
  const lockTakenAt = (raw: string): number | null => {
    try {
      const at = Date.parse(String((JSON.parse(raw) as { at?: unknown } | null)?.at));
      if (Number.isFinite(at)) return at;
    } catch {
      // not JSON: use the file time below
    }
    try {
      return fs.statSync(lockFile).mtimeMs;
    } catch {
      return null;
    }
  };

  /** True when the lock is gone or was stale and has been removed, so the caller should try to take it again. */
  const clearStaleLock = (): boolean => {
    let raw: string;
    try {
      raw = fs.readFileSync(lockFile, 'utf8');
    } catch {
      return true;
    }
    const takenAt = lockTakenAt(raw);
    if (takenAt === null) return true;
    if (now().getTime() - takenAt <= staleLockMs) return false;
    log(`the deploy lock is stale (older than ${staleLockMs / MIN} minutes): taking it over`);
    try {
      if (fs.readFileSync(lockFile, 'utf8') === raw) fs.rmSync(lockFile, { force: true });
    } catch {
      // someone else removed or replaced it first: the next attempt to create it decides
    }
    return true;
  };

  /** Takes the lock file (created exclusively) and returns the text it holds. Waits for another holder, up to maxLockWaitMin. */
  const takeLock = async (): Promise<string> => {
    const startedAt = now().getTime();
    fs.mkdirSync(path.dirname(lockFile), { recursive: true });
    for (;;) {
      const mine = JSON.stringify({ pid: process.pid, at: now().toISOString() });
      try {
        fs.writeFileSync(lockFile, mine, { flag: 'wx' });
        return mine;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      }
      if (clearStaleLock()) continue;
      if (now().getTime() - startedAt >= maxLockWaitMs) {
        throw new Error(`the deploy lock ${lockFile} was still held after ${maxLockWaitMs / MIN} minutes; nothing was rebuilt`);
      }
      await sleep(lockPollMs);
    }
  };

  /** Removes the lock only if it is still the one this deploy took (another process may have taken over a lock that went stale). */
  const releaseLock = (mine: string): void => {
    try {
      if (fs.readFileSync(lockFile, 'utf8') === mine) fs.rmSync(lockFile, { force: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log(`could not release the deploy lock: ${errorText(err)}`);
    }
  };

  // ------------------------------------------------------------------------------------------- the gap and the queue

  const isQuiet = async (): Promise<boolean> => {
    try {
      return (await o.quietQueue()) === true;
    } catch {
      return false;
    }
  };

  /** When the last deploy attempt ended, in ms; null when it is not known (missing, unreadable, or in the future). */
  const readLast = (): number | null => {
    try {
      const at = Date.parse(fs.readFileSync(lastFile, 'utf8').trim());
      return Number.isFinite(at) && at <= now().getTime() ? at : null;
    } catch {
      return null;
    }
  };

  const writeLast = (): void => {
    try {
      fs.mkdirSync(path.dirname(lastFile), { recursive: true });
      fs.writeFileSync(lastFile, `${now().toISOString()}\n`);
    } catch (err) {
      log(`could not write ${lastFile}: ${errorText(err)}`);
    }
  };

  const waitForQuietQueue = async (): Promise<void> => {
    const startedAt = now().getTime();
    for (;;) {
      if (await isQuiet()) return;
      if (now().getTime() - startedAt >= maxQuietWaitMs) {
        throw new Error(`the engine queue was not quiet after ${maxQuietWaitMs / MIN} minutes; nothing was rebuilt`);
      }
      await sleep(quietPollMs);
    }
  };

  async function windowOpen(): Promise<boolean> {
    if (o.minGapMin > 0) {
      const last = readLast();
      if (last !== null && now().getTime() - last < o.minGapMin * MIN) return false;
    }
    return isQuiet();
  }

  // ----------------------------------------------------------------------------------------------------- deployLocal

  /** The rebuilt service publishes on `.env`'s own port; compose.ports.yaml would otherwise fall back to the other stack's. */
  const assertOwnPorts = (targets: Target[], env: Record<string, string | undefined>): void => {
    for (const target of targets) {
      const name = PORT_SETTING[target];
      const value = (env[name] ?? '').trim();
      if (value === '') {
        throw new Error(`${name} is not set in ${dotEnvPath}: the ${target} service would be published on the other stack's default port, so it is not rebuilt`);
      }
      if (OTHER_STACK_PORTS.has(value)) throw new Error(`${name} is set to a port the other stack holds: the ${target} service is not rebuilt`);
    }
  };

  async function deployLocal(changedFiles: string[]): Promise<void> {
    const targets = rebuildTargets(changedFiles);
    if (targets.length === 0) {
      log('deploy: no changed file needs a rebuild');
      return;
    }
    const dotEnv = readDotEnv();
    assertOwnPorts(targets, { ...baseEnv, ...dotEnv });
    const env = { ...dotEnv, SBE_HOST_STATE_DIR: forwardSlashes(path.resolve(sandBenchReal)), ...dockerEnv };
    const compose = composeProjectArgs(engineRoot, cleanWorktree, sandBenchReal);

    const lock = await takeLock();
    try {
      await waitForQuietQueue();
      try {
        log(`deploy: rebuilding ${targets.join(' and ')}`);
        run('git fetch', 'git', ['-C', cleanWorktree, 'fetch', 'origin', 'main'], engineRoot, GIT_MS);
        run('git checkout', 'git', ['-C', cleanWorktree, 'checkout', '--detach', 'origin/main'], engineRoot, GIT_MS);
        run('docker compose up', 'docker', [...compose, 'up', '-d', '--build', '--no-deps', ...targets], engineRoot, BUILD_MS, env);
        if (targets.includes('api')) {
          run('the database migration', 'docker', [...compose, 'exec', '-T', 'api', 'npx', 'tsx', 'apps/api/src/db/migrate.ts'], engineRoot, MIGRATE_MS, env);
        }
      } finally {
        writeLast();
      }
    } finally {
      releaseLock(lock);
    }
  }

  // ------------------------------------------------------------------------------------------------ registerCatalogue

  /** A catalogue file as a clean relative path. Refuses SIT files and anything outside the catalogue folder. */
  const catalogueFile = (raw: string): string => {
    const p = cleanRelative(raw);
    if (p === null) throw new Error('registerCatalogue was given an empty path');
    if (p.toLowerCase().split('/').includes('sit')) throw new Error(`registerCatalogue never touches SIT cases: ${JSON.stringify(p.slice(0, 200))}`);
    const inside = p.startsWith(`${CATALOGUE_DIR}/`) ? p.slice(CATALOGUE_DIR.length + 1) : '';
    if (!/^[^/]+\.(ts|json)$/.test(inside)) {
      throw new Error(`registerCatalogue only rolls out .ts and .json files directly inside ${CATALOGUE_DIR}/: ${JSON.stringify(p.slice(0, 200))}`);
    }
    return p;
  };

  const listWorkers = (): string[] => {
    const out = run('docker ps', 'docker', ['ps', '--filter', `name=${workerPrefix}`, '--filter', 'status=running', '--format', '{{.Names}}'], engineRoot, DOCKER_QUICK_MS, dockerEnv);
    return unique(out.split(/\r?\n/).map((s) => s.trim()).filter((name) => name.startsWith(workerPrefix)));
  };

  /** Releases the workers. Returns a sentence about what could not be released, or undefined when all are running. */
  const unpauseWorkers = (names: string[]): string | undefined => {
    if (names.length === 0) return undefined;
    try {
      run('docker unpause', 'docker', ['unpause', ...names], engineRoot, DOCKER_QUICK_MS, dockerEnv);
      return undefined;
    } catch {
      // A half-done pause leaves some workers not paused, which makes the bulk call fail: release them one by one.
    }
    const problems: string[] = [];
    for (const name of names) {
      try {
        run('docker unpause', 'docker', ['unpause', name], engineRoot, DOCKER_QUICK_MS, dockerEnv);
      } catch (err) {
        if (!/not paused/i.test(errorText(err))) problems.push(`${name}: ${errorText(err)}`);
      }
    }
    return problems.length ? `unpausing the workers failed (${problems.join('; ')}); the workers may still be paused, release them with docker unpause` : undefined;
  };

  const waitForEngine = async (): Promise<void> => {
    const startedAt = now().getTime();
    for (;;) {
      try {
        const res = await request('/health');
        await readText(res);
        if (res.ok) return;
      } catch {
        // still starting
      }
      if (now().getTime() - startedAt >= healthWaitMs) {
        throw new Error(`the engine did not answer /health within ${healthWaitMs / MIN} minutes after the restart`);
      }
      await sleep(healthPollMs);
    }
  };

  /** POST the seed; a deadlock (or "seed exit 1") is retried up to SEED_ATTEMPTS times, anything else is final. */
  const seed = async (): Promise<void> => {
    const headers: Record<string, string> = { 'x-actor-id': 'jira-worker' };
    if (o.seedToken) headers['x-seed-token'] = o.seedToken;
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      let body: string;
      try {
        res = await request('/api/v1/ops/seed-sandbench', { method: 'POST', headers });
        body = await readText(res);
      } catch (err) {
        throw new Error(`the seed request failed: ${mask(errorText(err))}`);
      }
      if (res.ok) return;
      const answer = `HTTP ${res.status} ${mask(body.slice(0, 300))}`;
      if (!SEED_RETRY.test(`${res.statusText} ${body}`)) throw new Error(`the seed was refused: ${answer}`);
      if (attempt >= SEED_ATTEMPTS) throw new Error(`the seed still hit a deadlock or "seed exit 1" after ${SEED_ATTEMPTS} tries (last answer: ${answer})`);
      log(`seed: try ${attempt} hit a deadlock, trying again`);
      await sleep(seedBackoffMs);
    }
  };

  /** Throws naming every key the engine does not list after the seed. */
  const confirmKeys = async (keys: string[]): Promise<void> => {
    const missing: string[] = [];
    let problem = '';
    for (const key of unique(keys)) {
      try {
        const res = await request(`/api/v1/test-cases?q=${encodeURIComponent(key)}&limit=5`);
        const body = await readText(res);
        if (!res.ok) {
          problem ||= `HTTP ${res.status}`;
          missing.push(key);
          continue;
        }
        let data: unknown;
        try {
          data = (JSON.parse(body) as { data?: unknown } | null)?.data;
        } catch {
          problem ||= 'the answer was not JSON';
        }
        const listed = Array.isArray(data) && (data as Array<{ key?: unknown } | null>).some((c) => c?.key === key);
        if (!listed) missing.push(key);
      } catch (err) {
        problem ||= mask(errorText(err));
        missing.push(key);
      }
    }
    if (missing.length) {
      const names = missing.map((k) => (k.length > 120 ? `${k.slice(0, 117)}...` : k)).join(', ');
      throw new Error(`these cases are not in the engine after the seed: ${names}${problem ? ` (lookup problem: ${problem})` : ''}`);
    }
  };

  async function registerCatalogue(files: string[], caseKeys: string[] = [], sourceRoot: string = engineRoot): Promise<void> {
    const relFiles = unique(files.map(catalogueFile));
    if (relFiles.length === 0) return;
    for (const rel of relFiles) {
      if (!exists(path.resolve(sourceRoot, rel))) throw new Error(`catalogue file not found: ${rel} (looked in ${sourceRoot})`);
    }

    let paused: string[] = [];
    let original: unknown;
    let didFail = false;
    try {
      const workers = listWorkers();
      // Remembered before the pause: if it fails halfway, every worker that may have been paused is released again.
      paused = workers;
      if (workers.length) run('docker pause', 'docker', ['pause', ...workers], engineRoot, DOCKER_QUICK_MS, dockerEnv);
      log(`registerCatalogue: ${workers.length} workers paused`);
      for (const rel of relFiles) {
        run('docker cp', 'docker', ['cp', path.resolve(sourceRoot, rel), `${engineContainer}:${CONTAINER_APP_DIR}/${rel}`], engineRoot, DOCKER_QUICK_MS, dockerEnv);
      }
      run('docker restart', 'docker', ['restart', engineContainer], engineRoot, DOCKER_QUICK_MS, dockerEnv);
      await waitForEngine();
      await seed();
    } catch (err) {
      didFail = true;
      original = err;
    }
    // Always, and before anything else is reported: a worker left paused stalls the whole engine.
    const stillPaused = unpauseWorkers(paused);
    if (didFail) {
      if (stillPaused) {
        log(stillPaused);
        throw new Error(`${errorText(original)} (also: ${stillPaused})`);
      }
      throw original;
    }
    if (stillPaused) throw new Error(stillPaused);
    await confirmKeys(caseKeys);
  }

  // ------------------------------------------------------------------------------------------------- checkCatalogue

  function checkCatalogue(engineWt: string): void {
    if (!exists(engineWt)) throw new Error(`the worktree ${engineWt} does not exist`);
    // node --import tsx rather than npx: on Windows npx is a .cmd file, which execFileSync cannot start without a shell.
    const checks: Array<{ label: string; args: string[] }> = [
      { label: 'tests/plain-language-catalog.test.ts', args: ['--import', 'tsx', '--test', 'tests/plain-language-catalog.test.ts'] },
      { label: 'scripts/check-catalog-syntax.mjs', args: ['scripts/check-catalog-syntax.mjs'] },
    ];
    const problems: string[] = [];
    for (const check of checks) {
      try {
        exec('node', check.args, engineWt, undefined, CHECK_MS);
      } catch (err) {
        problems.push(`${check.label} failed:\n${mask(tail(outputOf(err)))}`);
      }
    }
    if (problems.length) throw new Error(`the catalogue checks failed in ${engineWt}:\n${problems.join('\n')}`);
  }

  return { windowOpen, deployLocal, registerCatalogue, checkCatalogue };
}
