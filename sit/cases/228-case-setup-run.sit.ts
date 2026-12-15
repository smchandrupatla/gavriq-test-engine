import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { consumerStatus, newCase, newDataset, publishedStub, runCase, runCleanups, setupUsedOf } from "../lib/caseSetupFixtures.ts";

// KAN-2619 (Task 2 of the test case setup framework): running a case uses its setup, through the real API.
//  - With no connection chosen for the run, the case is delivered through the setup's external system; the
//    run record (GET /api/v1/runs/:id -> setup_used) says which target was used and that it came from the case.
//  - A connection chosen at run time overrides it for that one run, and the record says "override".
//  - A responder stub named in the setup is made to answer before the first send and recorded as activated by
//    the run; it is left running unless the entry says stopAfter, and a stub that was already answering is
//    never stopped by a run.
//  - A responder that was archived since the case was saved blocks the run and the run names it; the run is
//    recorded as blocked, nothing is sent.
//  - A case with no setup records no setup_used and runs as before.
// The unit-level rules (suite inheritance, once-per-suite activation, rollback of a half-started list) are in
// tests/test-execution-setup.test.ts. The channel of a run is not asserted as a delivery result: whether the
// mq/kafka stand-ins on this stack answer is the delivery tests' business, not this case's.

const LABEL = "SIT-KAN2619";
after(runCleanups);

const caseWith = async (setup?: Record<string, unknown>) => newCase(LABEL, await newDataset(LABEL), setup ? { setup } : {});

test("a case with a setup target runs through it, and a connection chosen at run time overrides it for that run", async () => {
  const caseId = await caseWith({ target: { externalSystemId: "ext_reporting" } });
  const viaSetup = await runCase(caseId);
  assert.equal(viaSetup.status, 200, JSON.stringify(viaSetup.body));
  assert.deepEqual((await setupUsedOf(viaSetup.body.run.runId))?.target, { source: "case", externalSystemId: "ext_reporting" });

  const overridden = await runCase(caseId, { connectionId: "ext_sanctions" });
  assert.equal(overridden.status, 200, JSON.stringify(overridden.body));
  assert.deepEqual((await setupUsedOf(overridden.body.run.runId))?.target, { source: "override", overriddenExternalSystemId: "ext_reporting" });
});

test("a case with no setup records no setup_used and runs as before", async () => {
  const caseId = await caseWith();
  const run = await runCase(caseId, { channel: "file" });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.equal(await setupUsedOf(run.body.run.runId), null);
});

test("a responder named in the setup is activated by the run, recorded, and left running unless stopAfter is set", async () => {
  const keep = await publishedStub("SIT-DR-case-setup-keep");
  assert.equal(await consumerStatus(keep.id), "not_activated", "starts stopped");
  const keepCase = await caseWith({ responders: [{ stubId: keep.id, ensure: "answering" }] });
  const first = await runCase(keepCase, { channel: "file" });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const used = await setupUsedOf(first.body.run.runId);
  assert.deepEqual(used?.responders.map((r) => [r.stubId, r.name, r.activated, r.stopAfter]), [[keep.id, keep.name, true, false]]);
  assert.equal(await consumerStatus(keep.id), "answering", "left as the run made it");

  const second = await runCase(keepCase, { channel: "file" });
  const again = (await setupUsedOf(second.body.run.runId))?.responders[0];
  assert.equal(again?.activated, false, "already answering: the second run did not start it");
  assert.equal(again?.was, "answering");

  const stop = await publishedStub("SIT-DR-case-setup-stop");
  const stopCase = await caseWith({ responders: [{ stubId: stop.id, ensure: "answering", stopAfter: true }] });
  const stopped = await runCase(stopCase, { channel: "file" });
  assert.equal((await setupUsedOf(stopped.body.run.runId))?.responders[0]?.activated, true);
  assert.equal(await consumerStatus(stop.id), "not_activated", "started by the run and stopAfter: stopped again");

  const guarded = await caseWith({ responders: [{ stubId: keep.id, ensure: "answering", stopAfter: true }] });
  await runCase(guarded, { channel: "file" });
  assert.equal(await consumerStatus(keep.id), "answering", "a run never stops a stub it did not start");
});

test("a responder archived since the case was saved blocks the run and the run names it", async () => {
  const stub = await publishedStub("SIT-DR-case-setup-gone");
  const caseId = await caseWith({ responders: [{ stubId: stub.id, ensure: "answering" }] });
  const current = await apiJson<{ etag: string }>(`/api/v1/data-responders/${stub.id}`);
  const archived = await apiJson(`/api/v1/data-responders/${stub.id}/archive`, { method: "POST", headers: { "if-match": current.body.etag }, body: "{}" });
  assert.equal(archived.status, 200, JSON.stringify(archived.body));

  const run = await runCase(caseId, { channel: "file" });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.equal(run.body.run.status, "blocked");
  assert.equal(run.body.run.result, "blocked");
  assert.ok(String(run.body.run.reason).includes(stub.name), `the reason names the stub: ${run.body.run.reason}`);
  assert.equal(run.body.run.totals.generated, 0, "nothing was sent");
  const used = await setupUsedOf(run.body.run.runId);
  assert.equal(used?.responders[0]?.stubId, stub.id);
  assert.equal(used?.responders[0]?.activated, false);
});
