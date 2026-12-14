import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateRun } from "../apps/api/src/run-estimate.ts";

const now = Date.parse("2026-12-14T00:00:00Z");
const cases = (n: number, ms: number | null) => Array.from({ length: n }, (_, i) => ({ key: `C${i}`, medianMs: ms }));

test("10 cases of 60 s on 5 slots finish in about 2 minutes", () => {
  const e = estimateRun({ cases: cases(10, 60_000), slots: 5, now });
  assert.equal(e.finish_at, new Date(now + 120_000).toISOString());
  assert.equal(e.basis, "from past run times");
});

test("a case never run counts as 30 seconds and is flagged", () => {
  const e = estimateRun({ cases: cases(2, null), slots: 1, now });
  assert.equal(e.unknown_cases, 2);
  assert.equal(e.finish_at, new Date(now + 60_000).toISOString());
  assert.match(e.basis, /no history for 2 cases/);
});

test("a window run finishes when its window ends", () => {
  const until = "2026-12-15T00:00:00.000Z";
  const e = estimateRun({ cases: cases(1, 1000), slots: 3, window: { until }, now });
  assert.equal(e.finish_at, until);
  assert.match(e.basis, /^window ends at /);
});

test("a long case holds one slot and is listed on its own", () => {
  const e = estimateRun({ cases: [{ key: "LONG", medianMs: 600_000 }, ...cases(4, 60_000)], slots: 2, now });
  assert.deepEqual(e.long_cases, [{ key: "LONG", ms: 600_000 }]);
  assert.equal(e.finish_at, new Date(now + 600_000).toISOString(), "the long case sets the finish; four 60 s cases fit beside it on one slot (240 s)");
});
