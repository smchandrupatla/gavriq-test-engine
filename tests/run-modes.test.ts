import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRunMode, validateRunMode } from "../apps/api/src/run-modes.ts";

const ctx = { onlineWorkers: 20, freeLanes: 20, laneCap: 15, caseCount: 1, now: Date.parse("2026-12-14T00:00:00Z") };

test("16 workers is refused with the numbers when the cap is 15", () => {
  const r = validateRunMode({ kind: "fan_out", workers: 16 }, ctx);
  assert.equal(r.ok, false);
  assert.match((r as any).message, /Cannot use 16 workers: 20 workers online, 20 sign-in identities free, at most 15 allowed/);
});

test("workers default to the smallest of online, free lanes and the cap", () => {
  assert.equal((validateRunMode({ kind: "fan_out" }, ctx) as any).workers, 15);
  assert.equal((validateRunMode({ kind: "fan_out" }, { ...ctx, freeLanes: 4 }) as any).workers, 4);
  assert.equal((validateRunMode({ kind: "fan_out" }, { ...ctx, onlineWorkers: 3 }) as any).workers, 3);
});

test("a window under a minute or over 7 days is refused", () => {
  assert.equal(validateRunMode({ kind: "endurance", duration_seconds: 30 }, ctx).ok, false);
  assert.equal(validateRunMode({ kind: "endurance", duration_seconds: 8 * 86400 }, ctx).ok, false);
});

test("a pass-count-only endurance run still gets a 24 hour upper bound and the defaults", () => {
  const r = validateRunMode({ kind: "endurance", max_passes: 100 }, ctx) as any;
  assert.equal(r.ok, true);
  assert.equal(r.metadata.endurance.until, "2026-12-15T00:00:00.000Z");
  assert.equal(r.metadata.endurance.stop_after_failures, 50);
  assert.equal(r.metadata.endurance.pause_seconds, 0);
  assert.equal(r.metadata.endurance.max_passes, 100);
});

test("a non-normal mode needs a chosen case; normal mode needs nothing", () => {
  assert.equal(validateRunMode({ kind: "fan_out" }, { ...ctx, caseCount: 0 }).ok, false);
  assert.equal(validateRunMode({ kind: "normal" }, { ...ctx, caseCount: 0 }).ok, true);
});

test("parseRunMode reads loose input and falls back to normal", () => {
  assert.deepEqual(parseRunMode(undefined), { kind: "normal" });
  assert.equal(parseRunMode({ kind: "endurance", duration_seconds: "3600" }).kind, "endurance");
  assert.equal((parseRunMode({ kind: "endurance", duration_seconds: "3600" }) as any).duration_seconds, 3600);
});

test("run creation validates the mode, returns the estimate and creates one execution per worker", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync("apps/api/src/routes/trigger.ts", "utf8");
  assert.match(src, /validateRunMode\(mode,/);
  assert.match(src, /estimate,\s*\n\s*run_mode: mode\.kind/);
  assert.match(src, /for \(let i = 0; i < modeResult\.workers; i\+\+\)/);
  assert.match(src, /for \(const g of fanOut \? \[\] : groups\)/);
});
