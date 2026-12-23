import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  composeProjectArgs,
  makeDeployExec,
  makeDeployer,
  rebuildTargets,
  type DeployExec,
  type DeployerOptions,
} from '../apps/jira-worker/src/deploy.js';

// Nothing here runs docker or git, and nothing reaches a network. Every test hands makeDeployer a recording fake `exec`, a
// fake `fetch` that answers with real `Response` objects, a fake clock and a sleep that only moves that clock. The lock,
// gap and `.env` files live in a folder under os.tmpdir() that each test removes. The only real child processes are in the
// three makeDeployExec tests, which start `node -e` in os.tmpdir().

const BASE = 'http://engine.test:8797';
const ENGINE = 'gavriq-test-engine-test-engine-1';
const WORKER_PREFIX = 'gavriq-test-engine-test-engine-worker-';
const WORKERS = [`${WORKER_PREFIX}1`, `${WORKER_PREFIX}2`];
const CATALOGUE = 'apps/api/src/catalog';
const NOW0 = Date.parse('2026-12-23T10:00:00.000Z');
const MIN = 60_000;

/** The engine's own `.env` as the machine has it: CRLF lines, a comment, a blank line, quoted and bare values. */
const ENV_TEXT = [
  '# the engine settings',
  'SB_LOCAL_DB_PORT=25432',
  'SB_LOCAL_API_PORT=28787',
  'SB_LOCAL_WEB_PORT=28080',
  '',
  'SB_DEMO_PASSWORD="demo-pw-7f3a9c"',
  "SB_DEMO_ADMIN_PASSWORD='admin-pw-91bd22'",
  'export EXPORTED_TOKEN=tok-0123456789',
  'SHORT=abc',
].join('\r\n') + '\r\n';
const SECRETS = ['demo-pw-7f3a9c', 'admin-pw-91bd22', 'tok-0123456789'];

// ------------------------------------------------------------------------------------------------------------- helpers

interface Fixture {
  root: string;
  engineRoot: string;
  cleanWorktree: string;
  real: string;
  lockFile: string;
  lastFile: string;
}

function fixture(t: TestContext, envText: string | null = ENV_TEXT): Fixture {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jw-deploy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const f: Fixture = {
    root,
    engineRoot: path.join(root, 'gavriq-test-engine'),
    cleanWorktree: path.join(root, 'sbe-local-stack'),
    real: path.join(root, 'sand-bench-enterprise'),
    lockFile: path.join(root, 'state', 'deploy.lock'),
    lastFile: path.join(root, 'state', 'deploy.last'),
  };
  for (const d of [f.engineRoot, f.cleanWorktree, f.real, path.dirname(f.lockFile)]) fs.mkdirSync(d, { recursive: true });
  if (envText !== null) fs.writeFileSync(path.join(f.engineRoot, '.env'), envText);
  return f;
}

/** A clock that only moves when the code sleeps or a test says so. */
function clock(start = NOW0) {
  let t = start;
  const sleeps: number[] = [];
  return {
    now: () => new Date(t),
    sleep: async (ms: number): Promise<void> => { sleeps.push(ms); t += ms; },
    advance: (ms: number): void => { t += ms; },
    at: () => t,
    sleeps,
  };
}
type Clock = ReturnType<typeof clock>;

interface Call {
  cmd: string;
  args: string[];
  cwd: string;
  env: Record<string, string> | undefined;
  timeoutMs: number | undefined;
  line: string;
}

/** A recording fake exec. `handler` may return the command's output or throw to make it fail. */
function recorder(handler: (c: Call) => string | void = () => '', events?: string[]) {
  const calls: Call[] = [];
  const exec: DeployExec = (cmd, args, cwd, env, timeoutMs) => {
    const call: Call = { cmd, args, cwd, env, timeoutMs, line: [cmd, ...args].join(' ') };
    calls.push(call);
    events?.push(`exec ${call.line}`);
    return handler(call) ?? '';
  };
  return { exec, calls, lines: () => calls.map((c) => c.line) };
}

/** What a failed execFileSync looks like: a message with the command, plus what the command wrote. */
const failure = (message: string, stderr = '', stdout = ''): Error => Object.assign(new Error(message), { status: 1, stdout, stderr });

const isCompose = (c: Call): boolean => c.cmd === 'docker' && c.args[0] === 'compose';
const composeVerb = (c: Call): string => c.args[c.args.indexOf('-f', c.args.indexOf('-f') + 1) + 2] ?? '';
const lineStarting = (r: { lines(): string[] }, prefix: string): string[] => r.lines().filter((l) => l.startsWith(prefix));

type Make = () => Response | Promise<Response>;
type Table = Record<string, Make | Make[]>;
const json = (body: unknown, status = 200): Make => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const text = (body: string, status = 200): Make => () => new Response(body, { status });
const boom = (message = 'fetch failed'): Make => () => { throw new TypeError(message); };

interface FetchCall { method: string; path: string; headers: Record<string, string>; signal: AbortSignal | null }

/** A fake `fetch` over a table of `METHOD /path?query` replies (a list is used in turn, the last repeats). */
function server(table: Table, events?: string[]) {
  const calls: FetchCall[] = [];
  const hits = new Map<string, number>();
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const p = url.startsWith(BASE) ? url.slice(BASE.length) : url;
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ method, path: p, headers: Object.fromEntries(new Headers(init?.headers).entries()), signal: init?.signal ?? null });
    events?.push(`fetch ${method} ${p}`);
    const key = `${method} ${p}`;
    const entry = table[key];
    if (!entry) return new Response(`unexpected request ${key}`, { status: 404 });
    const n = hits.get(key) ?? 0;
    hits.set(key, n + 1);
    return (Array.isArray(entry) ? (entry[Math.min(n, entry.length - 1)] as Make) : entry)();
  }) as unknown as typeof fetch;
  return { fetchFn, calls, count: (key: string) => hits.get(key) ?? 0 };
}

const SEED = 'POST /api/v1/ops/seed-sandbench';
const caseLookup = (key: string) => `GET /api/v1/test-cases?q=${encodeURIComponent(key)}&limit=5`;
const found = (...keys: string[]): Make => json({ data: keys.map((key) => ({ key })) });

function make(f: Fixture, clk: Clock, exec: DeployExec, extra: Partial<DeployerOptions> = {}) {
  return makeDeployer({
    engineRoot: f.engineRoot,
    cleanWorktree: f.cleanWorktree,
    lockFile: f.lockFile,
    lastFile: f.lastFile,
    minGapMin: 180,
    now: clk.now,
    sleep: clk.sleep,
    exec,
    quietQueue: async () => true,
    baseEnv: {},
    exists: () => true,
    ...extra,
  });
}

/** A deployer ready for registerCatalogue: a fake engine, the standard worker list, the files assumed to exist. */
function catalogueSetup(t: TestContext, table: Table, handler?: (c: Call) => string | void, extra: Partial<DeployerOptions> = {}) {
  const f = fixture(t);
  const clk = clock();
  const events: string[] = [];
  const rec = recorder((c) => handler?.(c) ?? (c.cmd === 'docker' && c.args[0] === 'ps' ? `${WORKERS.join('\r\n')}\r\n` : ''), events);
  const srv = server({ 'GET /health': text('{"ok":true}'), [SEED]: json({ data: { ok: true } }), ...table }, events);
  const d = make(f, clk, rec.exec, { engineBase: BASE, fetchFn: srv.fetchFn, ...extra });
  return { f, clk, events, rec, srv, d };
}

