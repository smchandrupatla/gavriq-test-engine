// The console's run history (/api/v1/ui/run-groups) is an expensive read that every open tab polls: sharedRead keeps one answer briefly
// and lets callers that arrive while it is computed share that one computation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sharedRead, type SharedCache } from "../apps/api/src/lib/shared-read.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("callers that ask while the answer is being computed share one computation", async () => {
  const cache: SharedCache = new Map();
  let runs = 0;
  const compute = async () => { runs++; await sleep(20); return runs; };
  const answers = await Promise.all([1, 2, 3, 4].map(() => sharedRead(cache, "k", 1000, compute)));
  assert.deepEqual(answers, [1, 1, 1, 1]);
  assert.equal(runs, 1);
});

test("a fresh answer is reused, a stale one is computed again, and different keys do not share", async () => {
  const cache: SharedCache = new Map();
  let runs = 0;
  const compute = async () => ++runs;
  assert.equal(await sharedRead(cache, "a", 30, compute), 1);
  assert.equal(await sharedRead(cache, "a", 30, compute), 1, "still fresh");
  assert.equal(await sharedRead(cache, "b", 30, compute), 2, "another key");
  await sleep(40);
  assert.equal(await sharedRead(cache, "a", 30, compute), 3, "stale: computed again");
});

test("a failure is not cached: the next caller tries again, and a failed refresh keeps the last good answer for later", async () => {
  const cache: SharedCache = new Map();
  await assert.rejects(sharedRead(cache, "k", 1000, async () => { throw new Error("db down"); }), /db down/);
  assert.equal(cache.has("k"), false);
  assert.equal(await sharedRead(cache, "k", 10, async () => "good"), "good");
  await sleep(20);
  await assert.rejects(sharedRead(cache, "k", 10, async () => { throw new Error("db down"); }), /db down/);
  assert.equal(cache.get("k")?.value, "good", "the last good answer is kept");
});

test("the run history and its filter lists go through the shared read, and the lighter query shape is kept", () => {
  const ui = readFileSync("apps/api/src/routes/ui.ts", "utf8");
  assert.match(ui, /sharedRead\(runGroupsCache, cacheKey, RUN_GROUPS_TTL_MS/);
  assert.match(ui, /sharedRead\(runFacetsCache, appKey, RUN_FACETS_TTL_MS/);
  assert.match(ui, /jsonb_to_record\(e\.metadata\) AS m\(run_group text, application_key text, application_version text\)/, "metadata unpacked once per execution");
  assert.match(ui, /WHERE x\.group_id IN \(SELECT group_id FROM paged\)/, "results summed only for the groups on the page");
  assert.match(ui, /SELECT count\(\*\)::int AS c FROM groups g/, "the total counts groups without summing results");
  assert.match(ui, /WHERE e\.id IN \(SELECT id FROM executions WHERE status IN \$\{ACTIVE\}\s+UNION/, "live feed: active runs and the latest runs as two index lookups");
  const schema = readFileSync("apps/api/src/db/schema.sql", "utf8");
  for (const ix of ["idx_executions_app_created", "idx_executions_worker_active", "idx_executions_started", "idx_executions_finished_started"]) assert.match(schema, new RegExp(`CREATE INDEX IF NOT EXISTS ${ix} `));
  const ex = readFileSync("apps/api/src/routes/executions.ts", "utf8");
  assert.match(ex, /WHERE \$\{byId \? 'id = \$1::uuid' : 'key = \$1'\}/, "the worker status poll uses an index");
});
