/**
 * Rebuilding the local Sand Bench and rolling new catalogue cases into the engine, for the Jira worker.
 *
 * Policy (enforced by tests/jira-worker-deploy.test.ts, which records every command and every request made here):
 * - Only the local Sand Bench (compose project `sand-bench-enterprise`) and this engine are touched. Every `docker compose` call
 *   carries `-p sand-bench-enterprise`; the only docker subcommands are `compose up`, `compose exec`, `compose ps -q`, `ps`,
 *   `inspect`, `tag`, `pause`, `unpause`, `cp` and `restart`; git runs only `fetch` and `checkout --detach` in the clean
 *   worktree. Nothing here ever runs `down`, `rm`, `stop`, `kill`, `volume` or any `prune`, and nothing names the other stack
 *   (`gavriq-sfs-platform`, ports 8787, 8080, 5432): a health request goes only to a port `.env` gives the local Sand Bench.
 * - A rebuild can be taken back. Before `up --build` the image each rebuilt service runs now is tagged
 *   `sand-bench-enterprise-<service>:jira-worker-previous`. After it the api (`/health`) and the web (`/`) must answer within a
 *   bounded wait, and the migration must pass; otherwise the tagged images are put back under the names compose uses, the
 *   services recreated from them without a build, the stack waited for again, and a `DeployStopError` thrown: the worker
 *   stops and the owner looks. A rebuild command that itself fails goes the same way at once, without a look at the stack
 *   and without a migration: which containers it replaced before it stopped is not known. A service with no running
 *   container is not rebuilt at all (there would be no way back).
 * - Two kinds of failure are told apart for the caller. `EnvironmentFault`: nothing was rebuilt and no issue is to blame (a
 *   port setting, the lock, a busy queue, git or docker not answering, an engine image older than main at a roll-in).
 *   `DeployStopError`: see above, the rebuild command failing included. Anything else is an ordinary error of no known kind.
 * - The rebuild takes the Sand Bench source from the clean worktree (`origin/main`), never from the operator's real checkout,
 *   which is only named as the place secrets and state live (`--env-file`, `SBE_HOST_STATE_DIR`). The clean worktree may not be
 *   the real checkout, the engine checkout or inside either. Catalogue files are copied from a checkout the caller names, never
 *   from the real Sand Bench checkout.
 * - Only `api` and `web` are ever rebuilt (`up --no-deps api web`). A change in any other Sand Bench app (`apps/app-assist`,
 *   `apps/dbviewer`, ...) has its own image that this procedure does not build, so `deployLocal` reports those files as
 *   `undeployable` instead of letting them pass as deployed.
 * - Before a rebuild the engine's `.env` must put the rebuilt service on its own host port (`SB_LOCAL_API_PORT` for api,
 *   `SB_LOCAL_WEB_PORT` for web): the overlay `deploy/sandbench-local/compose.ports.yaml` otherwise falls back to 8787 and 8080,
 *   the other stack's ports, and a recreate would take the running service down and fail to bring it back.
 * - Values from `.env` (passwords) go to the child process only. Error text carries the last 2,000 characters of what the
 *   command wrote, with every `.env` value of 6 or more characters replaced by `***` BEFORE the text is cut, so a value that
 *   straddles the cut cannot leak its end.
 * - registerCatalogue never touches SIT cases: it takes only files directly inside `apps/api/src/catalog/` and refuses
 *   everything else before running any command. Whatever happens after the workers are paused, they are unpaused, and the
 *   names are written to `<lockFile>.paused` before the pause, so a crash between pause and unpause is repaired by
 *   `recoverPaused()` (which registerCatalogue runs first). Only containers named `gavriq-test-engine-test-engine-worker-*`
 *   are ever paused or unpaused.
 * - Before registerCatalogue pauses or copies anything it saves what the engine container holds in its catalogue folder to
 *   `<lockFile>.catalogue-backup/catalog` (emptied first, kept afterwards) and checks every relative import of the `.ts` files
 *   it is about to copy: each must name a file the container already has or one of the files being copied, or nothing is
 *   copied. When the engine does not answer or the seed fails after the copy, the saved files are copied back, the engine
 *   is restarted and waited for again, and only then are the workers released and the reason thrown.
 * - Rebuilds are serialised by an exclusive lock file (taken over atomically when stale, refreshed while held) and spaced by a
 *   gap that counts from the END of the last attempt, so a failing rebuild does not fire again on the next cycle. The end
 *   is written for every attempt that had something to rebuild, also one refused before the lock (a port setting).
 *
 * Everything external is injected (exec, fetch, clock, sleep, file system, file existence), so tests run without docker, git or
 * a network.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Runs a command without a shell and returns its standard output; a non-zero exit or a time-out throws (the error carries
 * `status`, `stdout` and `stderr` as `execFileSync` sets them). `env` is added to the process environment. `timeoutMs`
 * overrides the default of the exec for this one call.
 *
 * The brand says the function really passes `env` and `timeoutMs` on. The shared `Exec` of repos.ts has the same first three
 * parameters and TypeScript would accept it here, but it drops both: compose would then run without SB_LOCAL_*_PORT (and
 * publish on the other stack's ports) and a 30 minute build would be killed after 5. Make one with `makeDeployExec()` or
 * `deployExec(fn)`; `makeDeployer` refuses an exec without the brand.
 */
export type DeployExec = ((cmd: string, args: string[], cwd: string, env?: Record<string, string>, timeoutMs?: number) => string) & {
  readonly honoursEnvAndTimeout: true;
};

/** Marks a function that honours `env` and `timeoutMs` (for tests and custom execs). */
export function deployExec(fn: (cmd: string, args: string[], cwd: string, env?: Record<string, string>, timeoutMs?: number) => string): DeployExec {
  return Object.assign(fn, { honoursEnvAndTimeout: true as const });
}

/** A DeployExec on `execFileSync` with no stdin; docker builds are slow, so the default limit is 30 minutes. */
export function makeDeployExec(defaultTimeoutMs = 30 * 60_000): DeployExec {
  return deployExec((cmd, args, cwd, env, timeoutMs) =>
    execFileSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
      timeout: timeoutMs ?? defaultTimeoutMs,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    }),
  );
}

type Target = 'api' | 'web';

/**
 * Nothing was rebuilt or rolled in, and no issue is to blame: the machine was not ready (a port setting, the deploy lock, a
 * busy queue, git or docker not answering, no running container to go back to, an engine image older than main). The
 * caller counts no attempt against an issue for it.
 */
export class EnvironmentFault extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnvironmentFault';
  }
}

/**
 * A rebuild left the local Sand Bench not answering, its migration failed, or the rebuild command itself failed. The
 * previous images were put back when that was possible (the message says how it ended). The worker must stop: the owner
 * looks before anything else is built.
 */
export class DeployStopError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeployStopError';
  }
}

