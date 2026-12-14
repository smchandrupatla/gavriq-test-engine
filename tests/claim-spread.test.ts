import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldStandAside } from "../apps/api/src/claim-spread.ts";
import { dealCases, shardCountFor } from "../apps/api/src/run-planner.ts";

// Every worker should be busy when a run starts: work goes to an idle worker before a busy one takes a second part.

test("a worker that is already busy stands aside while another worker is idle", () => {
  assert.equal(shouldStandAside({ ownRunning: 1, idleOthers: 3, sinceLastClaimMs: 500 }), true);
});

test("an idle worker never stands aside", () => {
  assert.equal(shouldStandAside({ ownRunning: 0, idleOthers: 5, sinceLastClaimMs: 0 }), false);
});

test("a busy worker takes more work when nobody else is idle", () => {
  assert.equal(shouldStandAside({ ownRunning: 2, idleOthers: 0, sinceLastClaimMs: 0 }), false);
});

test("a part that has waited too long is taken by anyone, so a polite worker never starves the queue", () => {
  assert.equal(shouldStandAside({ ownRunning: 1, idleOthers: 4, sinceLastClaimMs: 9_000 }), false);
  assert.equal(shouldStandAside({ ownRunning: 1, idleOthers: 4, sinceLastClaimMs: 7_999 }), true);
});

test("cases are dealt like cards, so every part gets the same mix of quick and slow cases", () => {
  // Ordered fastest first: slices would give part 1 only quick cases and part 4 only slow ones.
  const cases = ["h1", "h2", "h3", "h4", "b1", "b2", "b3", "b4"];
  const parts = dealCases(cases, 4);
  assert.deepEqual(parts, [["h1", "b1"], ["h2", "b2"], ["h3", "b3"], ["h4", "b4"]]);
});

test("dealing loses no case and repeats none, and sizes differ by at most one", () => {
  const cases = Array.from({ length: 233 }, (_, i) => `c${i}`);
  const parts = dealCases(cases, 20);
  assert.equal(parts.length, 20);
  assert.deepEqual(parts.flat().sort(), [...cases].sort());
  const sizes = parts.map((p) => p.length);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1);
});

test("a 20-worker pool gets at least 20 parts of a large suite, so none is left without work", () => {
  assert.ok(shardCountFor(2000, 20 * 2, 20) >= 20);
});
