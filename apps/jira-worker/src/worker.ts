/**
 * The Jira worker's entry point: `node --import tsx apps/jira-worker/src/worker.ts [options]`, normally started with
 * `.tmp/start-loop.sh jira-worker --import tsx apps/jira-worker/src/worker.ts` from the engine checkout. See
 * docs/JIRA-WORKER.md for what it does and how to run it.
 *
 * Start-up order (tests/jira-worker-entry.test.ts): options checked; `--status` prints the saved state and ends; a stop
 * file that is already there means nothing starts; the single-instance lock is taken BEFORE anything touches the state,
 * docker or Jira; the real dependencies are built (wire.ts); warnings for a stale merge-agent log and an engine that does
 * not answer; workers an earlier crash left paused are unpaused (a failure stops here); then the loop. `--dry-run` takes no
 * lock and unpauses nothing: it runs pick and a read-only review and writes nothing.
 *
 * Nothing runs when this module is imported: `main()` starts only when this file is the process's entry point.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checklistFor, assess } from './completeness.js';
import { runCycle, type CycleResult, type WorkerDeps } from './cycle.js';
import { isEligible, needsGoAhead, rank } from './pick.js';
import { mergerFresh } from './repos.js';
import { loadState, type Stage, type WorkerState } from './state.js';
import { InstanceLockError, buildDeps, dotEnvValues, pathsFor, realIo, sleepUnlessStopped, takeInstanceLock, type Built, type WorkerIo } from './wire.js';

export interface Args {
  once: boolean;
  dryRun: boolean;
  status: boolean;
  idleMin: number;
  mergeWaitMin: number;
  storiesAuto: boolean;
  runCeiling: number;
  proofGapMin: number;
  stateFile: string;
  stopFile: string;
}

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export const USAGE = [
  'Usage: node --import tsx apps/jira-worker/src/worker.ts [options]',
  '  --once                 run one cycle, then stop',
  '  --dry-run              pick and a read-only review only; writes nothing anywhere',
  '  --status               print the saved progress and stop',
  '  --idle-min N           minutes to sleep when there is nothing to do (default 20, 1 to 1440)',
  '  --merge-wait-min N     minutes to wait for the merge agents before parking (default 45, 1 to 10080)',
  '  --stories wait|auto    Stories and Features wait for worker-go (default wait)',
  '  --run-ceiling N        Claude runs per rolling hour (default 20, 1 to 200)',
  '  --proof-gap-min N      minutes between two local Sand Bench rebuilds (default 180, 0 to 10080)',
  '  --state-file PATH      default logs/jira-worker.state.json',
  '  --stop-file PATH       default logs/jira-worker.stop',
].join('\n');

const NUMBERS: Record<string, { key: 'idleMin' | 'mergeWaitMin' | 'runCeiling' | 'proofGapMin'; min: number; max: number }> = {
  '--idle-min': { key: 'idleMin', min: 1, max: 1440 },
  '--merge-wait-min': { key: 'mergeWaitMin', min: 1, max: 10080 },
  '--run-ceiling': { key: 'runCeiling', min: 1, max: 200 },
  '--proof-gap-min': { key: 'proofGapMin', min: 0, max: 10080 },
};
const SWITCHES: Record<string, 'once' | 'dryRun' | 'status'> = { '--once': 'once', '--dry-run': 'dryRun', '--status': 'status' };

/**
 * The options, checked before anything uses them. A number must be plain digits (no sign, decimal point, exponent, blank,
 * `Infinity` or `NaN`) within its range; anything else, an unknown option, a missing value or a stray word throws UsageError.
 */