const FILE_A = `${CATALOGUE}/sandbench-new-a-cases.ts`;
const FILE_B = `${CATALOGUE}/sandbench-new-b-cases.ts`;

// ------------------------------------------------------------------------------------------------------ rebuildTargets

test('api-only changes rebuild api only', () => {
  assert.deepEqual(rebuildTargets(['apps/api/src/routes/ops.ts']), ['api']);
  assert.deepEqual(rebuildTargets(['db/migrations/0042_add_table.sql', 'apps/api/src/catalog/x.ts']), ['api']);
  assert.deepEqual(rebuildTargets(['apps/api/public/app.js']), ['api'], 'a .js file inside apps/api is api code, not a static page');
  assert.deepEqual(rebuildTargets(['apps/api/src/a.ts', 'tests/a.test.ts', 'docs/x.md', 'sit/cases/1.ts']), ['api'], 'files with no runtime effect do not add a target');
});

test('web-only changes rebuild web only', () => {
  assert.deepEqual(rebuildTargets(['apps/web/public/index.html']), ['web']);
  assert.deepEqual(rebuildTargets(['apps/web/nginx.conf.template', 'apps/web/src/schema-canvas-layout.ts']), ['web']);
  assert.deepEqual(rebuildTargets(['public/site.css', 'static/page.html', 'static/app.js']), ['web'], 'static page files outside apps/api');
});

test('unknown paths rebuild both', () => {
  for (const p of ['somewhere/new-thing.ts', 'package.json', 'package-lock.json', 'Dockerfile', 'docker-compose.yml', 'compose.e2e.yml', 'apps/dbviewer/src/server.ts', 'factory/business-domains.yaml', 'lib/slice.mjs', '.dockerignore']) {
    assert.deepEqual(rebuildTargets([p]), ['api', 'web'], p);
  }
  assert.deepEqual(rebuildTargets(['apps/web/public/a.html', 'somewhere/new-thing.ts']), ['api', 'web'], 'one unknown path among web files');
});

test('the result order is stable whatever the input order', () => {
  assert.deepEqual(rebuildTargets(['apps/web/public/a.html', 'apps/api/src/a.ts']), ['api', 'web']);
  assert.deepEqual(rebuildTargets(['apps/api/src/a.ts', 'apps/web/public/a.html']), ['api', 'web']);
});

test('test-only changes rebuild nothing', () => {
  assert.deepEqual(rebuildTargets([]), []);
  assert.deepEqual(
    rebuildTargets(['tests/a.test.ts', 'sit/cases/1.sit.ts', 'docs/design.md', 'improvements/completed/IMP-1.md', '.github/workflows/ci.yml', 'README.md', 'HISTORY.md', 'CHANGELOG.md', 'apps/web/README.md', 'apps/api/NOTES.md']),
    [],
  );
  assert.deepEqual(rebuildTargets(['tests/a.test.ts', 'apps/web/public/a.html']), ['web'], 'a real change still counts next to a test change');
  assert.deepEqual(rebuildTargets(['', '  ']), [], 'blank entries are not paths');
});

test('docs/api holds the files the api serves at runtime, so only its markdown is ignored', () => {
  assert.deepEqual(rebuildTargets(['docs/api/sand-bench-core-resources.openapi.json']), ['api']);
  assert.deepEqual(rebuildTargets(['docs/api/ERROR-CODES.md']), []);
  assert.deepEqual(rebuildTargets(['docs/superpowers/plans/x.json']), []);
});

test('rebuildTargets reads Windows separators, a leading ./ and any letter case', () => {
  assert.deepEqual(rebuildTargets(['.\\apps\\web\\public\\a.html']), ['web']);
  assert.deepEqual(rebuildTargets(['./apps/api/src/a.ts']), ['api']);
  assert.deepEqual(rebuildTargets(['apps//api/./src/a.ts']), ['api']);
  assert.deepEqual(rebuildTargets(['Apps/Web/Public/A.HTML']), ['web']);
  assert.deepEqual(rebuildTargets(['Tests/A.test.ts']), []);
});

test('rebuildTargets refuses a path that climbs out or is absolute', () => {
  for (const p of ['../outside.ts', 'apps/../../etc/passwd', 'apps\\..\\x.ts', '/etc/passwd', 'C:/Windows/x.dll', 'c:\\x\\y.ts', '\\\\server\\share\\x.ts', 'D:relative.ts']) {
    assert.throws(() => rebuildTargets(['apps/api/ok.ts', p]), /relative|\.\./, p);
  }
});

// ------------------------------------------------------------------------------------------------------ compose arguments

test('composeProjectArgs equals the README for the real layout', () => {
  const args = composeProjectArgs('D:/smchandrupatla/gavriq-test-engine', 'D:/smchandrupatla/sbe-local-stack', 'D:/smchandrupatla/sand-bench-enterprise');
  assert.deepEqual(args, [
    'compose', '-p', 'sand-bench-enterprise',
    '--project-directory', '../sbe-local-stack',
    '--env-file', '../sand-bench-enterprise/.env',
    '-f', '../sbe-local-stack/docker-compose.yml',
    '-f', 'deploy/sandbench-local/compose.ports.yaml',
  ]);
});

// ---------------------------------------------------------------------------------------------------------- deployLocal

test('deployLocal fetches main, builds both targets, migrates, and passes the engine env to docker', async (t) => {
  const f = fixture(t);
  const clk = clock();
  const rec = recorder();
  const d = make(f, clk, rec.exec);
  await d.deployLocal(['apps/api/src/a.ts', 'apps/web/public/a.html']);

  const rel = (p: string) => `../${path.basename(p)}`;
  const compose = ['compose', '-p', 'sand-bench-enterprise', '--project-directory', rel(f.cleanWorktree), '--env-file', `${rel(f.real)}/.env`,
    '-f', `${rel(f.cleanWorktree)}/docker-compose.yml`, '-f', 'deploy/sandbench-local/compose.ports.yaml'];
  assert.deepEqual(rec.calls.map((c) => [c.cmd, ...c.args]), [
    ['git', '-C', f.cleanWorktree, 'fetch', 'origin', 'main'],
    ['git', '-C', f.cleanWorktree, 'checkout', '--detach', 'origin/main'],
    ['docker', ...compose, 'up', '-d', '--build', '--no-deps', 'api', 'web'],
    ['docker', ...compose, 'exec', '-T', 'api', 'npx', 'tsx', 'apps/api/src/db/migrate.ts'],
  ]);
  for (const c of rec.calls) assert.equal(c.cwd, f.engineRoot);
  for (const c of rec.calls.slice(0, 2)) assert.equal(c.env, undefined, 'git gets no engine settings');

  for (const c of rec.calls.slice(2)) {
    assert.equal(c.env?.SBE_HOST_STATE_DIR, f.real.replace(/\\/g, '/'), 'the real checkout, with forward slashes');
    assert.equal(c.env?.MSYS_NO_PATHCONV, '1');
    assert.equal(c.env?.SB_LOCAL_API_PORT, '28787');
    assert.equal(c.env?.SB_LOCAL_WEB_PORT, '28080');
    assert.equal(c.env?.SB_DEMO_PASSWORD, 'demo-pw-7f3a9c', 'quotes and the CR of a CRLF line are gone');
    assert.equal(c.env?.SB_DEMO_ADMIN_PASSWORD, 'admin-pw-91bd22');
    assert.equal(c.env?.EXPORTED_TOKEN, 'tok-0123456789');
    assert.equal(c.env?.SHORT, 'abc');
    assert.equal(Object.keys(c.env ?? {}).some((k) => k.startsWith('#') || k === ''), false, 'comments and blank lines are not settings');
  }
  assert.equal(fs.existsSync(f.lockFile), false, 'the lock is released');
});

