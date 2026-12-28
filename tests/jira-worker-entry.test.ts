import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CycleResult, WorkerDeps } from '../apps/jira-worker/src/cycle.js';
import { deployExec } from '../apps/jira-worker/src/deploy.js';
import type { Exec } from '../apps/jira-worker/src/repos.js';
import type { SpawnLike } from '../apps/jira-worker/src/claude-run.js';
import type { IssueRecord, WorkerState } from '../apps/jira-worker/src/state.js';
import { InstanceLockError, pathsFor, takeInstanceLock, type WorkerIo } from '../apps/jira-worker/src/wire.js';
import { UsageError, formatStatus, parseArgs, run, runLoop } from '../apps/jira-worker/src/worker.js';

/**
 * The entry point against fakes: argument parsing, the status text, the loop around runCycle, and `run()` (what `main()`
 * does) with a fake machine: a fake claude, a fake git/gh, a fake docker, a fake engine, a fake clock and sleep. Files are
 * written only in a fresh temporary folder. No real claude, Jira, GitHub, engine, docker, timer or network is touched.
 */

// ---------------------------------------------------------------- parseArgs

test('parseArgs applies the defaults', () => {
  assert.deepEqual(parseArgs([]), {
    once: false,
    dryRun: false,
    status: false,
    idleMin: 20,
    mergeWaitMin: 45,
    minIdleWorkers: 5,
    maxQueued: 20,
    runCeiling: 20,
    proofGapMin: 180,
    stateFile: 'logs/jira-worker.state.json',
    stopFile: 'logs/jira-worker.stop',
  });
});

test('parseArgs reads every option, as "--name value" and as "--name=value"', () => {
  assert.deepEqual(
    parseArgs([
      '--once', '--dry-run', '--status', '--idle-min', '5', '--merge-wait-min=60', '--min-idle-workers', '3', '--max-queued=0', '--run-ceiling', '10',
      '--proof-gap-min', '0', '--state-file', 'x\\y.json', '--stop-file=a/b.stop',
    ]),
    {
      once: true,
      dryRun: true,
      status: true,
      idleMin: 5,
      mergeWaitMin: 60,
      minIdleWorkers: 3,
      maxQueued: 0,
      runCeiling: 10,
      proofGapMin: 0,
      stateFile: 'x\\y.json',
      stopFile: 'a/b.stop',
    },
  );
  assert.equal(parseArgs(['--forget', 'KAN-123']).forget, 'KAN-123');
  const a = parseArgs(['--engine-root', 'D:\\x\\engine', '--sand-bench-real=D:/x/sbe', '--sand-bench-clean', 'D:/x/clean']);
  assert.equal(a.engineRoot, path.resolve('D:/x/engine'), 'resolved, either slash');
  assert.equal(a.sandBenchReal, path.resolve('D:/x/sbe'));
  assert.equal(a.sandBenchClean, path.resolve('D:/x/clean'));
});

test('parseArgs refuses every number that is not a plain whole number in range, before anything uses it', () => {
  const bad = ['NaN', '-1', 'Infinity', '-Infinity', '1.5', '', ' 5', '5 ', 'abc', '1e3', '0x10', '+5', '5min', '٣'];
  for (const flag of ['--idle-min', '--merge-wait-min', '--run-ceiling', '--proof-gap-min']) {
    for (const value of bad) {
      assert.throws(() => parseArgs([flag, value]), UsageError, `${flag} ${JSON.stringify(value)} must be refused`);
      assert.throws(() => parseArgs([`${flag}=${value}`]), UsageError, `${flag}=${JSON.stringify(value)} must be refused`);
    }
    assert.throws(() => parseArgs([flag, '99999999']), UsageError, `${flag}: far too large`);
  }
  // Zero: allowed only for the proof gap ("open whenever the queue is quiet").
  assert.throws(() => parseArgs(['--idle-min', '0']), UsageError);
  assert.throws(() => parseArgs(['--merge-wait-min', '0']), UsageError);
  assert.throws(() => parseArgs(['--run-ceiling', '0']), UsageError);
  assert.equal(parseArgs(['--proof-gap-min', '0']).proofGapMin, 0);
  assert.equal(parseArgs(['--idle-min', '007']).idleMin, 7);
});

test('parseArgs refuses unknown options, missing values, a value given to a switch and stray words', () => {
  for (const argv of [['--bogus'], ['--idle-min'], ['--state-file'], ['--stories', 'auto'], ['--min-idle-workers', '1001'], ['--max-queued'], ['run'], ['--once=yes'], ['-once'], ['--state-file', ''],
    ['--forget'], ['--forget', 'kan-1'], ['--forget', 'KAN-'], ['--forget', 'KAN-1/../x'], ['--forget', 'ABC-1'], ['--forget', 'KAN-1234567890'],
    ['--engine-root'], ['--engine-root', ''], ['--sand-bench-real', ' '], ['--sand-bench-clean'],
    ['--forget', 'KAN-1', '--dry-run'], ['--status', '--forget', 'KAN-1'], ['--once', '--forget', 'KAN-1'], ['--forget', 'KAN-1', '--forget', 'KAN-2'],
    // --retry is a mode of its own too (R81, R73)
    ['--retry'], ['--retry', 'kan-1'], ['--retry', 'KAN-'], ['--retry', 'KAN-1/../x'], ['--retry', 'ABC-1'], ['--retry=KAN-1234567890'],
    ['--retry', 'KAN-1', '--dry-run'], ['--status', '--retry', 'KAN-1'], ['--once', '--retry', 'KAN-1'], ['--retry', 'KAN-1', '--retry', 'KAN-2'],
    ['--retry', 'KAN-1', '--forget', 'KAN-1'], ['--forget', 'KAN-2', '--retry', 'KAN-1']]) {
    assert.throws(() => parseArgs(argv), UsageError, JSON.stringify(argv));
  }
});

// ---------------------------------------------------------------- formatStatus

function rec(key: string, stage: IssueRecord['stage'], extra: Partial<IssueRecord> = {}): IssueRecord {
  return { key, type: 'Bug', stage, attempts: 0, worktrees: {}, prs: [], tests: [], fixedCases: [], updatedAt: '2026-12-24T00:00:00.000Z', ...extra };
}