export function parseArgs(argv: string[]): Args {
  const a: Args = {
    once: false,
    dryRun: false,
    status: false,
    idleMin: 20,
    mergeWaitMin: 45,
    storiesAuto: false,
    runCeiling: 20,
    proofGapMin: 180,
    stateFile: 'logs/jira-worker.state.json',
    stopFile: 'logs/jira-worker.stop',
  };
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]!;
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1;
    const name = eq === -1 ? raw : raw.slice(0, eq);
    const inline = eq === -1 ? undefined : raw.slice(eq + 1);
    const value = (): string => {
      if (inline !== undefined) return inline;
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) throw new UsageError(`${name} needs a value`);
      i++;
      return next;
    };
    const sw = SWITCHES[name];
    if (sw) {
      if (inline !== undefined) throw new UsageError(`${name} takes no value`);
      a[sw] = true;
      continue;
    }
    const num = NUMBERS[name];
    if (num) {
      const v = value();
      if (!/^\d{1,6}$/.test(v)) throw new UsageError(`${name} must be a whole number, not ${JSON.stringify(v)}`);
      const n = Number(v);
      if (n < num.min || n > num.max) throw new UsageError(`${name} must be from ${num.min} to ${num.max}, not ${n}`);
      a[num.key] = n;
      continue;
    }
    if (name === '--stories') {
      const v = value();
      if (v !== 'wait' && v !== 'auto') throw new UsageError(`--stories is wait or auto, not ${JSON.stringify(v)}`);
      a.storiesAuto = v === 'auto';
      continue;
    }
    if (name === '--state-file' || name === '--stop-file') {
      const v = value();
      if (v.trim() === '') throw new UsageError(`${name} needs a path`);
      a[name === '--state-file' ? 'stateFile' : 'stopFile'] = v;
      continue;
    }
    throw new UsageError(`unknown option ${JSON.stringify(raw)}`);
  }
  return a;
}

// ---------------------------------------------------------------- status

