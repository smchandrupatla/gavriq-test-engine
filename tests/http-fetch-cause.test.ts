import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';

// KAN-2400: Node reports every network failure as "fetch failed", which hid whether a private Render address failed to
// resolve, refused the connection or timed out. The step's error now names the underlying cause.
process.env.EVIDENCE_DIR = mkdtempSync(path.join(tmpdir(), 'te-fetch-cause-'));
const { runHttp } = await import('../apps/worker/src/runners/http.ts');

/** A port nothing listens on: open one, note it, close it. (Fetch refuses a few well-known ports outright, e.g. 1.) */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((r) => server.close(() => r()));
  return port;
}

const step = (url: string) => ({ action: 'request', method: 'GET', url, expected_status: 200, description: 'probe' });

test('a refused connection names ECONNREFUSED and the address', async () => {
  const port = await closedPort();
  const url = `http://127.0.0.1:${port}`;
  const result = await runHttp({ baseUrl: url, steps: [step(`${url}/health`)] } as never);
  assert.equal(result.status, 'failed');
  assert.match(result.message, /ECONNREFUSED/);
  assert.match(result.message, new RegExp(`127\\.0\\.0\\.1:${port}`));
});

test('a name that does not resolve names ENOTFOUND and the host', async () => {
  const result = await runHttp({ baseUrl: 'http://no-such-host.invalid:10000', steps: [step('http://no-such-host.invalid:10000/health')] } as never);
  assert.equal(result.status, 'failed');
  assert.match(result.message, /ENOTFOUND|EAI_AGAIN/);
  assert.match(result.message, /no-such-host\.invalid/);
});
