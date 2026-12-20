// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// A case's set-up sign-in waits out the application's own throttle, as any client would. Every worker reaches Sand Bench
// from one address, so a case that deliberately floods the sign-in would otherwise fail its neighbours.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.EVIDENCE_DIR = mkdtempSync(path.join(tmpdir(), 'te-signin-throttle-'));
process.env.WORKER_HTTP_MIN_INTERVAL_MS = '0';
const { runHttp } = await import('../apps/worker/src/runners/http.ts');

let server: Server;
let base = '';
const calls: Record<string, number> = {};
const throttled = { error: { code: 'rate_limited', message: 'Too many failed sign-in attempts. Try again later.' } };

before(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? '';
    calls[url] = (calls[url] ?? 0) + 1;
    // Throttled once, then fine. "?always" never lets up.
    const limited = url.includes('?always') || calls[url] === 1;
    res.writeHead(limited ? 429 : 200, { 'content-type': 'application/json', ...(limited ? { 'retry-after': '1' } : {}) });
    res.end(JSON.stringify(limited ? throttled : { token: 't' }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => { server.close(); });

const run = (method: string, url: string, expected: number | number[] = 200) =>
  runHttp({ baseUrl: base, steps: [{ action: 'request', method, url: `${base}${url}`, expected_status: expected, description: 'probe' }] } as never);

test('a throttled sign-in waits the time the application asks for and signs in', async () => {
  const result = await run('POST', '/api/v1/session/login?once');
  assert.equal(result.status, 'passed', result.message);
  assert.equal(calls['/api/v1/session/login?once'], 2);
});

test('a case that expects the throttle sees it at once', async () => {
  const result = await run('POST', '/api/v1/session/login?expected', [401, 429]);
  assert.equal(result.status, 'passed', result.message);
  assert.equal(calls['/api/v1/session/login?expected'], 1);
});

test('throttling on any other request is still reported', async () => {
  const result = await run('GET', '/api/v1/items');
  assert.equal(result.status, 'failed');
  assert.equal(calls['/api/v1/items'], 1);
});

test('a sign-in that stays throttled is reported after two waits', async () => {
  const result = await run('POST', '/api/v1/session/login?always');
  assert.equal(result.status, 'failed');
  assert.equal(calls['/api/v1/session/login?always'], 3);
});