const MIN = 60_000;
const COMPOSE_PROJECT = 'sand-bench-enterprise';
const PORTS_OVERLAY = 'deploy/sandbench-local/compose.ports.yaml';
const ENGINE_CONTAINER = 'gavriq-test-engine-test-engine-1';
const WORKER_PREFIX = 'gavriq-test-engine-test-engine-worker-';
/** Where the engine image keeps the repository (`WORKDIR /app` in Dockerfile). */
const CONTAINER_APP_DIR = '/app';
const CATALOGUE_DIR = 'apps/api/src/catalog';
/** The ports the other stack on this machine (gavriq-sfs-platform) holds; compose.ports.yaml falls back to them when unset. */
const OTHER_STACK_PORTS = new Set([8787, 8080, 5432]);
const PORT_SETTING: Record<Target, string> = { api: 'SB_LOCAL_API_PORT', web: 'SB_LOCAL_WEB_PORT' };
const SEED_ATTEMPTS = 5;
/** The seed route answers `seed exit <code>` (its child writes straight to the engine's own log); "deadlock detected" is the cause it hides. */
const SEED_RETRY = /deadlock detected|seed exit 1\b/i;
const OUTPUT_TAIL = 2000;
/**
 * How much of a failed rebuild command's text the stop reason carries: its end, where a build says what stopped it. Short
 * on purpose: the worker keeps the first 800 characters of a stop reason and `--status` shows the first 600, and how the
 * way back ended must be inside them. The log has the rest.
 */
const STOP_REASON_TAIL = 200;
/** A container name docker accepts, so a state file cannot smuggle an option or a second argument into `docker unpause`. */
const CONTAINER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

// How long each kind of command may run before it is killed.
const GIT_MS = 5 * MIN;
const DOCKER_QUICK_MS = 2 * MIN;
const BUILD_MS = 30 * MIN;
const MIGRATE_MS = 10 * MIN;
const RECREATE_MS = 10 * MIN;
/** One health request to the local Sand Bench. */
const STACK_REQUEST_MS = 10_000;
/** The tag that keeps the image a service ran before the rebuild. */
const PREVIOUS_TAG = 'jira-worker-previous';
const CONTAINER_ID = /^[0-9a-f]{12,64}$/;
const IMAGE_ID = /^sha256:[0-9a-f]{64}$/;
/** An image name as compose gives a built service (`sand-bench-enterprise-api`, with or without a tag); never an option. */
const IMAGE_NAME = /^[a-z0-9][a-z0-9._/-]{0,199}(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?$/;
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

type Kind = Target | 'both' | 'none' | 'undeployable';

function classify(rel: string): Kind {
  const p = rel.toLowerCase();
  if (p.endsWith('.md')) return 'none';
  // The api image serves docs/api (the OpenAPI files) at run time; the rest of docs is only documentation.
  if (p.startsWith('docs/api/')) return 'api';
  if (NO_RUNTIME_EFFECT.has(p.split('/')[0] ?? '')) return 'none';
  if (p.startsWith('apps/api/') || p.startsWith('db/')) return 'api';
  if (p.startsWith('apps/web/')) return 'web';
  // Every other app (app-assist, dbviewer, testhub, agentmonitor, ...) has its own image and service, which `up api web` does not build.
  if (/^apps\/[^/]+\//.test(p)) return 'undeployable';
  return 'both';
}

/**
 * Which images a change needs rebuilt. api: `apps/api/`, `db/`, the OpenAPI files in `docs/api/`. web: `apps/web/`. Both for
 * anything else (root config, package files, Dockerfiles, compose files, `dev/`, `factory/`, folders it does not know), because
 * a rebuild nobody needed costs minutes and a missing one leaves the proof running against an old build. Tests, SIT, docs,
 * improvements, `.github` and markdown files change nothing at run time and are ignored, and so are files of the other apps
 * (see `undeployable`); when nothing is left the answer is `[]`. Throws for an absolute path or one with `..`.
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

/**
 * The changed files this procedure cannot deploy: files of Sand Bench apps other than api and web (`apps/<other>/...`, except
 * markdown). Their images are not rebuilt here, so a change in them must not be recorded as deployed. Normalised, in input order,
 * without repeats. Throws for an absolute path or one with `..`.
 */
export function undeployable(changedFiles: string[]): string[] {
  const out: string[] = [];
  for (const raw of changedFiles) {
    const p = cleanRelative(raw);
    if (p !== null && classify(p) === 'undeployable') out.push(p);
  }
  return unique(out);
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
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const unique = <T>(items: T[]): T[] => [...new Set(items)];
const errorCode = (err: unknown): string | undefined => (err as NodeJS.ErrnoException | null)?.code;

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The relative specifiers (`./x.js`, `../y`) a TypeScript source imports, each once, in the order met: `from '...'`
 * clauses (imports and re-exports), bare `import '...'`, dynamic `import('...')` and `require('...')`. Lines that are a
 * comment from their first character (`//`, or `*` inside a block comment) are skipped; text inside any other comment or
 * string still counts, so a doubtful source is refused rather than passed. Package and `node:` imports are not listed.
 */
export function relativeImports(source: string): string[] {
  const code = String(source)
    .split(/\r?\n/)
    .filter((line) => !/^\s*(?:\/\/|\*)/.test(line))
    .join('\n');
  const found: Array<{ at: number; spec: string }> = [];
  for (const re of [/\bfrom\s*(['"])(\.{1,2}\/[^'"\n]+)\1/g, /\bimport\s*(['"])(\.{1,2}\/[^'"\n]+)\1/g, /\b(?:import|require)\s*\(\s*(['"])(\.{1,2}\/[^'"\n]+)\1/g]) {
    for (const m of code.matchAll(re)) found.push({ at: m.index ?? 0, spec: m[2] as string });
  }
  return unique(found.sort((a, b) => a.at - b.at).map((x) => x.spec));
}

async function readText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '';
  }
}

/** The file operations the lock, the gap file, the paused-workers file and `.env` use; tests inject their own to stage races. */
export type DeployFs = Pick<typeof fs, 'readFileSync' | 'writeFileSync' | 'renameSync' | 'rmSync' | 'statSync' | 'mkdirSync' | 'readdirSync'>;

// -------------------------------------------------------------------------------------------------------- the deployer

export interface DeployerOptions {
  /** This repository's main checkout: the folder compose runs in and the `.env` is read from. */
  engineRoot: string;
  /** The clean Sand Bench worktree the stack is built from (`../sbe-local-stack`). Never the real checkout. */
  cleanWorktree: string;
  /** The lock file. The names of paused workers are kept beside it in `<lockFile>.paused`. */
  lockFile: string;
  /** Holds the ISO time the last deploy attempt ended. */
  lastFile: string;
  /** Minutes between the end of one deploy and the next window. 0 means the window is open whenever the queue is quiet. */
  minGapMin: number;
  now?: () => Date;
  /** Must come from `makeDeployExec()` or `deployExec(fn)`: one that drops `env` and the time limit is refused. */
  exec?: DeployExec;
  /** True when no run is in flight. A rejection counts as "not quiet". */
  quietQueue: () => Promise<boolean>;
  sleep?: (ms: number) => Promise<void>;

  /** The operator's real Sand Bench checkout (secrets and state live there). Default: the folder `sand-bench-enterprise` beside the engine. */
  sandBenchReal?: string;
  /** Give up waiting for the deploy lock after this many minutes. Default 60. */
  maxLockWaitMin?: number;
  /**
   * A lock whose time is older than this is taken over. Default 150: longer than the longest legitimate hold (45 minutes of
   * quiet wait, 10 of git, 30 of build, 10 of migration), and a live deploy also refreshes its lock after each long step.
   */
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
  /** Give up waiting for the rebuilt local Sand Bench (api and web) after this many minutes. Default 10. */
  stackWaitMin?: number;
  stackPollMs?: number;
  /** Pause between two seed tries after a failed one. Default 10 000. */
  seedBackoffMs?: number;
  /** Sent as `x-seed-token` when the engine has a SEED_TOKEN. */
  seedToken?: string;
  /** Time limit of every request to the engine except the seed. Default 90 000. */
  requestTimeoutMs?: number;
  /** Time limit of the seed request. The server keeps seeding after the client gives up, and the workers must stay paused meanwhile. Default 600 000. */
  seedTimeoutMs?: number;

  /** Default `fs.existsSync`. */
  exists?: (p: string) => boolean;
  /** Default the real file system. */
  fsImpl?: DeployFs;
  /** The settings the compose file also reads from the process environment. Default `process.env`. */
  baseEnv?: Record<string, string | undefined>;
  /** Progress lines. They never carry a secret. Default: none. */
  log?: (line: string) => void;
}

/** What `deployLocal` did: the images it rebuilt, and the changed files it cannot deploy (never to be recorded as deployed). */
export interface DeployResult {
  deployed: Target[];
  undeployable: string[];
}

export interface Deployer {
  /** True when `minGapMin` minutes have passed since the last deploy attempt ended and the queue is quiet. */
  windowOpen(): Promise<boolean>;
  /**
   * Brings the local Sand Bench to origin/main: waits for the lock and a quiet queue, fetches, checks out, tags the images
   * the services run now, rebuilds what `rebuildTargets(changedFiles)` names, waits for the api and the web to answer (and
   * migrates after an api rebuild), writes the end time and releases the lock. With nothing deployable it does nothing at
   * all. The result lists the files that cannot be deployed here. Throws `EnvironmentFault` when nothing was rebuilt for a
   * reason that is not an issue's, and `DeployStopError` when the rebuild command failed or the rebuilt stack did not work
   * (the earlier images are brought back first).
   */
  deployLocal(changedFiles: string[]): Promise<DeployResult>;
  /**
   * One look at the local Sand Bench: a sentence for the api (`/health`) and for the web (`/`) when it does not answer or
   * its port is not set to one of its own; empty when both answer. Never asks a port of the other stack.
   */
  localStackDown(): Promise<string[]>;
  /**
   * Rolls catalogue files into the running engine: repairs an earlier crash (`recoverPaused`), saves the container's own
   * catalogue files and checks the imports of the files to copy (refusing before anything is paused or copied), pauses the
   * workers, copies the files, restarts the engine, seeds (retrying a failed seed), unpauses the workers whatever happened,
   * then confirms every key in `caseKeys` exists. When the copy, the restart, the wait for the engine or the seed fails, the
   * saved files are copied back and the engine restarted and waited for again before the reason is thrown. `files` are
   * paths under `apps/api/src/catalog/` relative to `sourceRoot`, the checkout that holds the merged files; it may not be
   * the real Sand Bench checkout. An empty `files` does nothing.
   */
  registerCatalogue(files: string[], caseKeys: string[], sourceRoot: string): Promise<void>;
  /**
   * Unpauses the workers a crashed registerCatalogue left paused (the names it wrote to `<lockFile>.paused`). Only names that
   * start with the worker prefix are ever unpaused. A missing or damaged file is fine; if a worker cannot be unpaused the
   * file is kept and this throws.
   */
  recoverPaused(): Promise<void>;
  /** Runs the plain-language catalogue test and the catalogue syntax check in `engineWt`; throws with both outputs' tails if either fails. */
  checkCatalogue(engineWt: string): void;
}

const finiteAtLeast0 = (name: string, v: number): void => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`${name} must be a finite number of 0 or more`);
};
const finiteAbove0 = (name: string, v: number): void => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new Error(`${name} must be a finite number above 0`);
};

