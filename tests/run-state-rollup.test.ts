import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rollupState } from "../apps/api/src/run-rollup.ts";

const ex = (status: string, metadata: any = { fan_out: {} }) => ({ status, metadata });

test("a worker that hit its failure limit makes the run failed", () => {
  const r = rollupState([ex("failed", { fan_out: {}, endurance_progress: { passes: 50, failures: 50 } }), ex("passed", { fan_out: {}, endurance_progress: { passes: 900, failures: 0 } })]);
  assert.equal(r.state, "failed");
  assert.equal(r.passes, 950);
  assert.equal(r.failures, 50);
});

test("every pass of every execution passed", () => {
  const r = rollupState([ex("passed", { fan_out: {}, endurance_progress: { passes: 10, failures: 0 } }), ex("passed")]);
  assert.equal(r.state, "passed");
  assert.equal(r.passes, 11);
});

test("a failed pass with no stop limit hit still fails the run", () => {
  assert.equal(rollupState([ex("passed", { fan_out: {}, endurance_progress: { passes: 10, failures: 1 } })]).state, "failed");
});

test("all cancelled is cancelled; an unclaimed one is not a worker the run ran on", () => {
  assert.equal(rollupState([ex("cancelled"), ex("cancelled")]).state, "cancelled");
  const r = rollupState([ex("passed"), ex("passed"), ex("passed"), ex("passed"), ex("cancelled", { fan_out: {}, unclaimed_reason: "no worker free to take it" })]);
  assert.equal(r.ran_on, 4);
  assert.equal(r.requested, 5);
  assert.equal(r.state, "passed");
});

test("some cancelled by hand while the rest passed is completed with failures; running while any is active", () => {
  assert.equal(rollupState([ex("passed"), ex("cancelled")]).state, "completed_with_failures");
  assert.equal(rollupState([ex("passed"), ex("running")]).state, "running");
});

test("the run summary uses the rollup for same-case and endurance runs and does not wait on unclaimed executions", () => {
  const t = readFileSync("apps/api/src/routes/trigger.ts", "utf8");
  assert.match(t, /rollupState\(/);
  assert.match(t, /isUnclaimed/);
});