test('SBE_HOST_STATE_DIR and the sibling default follow the sandBenchReal option', async (t) => {
  const f = fixture(t);
  const other = path.join(f.root, 'elsewhere', 'sb-real');
  fs.mkdirSync(other, { recursive: true });
  const rec = recorder();
  await make(f, clock(), rec.exec, { sandBenchReal: other }).deployLocal(['apps/api/src/a.ts']);
  const up = rec.calls.find((c) => isCompose(c))!;
  assert.equal(up.env?.SBE_HOST_STATE_DIR, other.replace(/\\/g, '/'));
  assert.ok(up.args.includes('../elsewhere/sb-real/.env'));
});

test('the migration runs after an api rebuild and not for a web-only rebuild', async (t) => {
  const f = fixture(t);
  const apiRun = recorder();
  await make(f, clock(), apiRun.exec).deployLocal(['db/migrations/0042.sql']);
  const apiCompose = apiRun.calls.filter(isCompose);
  assert.deepEqual(apiCompose.map(composeVerb), ['up', 'exec']);
  assert.ok(apiCompose[0]!.args.join(' ').endsWith('up -d --build --no-deps api'));
  assert.ok(apiCompose[1]!.args.join(' ').endsWith('exec -T api npx tsx apps/api/src/db/migrate.ts'));

  const webRun = recorder();
  await make(f, clock(), webRun.exec).deployLocal(['apps/web/public/index.html']);
  const webCompose = webRun.calls.filter(isCompose);
  assert.deepEqual(webCompose.map(composeVerb), ['up']);
  assert.ok(webCompose[0]!.args.join(' ').endsWith('up -d --build --no-deps web'));
  assert.equal(webRun.lines().some((l) => l.includes('migrate')), false);
});

test('a failing migration is reported, still releases the lock and records the end time', async (t) => {
  const f = fixture(t);
  const clk = clock();
  const rec = recorder((c) => { if (c.args.includes('exec')) throw failure('Command failed', 'migrate: relation "x" already exists'); });
  await assert.rejects(() => make(f, clk, rec.exec).deployLocal(['apps/api/src/a.ts']), /already exists/);
  assert.equal(fs.existsSync(f.lockFile), false);
  assert.equal(fs.readFileSync(f.lastFile, 'utf8').trim(), clk.now().toISOString());
});

test('an empty rebuild list builds nothing, takes no lock and writes no time', async (t) => {
  const f = fixture(t);
  const rec = recorder();
  let looked = 0;
  const d = make(f, clock(), rec.exec, { quietQueue: async () => { looked++; return true; } });
  await d.deployLocal([]);
  await d.deployLocal(['tests/a.test.ts', 'docs/x.md', 'sit/cases/1.sit.ts']);
  assert.equal(rec.calls.length, 0);
  assert.equal(looked, 0, 'the queue was not even asked');
  assert.equal(fs.existsSync(f.lockFile), false);
  assert.equal(fs.existsSync(f.lastFile), false, 'a skipped deploy does not close the window');
});

test('a bad path throws before the lock and before any command', async (t) => {
  const f = fixture(t);
  const rec = recorder();
  await assert.rejects(() => make(f, clock(), rec.exec).deployLocal(['../x.ts']), /\.\./);
  assert.equal(rec.calls.length, 0);
  assert.equal(fs.existsSync(f.lockFile), false);
});

test('the lock is released when the rebuild fails', async (t) => {
  const f = fixture(t);
  const clk = clock();
  const rec = recorder((c) => {
    if (isCompose(c) && c.args.includes('up')) { clk.advance(20 * MIN); throw failure('Command failed: docker compose up', 'ERROR: failed to solve: build step 4 failed'); }
  });
  const d = make(f, clk, rec.exec);
  await assert.rejects(() => d.deployLocal(['apps/api/src/a.ts']), /failed to solve/);
  assert.equal(fs.existsSync(f.lockFile), false, 'the lock file is gone');
  assert.equal(rec.lines().some((l) => l.includes('migrate')), false, 'no migration after a failed build');
  // The attempt ended after the 20 minute build: that is the time the gap counts from, so a failing rebuild does not re-fire at once.
  assert.equal(fs.readFileSync(f.lastFile, 'utf8').trim(), new Date(NOW0 + 20 * MIN).toISOString());
  // and a later deploy can take the lock again
  const again = recorder();
  await make(f, clk, again.exec).deployLocal(['apps/web/public/a.html']);
  assert.ok(again.calls.length > 0);
});

test('a failing git fetch stops the deploy before docker and still releases the lock', async (t) => {
  const f = fixture(t);
  const rec = recorder((c) => { if (c.cmd === 'git' && c.args.includes('fetch')) throw failure('Command failed: git fetch', 'fatal: unable to access remote'); });
  await assert.rejects(() => make(f, clock(), rec.exec).deployLocal(['apps/api/src/a.ts']), /unable to access remote/);
  assert.equal(rec.calls.some((c) => c.cmd === 'docker'), false);
  assert.equal(fs.existsSync(f.lockFile), false);
  assert.ok(fs.existsSync(f.lastFile));
});

test('the lock file is created with the pid and the time, and is not taken over while it is fresh', async (t) => {
  const f = fixture(t);
  const clk = clock();
  let seen: unknown;
  const rec = recorder(() => { seen ??= JSON.parse(fs.readFileSync(f.lockFile, 'utf8')); });
  await make(f, clk, rec.exec).deployLocal(['apps/web/public/a.html']);
  assert.deepEqual(seen, { pid: process.pid, at: new Date(NOW0).toISOString() });
});

test('a second deploy waits for the lock', async (t) => {
  const f = fixture(t);
  const clk = clock();
  const events: string[] = [];
  // someone else holds the lock; it is freed during the third wait
  fs.writeFileSync(f.lockFile, JSON.stringify({ pid: 4242, at: new Date(NOW0).toISOString() }));
  const sleep = async (ms: number): Promise<void> => {
    events.push(`sleep ${ms}`);
    await clk.sleep(ms);
    if (clk.sleeps.length === 3) fs.rmSync(f.lockFile);
  };
  const rec = recorder(() => '', events);
  await make(f, clk, rec.exec, { sleep }).deployLocal(['apps/api/src/a.ts']);
  assert.deepEqual(clk.sleeps, [5000, 5000, 5000], 'it polls every 5 seconds');
  assert.deepEqual(events.slice(0, 4), ['sleep 5000', 'sleep 5000', 'sleep 5000', `exec git -C ${f.cleanWorktree} fetch origin main`], 'nothing runs while the lock is held');
  assert.equal(fs.existsSync(f.lockFile), false);
});

test('two deployers on one lock file run one after the other', async (t) => {
  const f = fixture(t);
  const clk = clock();
  let openGate!: () => void;
  const gate = new Promise<void>((resolve) => { openGate = resolve; });
  const rec = recorder();
  // the first deployer is held in its quiet-queue wait until the second has waited twice
  const slowSleep = async (ms: number): Promise<void> => {
    await clk.sleep(ms);
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    if (clk.sleeps.length === 2) openGate();
  };
  const a = make(f, clk, rec.exec, { quietQueue: async () => { await gate; return true; }, sleep: slowSleep });
  const b = make(f, clk, rec.exec, { sleep: slowSleep });
  // a backstop, so a deployer that does not wait makes the order check below fail instead of hanging the test
  const backstop = setTimeout(openGate, 500);
  const first = a.deployLocal(['apps/api/src/a.ts']);
  const second = b.deployLocal(['apps/web/public/a.html']);
  await Promise.all([first, second]).finally(() => clearTimeout(backstop));
  const lines = rec.lines();
  const fetchAt = lines.flatMap((l, i) => (l.includes('fetch origin main') ? [i] : []));
  const migrateAt = lines.findIndex((l) => l.endsWith('apps/api/src/db/migrate.ts'));
  assert.equal(fetchAt.length, 2);
  assert.ok(migrateAt > fetchAt[0]! && migrateAt < fetchAt[1]!, `the second deploy started only after the first finished:\n${lines.join('\n')}`);
  assert.equal(fs.existsSync(f.lockFile), false);
});

