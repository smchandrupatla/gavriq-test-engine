import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { runPerformance } from '../apps/worker/src/runners/performance.ts';

// A load run that is stopped before it is complete has not shown the application holds up: it must not pass.
test('a soak stopped partway, or before its first request, is failed with a plain reason', async (t) => {
  const server = createServer((_req, res) => res.end('{}'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const soak = { baseUrl, path: '/health', concurrency: 1, requestsPerSecond: 10, durationSeconds: 60, sla: { p95_ms: 2000, error_rate_pct: 5 } };

  const cut = await runPerformance({ ...soak, signal: AbortSignal.timeout(500) });
  assert.equal(cut.status, 'failed');
  assert.ok(cut.metrics.total_requests > 0, 'some requests went out before the stop');
  assert.match(cut.message, /was stopped after \d+ seconds, before it was complete/);

  const never = await runPerformance({ ...soak, signal: AbortSignal.abort() });
  assert.equal(never.status, 'failed');
  assert.equal(never.metrics.total_requests, 0);
  assert.match(never.message, /stopped before it sent a single request/);
});
