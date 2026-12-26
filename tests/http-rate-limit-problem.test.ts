// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// A target that answers a burst with a standard rate-limit problem (RFC 9457, type .../rate-limited, a short Retry-After)
// is asking every client to slow down for a second, not refusing the request. SFS does this per bank and per person, and
// the engine's workers share those budgets, so a step waits as the answer asks and tries again, at most twice. A step
// that expects the 429 sees it at once; any other 429 (Sand Bench's JSON body, a long or missing Retry-After) is left as
// it answered.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.EVIDENCE_DIR = mkdtempSync(path.join(tmpdir(), 'te-rate-limit-problem-'));
process.env.WORKER_HTTP_MIN_INTERVAL_MS = '0';
const { runHttp } = await import('../apps/worker/src/runners/http.ts');

let server: Server;
let base = '';
const calls: Record<string, number> = {};
const problem = { type: 'https://problems.gavriq-sfs.example/rate-limited', title: 'Too many requests', status: 429, detail: 'Rate limit exceeded.' };

before(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? '';
    calls[url] = (calls[url] ?? 0) + 1;
    const limited = url.includes('always') || calls[url] === 1;
    if (!limited) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); return; }
    const retryAfter = url.includes('long') ? '120' : url.includes('none') ? '' : '1';
    res.writeHead(429, { 'content-type': 'application/problem+json', ...(retryAfter ? { 'retry-after': retryAfter } : {}) });
    res.end(JSON.stringify(problem));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => { server.close(); });

const run = (method: string, url: string, expected: number | number[] = 200) =>
  runHttp({ baseUrl: base, steps: [{ action: 'request', method, url: `${base}${url}`, expected_status: expected, description: 'probe' }] } as never);

test('a rate-limit problem with a short Retry-After is waited out on any request', async () => {
  const get = await run('GET', '/v1/intake/channels?once');
  assert.equal(get.status, 'passed', get.message);
  assert.equal(calls['/v1/intake/channels?once'], 2);
  const post = await run('POST', '/v1/intake/messages?once');
  assert.equal(post.status, 'passed', post.message);
  assert.equal(calls['/v1/intake/messages?once'], 2);
});

test('a step that expects the 429 sees it at once', async () => {
  const result = await run('GET', '/v1/audit/events?expected', 429);
  assert.equal(result.status, 'passed', result.message);
  assert.equal(calls['/v1/audit/events?expected'], 1);
});

test('a limit that does not let up is reported after two waits', async () => {
  const result = await run('GET', '/v1/cases?always');
  assert.equal(result.status, 'failed');
  assert.equal(calls['/v1/cases?always'], 3);
});

test('a long or missing Retry-After is reported at once', async () => {
  const long = await run('GET', '/v1/tenants?always-long');
  assert.equal(long.status, 'failed');
  assert.equal(calls['/v1/tenants?always-long'], 1);
  const none = await run('GET', '/v1/tenants?always-none');
  assert.equal(none.status, 'failed');
  assert.equal(calls['/v1/tenants?always-none'], 1);
});