test('formatStatus lists counts and parked reasons', () => {
  const s: WorkerState = {
    version: 1,
    issues: {
      'KAN-1': rec('KAN-1', 'closed'),
      'KAN-2': rec('KAN-2', 'closed'),
      'KAN-3': rec('KAN-3', 'pr-open'),
      'KAN-4': rec('KAN-4', 'parked', { parkedReason: 'the pull request https://github.com/o/r/pull/7 was closed\nwithout being merged' }),
      'KAN-5': rec('KAN-5', 'parked', { parkedReason: 'the review found no code work' }),
      'KAN-6': rec('KAN-6', 'planned'),
      'KAN-7': rec('KAN-7', 'parked'),
    },
    skipped: { 'KAN-9': 'its spec is completed' },
  };
  const out = formatStatus(s);
  assert.match(out, /closed\s+2\b/);
  assert.match(out, /pr-open\s+1\b/);
  assert.match(out, /parked\s+3\b/);
  assert.match(out, /planned\s+1\b/);
  assert.match(out, /picked\s+0\b/, 'every stage is listed, also with no issue in it');
  assert.match(out, /7 issues/);
  // Each parked issue with its reason, on one line.
  assert.match(out, /KAN-4: the pull request https:\/\/github\.com\/o\/r\/pull\/7 was closed without being merged/);
  assert.match(out, /KAN-5: the review found no code work/);
  assert.match(out, /KAN-7: \(no reason recorded\)/);
  assert.match(out, /KAN-6/, 'the planned issue the next pick builds is named');
  assert.match(out, /skipped\s+1\b/);
  assert.ok(!out.includes('\nwithout'), 'a reason never breaks the line');
});

test('formatStatus on an empty state says so', () => {
  const out = formatStatus({ version: 1, issues: {}, skipped: {} });
  assert.match(out, /0 issues/);
  assert.match(out, /Parked: none/);
});

// ---------------------------------------------------------------- runLoop

function loopDeps(stop: () => boolean, state: WorkerState = { version: 1, issues: {}, skipped: {} }, now: () => Date = () => new Date('2026-12-24T10:00:00.000Z')): WorkerDeps {
  return { stopRequested: stop, breaker: { tripped: false }, state, now } as unknown as WorkerDeps;
}

test('runLoop sleeps idle-min on an idle cycle, in short slices, and loops again at once after a worked one', async () => {
  const script: CycleResult[] = ['worked', 'idle', 'worked', 'stopped'];
  const cycles: string[] = [];
  const sleeps: number[] = [];
  const out = await runLoop(loopDeps(() => false), {
    once: false,
    idleMin: 2,
    sliceMs: 5000,
    stopRequested: () => false,
    sleep: async (ms) => { sleeps.push(ms); },
    log: () => {},
    cycle: async () => { const r = script.shift()!; cycles.push(r); return r; },
  });
  assert.deepEqual(cycles, ['worked', 'idle', 'worked', 'stopped']);
  assert.equal(out.code, 0);
  assert.equal(sleeps.reduce((a, b) => a + b, 0), 2 * 60_000, 'one idle sleep of idle-min');
  assert.ok(sleeps.every((ms) => ms <= 5000), 'in slices of at most 5 s');
  assert.equal(sleeps.length, 24);
});

test('runLoop: the stop file during an idle sleep ends the loop after the slice, without another cycle', async () => {
  let stop = false;
  let cycles = 0;
  const sleeps: number[] = [];
  const out = await runLoop(loopDeps(() => stop), {
    once: false,
    idleMin: 20,
    sliceMs: 5000,
    stopRequested: () => stop,
    sleep: async (ms) => { sleeps.push(ms); if (sleeps.length === 3) stop = true; },
    log: () => {},
    cycle: async () => { cycles++; return 'idle'; },
  });
  assert.equal(cycles, 1);
  assert.equal(sleeps.length, 3, 'the sleep ends at the first slice after the stop');
  assert.equal(out.code, 0);
  assert.match(out.reason, /stop/i);
});

test('runLoop: a tripped breaker ends with exit code 1 and the reason; stopped ends with 0; --once runs one cycle', async () => {
  const lines: string[] = [];
  const tripped = await runLoop(loopDeps(() => false), {
    once: false, idleMin: 1, stopRequested: () => false, sleep: async () => {}, log: (l) => lines.push(l),
    cycle: async () => 'tripped',
  });
  assert.equal(tripped.code, 1);
  assert.match(tripped.reason, /three Claude runs in a row/);
  assert.ok(lines.some((l) => /three Claude runs in a row/.test(l)), 'the reason is printed');

  let n = 0;
  const once = await runLoop(loopDeps(() => false), {
    once: true, idleMin: 1, stopRequested: () => false, sleep: async () => { throw new Error('--once never sleeps'); }, log: () => {},
    cycle: async () => { n++; return 'idle'; },
  });
  assert.equal(n, 1);
  assert.equal(once.code, 0);

  const onceTripped = await runLoop(loopDeps(() => false), {
    once: true, idleMin: 1, stopRequested: () => false, sleep: async () => {}, log: () => {}, cycle: async () => 'tripped',
  });
  assert.equal(onceTripped.code, 1);

  const onceThrew = await runLoop(loopDeps(() => false), {
    once: true, idleMin: 1, stopRequested: () => false, sleep: async () => {}, log: () => {}, cycle: async () => { throw new Error('disk full'); },
  });
  assert.equal(onceThrew.code, 1, '--once with a cycle that threw is not a success');
  assert.match(onceThrew.reason, /failed/);
});

test('runLoop: the heartbeat is called every iteration and before every idle slice', async () => {
  const script: CycleResult[] = ['worked', 'idle', 'stopped'];
  let beats = 0;
  let sleeps = 0;
  await runLoop(loopDeps(() => false), {
    once: false, idleMin: 1, sliceMs: 5000, stopRequested: () => false, sleep: async () => { sleeps++; }, log: () => {},
    heartbeat: () => { beats++; },
    cycle: async () => script.shift()!,
  });
  assert.equal(sleeps, 12);
  assert.equal(beats, 3 + 12, 'three iterations, twelve slices');
});

test('runLoop: a cycle that throws is logged and treated as idle, and the loop carries on', async () => {
  const lines: string[] = [];
  const script: Array<CycleResult | Error> = [new Error('disk full'), 'stopped'];
  let slept = 0;
  const out = await runLoop(loopDeps(() => false), {
    once: false, idleMin: 1, sliceMs: 60_000, stopRequested: () => false, sleep: async (ms) => { slept += ms; }, log: (l) => lines.push(l),
    cycle: async () => { const r = script.shift()!; if (r instanceof Error) throw r; return r; },
  });
  assert.equal(out.code, 0);
  assert.equal(slept, 60_000);
  assert.ok(lines.some((l) => /disk full/.test(l)));
});

test('runLoop: a stop requested before the first cycle runs none', async () => {
  let n = 0;
  const out = await runLoop(loopDeps(() => true), { once: false, idleMin: 1, stopRequested: () => true, sleep: async () => {}, log: () => {}, cycle: async () => { n++; return 'idle'; } });
  assert.equal(n, 0);
  assert.equal(out.code, 0);
});

// ---------------------------------------------------------------- run(): the fake machine