const STAGES: readonly Stage[] = ['picked', 'reviewed', 'planned', 'claimed', 'implementing', 'pr-open', 'merged', 'deployed', 'proved', 'closed', 'parked'];
const oneLine = (text: string, max: number): string => {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/** Counts by stage (every stage, in order), each parked issue with its reason, and the planned issues waiting for worker-go. */
export function formatStatus(s: WorkerState): string {
  const issues = Object.values(s.issues);
  const count = (stage: Stage): number => issues.filter((r) => r.stage === stage).length;
  const lines = [`Jira worker: ${issues.length} issues`];
  const width = Math.max(...STAGES.map((x) => x.length), 'skipped'.length);
  for (const stage of STAGES) lines.push(`  ${stage.padEnd(width)} ${count(stage)}`);
  lines.push(`  ${'skipped'.padEnd(width)} ${Object.keys(s.skipped).length}`);
  const parked = issues.filter((r) => r.stage === 'parked');
  if (!parked.length) lines.push('Parked: none');
  else {
    lines.push('Parked:');
    for (const r of parked) lines.push(`  ${r.key}: ${r.parkedReason ? oneLine(r.parkedReason, 400) : '(no reason recorded)'}`);
  }
  const planned = issues.filter((r) => r.stage === 'planned').map((r) => r.key);
  if (planned.length) lines.push(`Waiting for worker-go: ${planned.join(', ')}`);
  return lines.join('\n');
}

// ---------------------------------------------------------------- the loop

const TRIPPED =
  'three Claude runs in a row failed with no output (a stale claude path, a logged-out Atlassian connector or a usage limit), so the worker stopped; check `claude -p` by hand, then start it again';

export interface LoopOptions {
  once: boolean;
  idleMin: number;
  stopRequested?(): boolean;
  sleep(ms: number): Promise<void>;
  log(line: string): void;
  /** Slice of an idle sleep; the stop request is looked at between slices. Default 5 s. */
  sliceMs?: number;
  /** Default runCycle; tests script it. */
  cycle?(d: WorkerDeps): Promise<CycleResult>;
}

/**
 * runCycle again and again: at once after 'worked', after `idleMin` (interruptible) after 'idle', until 'stopped', the stop
 * request, or 'tripped' (exit code 1, the reason printed). `--once` ends after one cycle. A cycle that throws is logged
 * and counted as idle.
 */
export async function runLoop(d: WorkerDeps, o: LoopOptions): Promise<{ code: number; reason: string }> {
  const stop = (): boolean => (o.stopRequested ?? d.stopRequested)();
  const cycle = o.cycle ?? runCycle;
  for (;;) {
    if (stop()) {
      o.log('stopped: a stop was requested');
      return { code: 0, reason: 'a stop was requested' };
    }
    let r: CycleResult;
    try {
      r = await cycle(d);
    } catch (e) {
      o.log(`the cycle failed: ${oneLine(e instanceof Error ? e.message : String(e), 800)}`);
      r = 'idle';
    }
    if (r === 'tripped') {
      o.log(`stopping: ${TRIPPED}`);
      return { code: 1, reason: TRIPPED };
    }
    if (r === 'stopped') {
      o.log('stopped: a stop was requested');
      return { code: 0, reason: 'a stop was requested' };
    }
    if (o.once) return { code: 0, reason: `--once: the cycle ended ${r}` };
    if (r === 'idle') await sleepUnlessStopped(o.idleMin * 60_000, { sleep: o.sleep, stopRequested: stop, ...(o.sliceMs ? { sliceMs: o.sliceMs } : {}) });
  }
}

// ---------------------------------------------------------------- the dry run

/**
 * Pick, then a read-only look at the first issue the worker would take: the checklist for its type, what `assess` finds
 * missing (what the review would add) and whether it would wait for worker-go. Prints keys and checklist names only, never
 * Jira text. Writes nothing.
 */
export async function dryRunPass(b: Built, print: (line: string) => void, storiesAuto: boolean): Promise<number> {
  const d = b.deps;
  const candidates = rank(await d.stages.pick());
  print(`dry run: ${candidates.length} open issues listed`);
  for (const c of candidates) {
    const known = d.state.issues[c.key];
    if (known && known.stage !== 'planned') {
      print(`  ${c.key}: already ${known.stage} in the saved progress`);
      continue;
    }
    const e = isEligible(c, { impStatus: (ref) => d.impStatus(ref), skipped: d.state.skipped, ...(d.me !== undefined ? { me: d.me } : {}) });
    if (!e.ok) {
      print(`  ${c.key} (${oneLine(c.type, 30)}): passed over (${e.reason ?? 'not eligible'})`);
      continue;
    }
    print(`  ${c.key} (${oneLine(c.type, 30)}, ${oneLine(c.priority, 20) || 'no priority'}): the worker would take this one`);
    const description = await b.readDescription(c);
    const a = assess(description, c.type);
    print(`  checklist for ${oneLine(c.type, 30)}: ${checklistFor(c.type).join(', ')}`);
    print(a.complete ? '  the description is complete: the review would add nothing' : `  the review would add: ${a.missing.join(', ')}`);
    print(needsGoAhead(c, storiesAuto) ? '  it would then wait for the owner\'s worker-go (plan only)' : '  it would then be built without waiting');
    return 0;
  }
  print('dry run: no issue the worker would take now');
  return 0;
}

// ---------------------------------------------------------------- run: what main() does

const OTHER_STACK_PORTS = new Set(['8787', '8080', '5432']);

/** Everything main() does, against `io`; returns the exit code. */
export async function run(argv: string[], io: WorkerIo, engineRoot: string): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    io.printErr(`${e.message}\n${USAGE}`);
    return 2;
  }
  const paths = pathsFor(engineRoot, args);
  const engineBase = (io.env.TEST_ENGINE_API ?? 'http://127.0.0.1:8797').replace(/\/+$/, '');
  let port = '';
  try {
    const u = new URL(engineBase);
    port = u.port || (u.protocol === 'https:' ? '443' : '80');
  } catch {
    io.printErr(`TEST_ENGINE_API is not a URL: ${JSON.stringify(engineBase.slice(0, 80))}`);
    return 2;
  }
  if (OTHER_STACK_PORTS.has(port)) {
    io.printErr(`TEST_ENGINE_API points at port ${port}, which belongs to the other stack on this machine (gavriq-sfs-platform); the engine is on 8797`);
    return 2;
  }

  if (args.status) {
    try {
      io.print(formatStatus(loadState(paths.stateFile)));
      return 0;
    } catch (e) {
      io.printErr(`the saved progress could not be read: ${(e as Error).message}`);
      return 1;
    }
  }
  if (!args.dryRun && fs.existsSync(paths.stopFile)) {
    io.print(`the stop file ${paths.stopFile} exists, so the worker does not start; remove it to start`);
    return 0;
  }

  let lock: { release(): void } | undefined;
  if (!args.dryRun) {
    try {
      lock = takeInstanceLock(paths.lockFile, { pid: io.pid, isAlive: (pid) => io.isAlive(pid), now: () => io.now() });
    } catch (e) {
      if (!(e instanceof InstanceLockError)) throw e;
      io.printErr(e.message);
      return 2;
    }
  }
  try {
    let stopFlag = false;
    let signals = 0;
    let log: (line: string) => void = io.print;
    if (lock) {
      const held = lock;
      io.onExit(() => held.release());
      io.onSignal((sig) => {
        signals++;
        if (signals > 1) {
          held.release();
          io.exit(130);
          return;
        }
        stopFlag = true;
        log(`${sig}: stopping after the current step (send it again to stop at once)`);
      });
    }
    const stopRequested = (): boolean => stopFlag || fs.existsSync(paths.stopFile);
    let built: Built;
    try {
      built = buildDeps(
        {
          engineRoot,
          paths,
          engineBase,
          dryRun: args.dryRun,
          storiesAuto: args.storiesAuto,
          runCeiling: args.runCeiling,
          proofGapMin: args.proofGapMin,
          mergeWaitMin: args.mergeWaitMin,
          ...(io.env.JIRA_WORKER_ACCOUNT_ID ? { me: io.env.JIRA_WORKER_ACCOUNT_ID } : {}),
          ...(io.env.SEED_TOKEN ? { seedToken: io.env.SEED_TOKEN } : {}),
          secrets: [...dotEnvValues(path.join(engineRoot, '.env')), ...(io.env.SEED_TOKEN ? [io.env.SEED_TOKEN] : [])],
          stopRequested,
        },
        io,
      );
    } catch (e) {
      io.printErr(`the worker could not be set up: ${(e as Error).message}`);
      return 1;
    }
    log = built.log;
    if (!mergerFresh(paths.mergerLog, 10, io.now())) {
      log(`warning: the PR merge agent's log ${paths.mergerLog} was not written in the last 10 minutes; the merge agent (scripts/pr-merger/poll.mjs) may not be running, so engine PRs may wait and park`);
    }
    if (!(await built.engineReachable())) log(`warning: the engine at ${engineBase} does not answer /health; runs and proofs will wait until it does`);

    if (args.dryRun) {
      try {
        return await dryRunPass(built, io.print, args.storiesAuto);
      } catch (e) {
        io.printErr(`dry run failed: ${oneLine((e as Error).message, 800)}`);
        return 1;
      }
    }
    try {
      await built.recoverPaused();
    } catch (e) {
      log(`stopping before the first cycle: engine workers an earlier run paused could not be unpaused: ${oneLine((e as Error).message, 800)}`);
      return 1;
    }
    log(`started (pid ${io.pid}${args.once ? ', one cycle' : ''}; idle ${args.idleMin} min, merge wait ${args.mergeWaitMin} min, run ceiling ${args.runCeiling}/h, proof gap ${args.proofGapMin} min, stories ${args.storiesAuto ? 'auto' : 'wait'})`);
    const out = await runLoop(built.deps, { once: args.once, idleMin: args.idleMin, stopRequested, sleep: (ms) => io.sleep(ms), log });
    return out.code;
  } finally {
    lock?.release();
  }
}

// ---------------------------------------------------------------- main

/** True when `argv1` (process.argv[1]) is this module's own file: `node --import tsx worker.ts` and `tsx worker.ts`. */
export function isEntryPoint(argv1: string | undefined, moduleUrl: string): boolean {
  if (!argv1) return false;
  const norm = (p: string): string => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return norm(argv1) === norm(fileURLToPath(moduleUrl));
}

let started = false;
/** For the test that importing this module starts nothing. */
export const mainStarted = (): boolean => started;

export async function main(): Promise<void> {
  started = true;
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  process.exitCode = await run(process.argv.slice(2), realIo(), root);
}

if (isEntryPoint(process.argv[1], import.meta.url)) {
  main().catch((e: unknown) => {
    process.stderr.write(`jira worker: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
    process.exitCode = 1;
  });
}
