import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { apiJson, correlationId, dbviewerJson, pollUntil } from "../lib/client.ts";

type DbRows<T> = { total: number; columns: string[]; data: T[] };

// Independently confirms — through the read-only db viewer, not the application's own
// API — that a run the application reports as "completed" actually persisted a row.
// This is the cross-check that catches an app that reports success while silently
// failing to write its own audit trail.
test("a completed run is independently visible through the db viewer", async () => {
  const seed = correlationId("sit-dbviewer");
  const run = await apiJson<{ runId: string; status: string }>("/api/v1/runs", {
    method: "POST",
    body: JSON.stringify({ messageTypeCode: ENV.messageTypeCode, count: 1, channel: "file", seed }),
  });
  assert.equal(run.status, 202);
  assert.equal(run.body.status, "completed");

  // The viewer caps a page at 100 rows and has no fixed order, so read every page: a single page misses the newest
  // run once more than 100 runs exist.
  const readAllRuns = async () => {
    let data: Array<{ id: string; status: string }> = [];
    for (let page = 1; page <= 50; page += 1) {
      const res = await dbviewerJson<DbRows<{ id: string; status: string }>>(`/api/rows?table=test_runs&page_size=100&page=${page}`);
      data = data.concat(res.body.data || []);
      if (!res.body.data?.length || data.length >= res.body.total) break;
    }
    return { body: { data } };
  };
  const rows = await pollUntil(
    readAllRuns,
    (result) => result.body.data.some((row) => row.id === run.body.runId),
    { timeoutMs: 6000 }
  );
  const persisted = rows.body.data.find((row) => row.id === run.body.runId);
  assert.ok(persisted, `run ${run.body.runId} was reported completed but never appears in test_runs`);
  assert.equal(persisted?.status, "completed");
});

test("audit events for the SIT session are independently visible through the db viewer", async () => {
  let actions: string[] = [];
  for (let page = 1; page <= 50; page += 1) {
    const res = await dbviewerJson<DbRows<{ action: string }>>(`/api/rows?table=audit_events&page_size=100&page=${page}`);
    assert.equal(res.status, 200);
    actions = actions.concat(res.body.data.map((row) => row.action));
    if (!res.body.data.length || actions.length >= res.body.total) break;
  }
  assert.ok(
    actions.includes("session.login"),
    "no session.login audit row found — the application's own audit trail is not being written"
  );
});
