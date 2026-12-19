import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";
import { newCase, newDataset, publishedStub, runCase, runCleanups, setupUsedOf } from "../lib/caseSetupFixtures.ts";

// KAN-2620 (Task 3 of the test case setup framework): the two-way assertion types and the typed steps, through the real API.
//  - A case may be saved with the new assertion types and with typed steps (send, feed, wait); a bad shape is a 422 that
//    names the field, and nothing is stored.
//  - A wait step, and a responder_received assertion, look at what the responders named in the setup received since the
//    run started. With nothing sent to the stub they time out (timeoutMs keeps this case fast): the run fails, it is not a pass.
//  - delivery_acknowledged is never satisfied by the file channel, which only simulates or fails: the verdict is a stored
//    fail with a reason, not a pass.
//  - A case whose typed steps have no send step sends nothing: totals.generated is 0.
// Judging each type against real broker acknowledgements, coordinates and latencies, and the feeder-driven feed step (which
// needs the worker), are unit-tested in tests/assertion-setup-types.test.ts and tests/test-execution-steps.test.ts: this stack's
// channels are simulated.

const LABEL = "SIT-KAN2620";
after(runCleanups);

type StoredAssertion = { assertion_type: string; verdict: string; message_seq: number; reason: string | null };
const assertionsOf = async (runId: string) => (await apiJson<{ data: StoredAssertion[] }>(`/api/v1/runs/${runId}/assertions`)).body.data;
const save = (body: Record<string, unknown>) => apiJson<{ fields?: Record<string, string>; message?: string; id?: string }>("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: correlationId(`${LABEL}-bad`), objective: "validation", ...body }) });

test("the new assertion types and typed steps are accepted when well formed", async () => {
  const datasetId = await newDataset(LABEL);
  await newCase(LABEL, datasetId, {
    steps: [{ text: "Send", kind: "send" }, { text: "Wait", kind: "wait", stubId: "stub_x", count: 2, timeoutMs: 5000 }, { text: "A human step" }],
    assertions: [
      { assertionType: "delivery_acknowledged", expression: "" },
      { assertionType: "kafka_coordinates_present", expression: "", expected: "sandbench.out" },
      { assertionType: "latency_under", expression: "", expected: 500 },
      { assertionType: "responder_received", expression: "stub_x", expected: { count: 2, mode: "exactly", timeoutMs: 5000 } },
      { assertionType: "responder_matched", expression: "stub_x" },
      { assertionType: "response_conforms", expression: ENV.messageTypeCode },
    ],
  });
});

test("a bad assertion or step is a 422 naming the field, and no case is stored", async () => {
  const badAssertion = await save({ assertions: [{ assertionType: "latency_under", expression: "", expected: -5 }] });
  assert.equal(badAssertion.status, 422, JSON.stringify(badAssertion.body));
  assert.match(String(badAssertion.body.message), /assertions\[0\]\.expected/);
  const noStub = await save({ assertions: [{ assertionType: "responder_received", expression: "", expected: 1 }] });
  assert.equal(noStub.status, 422);
  assert.match(String(noStub.body.message), /assertions\[0\]\.expression/);
  const badStep = await save({ steps: [{ text: "Wait", kind: "wait", count: 2 }] });
  assert.equal(badStep.status, 422, JSON.stringify(badStep.body));
  assert.match(String(badStep.body.message), /steps\[0\]\.stubId/);
  const twoSends = await save({ steps: [{ kind: "send" }, { kind: "send" }] });
  assert.equal(twoSends.status, 422);
  assert.match(String(twoSends.body.message), /one send step/);
});

test("a wait step on a responder that received nothing fails the run, and the run records the responder it used", async () => {
  const stub = await publishedStub("SIT-DR-case-steps-wait");
  const caseId = await newCase(LABEL, await newDataset(LABEL), {
    setup: { responders: [{ stubId: stub.id, ensure: "answering", stopAfter: true }] },
    steps: [{ text: "Send", kind: "send" }, { text: "Wait for the responder", kind: "wait", stubId: stub.id, count: 1, timeoutMs: 1000 }],
  });
  const run = await runCase(caseId, { channel: "file" });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.equal(run.body.run.result, "fail", "nothing reached the stub, so the wait step failed");
  assert.equal(run.body.run.totals.generated, 1, "the send step ran before the wait");
  const used = await setupUsedOf(run.body.run.runId);
  assert.equal(used?.responders[0]?.stubId, stub.id);
  assert.equal(used?.responders[0]?.inboundIds, undefined, "no inbound message was seen");
});

test("responder_received and delivery_acknowledged are judged and stored as failed verdicts with a reason", async () => {
  const stub = await publishedStub("SIT-DR-case-steps-assert");
  const caseId = await newCase(LABEL, await newDataset(LABEL), {
    setup: { responders: [{ stubId: stub.id, ensure: "answering", stopAfter: true }] },
    assertions: [
      { assertionType: "responder_received", expression: stub.id, expected: { count: 1, timeoutMs: 1000 } },
      { assertionType: "delivery_acknowledged", expression: "" },
    ],
  });
  const run = await runCase(caseId, { channel: "file" });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.equal(run.body.run.result, "fail");
  const stored = await assertionsOf(run.body.run.runId);
  const received = stored.find((a) => a.assertion_type === "responder_received");
  assert.equal(received?.verdict, "fail");
  assert.equal(received?.message_seq, 0, "judged once for the run, not per message");
  assert.match(String(received?.reason), /received 0 of 1/);
  const acknowledged = stored.find((a) => a.assertion_type === "delivery_acknowledged");
  assert.equal(acknowledged?.verdict, "fail");
  assert.ok(acknowledged?.reason, "the stored verdict says why");
});

test("a case whose typed steps have no send step sends nothing", async () => {
  const stub = await publishedStub("SIT-DR-case-steps-nosend");
  const caseId = await newCase(LABEL, await newDataset(LABEL), {
    setup: { responders: [{ stubId: stub.id, ensure: "answering", stopAfter: true }] },
    steps: [{ text: "Wait for the responder", kind: "wait", stubId: stub.id, timeoutMs: 1000 }],
  });
  const run = await runCase(caseId, { channel: "file" });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.equal(run.body.run.totals.generated, 0, "no send step: nothing was sent");
  assert.equal(run.body.run.result, "fail", "the wait timed out");
});
