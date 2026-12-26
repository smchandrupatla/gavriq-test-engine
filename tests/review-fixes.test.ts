import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rollupState } from "../apps/api/src/run-rollup.ts";
import { validateRunMode } from "../apps/api/src/run-modes.ts";
import { runEndurance } from "../apps/worker/src/endurance.ts";

const exec = readFileSync("apps/api/src/routes/executions.ts", "utf8");
const trig = readFileSync("apps/api/src/routes/trigger.ts", "utf8");
const worker = readFileSync("apps/worker/src/worker.ts", "utf8");

test("C1: a same-case run is not held to the planner's worker cap", () => {
  assert.match(exec, /runGroup && !execution\.metadata\?\.fan_out(?: && !softRunCap)? && Number\.isFinite\(workerCap\)/); // the governor makes a run's own limit soft (capacity.ts)
});

test("C2: the 2-minute unclaimed sweep never cancels an execution the reaper requeued", () => {
  assert.match(exec, /created_at < now\(\) - interval '2 minutes'\s+AND metadata->>'last_reclaimed_at' IS NULL/);
});

test("C3: the worker keeps the execution alive every 30 seconds during a long pass", () => {
  assert.match(worker, /setInterval\([\s\S]{0,200}touch: true[\s\S]{0,260}SIGN_OF_LIFE_MS\)/);
  assert.match(exec, /b\.touch === true/);
});

test("I1: executions that were blocked or skipped never roll up as passed", () => {
  assert.equal(rollupState([{ status: "blocked", metadata: { fan_out: {} } }]).state, "failed");
  assert.equal(rollupState([{ status: "skipped", metadata: { fan_out: {} } }, { status: "passed", metadata: { fan_out: {} } }]).state, "failed");
});

test("I2: the closing totals result carries one pass's time, not the sum of the window", () => {
  assert.match(worker, /duration_ms: med,/);
  assert.match(worker, /total_ms: d\.reduce/);
});

test("I3: every worker runs every case, so a same-case estimate does not divide by the workers", () => {
  assert.match(trig, /slots: fanOut \? 1 :/);
});

test("I4: the 15-identity reserve holds across runs, counting fan-out executions already queued or running", () => {
  const ctx = { onlineWorkers: 20, freeLanes: 20, laneCap: 15, caseCount: 1, heldByModes: 10 };
  assert.equal((validateRunMode({ kind: "fan_out" }, ctx) as any).workers, 5);
  const r = validateRunMode({ kind: "fan_out", workers: 6 }, ctx);
  assert.equal(r.ok, false);
  assert.match((r as any).message, /10 already held by other same-case or endurance runs/);
  assert.match(trig, /heldByModes/);
});

test("minor: a pass that ran nothing ends the loop instead of spinning", async () => {
  const out = await runEndurance(
    { until: 1e9, stop_after_failures: 5, pause_seconds: 0 }, null,
    { now: () => 0, sleep: async () => {}, runPass: async () => [], saveProgress: async () => {}, cancelled: () => false },
  );
  assert.equal(out.stopReason, "no runnable cases");
  assert.equal(out.passes, 0);
});

test("minor: a resumed endurance execution says so in its remarks", () => {
  assert.match(worker, /Resumed after a restart at pass/);
});
