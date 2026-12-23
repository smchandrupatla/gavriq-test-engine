/**
 * The Jira worker's entry point: `node --import tsx apps/jira-worker/src/worker.ts [options]`, normally started with
 * `.tmp/start-loop.sh jira-worker --import tsx apps/jira-worker/src/worker.ts` from the engine checkout. See
 * docs/JIRA-WORKER.md for what it does and how to run it.
 *
 * Start-up order (tests/jira-worker-entry.test.ts): options checked; `--status` prints the saved state and ends;
 * `--forget KEY` (under the lock) drops one issue from the saved progress and ends; `--retry KEY` (under the lock) puts one
 * parked issue back at the stage it was parked at and ends; a stop file that is already there means
 * nothing starts; the three checkouts (engine, real Sand Bench, clean Sand Bench) must be git checkouts; the single-instance
 * lock is taken BEFORE anything touches the state, docker or Jira, and its heartbeat is refreshed while the worker runs; the
 * real dependencies are built (wire.ts); warnings for a stale merge-agent log, an engine that does not answer and a missing
 * JIRA_WORKER_ACCOUNT_ID; workers an earlier crash left paused are unpaused (a failure stops here); then the loop.
 * `--dry-run` takes no lock and unpauses nothing: it runs pick and a read-only review and writes nothing.
 *
 * Nothing runs when this module is imported: `main()` starts only when this file is the process's entry point.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checklistFor, assess } from './completeness.js';
import { backoffLeftMs, retryParked, runCycle, type CycleResult, type WorkerDeps } from './cycle.js';
import { PICK_TIERS, TIER_WORDS, isEligible, knownKeys, needsGoAhead, rank } from './pick.js';
import { mergerFresh } from './repos.js';
import { loadState, saveState, type Stage, type WorkerState } from './state.js';
import {
  InstanceLockError,
  buildDeps,
  checkoutProblems,
  dotEnvValues,
  pathsFor,
  realIo,
  sleepUnlessStopped,
  takeInstanceLock,
  realPath,
  type Built,
  type InstanceLock,
  type WorkerIo,
} from './wire.js';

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
  /** `--forget KEY`: drop this issue from the saved progress, then end. */
  forget?: string;
  /** `--retry KEY`: put this parked issue back at the stage it was parked at, with fresh attempts, then end. */
  retry?: string;
  /** Explicit checkouts; by default the engine is this code's own checkout and the Sand Bench ones sit beside it. */
  engineRoot?: string;
  sandBenchReal?: string;
  sandBenchClean?: string;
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
  '  --forget KAN-N         drop one issue from the saved progress (the worker must be stopped), then stop',
  '  --retry KAN-N          put one parked issue back where it was parked, attempts at zero (the worker must be stopped), then stop',
  '  --engine-root PATH     the engine checkout (default: the checkout this code is in)',
  '  --sand-bench-real PATH the real Sand Bench checkout (default: sand-bench-enterprise beside the engine)',
  '  --sand-bench-clean PATH the clean Sand Bench worktree (default: sbe-local-stack beside the engine)',
].join('\n');
const PATH_OPTIONS: Record<string, 'engineRoot' | 'sandBenchReal' | 'sandBenchClean'> = {
  '--engine-root': 'engineRoot',
  '--sand-bench-real': 'sandBenchReal',
  '--sand-bench-clean': 'sandBenchClean',
};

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
    const pathKey = PATH_OPTIONS[name];
    if (pathKey) {
      const v = value();
      if (v.trim() === '') throw new UsageError(`${name} needs a path`);
      a[pathKey] = path.resolve(v.replace(/\\/g, '/'));
      continue;
    }
    if (name === '--forget' || name === '--retry') {
      const v = value();
      if (!/^KAN-\d{1,9}$/.test(v)) throw new UsageError(`${name} needs an issue key like KAN-123, not ${JSON.stringify(v.slice(0, 40))}`);
      const field = name === '--forget' ? 'forget' : 'retry';
      if (a[field] !== undefined) throw new UsageError(`${name} takes one issue at a time`);
      a[field] = v;
      continue;
    }
    throw new UsageError(`unknown option ${JSON.stringify(raw)}`);
  }
  for (const mode of ['--forget', '--retry'] as const) {
    if (a[mode === '--forget' ? 'forget' : 'retry'] === undefined) continue;
    // Each is its own mode: a dry run writes nothing, --status only reads, --once would be ignored, and one issue is
    // either forgotten or put back, never both in one call.
    const other = ([['--status', a.status], ['--dry-run', a.dryRun], ['--once', a.once], ['--retry', mode === '--forget' && a.retry !== undefined]] as const)
      .filter(([, on]) => on)
      .map(([n]) => n);
    if (other.length) throw new UsageError(`${mode} cannot be combined with ${other.join(', ')}`);
  }
  return a;
}

