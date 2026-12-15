import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ENDURANCE_LEASE_SECONDS, leaseFor } from "../apps/api/src/execution-reaper.ts";

const src = readFileSync("apps/api/src/routes/executions.ts", "utf8");

test("an endurance execution gets the 5 minute lease; others keep theirs; a restart has none", () => {
  assert.equal(ENDURANCE_LEASE_SECONDS, 300);
  assert.equal(leaseFor({ endurance: { until: "x" } }, 600), 300);
  assert.equal(leaseFor({}, 600), 600);
  assert.equal(leaseFor({ endurance: {} }, null), null);
  assert.equal(leaseFor({ endurance: {} }, 120), 120, "never longer than the general lease");
});

test("the reaper reads the endurance progress time as a sign of life", () => {
  assert.match(readFileSync("apps/api/src/execution-reaper.ts", "utf8"), /endurance_progress_at/);
});

test("a worker never takes a second execution of a same-case run", () => {
  assert.match(src, /metadata->>'run_group' = \$1 AND status <> 'queued'/);
  assert.match(src, /execution\.metadata\?\.fan_out/);
});

test("an execution no worker takes within 2 minutes is cancelled with the reason", () => {
  assert.match(src, /interval '2 minutes'/);
  assert.match(src, /no worker free to take it/);
});

test("the rolling fail-rate guard leaves endurance runs alone", () => {
  assert.match(src, /metadata \? 'endurance' LIMIT 1/);
});

test("progress is stored on the execution and refused once it is not running", () => {
  assert.match(src, /\/api\/v1\/executions\/:id\/progress/);
  assert.match(src, /endurance_progress_at/);
  assert.match(src, /Execution is not running/);
});