test('a lock older than 90 minutes is taken over', async (t) => {
  const f = fixture(t);
  const clk = clock();
  fs.writeFileSync(f.lockFile, JSON.stringify({ pid: 1, at: new Date(NOW0 - 91 * MIN).toISOString() }));
  const logs: string[] = [];
  const rec = recorder();
  await make(f, clk, rec.exec, { log: (m) => logs.push(m) }).deployLocal(['apps/api/src/a.ts']);
  assert.deepEqual(clk.sleeps, [], 'no waiting for a dead lock');
  assert.ok(rec.calls.length > 0);
  assert.equal(fs.existsSync(f.lockFile), false);
  assert.ok(logs.some((l) => /stale/i.test(l)));
});

test('a lock younger than staleLockMin is respected, an unreadable one is aged by its file time', async (t) => {
  const f = fixture(t);
  const clk = clock(Date.now());
  fs.writeFileSync(f.lockFile, 'not json at all');
  const young = recorder();
  const quick = make(f, clk, young.exec, { maxLockWaitMin: 1 });
  await assert.rejects(() => quick.deployLocal(['apps/api/src/a.ts']), /lock/);
  assert.equal(young.calls.length, 0);
  assert.ok(fs.existsSync(f.lockFile), 'a lock that is not ours is left alone');
  clk.advance(91 * MIN);
  const rec = recorder();
  await make(f, clk, rec.exec).deployLocal(['apps/api/src/a.ts']);
  assert.ok(rec.calls.length > 0, 'after 91 minutes the garbage lock counts as stale');
});

test('maxLockWaitMin ends the wait with an error and leaves the other lock alone', async (t) => {
  const f = fixture(t);
  const clk = clock();
  fs.writeFileSync(f.lockFile, JSON.stringify({ pid: 7, at: new Date(NOW0).toISOString() }));
  const rec = recorder();
  await assert.rejects(() => make(f, clk, rec.exec).deployLocal(['apps/api/src/a.ts']), /lock.*60 minutes/);
  assert.equal(rec.calls.length, 0);
  assert.equal(clk.sleeps.length, 12 * 60, '60 minutes of 5 second polls');
  assert.deepEqual(JSON.parse(fs.readFileSync(f.lockFile, 'utf8')), { pid: 7, at: new Date(NOW0).toISOString() });
  assert.equal(fs.existsSync(f.lastFile), false);
});

test('a lock that another process took over during our build is not deleted on release', async (t) => {
  const f = fixture(t);
  const rec = recorder((c) => {
    if (isCompose(c)) fs.writeFileSync(f.lockFile, JSON.stringify({ pid: 31337, at: 'someone else' }));
  });
  await make(f, clock(), rec.exec).deployLocal(['apps/web/public/a.html']);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.lockFile, 'utf8')), { pid: 31337, at: 'someone else' });
});

test('deploy waits for a quiet queue before building', async (t) => {
  const f = fixture(t);
  const clk = clock();
  const rec = recorder();
  const builtWhenAsked: number[] = [];
  const lockWhenAsked: boolean[] = [];
  const quietQueue = async (): Promise<boolean> => {
    builtWhenAsked.push(rec.calls.length);
    lockWhenAsked.push(fs.existsSync(f.lockFile));
    return builtWhenAsked.length >= 3;
  };
  await make(f, clk, rec.exec, { quietQueue }).deployLocal(['apps/api/src/a.ts']);
  assert.deepEqual(builtWhenAsked, [0, 0, 0], 'nothing was run while the queue was busy');
  assert.deepEqual(lockWhenAsked, [true, true, true], 'the lock is taken before the wait');
  assert.deepEqual(clk.sleeps, [30_000, 30_000], 'it looks again every 30 seconds');
  assert.ok(rec.calls.length > 0);
});

test('maxQuietWaitMin ends the wait with an error: nothing built, lock released, no time written', async (t) => {
  const f = fixture(t);
  const clk = clock();
  const rec = recorder();
  const d = make(f, clk, rec.exec, { quietQueue: async () => false });
  await assert.rejects(() => d.deployLocal(['apps/api/src/a.ts']), /not quiet.*45 minutes/);
  assert.equal(rec.calls.length, 0);
  assert.equal(clk.sleeps.length, 90);
  assert.equal(fs.existsSync(f.lockFile), false);
  assert.equal(fs.existsSync(f.lastFile), false);
});

test('a quietQueue that throws counts as not quiet', async (t) => {
  const f = fixture(t);
  const clk = clock();
  const rec = recorder();
  let n = 0;
  const quietQueue = async (): Promise<boolean> => {
    n++;
    if (n <= 2) throw new Error('engine unreachable');
    return true;
  };
  await make(f, clk, rec.exec, { quietQueue }).deployLocal(['apps/web/public/a.html']);
  assert.equal(n, 3);
  assert.deepEqual(clk.sleeps, [30_000, 30_000]);
  const down = make(f, clock(), recorder().exec, { quietQueue: async () => { throw new Error('down'); } });
  assert.equal(await down.windowOpen(), false);
});

// ------------------------------------------------------------------------------------------------------------ the window

test('the window stays closed inside the gap and opens after it only when the queue is quiet', async (t) => {
  const f = fixture(t);
  const clk = clock();
  let quiet = true;
  const d = make(f, clk, recorder().exec, { minGapMin: 30, quietQueue: async () => quiet });

  assert.equal(await d.windowOpen(), true, 'no lastFile: a long time ago');
  fs.mkdirSync(path.dirname(f.lastFile), { recursive: true });
  fs.writeFileSync(f.lastFile, new Date(clk.at() - 10 * MIN).toISOString());
  assert.equal(await d.windowOpen(), false, '10 of 30 minutes have passed');
  clk.advance(19 * MIN + 59_000);
  assert.equal(await d.windowOpen(), false, 'one second short of the gap');
  clk.advance(1000);
  assert.equal(await d.windowOpen(), true, 'the gap has passed and the queue is quiet');
  quiet = false;
  assert.equal(await d.windowOpen(), false, 'the gap has passed but the queue is busy');
});

test('an unreadable or impossible lastFile counts as long ago', async (t) => {
  const f = fixture(t);
  fs.writeFileSync(f.lastFile, 'yesterday-ish');
  const d = make(f, clock(), recorder().exec, { minGapMin: 180 });
  assert.equal(await d.windowOpen(), true);
  fs.writeFileSync(f.lastFile, '');
  assert.equal(await d.windowOpen(), true);
  fs.writeFileSync(f.lastFile, new Date(NOW0 + 5 * 24 * 60 * MIN).toISOString());
  assert.equal(await d.windowOpen(), true, 'a time in the future cannot be a deploy that already ended');
});

test('with a gap of 0 the window is open whenever the queue is quiet, even right after a deploy', async (t) => {
  const f = fixture(t);
  const clk = clock();
  const d = make(f, clk, recorder().exec, { minGapMin: 0 });
  await d.deployLocal(['apps/web/public/a.html']);
  assert.equal(await d.windowOpen(), true);
});