// ---------------------------------------------------------------- status

const STAGES: readonly Stage[] = ['picked', 'reviewed', 'planned', 'claimed', 'implementing', 'pr-open', 'merged', 'deployed', 'proved', 'closed', 'parked'];
const oneLine = (text: string, max: number): string => {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/**
 * Counts by stage (every stage, in order), each parked issue with its reason, the planned issues waiting for worker-go, and
 * what the machine's trouble left behind: the last stop the worker made itself, the environment faults in a row and a wait
 * that still runs at `now`.
 */
export function formatStatus(s: WorkerState, now: Date = new Date()): string {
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
  // Trouble that is the machine's, not an issue's: the run of faults, the wait, and the last stop the worker made itself.
  const env = s.env;
  if (env?.halted) lines.push(`The worker stopped itself at ${oneLine(String(env.halted.at), 40)}: ${oneLine(String(env.halted.reason), 600)}`);
  // A wait that is over (or that the cycle would not obey) is not shown as one; the faults in a row still are.
  const waiting = backoffLeftMs(s, now) > 0;
  if (env && (env.faults > 0 || waiting)) {
    lines.push(`Environment: ${env.faults} fault(s) in a row${waiting ? `; nothing is tried before ${oneLine(String(env.backoffUntil), 40)}` : ''}${env.reason ? `: ${oneLine(String(env.reason), 400)}` : ''}`);
  }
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
  /** Refreshes the single-instance lock (the caller throttles it); called every iteration and before every idle slice. */
  heartbeat?(): void;
}

/**
 * runCycle again and again: at once after 'worked', after `idleMin` (interruptible; sooner when a saved back-off ends
 * sooner) after 'idle', until 'stopped', the stop request, or 'tripped' or 'halted' (exit code 1, the reason printed).
 * `--once` ends after one cycle (exit code 1 when it threw). A cycle that throws is logged and counted as idle.
 */
export async function runLoop(d: WorkerDeps, o: LoopOptions): Promise<{ code: number; reason: string }> {
  const stop = (): boolean => (o.stopRequested ?? d.stopRequested)();
  const cycle = o.cycle ?? runCycle;
  const sleep = (ms: number): Promise<void> => {
    o.heartbeat?.();
    return o.sleep(ms);
  };
  for (;;) {
    o.heartbeat?.();
    if (stop()) {
      o.log('stopped: a stop was requested');
      return { code: 0, reason: 'a stop was requested' };
    }
    let r: CycleResult;
    let threw = false;
    try {
      r = await cycle(d);
    } catch (e) {
      o.log(`the cycle failed: ${oneLine(e instanceof Error ? e.message : String(e), 800)}`);
      r = 'idle';
      threw = true;
    }
    if (r === 'tripped') {
      o.log(`stopping: ${TRIPPED}`);
      return { code: 1, reason: TRIPPED };
    }
    if (r === 'halted') {
      // The cycle saved why (a rebuild that failed or left the local Sand Bench not working, or five environment faults in a row).
      const reason = d.state.env?.halted?.reason ?? 'the cycle asked the worker to stop and gave no reason';
      o.log(`stopping: ${oneLine(reason, 1500)}`);
      return { code: 1, reason };
    }
    if (r === 'stopped') {
      o.log('stopped: a stop was requested');
      return { code: 0, reason: 'a stop was requested' };
    }
    if (o.once) return threw ? { code: 1, reason: '--once: the cycle failed' } : { code: 0, reason: `--once: the cycle ended ${r}` };
    if (r === 'idle') {
      // A saved back-off shorter than the idle sleep ends the sleep: the step that failed is taken again when it is over.
      const left = backoffLeftMs(d.state, d.now());
      const ms = left > 0 ? Math.min(o.idleMin * 60_000, left) : o.idleMin * 60_000;
      await sleepUnlessStopped(ms, { sleep, stopRequested: stop, ...(o.sliceMs ? { sliceMs: o.sliceMs } : {}) });
    }
  }
}

// ---------------------------------------------------------------- the dry run

/**
 * The pick as the worker makes it (Bugs, then Tasks, then every other type; a later tier only when the one before it has
 * nothing to take), then a read-only look at the first issue the worker would take: the checklist for its type, what
 * `assess` finds missing (what the review would add) and whether it would wait for worker-go. Prints keys and checklist
 * names only, never Jira text. Writes nothing. A search that fails ends the dry run with its error (exit code 1 from the
 * caller): this is where a search Jira refuses shows first.
 */
export async function dryRunPass(b: Built, print: (line: string) => void, storiesAuto: boolean): Promise<number> {
  const d = b.deps;
  for (const tier of PICK_TIERS) {
    const known = knownKeys(d.state, tier);
    const candidates = rank(await d.stages.pick(tier, known));
    print(`dry run: ${candidates.length} open ${TIER_WORDS[tier]} listed${known.length ? ` (${known.length} the worker already holds or set aside were left out of the search)` : ''}`);
    for (const c of candidates) {
      const held = d.state.issues[c.key];
      if (held && held.stage !== 'planned') {
        print(`  ${c.key}: already ${held.stage} in the saved progress`);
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
  }
  print('dry run: no issue the worker would take now');
  return 0;
}

// ---------------------------------------------------------------- run: what main() does

const OTHER_STACK_PORTS = new Set(['8787', '8080', '5432']);

const LOCK_LOST = 'the single-instance lock was lost, so another worker may be running; check `--status` and the lock file before starting again';

/** How often, at most, the running worker rewrites its lock's heartbeat. */
const HEARTBEAT_MS = 30_000;

/**
 * `--forget KEY`: under the single-instance lock (refused while a worker runs), removes the issue's record and its
 * `skipped` entry, so the worker can take the issue again; every other record is left as it was. Writes nothing to Jira.
 */
function forgetIssue(key: string, stateFile: string, lockFile: string, io: WorkerIo): number {
  let lock: { release(): void };
  try {
    lock = takeInstanceLock(lockFile, { pid: io.pid, isAlive: (pid) => io.isAlive(pid), now: () => io.now() });
  } catch (e) {
    if (!(e instanceof InstanceLockError)) throw e;
    io.printErr(`${e.message}\nStop the worker before --forget.`);
    return 2;
  }
  try {
    let s: WorkerState;
    try {
      s = loadState(stateFile);
    } catch (e) {
      io.printErr(`the saved progress could not be read: ${(e as Error).message}`);
      return 1;
    }
    const r = s.issues[key];
    const skippedFor = s.skipped[key];
    if (!r && skippedFor === undefined) {
      io.print(`${key}: nothing is recorded for it in ${stateFile}; nothing changed`);
      return 1;
    }
    delete s.issues[key];
    delete s.skipped[key];
    saveState(stateFile, s);
    io.print(`${key}: forgotten; the worker may take it again`);
    if (r) {
      io.print(`  it was at stage ${r.stage} after ${r.attempts} attempt(s) and ${r.proofAttempts ?? 0} proof attempt(s)${r.branch ? `, branch ${r.branch}` : ''}`);
      for (const pr of [...r.prs, ...(r.followUpPrs ?? [])]) io.print(`  pull request ${pr.url}${pr.merged ? ' (merged)' : ' (open: close it by hand if it is not wanted)'}`);
      for (const [repo, dir] of Object.entries(r.worktrees)) if (dir) io.print(`  worktree ${dir} (${repo}): remove it by hand with git worktree remove if it is still there`);
    }
    if (skippedFor !== undefined) io.print(`  it was skipped: ${oneLine(skippedFor, 200)}`);
    io.print('  Nothing was written to Jira: remove the worker-parked or needs-owner label there yourself if it is still on.');
    return 0;
  } finally {
    lock.release();
  }
}

/**
 * `--retry KEY`: under the single-instance lock (refused while a worker runs), puts one parked issue back at the stage it
 * was parked at with both attempt counters at zero (`retryParked` in cycle.ts). An issue that is not parked is refused and
 * nothing is saved. Writes nothing to Jira: the owner removes the park label there, before this.
 */
function retryIssue(key: string, stateFile: string, lockFile: string, io: WorkerIo): number {
  let lock: { release(): void };
  try {
    lock = takeInstanceLock(lockFile, { pid: io.pid, isAlive: (pid) => io.isAlive(pid), now: () => io.now() });
  } catch (e) {
    if (!(e instanceof InstanceLockError)) throw e;
    io.printErr(`${e.message}\nStop the worker before --retry.`);
    return 2;
  }
  try {
    let s: WorkerState;
    try {
      s = loadState(stateFile);
    } catch (e) {
      io.printErr(`the saved progress could not be read: ${(e as Error).message}`);
      return 1;
    }
    const out = retryParked(s, key, io.now());
    if (!out.ok) {
      io.printErr(`${out.message}; nothing changed`);
      return 1;
    }
    saveState(stateFile, s);
    io.print(out.message);
    io.print('  Nothing was written to Jira. The worker does not remove worker-parked or needs-owner: take the label off the issue in Jira before the worker is started, or the issue is parked again at its first step.');
    io.print('  When the worker next runs it brings the worktrees back, posts one comment that it carries on, and goes on from there.');
    return 0;
  } finally {
    lock.release();
  }
}

/** Everything main() does, against `io`; returns the exit code. `engineRoot` is the default for `--engine-root`. */
export async function run(argv: string[], io: WorkerIo, defaultEngineRoot: string): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    io.printErr(`${e.message}\n${USAGE}`);
    return 2;
  }
  const paths = pathsFor(args.engineRoot ?? defaultEngineRoot, args);
  const engineRoot = paths.engineRoot;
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
      io.print(formatStatus(loadState(paths.stateFile), io.now()));
      return 0;
    } catch (e) {
      io.printErr(`the saved progress could not be read: ${(e as Error).message}`);
      return 1;
    }
  }
  if (args.forget) return forgetIssue(args.forget, paths.stateFile, paths.lockFile, io);
  if (args.retry) return retryIssue(args.retry, paths.stateFile, paths.lockFile, io);
  if (!args.dryRun && fs.existsSync(paths.stopFile)) {
    io.print(`the stop file ${paths.stopFile} exists, so the worker does not start; remove it to start`);
    return 0;
  }
  if (!args.dryRun) {
    const problems = checkoutProblems(paths);
    if (problems.length) {
      io.printErr(`the worker does not start: ${problems.join('; ')}. Pass --engine-root, --sand-bench-real or --sand-bench-clean (see docs/JIRA-WORKER.md).`);
      return 2;
    }
  }

  let lock: InstanceLock | undefined;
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
    let heartbeat: (() => void) | undefined;
    let lockLost = false;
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
      let last = io.now().getTime();
      let failing = false;
      heartbeat = () => {
        if (lockLost) return;
        const t = io.now().getTime();
        if (t - last < HEARTBEAT_MS) return;
        const r = held.refresh();
        if (r === 'refreshed') {
          last = t;
          if (failing) log('the lock heartbeat is written again');
          failing = false;
        } else if (r === 'failed') {
          // Still ours (or unreadable for a moment): try again at the next heartbeat.
          if (!failing) log(`warning: the heartbeat of the lock ${paths.lockFile} could not be written; trying again`);
          failing = true;
        } else {
          lockLost = true;
          log(`the lock ${paths.lockFile} is no longer this worker's (removed, or taken over by another start); stopping after the current step`);
        }
      };
    }
    const stopRequested = (): boolean => stopFlag || lockLost || fs.existsSync(paths.stopFile);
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
          ...(heartbeat ? { heartbeat } : {}),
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
    if (!io.env.JIRA_WORKER_ACCOUNT_ID) {
      log('warning: JIRA_WORKER_ACCOUNT_ID is not set, so every assigned issue counts as held by another person and only unassigned issues are taken; set it in .env and start through .tmp/start-loop.sh, which loads .env');
    }

    if (args.dryRun) {
      try {
        return await dryRunPass(built, io.print, args.storiesAuto);
      } catch (e) {
        io.printErr(`dry run failed: ${oneLine((e as Error).message, 800)}`);
        return 1;
      } finally {
        // The dry run's own temporary scratch folder: removed only while it is still empty, never recursively.
        try {
          fs.rmdirSync(built.scratchDir);
        } catch {
          // left for the system's own clean-up
        }
      }
    }
    try {
      await built.recoverPaused();
    } catch (e) {
      log(`stopping before the first cycle: engine workers an earlier run paused could not be unpaused: ${oneLine((e as Error).message, 800)}`);
      return 1;
    }
    log(`started (pid ${io.pid}${args.once ? ', one cycle' : ''}; engine ${engineRoot}; idle ${args.idleMin} min, merge wait ${args.mergeWaitMin} min, run ceiling ${args.runCeiling}/h, proof gap ${args.proofGapMin} min, stories ${args.storiesAuto ? 'auto' : 'wait'})`);
    const out = await runLoop(built.deps, { once: args.once, idleMin: args.idleMin, stopRequested, sleep: (ms) => io.sleep(ms), log, ...(heartbeat ? { heartbeat } : {}) });
    if (lockLost) {
      log(`stopped: ${LOCK_LOST}`);
      return 1;
    }
    return out.code;
  } finally {
    lock?.release();
  }
}

// ---------------------------------------------------------------- main

/**
 * True when `argv1` (process.argv[1]) is this module's own file: `node --import tsx worker.ts` and `tsx worker.ts`, also
 * through a junction or symbolic link (both sides are compared as real paths).
 */
export function isEntryPoint(argv1: string | undefined, moduleUrl: string): boolean {
  if (!argv1) return false;
  return realPath(argv1) === realPath(fileURLToPath(moduleUrl));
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
