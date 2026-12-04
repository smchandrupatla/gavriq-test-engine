import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// KAN-2401: Render's edge answers the worker with a 429 "Just a moment..." challenge page that no case can get past. That is
// the environment speaking, not the product: the case ends inconclusive (status "error", classification "infrastructure_failure"),
// never as a product failure. A 429 from the app itself still fails.
process.env.EVIDENCE_DIR = mkdtempSync(path.join(tmpdir(), 'te-edge-challenge-'));
process.env.WORKER_HTTP_CHALLENGE_RETRIES = '0';
process.env.WORKER_HTTP_MIN_INTERVAL_MS = '0';
const { runHttp } = await import('../apps/worker/src/runners/http.ts');

let server: Server;
let base = '';
before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/challenge') { res.writeHead(429, { 'content-type': 'text/html' }); res.end('<!DOCTYPE html><html><head><title>Just a moment...</title></head><body>challenge-platform</body></html>'); return; }
    if (req.url === '/app-limit') { res.writeHead(429, { 'content-type': 'application/json' }); res.end('{"error":"rate limited by the app"}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => { server.close(); });

const run = (p: string) => runHttp({ baseUrl: base, steps: [{ action: 'request', method: 'GET', url: `${base}${p}`, expected_status: 200, description: 'probe' }] } as never);

test('an edge challenge ends the case inconclusive, naming the edge', async () => {
  const result = await run('/challenge');
  assert.equal(result.status, 'error');
  assert.equal(result.classification, 'infrastructure_failure');
  assert.match(result.message, /edge challenge/i);
});

test('a 429 from the app itself is still a failure', async () => {
  const result = await run('/app-limit');
  assert.equal(result.status, 'failed');
  assert.equal(result.classification, 'assertion_failure');
});

test('a normal answer still passes', async () => {
  const result = await run('/ok');
  assert.equal(result.status, 'passed');
});