const roots: string[] = [];
after(() => {
  for (const d of roots) fs.rmSync(d, { recursive: true, force: true });
});

interface Call { cmd: string; args: string[]; cwd: string }
interface SpawnCall { args: string[]; input: string; tools: string[]; cwd: string | undefined }

const WRITE_TOOLS = /editJiraIssue|addOrEditJiraIssueComment|transitionJiraIssue|^Edit$|^Write$|git commit/;

function toolsOf(args: string[]): string[] {
  const from = args.indexOf('--allowedTools');
  const to = args.indexOf('--disallowedTools');
  return from === -1 ? [] : args.slice(from + 1, to === -1 ? undefined : to);
}

const bugDescription = 'Steps to reproduce:\n1. open the page\nExpected: it loads\n';

function world(o: { spawn?: (input: string, n: number) => { exitCode: number; stdout: string }; unpauseFails?: boolean; sleep?: (ms: number) => void } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jw-entry-'));
  roots.push(root);
  const engineRoot = path.join(root, 'engine');
  // The three checkouts are git checkouts (a .git folder each), as the worker requires.
  for (const d of [engineRoot, path.join(root, 'sand-bench-enterprise'), path.join(root, 'sbe-local-stack')]) fs.mkdirSync(path.join(d, '.git'), { recursive: true });
  for (const d of [path.join(engineRoot, 'logs'), path.join(engineRoot, 'scripts')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(engineRoot, 'scripts', 'link-known-defects.mjs'), 'const LISTS = {\n};\n');
  const events: string[] = [];
  const execs: Call[] = [];
  const quick: Call[] = [];
  const docker: Call[] = [];
  const spawns: SpawnCall[] = [];
  const requests: Array<{ url: string; method: string; body: string }> = [];
  const printed: string[] = [];
  const signals: Array<(sig: string) => void> = [];
  const exitHooks: Array<() => void> = [];
  const alive = new Set<number>();
  const exec: Exec = (cmd, args, cwd) => {
    execs.push({ cmd, args, cwd });
    events.push(`exec ${cmd} ${args.join(' ')}`);
    if (cmd === 'git' && args[0] === 'show') return 'const LISTS = {\n};\n';
    return '';
  };
  const quickExec: Exec = (cmd, args, cwd) => {
    quick.push({ cmd, args, cwd });
    events.push(`quick ${cmd} ${args[0]}`);
    if (cmd === 'docker') return 'SET\n0\n';
    return '';
  };
  const dexec = deployExec((cmd, args, cwd) => {
    docker.push({ cmd, args, cwd });
    events.push(`docker ${args.join(' ')}`);
    if (args[0] === 'unpause' && o.unpauseFails) throw Object.assign(new Error('Error response from daemon: cannot unpause'), { status: 1 });
    return '';
  });
  const clock = { ms: Date.parse('2026-12-24T10:00:00.000Z') };
  let n = 0;
  const spawn: SpawnLike = async (_cmd, args, opts) => {
    n++;
    spawns.push({ args, input: opts.input, tools: toolsOf(args), cwd: opts.cwd });
    events.push(`claude ${n}`);
    const r = o.spawn?.(opts.input, n) ?? { exitCode: 0, stdout: '<result>{"issues": []}</result>' };
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: '' };
  };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    requests.push({ url, method, body: typeof init?.body === 'string' ? init.body : '' });
    events.push(`fetch ${method} ${url}`);
    if (url.endsWith('/health')) return new Response('{"ok":true}', { status: 200 });
    if (url.endsWith('/api/v1/workers/allocation')) return new Response('{"data":{"idle":30,"queued":0}}', { status: 200 });
    return new Response('{"data":{"run_id":"run-1"}}', { status: 202 });
  }) as typeof fetch;
  const io: WorkerIo = {
    exec,
    quickExec,
    typeCheckExec: exec,
    deployExec: dexec,
    fetch: fetchFn,
    spawn,
    lookupClaude: () => 'claude-for-tests',
    now: () => new Date(clock.ms),
    // Yields to the event loop, so a loop that never stops fails by the test timeout instead of starving it.
    sleep: (ms) => {
      o.sleep?.(ms);
      return new Promise((resolve) => setImmediate(resolve));
    },
    print: (l) => printed.push(l),
    printErr: (l) => printed.push(`ERR ${l}`),
    env: {},
    pid: 4242,
    isAlive: (pid) => alive.has(pid),
    onSignal: (cb) => { signals.push(cb); },
    onExit: (cb) => { exitHooks.push(cb); },
    exit: (code) => { throw new Error(`exit ${code}`); },
  };
  const paths = pathsFor(engineRoot, parseArgs([]));
  return { root, engineRoot, io, events, execs, quick, docker, spawns, requests, printed, signals, exitHooks, alive, paths, clock };
}

const pickOne = (type = 'Bug'): string =>
  `<result>${JSON.stringify({ issues: [{ key: 'KAN-11', type, priority: 'High', created: '2026-12-01T10:00:00.000+0000', labels: [], summary: 'The page does not load', assignee: null }] })}</result>`;