test('a deploy writes the time its attempt ended and that closes the window for the gap', async (t) => {
  const f = fixture(t);
  const clk = clock();
  const rec = recorder((c) => { if (isCompose(c) && c.args.includes('up')) clk.advance(8 * MIN); });
  const d = make(f, clk, rec.exec, { minGapMin: 180 });
  assert.equal(await d.windowOpen(), true);
  await d.deployLocal(['apps/web/public/a.html']);
  assert.equal(fs.readFileSync(f.lastFile, 'utf8').trim(), new Date(NOW0 + 8 * MIN).toISOString());
  assert.equal(await d.windowOpen(), false);
  clk.advance(179 * MIN);
  assert.equal(await d.windowOpen(), false);
  clk.advance(MIN);
  assert.equal(await d.windowOpen(), true);
});

// ---------------------------------------------------------------------------------------------------- secrets and safety

test('secrets from .env never appear in a thrown message, and the output is cut to its last 2000 characters', async (t) => {
  const f = fixture(t);
  const logs: string[] = [];
  const noisy = `START-OF-OUTPUT ${'x'.repeat(5000)} the password is demo-pw-7f3a9c and abc and admin-pw-91bd22 END-OF-OUTPUT`;
  const rec = recorder((c) => {
    if (isCompose(c) && c.args.includes('up')) {
      throw failure('Command failed: docker compose up\nenv was tok-0123456789', noisy, 'tok-0123456789 on stdout');
    }
  });
  const d = make(f, clock(), rec.exec, { log: (m) => logs.push(m) });
  let message = '';
  await d.deployLocal(['apps/api/src/a.ts']).catch((e: Error) => { message = e.message; });
  assert.ok(message, 'it threw');
  for (const s of SECRETS) assert.equal(message.includes(s), false, `${s} leaked into the error`);
  assert.ok(message.includes('***'));
  assert.ok(message.includes('abc'), 'a value under 6 characters is not masked');
  assert.ok(message.includes('END-OF-OUTPUT'));
  assert.equal(message.includes('START-OF-OUTPUT'), false, 'only the tail is kept');
  assert.ok(message.length < 2300, `message length ${message.length}`);
  for (const s of SECRETS) for (const l of logs) assert.equal(l.includes(s), false, 'a log line leaked a secret');
});

test('a failure with no output falls back to the error text, still masked', async (t) => {
  const f = fixture(t);
  const rec = recorder((c) => { if (c.cmd === 'git') throw new Error('spawn git ENOENT while using demo-pw-7f3a9c'); });
  await assert.rejects(
    () => make(f, clock(), rec.exec).deployLocal(['apps/api/src/a.ts']),
    (e: Error) => /ENOENT/.test(e.message) && !e.message.includes('demo-pw-7f3a9c'),
  );
});

test('the build is refused when .env would put Sand Bench on the other stack\'s ports', async (t) => {
  // no API port: compose.ports.yaml would then publish 8787, which gavriq-sfs-platform holds
  const noApi = fixture(t, 'SB_LOCAL_WEB_PORT=28080\r\n');
  const rec = recorder();
  await assert.rejects(() => make(noApi, clock(), rec.exec).deployLocal(['apps/api/src/a.ts']), /SB_LOCAL_API_PORT/);
  assert.equal(rec.calls.length, 0, 'nothing ran, not even git');
  assert.equal(fs.existsSync(noApi.lockFile), false);
  // the same settings are enough for a web-only rebuild
  await make(noApi, clock(), rec.exec).deployLocal(['apps/web/public/a.html']);
  assert.ok(rec.calls.length > 0);

  for (const [name, value, files] of [['SB_LOCAL_API_PORT', '8787', ['apps/api/src/a.ts']], ['SB_LOCAL_WEB_PORT', '8080', ['apps/web/public/a.html']]] as const) {
    const bad = fixture(t, `SB_LOCAL_API_PORT=28787\r\nSB_LOCAL_WEB_PORT=28080\r\n${name}=${value}\r\n`);
    const r = recorder();
    await assert.rejects(() => make(bad, clock(), r.exec).deployLocal([...files]), new RegExp(name));
    assert.equal(r.calls.length, 0);
  }

  // a value from the process environment counts too
  const none = fixture(t, null);
  const viaProcess = recorder();
  await make(none, clock(), viaProcess.exec, { baseEnv: { SB_LOCAL_API_PORT: '28787' } }).deployLocal(['apps/api/src/a.ts']);
  assert.ok(viaProcess.calls.length > 0);
});

test('a clean worktree that is the real checkout, the engine or inside either is refused', (t) => {
  const f = fixture(t);
  const rec = recorder();
  for (const bad of [f.real, path.join(f.real, 'sub'), f.engineRoot, path.join(f.engineRoot, '.worktrees', 'x')]) {
    assert.throws(() => make({ ...f, cleanWorktree: bad }, clock(), rec.exec), /clean/i, bad);
  }
  assert.doesNotThrow(() => make(f, clock(), rec.exec));
});

const OTHER_STACK = /gavriq-sfs-platform|(?<![0-9])(?:8787|8080|5432)(?![0-9])/;
const ALLOWED_DOCKER = new Set(['ps', 'pause', 'unpause', 'cp', 'restart']);
const FORBIDDEN_WORDS = new Set(['down', 'rm', 'volume', 'prune', 'stop', 'kill', 'rmi', 'system', 'network', 'run', 'create', '--force']);

/** Every rule over a set of recorded commands that must hold for ANY procedure in deploy.ts. */
function assertSafe(calls: Call[], root: string): void {
  const scrub = (s: string): string => s.split(root).join('<root>').split(root.replace(/\\/g, '/')).join('<root>');
  for (const c of calls) {
    assert.doesNotMatch(scrub(c.line), OTHER_STACK, `command names the other project: ${c.line}`);
    for (const [k, v] of Object.entries(c.env ?? {})) assert.doesNotMatch(scrub(`${k}=${v}`), OTHER_STACK, `env ${k} names the other project`);
    assert.ok(['docker', 'git', 'node'].includes(c.cmd), `unexpected program ${c.cmd}`);
    if (c.cmd === 'git') {
      assert.deepEqual(c.args.slice(0, 2), ['-C', c.args[1]]);
      assert.ok(['fetch', 'checkout'].includes(c.args[2] ?? ''), `git ${c.args[2]}`);
      assert.ok(!c.args.some((a) => /force|--hard|push|reset|clean/.test(a)));
    }
    if (c.cmd === 'docker') {
      const sub = c.args[0] ?? '';
      if (sub === 'compose') {
        const p = c.args.indexOf('-p');
        assert.equal(c.args[p + 1], 'sand-bench-enterprise', 'compose runs only in the sand-bench-enterprise project');
        assert.equal(c.args.filter((a) => a === '-p').length, 1);
        const verb = composeVerb(c);
        assert.ok(verb === 'up' || verb === 'exec', `docker compose ${verb}`);
        assert.ok(!c.args.includes('--profile'), 'no extra profiles');
      } else {
        assert.ok(ALLOWED_DOCKER.has(sub), `docker ${sub} is not on the allowed list`);
      }
      for (const a of c.args) assert.ok(!FORBIDDEN_WORDS.has(a), `forbidden docker argument ${a}`);
    }
  }
}

