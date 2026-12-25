import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LANES_EXHAUSTED_SQL, createRefusalCounter } from "../apps/api/src/allocation.ts";
import { PUBLIC_READ_SQL } from "../apps/api/src/allocation.ts";

test("only server-verified single anonymous GETs can proceed without an identity", () => {
  assert.match(PUBLIC_READ_SQL, /cardinality\(q.test_case_ids\) = 1/);
  assert.match(PUBLIC_READ_SQL, /'GET'/);
  assert.match(PUBLIC_READ_SQL, /'headers', 'body'/);
  assert.match(PUBLIC_READ_SQL, /cleanup_steps/);
  assert.doesNotMatch(PUBLIC_READ_SQL, /metadata/);
  const src = readFileSync("apps/api/src/routes/executions.ts", "utf8");
  assert.match(src, /execution.public_read === true/);
});

test("a worker locks one available execution instead of the whole shortlist", () => {
  const src = readFileSync("apps/api/src/routes/executions.ts", "utf8");
  assert.match(src, /LIMIT 1 FOR UPDATE OF q SKIP LOCKED/);
  assert.doesNotMatch(src, /FOR UPDATE OF q SKIP LOCKED\s+LIMIT 60/);
});

test("refusals are counted by cause and forgotten after 60 seconds", () => {
  const c = createRefusalCounter();
  c.record("lane", 1_000); c.record("lane", 2_000); c.record("serial_group", 3_000);
  assert.deepEqual(c.snapshot(4_000), { lane: 2, serial_group: 1, tenant_wide: 0, capability: 0, run_worker_cap: 0, capacity: 0 });
  assert.deepEqual(c.snapshot(62_500), { lane: 0, serial_group: 1, tenant_wide: 0, capability: 0, run_worker_cap: 0, capacity: 0 });
});

test("the claim leaves executions whose environment has no free sign-in out of the first candidates", () => {
  const src = readFileSync("apps/api/src/routes/executions.ts", "utf8");
  assert.match(src, /NOT \$\{LANES_EXHAUSTED_SQL\}/);
  assert.match(LANES_EXHAUSTED_SQL, /pool_user_\[0-9\]\+/);
  assert.match(LANES_EXHAUSTED_SQL, /identity_lane/);
  for (const reason of ["lane", "serial_group", "run_worker_cap"]) assert.match(src, new RegExp(`refusals\\.record\\('${reason}'\\)`));
});
