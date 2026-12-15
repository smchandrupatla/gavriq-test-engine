import { test } from "node:test";
import assert from "node:assert/strict";
import { runEndurance, type EnduranceDeps } from "../apps/worker/src/endurance.ts";

// A fake clock: runPass advances it by `passMs`, sleep by the requested time.
function harness(opts: { passMs?: number; results?: (pass: number) => { status: "passed" | "failed" | "skipped"; message?: string }[]; cancelAtPass?: number } = {}) {
  let t = 0, pass = 0;
  const sleeps: number[] = [];
  const saved: number[] = [];
  const deps: EnduranceDeps = {
    now: () => t,
    sleep: async (ms) => { sleeps.push(ms); t += ms; },
    runPass: async () => {
      pass++;
      t += opts.passMs ?? 1000;
      return (opts.results?.(pass) ?? [{ status: "passed" }]).map((r, i) => ({ caseKey: `C${i}`, status: r.status, ms: opts.passMs ?? 1000, message: r.message ?? "" }));
    },
    saveProgress: async (p) => { saved.push(p.passes); },
    cancelled: () => opts.cancelAtPass !== undefined && pass >= opts.cancelAtPass,
  };
  return { deps, sleeps, saved, passes: () => pass };
}
const cfg = { until: 10_000, stop_after_failures: 50, pause_seconds: 0 };

test("loops until the window ends and says so", async () => {
  const h = harness();
  const out = await runEndurance(cfg, null, h.deps);
  assert.equal(out.stopReason, "window ended");
  assert.equal(out.passes, 10);
  assert.equal(out.failures, 0);
});

test("a pass in flight when the window ends is finished and counted", async () => {
  const h = harness({ passMs: 4000 });
  const out = await runEndurance({ ...cfg, until: 9000 }, null, h.deps);
  assert.equal(out.passes, 3, "passes start at 0, 4000 and 8000; the last one ends at 12000, after the window");
  assert.equal(out.stopReason, "window ended");
});

test("failures are recorded and the loop carries on until the limit", async () => {
  const h = harness({ results: () => [{ status: "failed", message: "boom" }] });
  const out = await runEndurance({ ...cfg, stop_after_failures: 3 }, null, h.deps);
  assert.equal(out.stopReason, "stopped after 3 failures");
  assert.equal(out.failures, 3);
  assert.equal(out.passes, 3);
  assert.deepEqual(out.firstFailures, { C0: "boom" });
});

test("failures below the limit do not stop the run", async () => {
  const h = harness({ results: (p) => [{ status: p % 2 ? "failed" : "passed", message: "odd" }] });
  const out = await runEndurance({ ...cfg, stop_after_failures: 50 }, null, h.deps);
  assert.equal(out.stopReason, "window ended");
  assert.equal(out.failures, 5);
});

test("a restart resumes from the saved counters and the limit spans the restart", async () => {
  const h = harness({ results: () => [{ status: "failed", message: "x" }] });
  const resume = { passes: 10, failures: 2, durations: {}, firstFailures: {} };
  const out = await runEndurance({ ...cfg, stop_after_failures: 4 }, resume, h.deps);
  assert.equal(out.failures, 4);
  assert.equal(out.passes, 12);
  assert.equal(out.stopReason, "stopped after 4 failures");
});

test("max_passes ends the run with its own reason", async () => {
  const out = await runEndurance({ ...cfg, max_passes: 4 }, null, harness().deps);
  assert.equal(out.stopReason, "pass limit reached");
  assert.equal(out.passes, 4);
});

test("pause_seconds sleeps between passes", async () => {
  const h = harness();
  await runEndurance({ ...cfg, until: 20_000, pause_seconds: 5, max_passes: 3 }, null, h.deps);
  assert.deepEqual(h.sleeps, [5000, 5000], "between passes, not after the last");
});

test("a cancel stops the loop", async () => {
  const out = await runEndurance(cfg, null, harness({ cancelAtPass: 2 }).deps);
  assert.equal(out.stopReason, "cancelled");
  assert.equal(out.passes, 2);
});

test("progress is saved after the loop and keeps per-case durations", async () => {
  const h = harness();
  const out = await runEndurance({ ...cfg, max_passes: 2 }, null, h.deps);
  assert.ok(h.saved.length >= 1);
  assert.deepEqual(out.durations, { C0: [1000, 1000] });
});

test("the worker hands an execution with metadata.endurance to the loop, before the normal case loop, and saves progress", async () => {
  const { readFileSync } = await import("node:fs");
  const w = readFileSync("apps/worker/src/worker.ts", "utf8");
  assert.ok(w.indexOf("execution?.metadata?.endurance") < w.indexOf("run: for (const caseId of caseIds)"));
  assert.match(w, /\/progress`, \{ method: 'PATCH'/);
  assert.match(w, /if \(!endurance && consecutiveFailures >= failureLimit\)/, "the consecutive-failure breaker does not apply to endurance");
});