test('the compose command never names the other project\'s ports or stack', async (t) => {
  const f = fixture(t);
  const events: string[] = [];
  const rec = recorder((c) => {
    if (c.cmd === 'docker' && c.args[0] === 'ps') return `${WORKERS.join('\n')}\n`;
  }, events);
  const srv = server({ 'GET /health': text('ok'), [SEED]: json({ data: { ok: true } }), [caseLookup('SB-NEW-1')]: found('SB-NEW-1') }, events);
  const d = make(f, clock(), rec.exec, { engineBase: BASE, fetchFn: srv.fetchFn });
  await d.deployLocal(['apps/api/src/a.ts', 'apps/web/public/a.html']);
  await d.registerCatalogue([FILE_A, FILE_B], ['SB-NEW-1']);
  d.checkCatalogue(f.engineRoot);
  assertSafe(rec.calls, f.root);
  // the engine's own base is not the other stack's either
  for (const c of srv.calls) assert.doesNotMatch(c.path, OTHER_STACK);
  assert.ok(rec.calls.filter(isCompose).length >= 2);
  assert.ok(rec.calls.some((c) => c.cmd === 'docker' && c.args[0] === 'pause'));
});

test('the docker commands carry a time limit, the build the longest', async (t) => {
  const f = fixture(t);
  const rec = recorder();
  const d = make(f, clock(), rec.exec, { engineBase: BASE, fetchFn: server({ 'GET /health': text('ok'), [SEED]: json({}) }).fetchFn });
  await d.deployLocal(['apps/api/src/a.ts']);
  await d.registerCatalogue([FILE_A]);
  for (const c of rec.calls) assert.ok(typeof c.timeoutMs === 'number' && c.timeoutMs > 0, `no time limit on ${c.line}`);
  const build = rec.calls.find((c) => c.args.includes('--build'))!;
  assert.equal(build.timeoutMs, 30 * MIN);
  for (const c of rec.calls) assert.ok((c.timeoutMs ?? 0) <= build.timeoutMs!);
});

// ------------------------------------------------------------------------------------------------- registerCatalogue

test('registerCatalogue pauses the workers, copies the files, restarts the engine, seeds, unpauses, then confirms the keys', async (t) => {
  const { f, events, rec, srv, d } = catalogueSetup(t, { [caseLookup('SB-NEW-1')]: found('SB-NEW-1') });
  await d.registerCatalogue([FILE_A, FILE_B], ['SB-NEW-1']);
  const host = (file: string) => path.resolve(f.engineRoot, file);
  assert.deepEqual(events, [
    `exec docker ps --filter name=${WORKER_PREFIX} --filter status=running --format {{.Names}}`,
    `exec docker pause ${WORKERS.join(' ')}`,
    `exec docker cp ${host(FILE_A)} ${ENGINE}:/app/${FILE_A}`,
    `exec docker cp ${host(FILE_B)} ${ENGINE}:/app/${FILE_B}`,
    `exec docker restart ${ENGINE}`,
    'fetch GET /health',
    `fetch ${SEED}`,
    `exec docker unpause ${WORKERS.join(' ')}`,
    `fetch ${caseLookup('SB-NEW-1')}`,
  ]);
  for (const c of rec.calls.filter((x) => x.args[0] === 'cp')) assert.equal(c.env?.MSYS_NO_PATHCONV, '1');
  assert.ok(srv.calls.every((c) => c.signal !== null), 'every request has a time limit');
  assert.equal(srv.calls.find((c) => c.method === 'POST')!.headers['x-seed-token'], undefined);
});

test('registerCatalogue copies from the checkout it is given and sends the seed token when it has one', async (t) => {
  const { f, events, srv, d } = catalogueSetup(t, {}, undefined, { seedToken: 'seed-token-abcdef' });
  const wt = path.join(f.root, 'gte-jw-kan-5');
  await d.registerCatalogue([FILE_A], [], wt);
  assert.ok(events.includes(`exec docker cp ${path.resolve(wt, FILE_A)} ${ENGINE}:/app/${FILE_A}`));
  assert.equal(srv.calls.find((c) => c.method === 'POST')!.headers['x-seed-token'], 'seed-token-abcdef');
});

test('only running workers whose names start with the worker prefix are paused', async (t) => {
  const { events, d } = catalogueSetup(t, {}, (c) => {
    if (c.args[0] === 'ps') return [`${WORKER_PREFIX}1`, ENGINE, 'gavriq-test-engine-sit-console-db-1', `x${WORKER_PREFIX}7`, 'sand-bench-enterprise-api-1', `${WORKER_PREFIX}2`, ''].join('\n');
  });
  await d.registerCatalogue([FILE_A]);
  assert.ok(events.includes(`exec docker pause ${WORKER_PREFIX}1 ${WORKER_PREFIX}2`));
  assert.ok(events.includes(`exec docker unpause ${WORKER_PREFIX}1 ${WORKER_PREFIX}2`));
  assert.equal(events.some((e) => /^exec docker (un)?pause/.test(e) && e.includes('sand-bench')), false);
});

test('with no running worker nothing is paused and the rest still happens', async (t) => {
  const { events, d } = catalogueSetup(t, {}, (c) => { if (c.args[0] === 'ps') return ''; });
  await d.registerCatalogue([FILE_A]);
  assert.equal(events.some((e) => /docker (un)?pause/.test(e)), false);
  assert.ok(events.includes(`fetch ${SEED}`));
});

test('registerCatalogue with no files does nothing', async (t) => {
  const { events, d } = catalogueSetup(t, {});
  await d.registerCatalogue([], ['SB-NEW-1']);
  assert.deepEqual(events, []);
});

test('registerCatalogue retries on a deadlock and gives up after 5', async (t) => {
  const deadlock = text('{"error":"deadlock detected"}', 500);
  const { clk, events, srv, d, rec } = catalogueSetup(t, { [SEED]: deadlock });
  await assert.rejects(() => d.registerCatalogue([FILE_A]), /deadlock detected/);
  assert.equal(srv.count(SEED), 5, 'five tries, no more');
  assert.deepEqual(clk.sleeps, [10_000, 10_000, 10_000, 10_000], 'a 10 second pause between tries only');
  assert.ok(rec.lines().includes(`docker unpause ${WORKERS.join(' ')}`), 'the workers were released');
  assert.equal(events.filter((e) => e === `exec docker unpause ${WORKERS.join(' ')}`).length, 1);
});

test('registerCatalogue retries "seed exit 1" and stops at the first good answer', async (t) => {
  const { clk, srv, d } = catalogueSetup(t, {
    [SEED]: [text('{"error":"seed exit 1"}', 500), text('{"error":"deadlock detected"}', 500), json({ data: { ok: true } })],
  });
  await d.registerCatalogue([FILE_A]);
  assert.equal(srv.count(SEED), 3);
  assert.deepEqual(clk.sleeps, [10_000, 10_000]);
});

test('registerCatalogue does not retry any other seed failure', async (t) => {
  for (const reply of [text('{"error":"relation \\"x\\" does not exist"}', 500), text('{"error":"invalid or missing x-seed-token"}', 401), text('{"error":"seed exit 12"}', 500), boom('connect ECONNREFUSED')]) {
    const { clk, srv, d, events } = catalogueSetup(t, { [SEED]: reply });
    await assert.rejects(() => d.registerCatalogue([FILE_A]), /seed/i);
    assert.equal(srv.count(SEED), 1);
    assert.deepEqual(clk.sleeps, []);
    assert.ok(events.includes(`exec docker unpause ${WORKERS.join(' ')}`));
  }
});

