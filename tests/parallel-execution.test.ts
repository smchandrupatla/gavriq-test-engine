import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRateLimiter, limiterKey } from "../apps/worker/src/runners/rate-limit.ts";
import { shardCountFor, parallelSlots } from "../apps/api/src/run-planner.ts";

// KAN-2399: several executions of one run go at once on the Render worker. The request rate to the Render edge must stay
// inside one shared budget however many jobs run, because the edge answers a burst from one address with a 429 challenge.

function fakeClock() {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return {
    now: () => t,
    // Waking moves the clock to the moment this caller was due, after the callers that started together have all been scheduled.
    sleep: async (ms: number) => { sleeps.push(ms); const due = t + ms; await Promise.resolve(); t = Math.max(t, due); },
    sleeps,
  };
}

test("limiterKey puts every onrender.com host on one shared edge bucket and keeps other hosts apart", () => {
  assert.equal(limiterKey("https://sandbench-web.onrender.com/api/x"), "edge:onrender.com");
  assert.equal(limiterKey("https://gavriq-kafka-desk.onrender.com/app/send"), "edge:onrender.com");
  assert.equal(limiterKey("https://example.test/a"), "example.test");
  assert.equal(limiterKey("not a url"), "unknown");
});

test("five callers that start together are released one interval apart", async () => {
  const clock = fakeClock();
  const limiter = createRateLimiter({ minIntervalMs: 1000, now: clock.now, sleep: clock.sleep });
  await Promise.all(Array.from({ length: 5 }, () => limiter.take("https://sandbench-web.onrender.com/a")));
  // The first goes at once; the others are each due one interval after the one before: 1 s, 2 s, 3 s and 4 s from the start.
  assert.deepEqual([...clock.sleeps].sort((x, y) => x - y), [1000, 2000, 3000, 4000]);
});

test("requests to different Render hosts share the one budget; a non-Render host has its own", async () => {
  const clock = fakeClock();
  const limiter = createRateLimiter({ minIntervalMs: 1000, now: clock.now, sleep: clock.sleep });
  await limiter.take("https://sandbench-web.onrender.com/a");
  await limiter.take("https://gavriq-mq-desk.onrender.com/b");
  assert.deepEqual(clock.sleeps, [1000], "the second Render host waits for the first");
  await limiter.take("https://example.test/c");
  assert.deepEqual(clock.sleeps, [1000], "an unrelated host does not wait");
});

test("a zero interval never waits", async () => {
  const clock = fakeClock();
  const limiter = createRateLimiter({ minIntervalMs: 0, now: clock.now, sleep: clock.sleep });
  for (let i = 0; i < 4; i++) await limiter.take("https://sandbench-web.onrender.com/a");
  assert.deepEqual(clock.sleeps, []);
});

test("a large suite is split across the free slots, a small one is not, and slots never exceed the case count", () => {
  assert.equal(parallelSlots(1, 3), 3);
  assert.equal(parallelSlots(0, 3), 1, "no worker online still plans one slot");
  assert.equal(shardCountFor(232, 3, 1), 3, "232 cases over 3 slots");
  assert.equal(shardCountFor(20, 3, 1), 1, "20 cases are under the minimum shard size");
  assert.equal(shardCountFor(232, 1, 1), 1, "one slot means no split");
  assert.equal(shardCountFor(232, 40, 1), 10, "never more parts than 25-case chunks");
  assert.equal(shardCountFor(232, 1, 6), 6, "the SLA plan can still ask for more parts than slots");
});

test("the Render blueprint runs the embedded worker with 3 slots", () => {
  const blueprint = readFileSync("render.yaml", "utf8");
  assert.match(blueprint, /key: WORKER_MAX_CONCURRENCY\s+value: "3"/);
});