test('--dry-run is the only mode that skips Jira writes', async () => {
  // Dry run: pick, then the read-only read-back; what the review would add is printed; nothing is written anywhere.
  const dry = world({
    spawn: (input) =>
      /list the open issues/.test(input)
        ? { exitCode: 0, stdout: pickOne() }
        : { exitCode: 0, stdout: `<result>${JSON.stringify({ description: bugDescription, comments: [], labels: [] })}</result>` },
  });
  const code = await run(['--dry-run'], dry.io, dry.engineRoot);
  assert.equal(code, 0, dry.printed.join('\n'));
  assert.equal(dry.spawns.length, 2, 'one pick run and one read-back run');
  assert.match(dry.spawns[0]!.input, /list the open issues/);
  assert.match(dry.spawns[1]!.input, /read Jira issue KAN-11 back exactly/);
  for (const s of dry.spawns) assert.ok(!s.tools.some((t) => WRITE_TOOLS.test(t)), `a dry-run claude run had a writing tool: ${s.tools.join(' ')}`);
  assert.equal(dry.docker.length, 0, 'no docker command');
  assert.ok(!dry.execs.some((c) => /worktree add|push|commit|pr create/.test(`${c.args.join(' ')}`)), dry.execs.map((c) => c.args.join(' ')).join('\n'));
  assert.ok(!dry.quick.some((c) => c.args.includes('fetch')), 'no git fetch either');
  assert.ok(dry.requests.every((r) => r.method === 'GET'), 'the engine is only asked, never written to');
  assert.ok(!fs.existsSync(dry.paths.stateFile), 'no state written');
  assert.ok(!fs.existsSync(dry.paths.lockFile), 'no instance lock taken');
  // R76: its two runs started in an empty temporary folder outside the checkouts, which is gone again.
  assert.ok(!fs.existsSync(dry.paths.scratchDir), 'no scratch folder made under the engine checkout');
  for (const s of dry.spawns) {
    assert.ok(typeof s.cwd === 'string' && !path.resolve(s.cwd).toLowerCase().startsWith(path.resolve(dry.root).toLowerCase()), `started in ${s.cwd}`);
    assert.ok(!fs.existsSync(s.cwd), 'the temporary folder is removed when the dry run ends');
  }
  const out = dry.printed.join('\n');
  assert.match(out, /KAN-11/);
  assert.match(out, /would add/i);
  assert.match(out, /Actual result/i, 'a missing part of the Bug checklist is named');
  assert.ok(!out.includes('open the page'), 'the Jira description itself is never printed');

  // Any other mode wires the writers: the same pick leads straight into the review run, which may write to Jira.
  const live = world({ spawn: (input) => (/list the open issues/.test(input) ? { exitCode: 0, stdout: pickOne() } : { exitCode: 1, stdout: 'not today' }) });
  const liveCode = await run(['--once'], live.io, live.engineRoot);
  assert.equal(liveCode, 0, live.printed.join('\n'));
  assert.ok(live.spawns.length >= 2);
  assert.ok(live.spawns.slice(1).some((s) => s.tools.some((t) => /editJiraIssue/.test(t))), 'the review run holds the Jira writer');
  assert.ok(fs.existsSync(live.paths.stateFile), 'progress is saved');
  // R76: every Jira run of a working mode starts in the empty scratch folder beside the state file.
  assert.equal(live.paths.scratchDir, path.join(live.engineRoot, 'logs', 'jira-worker.scratch'));
  assert.ok(live.spawns.every((s) => s.cwd === live.paths.scratchDir), live.spawns.map((s) => s.cwd).join('\n'));
  assert.deepEqual(fs.readdirSync(live.paths.scratchDir), []);
});