test('registerCatalogue unpauses the workers when the seed fails', async (t) => {
  const { events, d } = catalogueSetup(t, { [SEED]: text('{"error":"out of memory"}', 500) });
  await assert.rejects(() => d.registerCatalogue([FILE_A], ['SB-NEW-1']), /out of memory/);
  const pause = events.indexOf(`exec docker pause ${WORKERS.join(' ')}`);
  const unpause = events.indexOf(`exec docker unpause ${WORKERS.join(' ')}`);
  assert.ok(pause >= 0 && unpause > pause);
  assert.equal(events.some((e) => e.startsWith('fetch GET /api/v1/test-cases')), false, 'no key lookup after a failed seed');
});

test('registerCatalogue unpauses the workers when a copy or the restart fails', async (t) => {
  for (const [what, match] of [['cp', (c: Call) => c.args[0] === 'cp'], ['restart', (c: Call) => c.args[0] === 'restart']] as const) {
    const { events, d } = catalogueSetup(t, {}, (c) => { if (match(c)) throw failure(`Command failed: docker ${what}`, `Error response from daemon: ${what} went wrong`); });
    await assert.rejects(() => d.registerCatalogue([FILE_A]), new RegExp(`${what} went wrong`));
    assert.ok(events.includes(`exec docker unpause ${WORKERS.join(' ')}`), what);
    assert.equal(events.includes(`fetch ${SEED}`), false);
  }
});

test('registerCatalogue unpauses the workers when pausing itself failed midway', async (t) => {
  const { events, d } = catalogueSetup(t, {}, (c) => {
    if (c.args[0] === 'pause') throw failure('Command failed: docker pause', `Error response from daemon: Container ${WORKERS[1]} is not running`);
  });
  await assert.rejects(() => d.registerCatalogue([FILE_A]), /is not running/);
  assert.ok(events.includes(`exec docker unpause ${WORKERS.join(' ')}`), 'every worker that may have been paused is released');
  assert.equal(events.some((e) => e.startsWith('exec docker cp')), false, 'nothing is copied after a failed pause');
  assert.equal(events.some((e) => e.startsWith('exec docker restart')), false);
});

test('a failing unpause does not hide the seed error', async (t) => {
  const { d, events } = catalogueSetup(t, { [SEED]: text('{"error":"disk full"}', 500) }, (c) => {
    if (c.args[0] === 'unpause') throw failure('Command failed: docker unpause', 'Error response from daemon: daemon is busy');
  });
  let message = '';
  await d.registerCatalogue([FILE_A]).catch((e: Error) => { message = e.message; });
  assert.match(message, /disk full/, 'the original error comes first');
  assert.match(message, /unpause/i, 'the unpause failure is reported with it');
  assert.match(message, /daemon is busy/);
  assert.ok(events.includes(`exec docker unpause ${WORKERS[0]}`), 'each worker is tried on its own after the bulk call failed');
  assert.ok(events.includes(`exec docker unpause ${WORKERS[1]}`));
});

test('when the bulk unpause fails but each worker can be released alone, nothing is reported', async (t) => {
  const { d, rec } = catalogueSetup(t, {}, (c) => {
    if (c.args[0] === 'unpause' && c.args.length > 2) throw failure('Command failed', 'Error response from daemon: Container w1 is not paused');
  });
  await d.registerCatalogue([FILE_A]);
  assert.deepEqual(lineStarting(rec, 'docker unpause'), [`docker unpause ${WORKERS.join(' ')}`, `docker unpause ${WORKERS[0]}`, `docker unpause ${WORKERS[1]}`]);
});

test('a failing unpause alone is an error that says the workers may still be paused', async (t) => {
  const { d } = catalogueSetup(t, {}, (c) => {
    if (c.args[0] === 'unpause') throw failure('Command failed', 'Error response from daemon: boom');
  });
  await assert.rejects(() => d.registerCatalogue([FILE_A], ['SB-NEW-1']), /still be paused/i);
});

test('registerCatalogue refuses SIT cases and every other path before running any command', async (t) => {
  const bad: Array<[string, RegExp]> = [
    ['sit/cases/100-ui-spec-bug-fixes.sit.ts', /never touches SIT cases/],
    ['./sit/cases/x.sit.ts', /never touches SIT cases/],
    ['sit\\cases\\x.sit.ts', /never touches SIT cases/],
    [`${CATALOGUE}/sit/x.ts`, /never touches SIT cases/],
    ['apps/api/src/routes/test-cases.ts', /catalog/],
    ['apps/api/src/import-sit-catalog.ts', /catalog/],
    ['apps/api/src/seed-realistic-catalog.ts', /catalog/],
    [`${CATALOGUE}/../routes/x.ts`, /\.\./],
    [`/app/${FILE_A}`, /relative/],
    [`C:/x/${FILE_A}`, /relative/],
    [`${CATALOGUE}/nested/x.ts`, /directly/],
    [`${CATALOGUE}/notes.md`, /directly/],
    [`${CATALOGUE}/run.sh`, /directly/],
    [CATALOGUE, /directly/],
    [`${CATALOGUE}/`, /empty|directly/],
    [`APPS/API/SRC/CATALOG/x.ts`, /catalog/],
    ['', /empty/],
  ];
  for (const [file, why] of bad) {
    const { events, d } = catalogueSetup(t, {});
    await assert.rejects(() => d.registerCatalogue([FILE_A, file]), why, file);
    assert.deepEqual(events, [], `nothing ran for ${JSON.stringify(file)}`);
  }
});

test('registerCatalogue accepts the json files that sit in the catalogue folder', async (t) => {
  const { events, d } = catalogueSetup(t, {});
  await d.registerCatalogue([`${CATALOGUE}/sandbench-route-baseline.json`, `.\\apps\\api\\src\\catalog\\types.ts`]);
  assert.ok(events.some((e) => e.endsWith(`${ENGINE}:/app/${CATALOGUE}/sandbench-route-baseline.json`)));
  assert.ok(events.some((e) => e.endsWith(`${ENGINE}:/app/${CATALOGUE}/types.ts`)), 'a backslash path is copied to a forward slash container path');
});

test('registerCatalogue refuses a file that does not exist on this machine before running any command', async (t) => {
  const { events, d } = catalogueSetup(t, {}, undefined, { exists: (p) => !p.endsWith('sandbench-new-b-cases.ts') });
  await assert.rejects(() => d.registerCatalogue([FILE_A, FILE_B]), /not found.*sandbench-new-b-cases\.ts/);
  assert.deepEqual(events, []);
});

test('registerCatalogue copies each file once', async (t) => {
  const { events, d } = catalogueSetup(t, {});
  await d.registerCatalogue([FILE_A, `./${FILE_A}`, FILE_A]);
  assert.equal(events.filter((e) => e.startsWith('exec docker cp')).length, 1);
});

test('registerCatalogue names every missing key and only those', async (t) => {
  const longKey = `SB-E2E-GUI-RESP-ULT-${'LONG-'.repeat(20)}KEY`;
  assert.ok(longKey.length > 90);
  const { events, d } = catalogueSetup(t, {
    [caseLookup('SB-NEW-1')]: found('SB-NEW-1', 'SB-NEW-10'),
    [caseLookup('SB-NEW-2')]: found('SB-NEW-22'), // a longer key that contains it is not it
    [caseLookup('SB-NEW-3')]: found(),
    [caseLookup(longKey)]: found(longKey),
  });
  let message = '';
  await d.registerCatalogue([FILE_A], ['SB-NEW-1', 'SB-NEW-2', 'SB-NEW-3', longKey, 'SB-NEW-1']).catch((e: Error) => { message = e.message; });
  assert.match(message, /SB-NEW-2\b/);
  assert.match(message, /SB-NEW-3\b/);
  assert.equal(message.includes('SB-NEW-1'), false);
  assert.equal(message.includes('LONG-LONG'), false);
  assert.equal(events.filter((e) => e === `fetch ${caseLookup('SB-NEW-1')}`).length, 1, 'a repeated key is looked up once');
  assert.ok(events.indexOf(`exec docker unpause ${WORKERS.join(' ')}`) < events.indexOf(`fetch ${caseLookup('SB-NEW-1')}`), 'the workers are back before the keys are checked');
});

