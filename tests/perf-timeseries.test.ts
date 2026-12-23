/**
 * Performance runs must produce a time series the console can graph.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { bucketize, runPerformance, type Sample } from '../apps/worker/src/runners/performance.ts';

describe('bucketize', () => {
  it('groups samples per second and fills empty seconds with zeros', () => {
    const samples: Sample[] = [
      { t_ms: 10, latency_ms: 20, ok: true, status: 200 },
      { t_ms: 400, latency_ms: 40, ok: false, status: 500 },
      { t_ms: 2100, latency_ms: 30, ok: true, status: 200 },
    ];
    const series = bucketize(samples);
    assert.equal(series.length, 3);
    assert.deepEqual(series.map((b) => b.requests), [2, 0, 1]);
    assert.deepEqual(series.map((b) => b.errors), [1, 0, 0]);
    assert.equal(series[0]!.latency_max_ms, 40);
    assert.equal(series[0]!.latency_avg_ms, 30);
    assert.equal(series[2]!.t_s, 2);
  });

  it('returns nothing for no samples', () => {
    assert.deepEqual(bucketize([]), []);
  });
});

describe('runPerformance', () => {
  it('records every request and a time series', async () => {
    let hits = 0;
    const server = createServer((_req, res) => {
      hits++;
      res.statusCode = hits % 5 === 0 ? 503 : 200;
      res.end('ok');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    try {
      const r = await runPerformance({ baseUrl: `http://127.0.0.1:${port}`, path: '/x', requests: 25, concurrency: 5, sla: { error_rate_pct: 50 } });
      assert.equal(r.samples.length, 25);
      assert.equal(r.metrics.total_requests, 25);
      assert.equal(r.metrics.failed, 5);
      assert.ok(r.timeseries.length >= 1);
      assert.equal(r.timeseries.reduce((n, b) => n + b.requests, 0), 25);
      assert.equal(r.status, 'passed');
    } finally {
      server.close();
    }
  });

  it('runs for a duration in endurance mode', async () => {
    const server = createServer((_req, res) => { setTimeout(() => res.end('ok'), 5); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    try {
      const started = Date.now();
      const r = await runPerformance({ baseUrl: `http://127.0.0.1:${port}`, durationSeconds: 1, concurrency: 2 });
      assert.ok(Date.now() - started >= 1000);
      // Bounded by time, not by the default request count of 20.
      assert.ok(r.samples.length >= 2, `expected repeated requests, got ${r.samples.length}`);
      assert.ok(r.timeseries.length >= 1);
      assert.equal(r.metrics.total_requests, r.samples.length);
    } finally {
      server.close();
    }
  });
});

describe('runPerformance pacing (requestsPerSecond)', () => {
  async function serve(delayMs = 0) {
    const starts: number[] = [];
    const server = createServer((_req, res) => { starts.push(Date.now()); setTimeout(() => res.end('ok'), delayMs); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    return { server, starts, base: `http://127.0.0.1:${port}` };
  }

  it('holds a timed soak to the rate across all senders, and the waits are not in the timings', async () => {
    const { server, starts, base } = await serve(5);
    try {
      // 1.2 s at 10 per second, 3 senders: about 12 requests (unpaced this would be hundreds).
      const r = await runPerformance({ baseUrl: base, durationSeconds: 1.2, concurrency: 3, requestsPerSecond: 10 });
      assert.ok(r.metrics.total_requests >= 10 && r.metrics.total_requests <= 13, `expected about 12, got ${r.metrics.total_requests}`);
      assert.equal(starts.length, r.metrics.total_requests);
      // Average spacing (a single late timer may shorten one gap, never the average).
      const avgGap = (starts[starts.length - 1]! - starts[0]!) / (starts.length - 1);
      assert.ok(avgGap >= 85, `requests must be about 100 ms apart, average gap ${avgGap} ms`);
      // Latency is request time only (~5 ms answers), not the ~100 ms spacing.
      assert.ok(r.metrics.latency_p95_ms < 200, `p95 ${r.metrics.latency_p95_ms} ms includes the waits`);
      assert.match(r.remarks![0]!, /spaced out to at most 10 per second/);
    } finally {
      server.close();
    }
  });

  it('spaces a fixed-count run and still sends exactly the count', async () => {
    const { server, starts, base } = await serve();
    try {
      const t = Date.now();
      const r = await runPerformance({ baseUrl: base, requests: 5, concurrency: 2, requestsPerSecond: 20 });
      assert.equal(r.metrics.total_requests, 5);
      assert.equal(starts.length, 5);
      assert.ok(Date.now() - t >= 190, 'five requests at 20 per second take at least 200 ms');
    } finally {
      server.close();
    }
  });

  it('stops waiting when the run is cancelled', async () => {
    const { server, base } = await serve();
    try {
      const ac = new AbortController();
      setTimeout(() => ac.abort(), 150);
      const t = Date.now();
      const r = await runPerformance({ baseUrl: base, durationSeconds: 30, concurrency: 1, requestsPerSecond: 1, signal: ac.signal });
      assert.ok(Date.now() - t < 1000, 'a cancel ends the pause at once');
      assert.equal(r.metrics.total_requests, 1);
    } finally {
      server.close();
    }
  });

  it('without the option, behaves as before (no pause)', async () => {
    const { server, base } = await serve();
    try {
      const t = Date.now();
      const r = await runPerformance({ baseUrl: base, requests: 20, concurrency: 1 });
      assert.equal(r.metrics.total_requests, 20);
      assert.ok(Date.now() - t < 1000);
      assert.doesNotMatch(r.remarks![0]!, /spaced out/);
    } finally {
      server.close();
    }
  });
});
