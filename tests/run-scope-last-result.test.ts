import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lastResultBucket } from "../apps/api/src/routes/trigger.ts";

// A run can be narrowed to the cases that passed, failed, never ran or were skipped the last time on the environment.

test("a stored result status falls into the bucket the run option names", () => {
  assert.equal(lastResultBucket("passed"), "passed");
  for (const s of ["failed", "error", "timed_out"]) assert.equal(lastResultBucket(s), "failed", s);
  assert.equal(lastResultBucket("skipped"), "skipped");
  assert.equal(lastResultBucket("inconclusive"), "skipped");
  assert.equal(lastResultBucket(null), "never_run");
  assert.equal(lastResultBucket(undefined), "never_run");
});

test("the console offers the choice on the run and schedule form and sends it as last_result", () => {
  const app = readFileSync("apps/api/public/catalog/app.js", "utf8");
  assert.match(app, /Failed last time/);
  assert.match(app, /Never run/);
  assert.match(app, /last_result:\[f\.lastResult\]/);
  // Reports keep their own scope: the picker adds the row for runs and schedules only.
  assert.match(app, /if\(prefix!=='sched'\)return main;/);
});