test('registerCatalogue confirms keys through the q= lookup, long keys included, and resolves when all exist', async (t) => {
  const longKey = `SB-E2E-GUI-RESP-ULT-${'LONG-'.repeat(20)}KEY`;
  const { srv, d } = catalogueSetup(t, { [caseLookup('SB-NEW-1')]: found('SB-NEW-1'), [caseLookup(longKey)]: found('other', longKey) });
  await d.registerCatalogue([FILE_A], ['SB-NEW-1', longKey]);
  const lookups = srv.calls.filter((c) => c.path.startsWith('/api/v1/test-cases'));
  assert.deepEqual(lookups.map((c) => c.path), [`/api/v1/test-cases?q=SB-NEW-1&limit=5`, `/api/v1/test-cases?q=${encodeURIComponent(longKey)}&limit=5`]);
});

test('a failed key lookup counts the key as unconfirmed and says why', async (t) => {
  const { d } = catalogueSetup(t, { [caseLookup('SB-NEW-1')]: text('busy', 503), [caseLookup('SB-NEW-2')]: boom('socket hang up'), [caseLookup('SB-NEW-3')]: text('<html>', 200) });
  await assert.rejects(() => d.registerCatalogue([FILE_A], ['SB-NEW-1', 'SB-NEW-2', 'SB-NEW-3']), /SB-NEW-1.*SB-NEW-2.*SB-NEW-3.*503/s);
});

test('the wait for the restarted engine is bounded and the workers are released when it ends', async (t) => {
  const { clk, events, d } = catalogueSetup(t, { 'GET /health': text('starting', 503) }, undefined, { healthWaitMin: 2, healthPollMs: 5000 });
  await assert.rejects(() => d.registerCatalogue([FILE_A]), /health.*2 minutes/);
  const waited = clk.sleeps.reduce((a, b) => a + b, 0);
  assert.ok(waited >= 2 * MIN && waited <= 2 * MIN + 5000, `waited ${waited} ms`);
  assert.equal(events.includes(`fetch ${SEED}`), false, 'no seed against an engine that is not up');
  assert.ok(events.includes(`exec docker unpause ${WORKERS.join(' ')}`));
});

test('the restarted engine may refuse connections for a while before it answers', async (t) => {
  const { clk, srv, d } = catalogueSetup(t, { 'GET /health': [boom('connect ECONNREFUSED'), boom('connect ECONNREFUSED'), text('starting', 503), text('{"ok":true}')] });
  await d.registerCatalogue([FILE_A]);
  assert.equal(srv.count('GET /health'), 4);
  assert.deepEqual(clk.sleeps, [5000, 5000, 5000]);
});

// ------------------------------------------------------------------------------------------------------- checkCatalogue

test('checkCatalogue runs both checks in the worktree and passes when both pass', (t) => {
  const f = fixture(t);
  const rec = recorder(() => 'ok');
  make(f, clock(), rec.exec).checkCatalogue(f.cleanWorktree);
  assert.deepEqual(rec.calls.map((c) => [c.cmd, ...c.args]), [
    ['node', '--import', 'tsx', '--test', 'tests/plain-language-catalog.test.ts'],
    ['node', 'scripts/check-catalog-syntax.mjs'],
  ]);
  for (const c of rec.calls) assert.equal(c.cwd, f.cleanWorktree);
});

test('checkCatalogue runs both checks even when the first fails, and reports both failures in one error', (t) => {
  const f = fixture(t);
  const rec = recorder((c) => {
    if (c.args.includes('--test')) throw failure('Command failed', '', 'not ok 7 - SB-X has no Objective\n# fail 1');
    throw failure('Command failed', 'NOT VALID CODE: apps/api/src/catalog/x.ts (line 3: ";" expected)');
  });
  let message = '';
  try { make(f, clock(), rec.exec).checkCatalogue(f.cleanWorktree); } catch (e) { message = (e as Error).message; }
  assert.equal(rec.calls.length, 2, 'the second check ran although the first failed');
  assert.match(message, /plain-language-catalog/);
  assert.match(message, /SB-X has no Objective/);
  assert.match(message, /check-catalog-syntax/);
  assert.match(message, /NOT VALID CODE: apps\/api\/src\/catalog\/x\.ts/);
});

test('checkCatalogue reports the one that failed when only one fails', (t) => {
  const f = fixture(t);
  const rec = recorder((c) => { if (c.args[0] === 'scripts/check-catalog-syntax.mjs') throw failure('Command failed', 'NOT VALID CODE: a.ts (line 1)'); return 'ok'; });
  assert.throws(() => make(f, clock(), rec.exec).checkCatalogue(f.cleanWorktree), (e: Error) => /NOT VALID CODE/.test(e.message) && !/not ok/.test(e.message));
  assert.equal(rec.calls.length, 2);
});

test('checkCatalogue keeps the last 2000 characters of each output', (t) => {
  const f = fixture(t);
  const rec = recorder(() => { throw failure('Command failed', `FIRST-LINE ${'y'.repeat(6000)} LAST-LINE`); });
  let message = '';
  try { make(f, clock(), rec.exec).checkCatalogue(f.cleanWorktree); } catch (e) { message = (e as Error).message; }
  assert.ok(message.includes('LAST-LINE'));
  assert.equal(message.includes('FIRST-LINE'), false);
  assert.ok(message.length < 4600, `message length ${message.length}`);
});

test('checkCatalogue refuses a folder that does not exist before running anything', (t) => {
  const f = fixture(t);
  const rec = recorder();
  assert.throws(() => make(f, clock(), rec.exec, { exists: () => false }).checkCatalogue(path.join(f.root, 'gone')), /does not exist/);
  assert.equal(rec.calls.length, 0);
});

// -------------------------------------------------------------------------------------------------- the default exec

test('makeDeployExec merges the given env into the process env and returns the output', () => {
  process.env.JW_DEPLOY_PARENT = 'from-parent';
  try {
    const exec = makeDeployExec(60_000);
    const script = 'process.stdout.write([process.env.JW_DEPLOY_PARENT, process.env.JW_DEPLOY_CHILD].join("|"))';
    assert.equal(exec(process.execPath, ['-e', script], os.tmpdir(), { JW_DEPLOY_CHILD: 'from-call' }), 'from-parent|from-call');
  } finally {
    delete process.env.JW_DEPLOY_PARENT;
  }
});

test('makeDeployExec throws with the exit status and what the command wrote', () => {
  const exec = makeDeployExec(60_000);
  assert.throws(
    () => exec(process.execPath, ['-e', 'process.stdout.write("out text"); console.error("err text"); process.exit(3)'], os.tmpdir()),
    (e: { status?: number; stdout?: string; stderr?: string }) => e.status === 3 && e.stdout === 'out text' && String(e.stderr).includes('err text'),
  );
});

test('makeDeployExec: the per-call limit beats the default', () => {
  const exec = makeDeployExec(60_000);
  const started = Date.now();
  assert.throws(
    () => exec(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], os.tmpdir(), undefined, 300),
    (e: { status?: number | null; code?: string }) => e.status === null || e.code === 'ETIMEDOUT',
  );
  assert.ok(Date.now() - started < 10_000);
});