export function makeDeployer(o: DeployerOptions): Deployer {
  const now = o.now ?? (() => new Date());
  const exec = o.exec ?? makeDeployExec();
  if ((exec as { honoursEnvAndTimeout?: unknown } | null)?.honoursEnvAndTimeout !== true) {
    throw new Error('exec must come from makeDeployExec() or deployExec(fn): it has to pass env and the time limit on to the command');
  }
  const sleep = o.sleep ?? realSleep;
  const exists = o.exists ?? fs.existsSync;
  const fsx: DeployFs = o.fsImpl ?? fs;
  const log = o.log ?? (() => {});
  const baseEnv = o.baseEnv ?? process.env;
  const engineRoot = o.engineRoot;
  const sandBenchReal = o.sandBenchReal ?? path.resolve(engineRoot, '..', 'sand-bench-enterprise');
  const { cleanWorktree, lockFile, lastFile } = o;
  const pausedFile = `${lockFile}.paused`;
  /** What the engine container held before the last roll-in: its catalogue folder under `catalog`, single looked-up files under `probe`. */
  const backupDir = `${lockFile}.catalogue-backup`;
  const savedCatalogue = path.join(backupDir, 'catalog');
  const engineContainer = o.engineContainer ?? ENGINE_CONTAINER;
  const workerPrefix = o.workerPrefix ?? WORKER_PREFIX;
  const engineBase = (o.engineBase ?? 'http://127.0.0.1:8797').replace(/\/+$/, '');
  const fetchFn = o.fetchFn ?? fetch;
  const requestTimeoutMs = o.requestTimeoutMs ?? 90_000;
  const seedTimeoutMs = o.seedTimeoutMs ?? 600_000;
  const maxLockWaitMs = (o.maxLockWaitMin ?? 60) * MIN;
  const staleLockMs = (o.staleLockMin ?? 150) * MIN;
  const lockPollMs = o.lockPollMs ?? 5000;
  const maxQuietWaitMs = (o.maxQuietWaitMin ?? 45) * MIN;
  const quietPollMs = o.quietPollMs ?? 30_000;
  const healthWaitMs = (o.healthWaitMin ?? 10) * MIN;
  const healthPollMs = o.healthPollMs ?? 5000;
  const stackWaitMs = (o.stackWaitMin ?? 10) * MIN;
  const stackPollMs = o.stackPollMs ?? 5000;
  const seedBackoffMs = o.seedBackoffMs ?? 10_000;
  const dotEnvPath = path.join(engineRoot, '.env');
  const dockerEnv = { MSYS_NO_PATHCONV: '1' };

  // A gap that is NaN would read as "no gap" and a poll of 0 would spin: refuse them when the deployer is made.
  finiteAtLeast0('minGapMin', o.minGapMin);
  finiteAtLeast0('maxLockWaitMin', maxLockWaitMs / MIN);
  finiteAtLeast0('staleLockMin', staleLockMs / MIN);
  finiteAtLeast0('maxQuietWaitMin', maxQuietWaitMs / MIN);
  finiteAtLeast0('healthWaitMin', healthWaitMs / MIN);
  finiteAtLeast0('stackWaitMin', stackWaitMs / MIN);
  finiteAbove0('stackPollMs', stackPollMs);
  finiteAtLeast0('seedBackoffMs', seedBackoffMs);
  finiteAbove0('lockPollMs', lockPollMs);
  finiteAbove0('quietPollMs', quietPollMs);
  finiteAbove0('healthPollMs', healthPollMs);
  finiteAbove0('requestTimeoutMs', requestTimeoutMs);
  finiteAbove0('seedTimeoutMs', seedTimeoutMs);

  if (isSameOrInside(cleanWorktree, sandBenchReal) || isSameOrInside(cleanWorktree, engineRoot)) {
    throw new Error(`the clean Sand Bench worktree ${cleanWorktree} must be a folder of its own: not the real checkout, not this engine checkout, not inside either`);
  }
  if (normalise(sandBenchReal) === normalise(engineRoot)) throw new Error('the real Sand Bench checkout cannot be the engine checkout');

  const readDotEnv = (): Record<string, string> => {
    try {
      return parseDotEnv(fsx.readFileSync(dotEnvPath, 'utf8'));
    } catch {
      return {};
    }
  };

  /** `text` with every `.env` value of 6 or more characters (and the seed token) replaced by `***`, longest first. */
  const mask = (text: string): string => {
    const secrets = [...Object.values(readDotEnv()), o.seedToken ?? ''].filter((v) => v.length >= 6).sort((a, b) => b.length - a.length);
    return secrets.reduce((acc, secret) => acc.split(secret).join('***'), text);
  };
  /** Always mask first and cut second: a secret that straddles the cut would otherwise survive as an unmatched fragment. */
  const maskedTail = (text: string): string => tail(mask(text));
  /**
   * A failed command as an Error: its name and the masked tail of what it wrote. `timedOut` says the command did not end by
   * itself: it was stopped because its time limit passed. Only that flag is carried over, never the error itself, which
   * holds the unmasked output.
   */
  const failed = (label: string, err: unknown): Error & { timedOut: boolean } =>
    Object.assign(new Error(`${label} failed: ${maskedTail(outputOf(err))}`), { timedOut: errorCode(err) === 'ETIMEDOUT' });

  /** Runs one command; a failure becomes an Error that names the command and carries the masked tail of its output. */
  const run = (label: string, cmd: string, args: string[], cwd: string, timeoutMs: number, env?: Record<string, string>): string => {
    try {
      return exec(cmd, args, cwd, env, timeoutMs);
    } catch (err) {
      throw failed(label, err);
    }
  };

  const request = (p: string, init: RequestInit = {}, timeoutMs = requestTimeoutMs): Promise<Response> =>
    fetchFn(`${engineBase}${p}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });

  // ------------------------------------------------------------------------------------------------------- the lock

  /**
   * The time the lock was taken or last refreshed: from its text, else from the file's own time; null when the file is gone.
   * A time in the future cannot be real and is read like a damaged lock.
   */
  const lockTakenAt = (raw: string): number | null => {
    try {
      const at = Date.parse(String((JSON.parse(raw) as { at?: unknown } | null)?.at));
      if (Number.isFinite(at) && at <= now().getTime()) return at;
    } catch {
      // not JSON: use the file time below
    }
    try {
      return fsx.statSync(lockFile).mtimeMs;
    } catch {
      return null;
    }
  };

  /**
   * Looks at the lock another process holds. Returns true when it is gone or has just been taken over (try to create it
   * again), false when it is held (wait). A stale lock is moved aside with one atomic rename, so only one contender can win it.
   */
  const clearStaleLock = (): boolean => {
    let raw: string;
    try {
      raw = fsx.readFileSync(lockFile, 'utf8');
    } catch (err) {
      return errorCode(err) === 'ENOENT';
    }
    const takenAt = lockTakenAt(raw);
    if (takenAt === null) return true;
    if (now().getTime() - takenAt <= staleLockMs) return false;
    const aside = `${lockFile}.stale-${process.pid}-${Date.now()}`;
    try {
      fsx.renameSync(lockFile, aside);
    } catch (err) {
      // ENOENT: another contender moved it first, and took it or is about to: wait like everybody else
      if (errorCode(err) !== 'ENOENT') log(`could not move the stale deploy lock aside: ${errorText(err)}`);
      return false;
    }
    let moved: string | null = null;
    try {
      moved = fsx.readFileSync(aside, 'utf8');
    } catch {
      moved = null;
    }
    if (moved !== raw) {
      // The lock had been replaced between the look and the rename: this is somebody's live lock, so put it back.
      try {
        fsx.renameSync(aside, lockFile);
      } catch (err) {
        log(`could not put a live deploy lock back: ${errorText(err)}`);
      }
      return false;
    }
    log(`the deploy lock is stale (older than ${staleLockMs / MIN} minutes): taking it over`);
    try {
      fsx.rmSync(aside, { force: true });
    } catch {
      // best effort
    }
    return true;
  };

  /** Takes the lock file (created exclusively) and returns the text it holds. Waits for another holder, up to maxLockWaitMin. */
  const takeLock = async (): Promise<string> => {
    const startedAt = now().getTime();
    fsx.mkdirSync(path.dirname(lockFile), { recursive: true });
    let quickRetries = 0;
    for (;;) {
      const mine = JSON.stringify({ pid: process.pid, at: now().toISOString() });
      try {
        fsx.writeFileSync(lockFile, mine, { flag: 'wx' });
        return mine;
      } catch (err) {
        if (errorCode(err) !== 'EEXIST') throw err;
      }
      if (clearStaleLock() && ++quickRetries <= 5) continue;
      if (now().getTime() - startedAt >= maxLockWaitMs) {
        throw new EnvironmentFault(`the deploy lock ${lockFile} was still held after ${maxLockWaitMs / MIN} minutes; nothing was rebuilt`);
      }
      await sleep(lockPollMs);
    }
  };

  /** Rewrites this deploy's own lock with the time now, so a long deploy never looks stale. Leaves a lock that is not ours alone. */
  const refreshLock = (mine: string): string => {
    try {
      if (fsx.readFileSync(lockFile, 'utf8') !== mine) return mine;
      const next = JSON.stringify({ pid: process.pid, at: now().toISOString() });
      fsx.writeFileSync(lockFile, next);
      return next;
    } catch (err) {
      log(`could not refresh the deploy lock: ${errorText(err)}`);
      return mine;
    }
  };

  /** Removes the lock only if it is still the one this deploy holds (another process may have taken over a lock that went stale). */
  const releaseLock = (mine: string): void => {
    try {
      if (fsx.readFileSync(lockFile, 'utf8') === mine) fsx.rmSync(lockFile, { force: true });
    } catch (err) {
      if (errorCode(err) !== 'ENOENT') log(`could not release the deploy lock: ${errorText(err)}`);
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
      const at = Date.parse(String(fsx.readFileSync(lastFile, 'utf8')).trim());
      return Number.isFinite(at) && at <= now().getTime() ? at : null;
    } catch {
      return null;
    }
  };

  const writeLast = (): void => {
    try {
      fsx.mkdirSync(path.dirname(lastFile), { recursive: true });
      fsx.writeFileSync(lastFile, `${now().toISOString()}\n`);
    } catch (err) {
      log(`could not write ${lastFile}: ${errorText(err)}`);
    }
  };

  const waitForQuietQueue = async (): Promise<void> => {
    const startedAt = now().getTime();
    for (;;) {
      if (await isQuiet()) return;
      if (now().getTime() - startedAt >= maxQuietWaitMs) {
        throw new EnvironmentFault(`the engine queue was not quiet after ${maxQuietWaitMs / MIN} minutes; nothing was rebuilt`);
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

  /**
   * The rebuilt service publishes on `.env`'s own port; compose.ports.yaml would otherwise fall back to the other stack's.
   * The value must be plain digits (so `08787` is 8787, and quotes, blanks and `0x2253` are refused) and not one of its ports.
   */
  const assertOwnPorts = (targets: Target[], env: Record<string, string | undefined>): void => {
    for (const target of targets) {
      const name = PORT_SETTING[target];
      const value = (env[name] ?? '').trim();
      if (value === '') {
        throw new EnvironmentFault(`${name} is not set in ${dotEnvPath}: the ${target} service would be published on the other stack's default port, so it is not rebuilt`);
      }
      if (!/^\d{1,5}$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
        throw new EnvironmentFault(`${name} is not a port number: the ${target} service is not rebuilt`);
      }
      if (OTHER_STACK_PORTS.has(Number(value))) throw new EnvironmentFault(`${name} is set to a port the other stack holds: the ${target} service is not rebuilt`);
    }
  };

  /** The host port `.env` gives a service of the local Sand Bench, or null when it is not set to a port of its own. */
  const ownPort = (target: Target, env: Record<string, string | undefined>): number | null => {
    const value = (env[PORT_SETTING[target]] ?? '').trim();
    if (!/^\d{1,5}$/.test(value)) return null;
    const port = Number(value);
    return port >= 1 && port <= 65535 && !OTHER_STACK_PORTS.has(port) ? port : null;
  };

  /**
   * One look at the api (`/health` must answer 2xx) and the web (`/` must answer below 500). Returns a sentence per service
   * that is not fine. A service whose port is not set to one of its own is never asked: it is reported, or left out when
   * `skipUnset` says so (the wait after a rebuild of the other service).
   */
  const lookAtStack = async (env: Record<string, string | undefined>, skipUnset: boolean): Promise<string[]> => {
    const down: string[] = [];
    for (const target of ['api', 'web'] as const) {
      const port = ownPort(target, env);
      if (port === null) {
        if (!skipUnset) down.push(`${PORT_SETTING[target]} is not set to a port of its own in ${dotEnvPath}, so the local Sand Bench ${target} cannot be asked`);
        continue;
      }
      const url = `http://127.0.0.1:${port}${target === 'api' ? '/health' : '/'}`;
      try {
        const res = await fetchFn(url, { signal: AbortSignal.timeout(STACK_REQUEST_MS) });
        await readText(res);
        if (!(target === 'api' ? res.ok : res.status < 500)) down.push(`the local Sand Bench ${target} at ${url} answered HTTP ${res.status}`);
      } catch {
        down.push(`the local Sand Bench ${target} at ${url} did not answer`);
      }
    }
    return down;
  };

  /** Waits (bounded by stackWaitMin) until the api and the web answer. Returns what still did not at the end; empty is good. */
  const waitForStack = async (env: Record<string, string | undefined>): Promise<string[]> => {
    const startedAt = now().getTime();
    for (;;) {
      const down = await lookAtStack(env, true);
      if (down.length === 0 || now().getTime() - startedAt >= stackWaitMs) return down;
      await sleep(stackPollMs);
    }
  };

  const localStackDown = (): Promise<string[]> => lookAtStack({ ...baseEnv, ...readDotEnv() }, false);

  interface Previous {
    target: Target;
    /** The name compose gives the service's image: what the tagged image is put back under. */
    name: string;
    /** `sand-bench-enterprise-<service>:jira-worker-previous`. */
    tag: string;
  }

  /**
   * Tags the image each service to rebuild runs now, so the rebuild can be taken back. Any failure here means nothing is
   * built: without the earlier image there is no way back. A service with no running container is such a failure.
   */
  const tagPrevious = (targets: Target[], compose: string[], env: Record<string, string>): Previous[] => {
    const out: Previous[] = [];
    for (const target of targets) {
      const tag = `${COMPOSE_PROJECT}-${target}:${PREVIOUS_TAG}`;
      let id = '';
      let image = '';
      let name = '';
      try {
        id = run('docker compose ps', 'docker', [...compose, 'ps', '-q', target], engineRoot, DOCKER_QUICK_MS, env).split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0] ?? '';
        if (CONTAINER_ID.test(id)) {
          [image = '', name = ''] = run('docker inspect', 'docker', ['inspect', '--format', '{{.Image}} {{.Config.Image}}', id], engineRoot, DOCKER_QUICK_MS, dockerEnv).trim().split(/\s+/);
          if (IMAGE_ID.test(image) && IMAGE_NAME.test(name) && name !== tag) run('docker tag', 'docker', ['tag', image, tag], engineRoot, DOCKER_QUICK_MS, dockerEnv);
        }
      } catch (err) {
        throw new EnvironmentFault(`the image the local Sand Bench ${target} runs now could not be kept for a way back (${errorText(err)}), so nothing was rebuilt`);
      }
      if (!CONTAINER_ID.test(id)) {
        throw new EnvironmentFault(
          `the local Sand Bench ${target} has no running container, so there is no earlier image to go back to and nothing was rebuilt: bring the stack up first (deploy/sandbench-local/README.md)`,
        );
      }
      if (!IMAGE_ID.test(image) || !IMAGE_NAME.test(name) || name === tag) {
        throw new EnvironmentFault(`docker did not name the image the local Sand Bench ${target} runs now, so there is no way back and nothing was rebuilt`);
      }
      out.push({ target, name, tag });
    }
    return out;
  };

  /** What the owner is told to look at when the earlier images are back and answer. */
  const LOOK_AT_MAIN = 'Sand Bench main holds a change that does not run here: look at it before the worker is started again.';
  /** The same after a rebuild command that failed: why it failed is not known here (the source, or the machine). */
  const LOOK_AT_OUTPUT =
    "Look at what the command wrote (the worker's log has more of it) before the worker is started again: Sand Bench main may hold a change that does not build here, or this machine could not build it.";
  /** The same after a rebuild command that was stopped at its time limit: see STOPPED_AT_ITS_LIMIT. */
  const LOOK_AGAIN = 'That may not last while the stopped command still runs: look before the worker is started again.';
  /**
   * What is wrong after a rebuild command that was stopped at its time limit. Stopping reaches the `docker` program this
   * process started; the compose program behind it and the build inside Docker may go on, finish later, and put the new
   * image and container in place again, over the way back. So the reason says this before it says anything about the
   * earlier images, and it carries none of what the command wrote (the log has that): this sentence is what has to be
   * inside the 800 characters the worker keeps and the 600 `--status` shows. Not checked against a live Docker.
   */
  const STOPPED_AT_ITS_LIMIT = `the compose command was stopped after ${BUILD_MS / MIN} minutes, its time limit, but its build may still be running in Docker and may undo the way back that follows: look at "docker ps" and "docker compose -p ${COMPOSE_PROJECT} ps" before bringing anything back by hand (the worker's log has the last of what the command wrote)`;

  /**
   * After a rebuild that left the stack broken, or whose command failed: the tagged images back under the names compose
   * uses, the services recreated from them without a build, and the wait for the stack. Never throws; returns the whole
   * reason for the DeployStopError, which says how the way back ended before anything else (`look` closes it when the
   * stack answers again).
   */
  const takeBack = async (
    previous: Previous[],
    compose: string[],
    env: Record<string, string>,
    settings: Record<string, string | undefined>,
    broken: string,
    look: string = LOOK_AT_MAIN,
  ): Promise<string> => {
    const services = previous.map((p) => p.target).join(' and ');
    const kept = previous.map((p) => p.tag).join(' and ');
    const start = `the rebuild of the local Sand Bench (${services}) did not leave it working: ${broken}.`;
    try {
      for (const p of previous) run('docker tag (the previous image back)', 'docker', ['tag', p.tag, p.name], engineRoot, DOCKER_QUICK_MS, dockerEnv);
      run('docker compose up (the previous images, no build)', 'docker', [...compose, 'up', '-d', '--no-deps', '--no-build', '--force-recreate', ...previous.map((p) => p.target)], engineRoot, RECREATE_MS, env);
    } catch (err) {
      return `${start} The images it ran before (${kept}) could not be brought back (${errorText(err)}), so the local Sand Bench may be down: see deploy/sandbench-local/README.md.`;
    }
    const still = await waitForStack(settings);
    if (still.length) return `${start} The images it ran before (${kept}) were brought back, but ${still.join(' and ')}: the local Sand Bench is down.`;
    log(`deploy: the rebuild was taken back; the local Sand Bench runs ${kept} again and answers`);
    return `${start} The images it ran before (${kept}) were brought back and the local Sand Bench answers again. ${look}`;
  };

  async function deployLocal(changedFiles: string[]): Promise<DeployResult> {
    const targets = rebuildTargets(changedFiles);
    const notDeployable = undeployable(changedFiles);
    if (targets.length === 0) {
      log(notDeployable.length ? `deploy: nothing to rebuild; ${notDeployable.length} changed files belong to apps this procedure does not build` : 'deploy: no changed file needs a rebuild');
      return { deployed: [], undeployable: notDeployable };
    }
    // From here on every way out writes the end time: an attempt refused early (a port setting, the lock) is spaced too.
    try {
      const dotEnv = readDotEnv();
      const settings = { ...baseEnv, ...dotEnv };
      assertOwnPorts(targets, settings);
      const env = { ...dotEnv, SBE_HOST_STATE_DIR: forwardSlashes(path.resolve(sandBenchReal)), ...dockerEnv };
      const compose = composeProjectArgs(engineRoot, cleanWorktree, sandBenchReal);

      let lock = await takeLock();
      try {
        await waitForQuietQueue();
        lock = refreshLock(lock);
        log(`deploy: rebuilding ${targets.join(' and ')}`);
        try {
          run('git fetch', 'git', ['-C', cleanWorktree, 'fetch', 'origin', 'main'], engineRoot, GIT_MS);
          run('git checkout', 'git', ['-C', cleanWorktree, 'checkout', '--detach', 'origin/main'], engineRoot, GIT_MS);
        } catch (err) {
          throw new EnvironmentFault(`the clean Sand Bench worktree could not be brought to origin/main, so nothing was rebuilt: ${errorText(err)}`);
        }
        const previous = tagPrevious(targets, compose, env);
        let broken = '';
        let look: string | undefined;
        try {
          run('docker compose up', 'docker', [...compose, 'up', '-d', '--build', '--no-deps', ...targets], engineRoot, BUILD_MS, env);
        } catch (err) {
          // Which containers the command replaced before it stopped is not known. So the way back is always taken, also
          // when the stack answers at this moment; the stack is not asked first and no migration is run.
          const wrote = oneLine(errorText(err)); // run() replaced every .env value and kept the last 2,000 characters
          log(`deploy: ${wrote}`);
          if ((err as { timedOut?: unknown }).timedOut === true) {
            log(`deploy: that command was stopped after ${BUILD_MS / MIN} minutes, its time limit; its build may still be running in Docker`);
            broken = STOPPED_AT_ITS_LIMIT;
            look = LOOK_AGAIN;
          } else {
            broken = `the compose command failed, so what the services run now is not known (${wrote.length > STOP_REASON_TAIL ? `… ${wrote.slice(-STOP_REASON_TAIL)}` : wrote})`;
            look = LOOK_AT_OUTPUT;
          }
        }
        if (!broken) {
          lock = refreshLock(lock);
          const down = await waitForStack(settings);
          if (down.length) broken = `${down.join(' and ')} within ${stackWaitMs / MIN} minutes of the rebuild`;
          else if (targets.includes('api')) {
            try {
              run('the database migration', 'docker', [...compose, 'exec', '-T', 'api', 'npx', 'tsx', 'apps/api/src/db/migrate.ts'], engineRoot, MIGRATE_MS, env);
            } catch (err) {
              broken = `${errorText(err)} (the database may hold a part of that migration)`;
            }
          }
        }
        if (broken) {
          lock = refreshLock(lock);
          throw new DeployStopError(await takeBack(previous, compose, env, settings, broken, look));
        }
      } finally {
        releaseLock(lock);
      }
    } finally {
      writeLast();
    }
    return { deployed: targets, undeployable: notDeployable };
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

  /** The running workers (docker can pause only those). Docker's name filter is a substring match, so the prefix is checked again. */
  const listWorkers = (): string[] => {
    const out = run('docker ps', 'docker', ['ps', '--filter', `name=${workerPrefix}`, '--filter', 'status=running', '--format', '{{.Names}}'], engineRoot, DOCKER_QUICK_MS, dockerEnv);
    return unique(out.split(/\r?\n/).map((s) => s.trim()).filter((name) => name.startsWith(workerPrefix) && CONTAINER_NAME.test(name)));
  };

  /** Written before the pause, removed after a successful unpause. */
  const recordPaused = (names: string[]): void => {
    fsx.mkdirSync(path.dirname(pausedFile), { recursive: true });
    fsx.writeFileSync(pausedFile, JSON.stringify(names));
  };
  const forgetPaused = (): void => {
    try {
      fsx.rmSync(pausedFile, { force: true });
    } catch (err) {
      log(`could not remove ${pausedFile}: ${errorText(err)}`);
    }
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
        // A worker that is not paused, or is gone, needs nothing.
        if (!/not paused|no such container/i.test(errorText(err))) problems.push(`${name}: ${errorText(err)}`);
      }
    }
    return problems.length ? `unpausing the workers failed (${problems.join('; ')}); the workers may still be paused, release them with docker unpause` : undefined;
  };

  async function recoverPaused(): Promise<void> {
    let raw: string;
    try {
      raw = String(fsx.readFileSync(pausedFile, 'utf8'));
    } catch {
      return; // nothing was left paused
    }
    let names: string[] = [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) names = parsed.filter((n): n is string => typeof n === 'string');
    } catch {
      // a damaged file holds no names
    }
    // Only a worker of this engine may ever be unpaused, whatever the file says.
    names = unique(names.filter((n) => n.startsWith(workerPrefix) && CONTAINER_NAME.test(n)));
    if (names.length === 0) {
      forgetPaused();
      return;
    }
    log(`recoverPaused: unpausing ${names.length} workers an earlier run left paused`);
    const problem = unpauseWorkers(names);
    if (problem) throw new Error(problem);
    forgetPaused();
  }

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

  /** POST the seed; "seed exit 1" or a deadlock is retried up to SEED_ATTEMPTS times, anything else is final. */
  const seed = async (): Promise<void> => {
    const headers: Record<string, string> = { 'x-actor-id': 'jira-worker' };
    if (o.seedToken) headers['x-seed-token'] = o.seedToken;
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      let body: string;
      try {
        res = await request('/api/v1/ops/seed-sandbench', { method: 'POST', headers }, seedTimeoutMs);
        body = await readText(res);
      } catch (err) {
        throw new Error(`the seed request failed: ${maskedTail(errorText(err))}`);
      }
      if (res.ok) return;
      const answer = `HTTP ${res.status} ${mask(body).slice(0, 300)}`;
      if (!SEED_RETRY.test(`${res.statusText} ${body}`)) throw new Error(`the seed was refused: ${answer}`);
      if (attempt >= SEED_ATTEMPTS) {
        throw new Error(`the seed was still failing after ${SEED_ATTEMPTS} tries (last answer: ${answer}); the engine's own log says why: docker logs ${engineContainer}`);
      }
      log(`seed: try ${attempt} failed, trying again`);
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
        problem ||= maskedTail(errorText(err));
        missing.push(key);
      }
    }
    if (missing.length) {
      const names = missing.map((k) => (k.length > 120 ? `${k.slice(0, 117)}...` : k)).join(', ');
      throw new Error(`these cases are not in the engine after the seed: ${names}${problem ? ` (lookup problem: ${problem})` : ''}`);
    }
  };

  // ------------------------------------------------------------------ registerCatalogue: save, check, put back

  const containerPath = (rel: string): string => `${engineContainer}:${CONTAINER_APP_DIR}/${rel}`;
  const savedPath = (rel: string): string => path.join(savedCatalogue, path.posix.basename(rel));

  /** Saves the container's catalogue folder to an emptied `<lockFile>.catalogue-backup/catalog`; returns the file names saved. */
  const saveContainerCatalogue = (): Set<string> => {
    fsx.rmSync(backupDir, { recursive: true, force: true });
    fsx.mkdirSync(savedCatalogue, { recursive: true });
    run("docker cp (saving the engine's catalogue files)", 'docker', ['cp', containerPath(`${CATALOGUE_DIR}/.`), savedCatalogue], engineRoot, DOCKER_QUICK_MS, dockerEnv);
    return new Set(fsx.readdirSync(savedCatalogue).map(String));
  };

  /** The files a relative specifier can stand for in this TypeScript tree (`./x.js` is `x.ts`), most likely first. */
  const importCandidates = (target: string): string[] => {
    const ext = path.posix.extname(target).toLowerCase();
    if (ext === '.js') return [`${target.slice(0, -3)}.ts`, `${target.slice(0, -3)}.tsx`, target];
    if (ext === '.mjs') return [`${target.slice(0, -4)}.mts`, target];
    if (ext === '.cjs') return [`${target.slice(0, -4)}.cts`, target];
    if (['.ts', '.tsx', '.mts', '.cts', '.json'].includes(ext)) return [target];
    return [`${target}.ts`, `${target}.tsx`, `${target}.js`, `${target}.json`, `${target}/index.ts`, `${target}/index.js`, target];
  };

  /**
   * Throws, naming each one, when a `.ts` file about to be copied imports a relative file that the container would not
   * have after the copy: the engine would not start. A file in the catalogue folder is looked up in the save just made
   * (exact names: the container's file system tells upper from lower case); any other is asked of the container itself.
   */
  const assertImportsResolve = (relFiles: string[], sourceRoot: string, saved: Set<string>): void => {
    const copying = new Set(relFiles);
    const known = new Map<string, boolean>();
    const inContainer = (rel: string): boolean => {
      if (path.posix.dirname(rel) === CATALOGUE_DIR) return saved.has(path.posix.basename(rel));
      const probeDir = path.join(backupDir, 'probe');
      fsx.mkdirSync(probeDir, { recursive: true });
      try {
        exec('docker', ['cp', containerPath(rel), path.join(probeDir, `${known.size}-${path.posix.basename(rel)}`)], engineRoot, dockerEnv, DOCKER_QUICK_MS);
        return true;
      } catch (err) {
        // docker says so when the container has no such file; anything else is docker itself failing.
        if (/could not find the file|no such container:path|no such file or directory/i.test(`${errorText(err)}\n${outputOf(err)}`)) return false;
        throw failed('docker cp (looking for an imported file in the engine container)', err);
      }
    };
    const problems: string[] = [];
    for (const rel of relFiles.filter((r) => r.toLowerCase().endsWith('.ts'))) {
      let source: string;
      try {
        source = String(fsx.readFileSync(path.resolve(sourceRoot, rel), 'utf8'));
      } catch (err) {
        throw new Error(`the catalogue file ${rel} could not be read to check what it imports (${errorText(err)}); nothing was copied`);
      }
      for (const spec of relativeImports(source)) {
        const shown = JSON.stringify(spec.slice(0, 200));
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
        if (target === '..' || target.startsWith('../') || path.posix.isAbsolute(target)) {
          problems.push(`${rel} imports ${shown}, which is outside the repository`);
          continue;
        }
        const met = importCandidates(target).some((candidate) => {
          if (copying.has(candidate)) return true;
          if (!known.has(candidate)) known.set(candidate, inContainer(candidate));
          return known.get(candidate) === true;
        });
        if (!met) problems.push(`${rel} imports ${shown}`);
      }
    }
    if (problems.length) {
      const listed = problems.slice(0, 10).join('; ') + (problems.length > 10 ? `; and ${problems.length - 10} more` : '');
      // Not the issue's doing as a rule: main's registry names case files of other merged work that this image never got.
      throw new EnvironmentFault(
        `the engine would not start with these catalogue files, so nothing was copied: each imports a file that is neither in the engine container nor among the files being rolled in: ${listed}. The engine image may be older than main (rebuild it from main).`,
      );
    }
  };

  /**
   * After a roll-in that failed once the copy had begun: the saved files back into the container, a restart, and the wait
   * for the engine. Never throws; returns the sentence that goes into the error.
   */
  const putBack = async (attempted: string[], saved: Set<string>): Promise<string> => {
    const back = attempted.filter((rel) => saved.has(path.posix.basename(rel)));
    const fresh = attempted.filter((rel) => !saved.has(path.posix.basename(rel)));
    const left = fresh.length ? ` Files that were new to the container stay there, unused: ${fresh.join(', ')}.` : '';
    try {
      for (const rel of back) run('docker cp (putting a saved file back)', 'docker', ['cp', savedPath(rel), containerPath(rel)], engineRoot, DOCKER_QUICK_MS, dockerEnv);
      run('docker restart', 'docker', ['restart', engineContainer], engineRoot, DOCKER_QUICK_MS, dockerEnv);
      await waitForEngine();
      log(`registerCatalogue: the roll-in failed; ${back.length} saved catalogue files were put back and the engine answers again`);
      return back.length
        ? `The engine's earlier catalogue files were put back (${back.length} from ${backupDir}) and it was restarted and answers again.${left}`
        : `None of the copied files was in the engine before, so there was nothing to put back; the engine was restarted and answers again.${left}`;
    } catch (err) {
      return `The engine's earlier catalogue files could not be put back (${errorText(err)}), so the engine may be down: they are saved in ${backupDir}; copy them to ${containerPath(CATALOGUE_DIR)}/ and restart it, and see docker logs ${engineContainer}.${left}`;
    }
  };

  async function registerCatalogue(files: string[], caseKeys: string[], sourceRoot: string): Promise<void> {
    const relFiles = unique(files.map(catalogueFile));
    if (typeof sourceRoot !== 'string' || sourceRoot.trim() === '') {
      throw new Error('registerCatalogue needs the checkout the files are copied from (sourceRoot)');
    }
    if (isSameOrInside(sourceRoot, sandBenchReal)) {
      throw new Error(`registerCatalogue copies from a worktree that holds the merged files, never from the real Sand Bench checkout (${sourceRoot})`);
    }
    // First thing: repair what an earlier run that died between pause and unpause left behind.
    await recoverPaused();
    if (relFiles.length === 0) return;
    for (const rel of relFiles) {
      if (!exists(path.resolve(sourceRoot, rel))) throw new Error(`catalogue file not found: ${rel} (looked in ${sourceRoot})`);
    }

    // Before anything is paused or copied: what the container holds now is saved, and the files to copy must load there.
    const saved = saveContainerCatalogue();
    assertImportsResolve(relFiles, sourceRoot, saved);

    let paused: string[] = [];
    let original: unknown;
    let didFail = false;
    let putBackNote = '';
    const attempted: string[] = [];
    try {
      // Docker pauses only running containers, and a worker that was restarting may be running again a moment later: look twice.
      for (let round = 0; round < 2; round++) {
        const fresh = listWorkers().filter((n) => !paused.includes(n));
        if (fresh.length === 0) break;
        // Written before the pause: if this process dies in between, recoverPaused knows whom to release.
        paused = [...paused, ...fresh];
        recordPaused(paused);
        run('docker pause', 'docker', ['pause', ...fresh], engineRoot, DOCKER_QUICK_MS, dockerEnv);
      }
      log(`registerCatalogue: ${paused.length} workers paused`);
      for (const rel of relFiles) {
        attempted.push(rel);
        run('docker cp', 'docker', ['cp', path.resolve(sourceRoot, rel), containerPath(rel)], engineRoot, DOCKER_QUICK_MS, dockerEnv);
      }
      run('docker restart', 'docker', ['restart', engineContainer], engineRoot, DOCKER_QUICK_MS, dockerEnv);
      await waitForEngine();
      await seed();
    } catch (err) {
      didFail = true;
      original = err;
      // The container may hold a mix of old and new files, or new files it cannot start or seed with: back to what it had.
      if (attempted.length) putBackNote = await putBack(attempted, saved);
    }
    // Always, and before anything else is reported: a worker left paused stalls the whole engine.
    const stillPaused = unpauseWorkers(paused);
    if (!stillPaused) forgetPaused();
    if (didFail) {
      const reason = putBackNote ? `${errorText(original)}. ${putBackNote}` : errorText(original);
      if (stillPaused) {
        log(stillPaused);
        throw new Error(`${reason} (also: ${stillPaused})`);
      }
      if (putBackNote) throw new Error(reason);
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
        problems.push(`${check.label} failed:\n${maskedTail(outputOf(err))}`);
      }
    }
    if (problems.length) throw new Error(`the catalogue checks failed in ${engineWt}:\n${problems.join('\n')}`);
  }

  return { windowOpen, deployLocal, localStackDown, registerCatalogue, recoverPaused, checkCatalogue };
}
