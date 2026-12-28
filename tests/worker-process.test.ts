/**
 * The real worker program against a small stand-in for the engine: what it does when the engine, an environment or one
 * application's sign-in is not there. It must keep working on what it can, and never run a case somewhere it does not belong.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

type Call = { method: string; path: string; body: any; headers: IncomingMessage['headers'] };
type Answer = { status: number; body?: unknown; raw?: Buffer };

async function listen(t: TestContext, answer: (c: Call) => Answer | Promise<Answer>) {
  const calls: Call[] = [];
  const server = createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    let body: any = null; try { body = raw ? JSON.parse(raw) : null; } catch { /* not JSON */ }
    const call = { method: req.method!, path: req.url!, body, headers: req.headers };
    calls.push(call);
    const a = await answer(call);
    res.writeHead(a.status, { 'content-type': 'application/json' });
    res.end(a.raw ?? (a.status === 204 ? undefined : JSON.stringify(a.body ?? {})));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { calls, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

function worker(t: TestContext, api: string, env: Record<string, string> = {}) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'apps/worker/src/worker.ts'], {
    env: { PATH: process.env.PATH!, HOME: process.env.HOME!, TEST_ENGINE_API: api, WORKER_ID: 'w-test', WORKER_POLL_MS: '50', GPW_REVIEWS: 'off', EVIDENCE_DIR: '/tmp/worker-process-evidence', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  t.after(() => { child.kill('SIGKILL'); });
  return { child, output: () => out };
}

async function until(what: string, check: () => boolean, ms = 25_000) {
  const end = Date.now() + ms;
  while (!check()) { if (Date.now() > end) assert.fail(`waited ${ms} ms for: ${what}`); await new Promise((r) => setTimeout(r, 25)); }
}

const EXECUTION = '11111111-1111-4111-8111-111111111111', CASE = '22222222-2222-4222-8222-222222222222';
const job = { id: EXECUTION, key: 'exec-1', claim_id: 'claim-1', test_case_ids: [CASE], environment_id: 'env-1', metadata: { application_key: 'other-app' }, gpw_context: { application: 'other-app', unguided: true } };

/** An engine with one job for "other-app"; `over` replaces single answers. */
function fakeEngine(base: () => string, over: (c: Call) => Answer | null = () => null) {
  let handed = false;
  const stored = new Map<string, Buffer>();
  return (c: Call): Answer => {
    const special = over(c); if (special) return special;
    if (c.path === '/api/v1/evidence/upload') { const key = `evidence/${c.body.name}`; stored.set(key, Buffer.from(c.body.content_base64, 'base64')); return { status: 200, body: { data: { storage_key: key } } }; }
    if (c.path.startsWith('/api/v1/evidence/file')) return { status: 200, raw: stored.get(new URL(c.path, 'http://x').searchParams.get('key')!) };
    if (c.path === '/api/v1/executions/claim') { if (handed) return { status: 204 }; handed = true; return { status: 200, body: { data: job } }; }
    if (c.path === '/api/v1/environments/env-1') return { status: 200, body: { data: { id: 'env-1', key: 'other-env', base_url: base(), config: {} } } };
    if (c.path === `/api/v1/test-cases/${CASE}`) return { status: 200, body: { data: { id: CASE, key: 'OTHER-1', name: 'Other', execution_method: 'http', test_type: 'api', steps: [{ action: 'request', method: 'GET', url: '{{base}}/hello', expect_status: 200 }] } } };
    if (c.path === `/api/v1/executions/${EXECUTION}/status`) return { status: 200, body: { data: { id: EXECUTION, status: 'running', revision: null } } };
    return { status: 200, body: { data: {} } };
  };
}

test('a worker runs a case of an application it has never heard of, on that application\'s address', async (t) => {
  const target = await listen(t, () => ({ status: 200, body: { ok: true } }));
  const engine = await listen(t, fakeEngine(() => target.url));
  worker(t, engine.url, { TARGET_BASE_URL: 'http://127.0.0.1:9' });
  await until('the run to be closed', () => engine.calls.some((c) => c.path.endsWith('/complete')));
  assert.deepEqual(target.calls.map((c) => c.path), ['/hello']);
  const result = engine.calls.find((c) => c.path.endsWith('/results'))!;
  assert.equal(result.body.status, 'passed', result.body.message);
  assert.equal(result.headers['x-execution-claim'], 'claim-1', 'the worker says which claim it is answering for');
  assert.equal(engine.calls.find((c) => c.path.endsWith('/complete'))!.body.status, 'passed');
});

test('a run whose environment cannot be read is an error, never a run against another address', async (t) => {
  const wrong = await listen(t, () => ({ status: 200, body: {} }));
  const engine = await listen(t, fakeEngine(() => wrong.url, (c) => (c.path === '/api/v1/environments/env-1' ? { status: 503 } : null)));
  worker(t, engine.url, { TARGET_BASE_URL: wrong.url, WORKER_RETRY_BUDGET_MS: '1000' });
  await until('the run to be closed', () => engine.calls.some((c) => c.path.endsWith('/complete')));
  const closed = engine.calls.find((c) => c.path.endsWith('/complete'))!;
  assert.equal(closed.body.status, 'error');
  assert.match(closed.body.metadata.runner_error, /environment/);
  assert.equal(wrong.calls.length, 0, 'nothing was sent to the default address');
});

test('without its Sand Bench sign-in a pinned worker holds back from that environment only', async (t) => {
  const target = await listen(t, () => ({ status: 200, body: { ok: true } }));
  const engine = await listen(t, fakeEngine(() => target.url));
  worker(t, engine.url, { GPW_DEDICATED_LOCAL: '1', HOSTNAME: 'abcabcabcabc' });
  await until('the other application\'s run to be closed', () => engine.calls.some((c) => c.path.endsWith('/complete')));
  const asked = engine.calls.find((c) => c.path === '/api/v1/executions/claim')!;
  assert.deepEqual(asked.body.hold.environments, ['sand-bench-local']);
  assert.match(asked.body.hold.reason, /identity file is missing/);
  assert.equal(engine.calls.find((c) => c.path.endsWith('/results'))!.body.status, 'passed');
});

test('a worker waits for an engine that is still starting, and signs up again with one that forgot it', async (t) => {
  let refusals = 2;
  const engine = await listen(t, (c) => {
    if (c.path === '/api/v1/workers/register' && refusals-- > 0) return { status: 503 };
    if (c.path.endsWith('/heartbeat')) return { status: 404, body: { error: 'Worker not found' } };
    if (c.path.endsWith('/claim')) return { status: 204 };
    return { status: 200, body: { data: {} } };
  });
  const w = worker(t, engine.url, { WORKER_HEARTBEAT_MS: '200' });
  const registered = () => engine.calls.filter((c) => c.path === '/api/v1/workers/register');
  await until('a registration that carries on', () => registered().some((c) => c.body.resume === true));
  assert.equal(registered()[2]!.body.resume, undefined, 'the first accepted one is a fresh start');
  assert.equal(w.child.exitCode, null);
});

test('a long case shows signs of life while it runs', async (t) => {
  const target = await listen(t, async () => { await new Promise((r) => setTimeout(r, 1500)); return { status: 200, body: {} }; });
  const engine = await listen(t, fakeEngine(() => target.url));
  worker(t, engine.url, { WORKER_SIGN_OF_LIFE_MS: '200' });
  await until('the run to be closed', () => engine.calls.some((c) => c.path.endsWith('/complete')));
  const touches = engine.calls.filter((c) => c.method === 'PATCH' && c.path.endsWith('/progress') && c.body.touch === true);
  assert.ok(touches.length >= 3, `${touches.length} signs of life`);
});