test('--dry-run searches tier by tier like the worker: Tasks only when no Bug can be taken, and the keys the worker holds are left out (R82)', async () => {
  const page = (issues: unknown[]): string => `<result>${JSON.stringify({ issues })}</result>`;
  const task = { key: 'KAN-12', type: 'Task', priority: 'High', created: '2026-12-01T10:00:00.000+0000', labels: [], summary: 'Tidy the export page', assignee: null };
  const w = world({
    spawn: (input) => {
      if (!/list the open issues/.test(input)) return { exitCode: 0, stdout: `<result>${JSON.stringify({ description: bugDescription, comments: [], labels: [] })}</result>` };
      if (input.includes('issuetype = "Bug"')) return { exitCode: 0, stdout: page([]) };
      if (input.includes('issuetype = "Task"')) return { exitCode: 0, stdout: page([task]) };
      throw new Error('the third tier is not searched once an issue was found');
    },
  });
  // Saved progress: one issue set aside, one in work, one planned (never left out: it comes back to be built).
  fs.mkdirSync(path.dirname(w.paths.stateFile), { recursive: true });
  fs.writeFileSync(w.paths.stateFile, JSON.stringify({ version: 1, issues: { 'KAN-6': rec('KAN-6', 'planned'), 'KAN-7': rec('KAN-7', 'merged') }, skipped: { 'KAN-5': 'duplicate' } }));
  const before = fs.readFileSync(w.paths.stateFile, 'utf8');
  assert.equal(await run(['--dry-run'], w.io, w.engineRoot), 0, w.printed.join('\n'));
  assert.equal(w.spawns.length, 3, 'two searches and one read-back');
  assert.match(w.spawns[0]!.input, /issuetype = "Bug" AND .* AND key not in \(KAN-5, KAN-7\) ORDER BY priority DESC, created ASC/);
  assert.match(w.spawns[1]!.input, /issuetype = "Task" AND .* AND key not in \(KAN-5\) ORDER BY priority DESC, created ASC/);
  assert.ok(w.spawns.every((s) => !s.input.includes('KAN-6')), 'the planned issue is not left out of any search');
  assert.match(w.spawns[2]!.input, /read Jira issue KAN-12 back exactly/);
  const out = w.printed.join('\n');
  assert.match(out, /dry run: 0 open Bugs listed \(2 the worker already holds or set aside were left out of the search\)/);
  assert.match(out, /dry run: 1 open Tasks listed \(1 the worker already holds/);
  assert.match(out, /KAN-12 \(Task, High\): the worker would take this one/);
  assert.equal(fs.readFileSync(w.paths.stateFile, 'utf8'), before, 'the dry run changes nothing');

  // Nothing in any tier: three searches, and it says so.
  const none = world({ spawn: () => ({ exitCode: 0, stdout: page([]) }) });
  assert.equal(await run(['--dry-run'], none.io, none.engineRoot), 0, none.printed.join('\n'));
  assert.equal(none.spawns.length, 3);
  assert.match(none.printed.join('\n'), /0 open Bugs listed[\s\S]*0 open Tasks listed[\s\S]*0 open issues of every other type listed[\s\S]*no issue the worker would take now/);

  // A search Jira refuses is shown, with exit code 1: the dry run is where a wrong search is found.
  const refused = world({ spawn: () => ({ exitCode: 0, stdout: `<result>${JSON.stringify({ error: 'The value \'Bug\' does not exist for the field \'issuetype\'.' })}</result>` }) });
  assert.equal(await run(['--dry-run'], refused.io, refused.engineRoot), 1);
  assert.match(refused.printed.join('\n'), /dry run failed: Jira refused the search for Bugs: The value 'Bug' does not exist for the field 'issuetype'\./);
  assert.equal(refused.spawns.length, 1, 'no further search after a refused one');
});

test('run(): recoverPaused runs once, after the lock and before the first cycle', async () => {
  const w = world();
  fs.writeFileSync(`${w.paths.deployLockFile}.paused`, JSON.stringify(['gavriq-test-engine-test-engine-worker-3']));
  const code = await run(['--once'], w.io, w.engineRoot);
  assert.equal(code, 0, w.printed.join('\n'));
  const unpause = w.events.findIndex((e) => e.startsWith('docker unpause'));
  const firstClaude = w.events.findIndex((e) => e.startsWith('claude'));
  assert.ok(unpause !== -1, 'the left-paused worker is unpaused');
  assert.ok(firstClaude !== -1 && unpause < firstClaude, w.events.join('\n'));
  assert.equal(w.events.filter((e) => e.startsWith('docker unpause')).length, 1);
  assert.ok(!fs.existsSync(`${w.paths.deployLockFile}.paused`));
});

test('run(): a recoverPaused that throws stops the worker before any cycle, with the reason and a non-zero code', async () => {
  const w = world({ unpauseFails: true });
  fs.writeFileSync(`${w.paths.deployLockFile}.paused`, JSON.stringify(['gavriq-test-engine-test-engine-worker-3']));
  const code = await run([], w.io, w.engineRoot);
  assert.notEqual(code, 0);
  assert.equal(w.spawns.length, 0, 'no claude run');
  assert.match(w.printed.join('\n'), /unpaus/i);
  assert.ok(!fs.existsSync(w.paths.lockFile), 'the instance lock is released');
});

test('run(): a second worker refuses to start while the first one lives, and takes over from a dead one', async () => {
  const w = world();
  fs.writeFileSync(w.paths.lockFile, JSON.stringify({ pid: 777, at: '2026-12-24T09:00:00.000Z' }));
  w.alive.add(777);
  const refused = await run(['--once'], w.io, w.engineRoot);
  assert.equal(refused, 2);
  assert.equal(w.spawns.length, 0);
  assert.equal(w.docker.length, 0);
  assert.ok(!fs.existsSync(w.paths.stateFile));
  assert.match(w.printed.join('\n'), /777/);
  assert.equal(JSON.parse(fs.readFileSync(w.paths.lockFile, 'utf8')).pid, 777, 'the live lock is left alone');

  w.alive.delete(777);
  const taken = await run(['--once'], w.io, w.engineRoot);
  assert.equal(taken, 0, w.printed.join('\n'));
  assert.ok(w.spawns.length >= 1);
  assert.ok(!fs.existsSync(w.paths.lockFile), 'released on the way out');
  assert.ok(w.exitHooks.length >= 1, 'a release is also hooked on process exit');
});

test('run(): a signal during a cycle ends the loop after that step, exit 0, lock released', async () => {
  let w!: ReturnType<typeof world>;
  w = world({
    spawn: () => {
      for (const s of w.signals) s('SIGINT');
      return { exitCode: 0, stdout: '<result>{"issues": []}</result>' };
    },
  });
  const code = await run([], w.io, w.engineRoot);
  assert.equal(code, 0, w.printed.join('\n'));
  assert.equal(w.spawns.length, 1, 'no further cycle after the signal');
  assert.ok(!fs.existsSync(w.paths.lockFile));
});

test('run(): an existing stop file means nothing starts; --status prints the saved state without a lock', async () => {
  const w = world();
  fs.writeFileSync(w.paths.stopFile, '');
  assert.equal(await run([], w.io, w.engineRoot), 0);
  assert.equal(w.spawns.length + w.docker.length + w.execs.length, 0);
  assert.match(w.printed.join('\n'), /stop file/i);

  const s = world();
  fs.writeFileSync(s.paths.stateFile, JSON.stringify({ version: 1, issues: { 'KAN-4': rec('KAN-4', 'parked', { parkedReason: 'held' }) }, skipped: {} }));
  fs.writeFileSync(s.paths.lockFile, JSON.stringify({ pid: 999, at: '2026-12-24T09:00:00.000Z' }));
  s.alive.add(999);
  assert.equal(await run(['--status'], s.io, s.engineRoot), 0);
  assert.match(s.printed.join('\n'), /KAN-4: held/);
  assert.equal(s.spawns.length + s.docker.length + s.execs.length + s.requests.length, 0);
});

test('run(): a usage error and an engine address on the other stack\'s ports both refuse with code 2', async () => {
  const w = world();
  assert.equal(await run(['--idle-min', 'NaN'], w.io, w.engineRoot), 2);
  assert.match(w.printed.join('\n'), /Usage/);
  const other = world();
  other.io.env = { TEST_ENGINE_API: 'http://127.0.0.1:8787' };
  assert.equal(await run(['--once'], other.io, other.engineRoot), 2);
  assert.equal(other.spawns.length + other.docker.length, 0);
});

test('run(): a stale merge-agent log and an unreachable engine are warnings, never fatal', async () => {
  const w = world();
  const realFetch = w.io.fetch;
  w.io.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).endsWith('/health')) throw new Error('connect ECONNREFUSED');
    return realFetch(input, init);
  }) as typeof fetch;
  const code = await run(['--once'], w.io, w.engineRoot);
  assert.equal(code, 0);
  const out = w.printed.join('\n');
  assert.match(out, /warning.*merge agent/i);
  assert.match(out, /warning.*engine/i);
  assert.match(out, /warning: JIRA_WORKER_ACCOUNT_ID is not set/);
  assert.ok(w.spawns.length >= 1, 'the cycle still ran');

  const set = world();
  set.io.env = { JIRA_WORKER_ACCOUNT_ID: '5f0000000000000000000001' };
  assert.equal(await run(['--once'], set.io, set.engineRoot), 0);
  assert.doesNotMatch(set.printed.join('\n'), /JIRA_WORKER_ACCOUNT_ID/);
});

// ---------------------------------------------------------------- the lock's heartbeat

test('run(): the running worker keeps refreshing its lock, so a second start a day later is still refused', async () => {
  const seen: string[] = [];
  let sleeps = 0;
  let refusals = 0;
  let secondStarted = false;
  let w!: ReturnType<typeof world>;
  w = world({
    sleep: (ms) => {
      w.clock.ms += ms * 300; // each 5 s idle slice stands for 25 minutes: the 20-minute idle sleep spans about 4 days
      sleeps++;
      seen.push(fs.readFileSync(w.paths.lockFile, 'utf8'));
      if (sleeps === 230) {
        // About four days after the start: a second worker is refused, as the first one's heartbeat is fresh.
        try {
          takeInstanceLock(w.paths.lockFile, { pid: 5555, isAlive: (pid) => pid === 4242, now: () => new Date(w.clock.ms) }).release();
          secondStarted = true;
        } catch (e) {
          if (!(e instanceof InstanceLockError)) throw e;
          refusals++;
        }
      }
      if (sleeps === 240) fs.writeFileSync(w.paths.stopFile, '');
    },
  });
  w.alive.add(4242);
  const start = w.clock.ms;
  assert.equal(await run([], w.io, w.engineRoot), 0, w.printed.join('\n'));
  assert.equal(secondStarted, false, 'a second worker could not take the lock of a live, refreshing one');
  assert.equal(refusals, 1);
  assert.equal(sleeps, 240);
  const last = JSON.parse(seen[seen.length - 1]!) as { pid: number; since: string; at: string };
  assert.equal(last.pid, 4242);
  assert.equal(Date.parse(last.since), start, 'the start time stays');
  assert.ok(Date.parse(last.at) - start > 3 * 24 * 3_600_000, `the heartbeat moved on: ${last.at}`);
  assert.ok(!fs.existsSync(w.paths.lockFile), 'the lock is released on the way out');
});

test('run(): a Claude run that takes past 3 hours still leaves a fresh lock: a second start during the next run is refused', async () => {
  let refused = 0;
  let secondStarted = false;
  let w!: ReturnType<typeof world>;
  w = world({
    spawn: (input, n) => {
      if (n > 1) {
        try {
          takeInstanceLock(w.paths.lockFile, { pid: 5555, isAlive: (pid) => pid === 4242, now: () => new Date(w.clock.ms) }).release();
          secondStarted = true;
        } catch (e) {
          if (!(e instanceof InstanceLockError)) throw e;
          refused++;
        }
      }
      w.clock.ms += 3 * 3_600_000 + 30 * 60_000; // each run "takes" 3.5 hours, with no sleep between runs
      return /list the open issues/.test(input) ? { exitCode: 0, stdout: pickOne() } : { exitCode: 1, stdout: 'not today' };
    },
  });
  w.alive.add(4242);
  await run(['--once'], w.io, w.engineRoot);
  assert.ok(w.spawns.length >= 2, 'more than one run in the cycle');
  assert.equal(secondStarted, false, 'a second worker never took the lock of this live one');
  assert.equal(refused, w.spawns.length - 1);
});

test('run(): a lost lock (taken over by another start) stops the loop after the current step, with a non-zero code', async () => {
  let sleeps = 0;
  const foreign = JSON.stringify({ pid: 9999, since: '2026-12-24T13:00:00.000Z', at: '2026-12-24T13:00:00.000Z' });
  let w!: ReturnType<typeof world>;
  w = world({
    spawn: (_input, n) => {
      if (n === 1) {
        fs.writeFileSync(w.paths.lockFile, foreign); // another start took the lock over
        w.clock.ms += 60_000;
      }
      return { exitCode: 0, stdout: '<result>{"issues": []}</result>' };
    },
    sleep: () => {
      if (++sleeps === 2000) fs.writeFileSync(w.paths.stopFile, ''); // only so a broken build cannot hang the test
    },
  });
  const code = await run([], w.io, w.engineRoot);
  assert.equal(code, 1, w.printed.join('\n'));
  assert.equal(w.spawns.length, 1, 'no further cycle');
  assert.ok(sleeps < 2000, `the loop stopped by itself (${sleeps} sleeps)`);
  const out = w.printed.join('\n');
  assert.match(out, /no longer this worker's.*stopping after the current step/);
  assert.match(out, /single-instance lock was lost/);
  assert.equal(fs.readFileSync(w.paths.lockFile, 'utf8'), foreign, 'the other worker\'s lock is left alone');
});

test('run(): a heartbeat that cannot be written for a while is a warning; the worker carries on and writes it again', async () => {
  let sleeps = 0;
  let w!: ReturnType<typeof world>;
  w = world({
    spawn: (_input, n) => {
      if (n === 1) fs.chmodSync(w.paths.lockFile, 0o444);
      return { exitCode: 0, stdout: '<result>{"issues": []}</result>' };
    },
    sleep: (ms) => {
      w.clock.ms += ms * 10;
      sleeps++;
      if (sleeps === 20) fs.chmodSync(w.paths.lockFile, 0o666);
      if (sleeps === 40) {
        seen = JSON.parse(fs.readFileSync(w.paths.lockFile, 'utf8')) as { at: string };
        fs.writeFileSync(w.paths.stopFile, '');
      }
    },
  });
  let seen: { at: string } | undefined;
  const start = w.clock.ms;
  try {
    assert.equal(await run([], w.io, w.engineRoot), 0, w.printed.join('\n'));
  } finally {
    if (fs.existsSync(w.paths.lockFile)) fs.chmodSync(w.paths.lockFile, 0o666);
  }
  const out = w.printed.join('\n');
  assert.equal(out.match(/heartbeat of the lock .* could not be written/g)?.length, 1, 'warned once');
  assert.match(out, /heartbeat is written again/);
  assert.doesNotMatch(out, /no longer this worker's/);
  assert.ok(seen && Date.parse(seen.at) > start + 20 * 50_000, `refreshed after the write worked again: ${seen?.at}`);
});

// ---------------------------------------------------------------- --forget

function stateWith(w: ReturnType<typeof world>): WorkerState {
  const s: WorkerState = {
    version: 1,
    issues: {
      'KAN-4': rec('KAN-4', 'parked', {
        parkedReason: 'needs the owner',
        branch: 'fix/kan-4-x',
        attempts: 2,
        prs: [{ repo: 'sand-bench', number: 7, url: 'https://github.com/o/r/pull/7', merged: false }],
        worktrees: { 'sand-bench': path.join(w.root, 'sbe-wt-kan-4') },
      }),
      'KAN-5': rec('KAN-5', 'closed'),
      'KAN-6': rec('KAN-6', 'planned'),
    },
    skipped: { 'KAN-4': 'held earlier', 'KAN-9': 'its spec is completed' },
  };
  fs.writeFileSync(w.paths.stateFile, JSON.stringify(s));
  return s;
}

test('run(): --forget KEY removes that issue\'s record and skip entry only, prints what it held, and writes nothing to Jira', async () => {
  const w = world();
  const before = stateWith(w);
  assert.equal(await run(['--forget', 'KAN-4'], w.io, w.engineRoot), 0, w.printed.join('\n'));
  const after = JSON.parse(fs.readFileSync(w.paths.stateFile, 'utf8')) as WorkerState;
  assert.deepEqual(Object.keys(after.issues).sort(), ['KAN-5', 'KAN-6']);
  assert.deepEqual(after.issues['KAN-5'], before.issues['KAN-5'], 'the other records are untouched');
  assert.deepEqual(after.issues['KAN-6'], before.issues['KAN-6']);
  assert.deepEqual(after.skipped, { 'KAN-9': 'its spec is completed' });
  const out = w.printed.join('\n');
  assert.match(out, /KAN-4: forgotten/);
  assert.match(out, /stage parked after 2 attempt\(s\) and 0 proof attempt\(s\), branch fix\/kan-4-x/);
  assert.match(out, /pull\/7.*close it by hand/);
  assert.match(out, /sbe-wt-kan-4/);
  assert.match(out, /Nothing was written to Jira/);
  assert.equal(w.spawns.length + w.docker.length + w.execs.length + w.quick.length + w.requests.length, 0, 'no claude, git, docker or engine');
  assert.ok(!fs.existsSync(w.paths.lockFile), 'the lock is released');

  // Again: nothing is recorded any more; nothing changes and the code says so.
  const text = fs.readFileSync(w.paths.stateFile, 'utf8');
  assert.equal(await run(['--forget', 'KAN-4'], w.io, w.engineRoot), 1);
  assert.equal(fs.readFileSync(w.paths.stateFile, 'utf8'), text);
});

test('run(): --forget refuses while a worker runs (its live lock), and changes nothing', async () => {
  const w = world();
  stateWith(w);
  const text = fs.readFileSync(w.paths.stateFile, 'utf8');
  fs.writeFileSync(w.paths.lockFile, JSON.stringify({ pid: 777, since: '2026-12-24T09:00:00.000Z', at: '2026-12-24T09:59:00.000Z' }));
  w.alive.add(777);
  assert.equal(await run(['--forget', 'KAN-4'], w.io, w.engineRoot), 2);
  assert.equal(fs.readFileSync(w.paths.stateFile, 'utf8'), text);
  assert.match(w.printed.join('\n'), /777[\s\S]*Stop the worker/);
  assert.equal(JSON.parse(fs.readFileSync(w.paths.lockFile, 'utf8')).pid, 777);
});

// ---------------------------------------------------------------- --retry (R81)

test('parseArgs reads --retry KEY, alone or with the path and number options', () => {
  assert.equal(parseArgs(['--retry', 'KAN-12']).retry, 'KAN-12');
  assert.equal(parseArgs(['--retry=KAN-7', '--state-file', 'x.json', '--idle-min', '5']).retry, 'KAN-7');
  assert.equal(parseArgs([]).retry, undefined);
});

test('run(): --retry KEY puts a parked issue back at the stage it was parked at with both counters at zero, and writes nothing to Jira', async () => {
  const w = world();
  const s = stateWith(w);
  s.issues['KAN-4'] = { ...s.issues['KAN-4']!, parkedFrom: 'pr-open', proofAttempts: 3, worktrees: {}, review: { labels: ['customer-x', 'worker-reviewed', 'jira-worker', 'worker-parked'], slug: 'x' } };
  fs.writeFileSync(w.paths.stateFile, JSON.stringify(s));
  assert.equal(await run(['--retry', 'KAN-4'], w.io, w.engineRoot), 0, w.printed.join('\n'));
  const after = JSON.parse(fs.readFileSync(w.paths.stateFile, 'utf8')) as WorkerState;
  const r = after.issues['KAN-4']!;
  assert.equal(r.stage, 'pr-open');
  assert.equal(r.attempts, 0);
  assert.equal(r.proofAttempts, 0);
  assert.equal(r.parkedReason, undefined);
  assert.deepEqual(r.prs, s.issues['KAN-4']!.prs, 'its pull requests are kept: no second one is opened');
  assert.deepEqual((r.review as { labels: string[] }).labels, ['customer-x', 'worker-reviewed', 'jira-worker'], 'the saved list no longer holds the park label the owner removes');
  assert.equal((r.review as { retried?: { to: string } }).retried?.to, 'pr-open');
  assert.equal((r.review as { prWaitFrom?: string }).prWaitFrom, '2026-12-24T10:00:00.000Z', 'the merge wait starts over');
  assert.deepEqual(after.issues['KAN-5'], s.issues['KAN-5'], 'the other records are untouched');
  assert.deepEqual(after.issues['KAN-6'], s.issues['KAN-6']);
  assert.deepEqual(after.skipped, s.skipped);
  const out = w.printed.join('\n');
  assert.match(out, /KAN-4: put back to the wait for its pull request to be merged \(it was parked at stage pr-open\)/);
  assert.match(out, /Nothing was written to Jira\. The worker does not remove worker-parked or needs-owner: take the label off the issue in Jira/);
  assert.equal(w.spawns.length + w.docker.length + w.execs.length + w.quick.length + w.requests.length, 0, 'no claude, git, docker or engine');
  assert.ok(!fs.existsSync(w.paths.lockFile), 'the lock is released');

  // Again: it is no longer parked, so it is refused and nothing changes.
  const text = fs.readFileSync(w.paths.stateFile, 'utf8');
  w.printed.length = 0;
  assert.equal(await run(['--retry', 'KAN-4'], w.io, w.engineRoot), 1);
  assert.match(w.printed.join('\n'), /KAN-4 is not parked \(it is at stage pr-open\).*nothing changed/);
  assert.equal(fs.readFileSync(w.paths.stateFile, 'utf8'), text);
});

test('run(): --retry refuses an issue that is not parked, an unknown one and one parked without its stage (code 1), and a running worker (code 2)', async () => {
  const w = world();
  stateWith(w);
  const text = fs.readFileSync(w.paths.stateFile, 'utf8');
  for (const [key, words] of [['KAN-5', /KAN-5 is not parked \(it is at stage closed\)/], ['KAN-6', /KAN-6 is not parked \(it is at stage planned\)/], ['KAN-77', /nothing is recorded/], ['KAN-4', /parked without a note of the stage.*--forget KAN-4/]] as const) {
    w.printed.length = 0;
    assert.equal(await run(['--retry', key], w.io, w.engineRoot), 1, key);
    assert.match(w.printed.join('\n'), words);
    assert.equal(fs.readFileSync(w.paths.stateFile, 'utf8'), text, `${key}: the saved progress is untouched`);
    assert.ok(!fs.existsSync(w.paths.lockFile));
  }
  fs.writeFileSync(w.paths.lockFile, JSON.stringify({ pid: 777, since: '2026-12-24T09:00:00.000Z', at: '2026-12-24T09:59:00.000Z' }));
  w.alive.add(777);
  w.printed.length = 0;
  assert.equal(await run(['--retry', 'KAN-4'], w.io, w.engineRoot), 2);
  assert.match(w.printed.join('\n'), /777[\s\S]*Stop the worker before --retry/);
  assert.equal(fs.readFileSync(w.paths.stateFile, 'utf8'), text);
  assert.equal(JSON.parse(fs.readFileSync(w.paths.lockFile, 'utf8')).pid, 777);
  assert.equal(w.spawns.length + w.docker.length + w.execs.length + w.quick.length + w.requests.length, 0);
});

// ---------------------------------------------------------------- the worker stops itself; back-off (R80, R81)

test('runLoop: a halted cycle ends with exit code 1 and the reason the cycle saved, also with --once', async () => {
  const reason = 'the rebuild of the local Sand Bench (api) did not leave it working: the api did not answer. The images it ran before were brought back.';
  for (const once of [false, true]) {
    const lines: string[] = [];
    const state: WorkerState = { version: 1, issues: {}, skipped: {}, env: { faults: 0, halted: { at: '2026-12-24T10:00:00.000Z', reason } } };
    let cycles = 0;
    const out = await runLoop(loopDeps(() => false, state), {
      once, idleMin: 1, stopRequested: () => false, sleep: async () => { throw new Error('a halted worker does not sleep'); }, log: (l) => lines.push(l),
      // (the fourth call ends a loop that did not stop: without the change this test fails instead of running for ever)
      cycle: async () => (++cycles > 3 ? 'stopped' : 'halted'),
    });
    assert.equal(out.code, 1, `once=${once}`);
    assert.equal(out.reason, reason);
    assert.equal(cycles, 1, 'no further cycle');
    assert.ok(lines.some((l) => l.startsWith('stopping: ') && l.includes('did not leave it working')), lines.join(' | '));
  }
  // A halt with no saved reason still stops, and says so.
  let n = 0;
  const bare = await runLoop(loopDeps(() => false), { once: false, idleMin: 1, stopRequested: () => false, sleep: async () => {}, log: () => {}, cycle: async () => (++n > 3 ? 'stopped' : 'halted') });
  assert.equal(bare.code, 1);
  assert.match(bare.reason, /gave no reason/);
});

test('runLoop: an idle sleep ends when a saved back-off ends, when that is sooner than idle-min', async () => {
  let clock = Date.parse('2026-12-24T10:00:00.000Z');
  const state: WorkerState = { version: 1, issues: {}, skipped: {}, env: { faults: 1, backoffUntil: new Date(clock + 5 * 60_000).toISOString() } };
  const script: CycleResult[] = ['idle', 'idle', 'stopped'];
  const slept: number[] = [];
  let total = 0;
  await runLoop(loopDeps(() => false, state, () => new Date(clock)), {
    once: false, idleMin: 20, stopRequested: () => false, sliceMs: 60_000, log: () => {},
    sleep: async (ms) => { total += ms; clock += ms; },
    cycle: async () => {
      slept.push(total);
      total = 0;
      // after the first sleep the back-off is over and nothing new is saved: the next idle sleeps the whole idle-min
      return script.shift()!;
    },
  });
  assert.deepEqual(slept, [0, 5 * 60_000, 20 * 60_000], 'five minutes for the back-off, then the usual twenty');
});

test('formatStatus shows the environment faults, the wait and the last stop the worker made itself', () => {
  const s: WorkerState = {
    version: 1,
    issues: { 'KAN-1': rec('KAN-1', 'merged') },
    skipped: {},
    env: { faults: 2, backoffUntil: '2026-12-24T10:10:00.000Z', reason: 'the engine or the local Sand Bench did not answer its health check' },
  };
  const at = (iso: string): Date => new Date(iso);
  assert.match(formatStatus(s, at('2026-12-24T10:01:00.000Z')), /Environment: 2 fault\(s\) in a row; nothing is tried before 2026-12-24T10:10:00\.000Z: the engine or the local Sand Bench did not answer/);
  // Once the wait is over it is not shown as a wait any more; the faults in a row still are.
  const after = formatStatus(s, at('2026-12-24T10:10:01.000Z'));
  assert.match(after, /Environment: 2 fault\(s\) in a row: the engine or the local Sand Bench did not answer/);
  assert.doesNotMatch(after, /nothing is tried before/);
  // A wait the cycle would not obey (further ahead than the longest back-off) is not shown either.
  assert.doesNotMatch(formatStatus({ ...s, env: { faults: 0, backoffUntil: '2026-12-25T10:10:00.000Z' } }, at('2026-12-24T10:01:00.000Z')), /Environment/);
  // A Claude run that said nothing: a wait with no fault counted, shown while it runs and gone afterwards.
  const outage: WorkerState = { ...s, env: { faults: 0, backoffUntil: '2026-12-24T10:05:00.000Z', reason: 'The note run failed with exit code 1 and said nothing' } };
  assert.match(formatStatus(outage, at('2026-12-24T10:01:00.000Z')), /Environment: 0 fault\(s\) in a row; nothing is tried before 2026-12-24T10:05:00\.000Z: The note run failed/);
  assert.doesNotMatch(formatStatus(outage, at('2026-12-24T10:06:00.000Z')), /Environment/);
  const halted: WorkerState = { ...s, env: { faults: 0, halted: { at: '2026-12-24T11:00:00.000Z', reason: '5 environment faults in a row, so the worker stops until the owner has looked.' } } };
  const out = formatStatus(halted);
  assert.match(out, /The worker stopped itself at 2026-12-24T11:00:00\.000Z: 5 environment faults in a row/);
  assert.doesNotMatch(out, /Environment: 0 fault/);
  assert.doesNotMatch(formatStatus({ version: 1, issues: {}, skipped: {} }), /Environment|stopped itself/);
});

// ---------------------------------------------------------------- the three checkouts

test('run(): a working mode refuses to start (code 2) unless the three checkouts are git checkouts; the path options fix it', async () => {
  for (const missing of ['engine', 'sand-bench-enterprise', 'sbe-local-stack']) {
    const w = world();
    fs.rmSync(path.join(w.root, missing, '.git'), { recursive: true });
    for (const argv of [[], ['--once']]) {
      w.printed.length = 0;
      assert.equal(await run(argv, w.io, w.engineRoot), 2, `${missing} ${argv.join(' ')}`);
      assert.ok(w.printed.join('\n').includes(path.join(w.root, missing)), `names the missing path: ${w.printed.join('\n')}`);
    }
    assert.equal(w.spawns.length + w.docker.length + w.execs.length + w.requests.length, 0, 'nothing ran');
    assert.ok(!fs.existsSync(w.paths.lockFile) && !fs.existsSync(w.paths.stateFile));
    // --status and --dry-run are not refused.
    assert.equal(await run(['--status'], w.io, w.engineRoot), 0);
    w.printed.length = 0;
    assert.equal(await run(['--dry-run'], w.io, w.engineRoot), 0, w.printed.join('\n'));
    assert.match(w.printed.join('\n'), /dry run: /);
    assert.ok(!fs.existsSync(w.paths.lockFile) && !fs.existsSync(w.paths.stateFile), 'and the dry run wrote nothing');
  }
  // Started from somewhere else (a worktree of the engine), with the checkouts named explicitly.
  const w = world();
  const elsewhere = path.join(w.root, '.worktrees', 'jira-worker');
  fs.mkdirSync(elsewhere, { recursive: true });
  assert.equal(await run(['--once'], w.io, elsewhere), 2, 'the defaults beside the worktree do not exist');
  assert.match(w.printed.join('\n'), /\.worktrees.*sand-bench-enterprise/);
  w.printed.length = 0;
  const code = await run(['--once', '--engine-root', w.engineRoot, '--sand-bench-real', path.join(w.root, 'sand-bench-enterprise'), '--sand-bench-clean', path.join(w.root, 'sbe-local-stack')], w.io, elsewhere);
  assert.equal(code, 0, w.printed.join('\n'));
  assert.ok(fs.existsSync(w.paths.logFile), 'the log is the named engine root\'s');
  assert.ok(!fs.existsSync(path.join(elsewhere, 'logs')), 'nothing written in the checkout the code came from');
});
