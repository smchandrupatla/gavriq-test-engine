import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, expectedDeliveryStatus } from "../lib/client.ts";
import { createStubCleanup } from "../lib/stub-cleanup.ts";
import { ENV } from "../lib/env.ts";

// Archive every stub this file created, so a run leaves no SIT-DR-* stub behind (KAN-2416).
const stubs = createStubCleanup();
after(() => stubs.run());

// IMP-DR010: the live MQ consumer. Same confirmed, plainly-stated limitation as
// sit/cases/81-data-responder-kafka-round-trip.sit.ts: this SIT harness has no configured network
// access to the real IBM MQ queue manager's mqweb REST API itself (sit/lib/env.ts carries no
// SBE_MQ_REST-equivalent), so a genuine external producer -> Data Responder's own poll-consumer
// round trip cannot be driven from this test file. What IS provable here, deterministically,
// against the real deployed application:
//  - activate/pause/resume/stop against a real published revision, with the correct behaviour in
//    both possible broker states (configured vs not), detected via GET /ready's delivery.configured
//    (the same capability check sit/lib/client.ts's expectedDeliveryStatus() already uses).
//  - POST /test-send drives the exact same match -> buildResponsePayload -> putToMq code path the
//    live consumer uses (MqDispatcher.sendOne(), reused directly, not duplicated), against a real,
//    upserted MQ-channel External System fixture (mqDestination() below) -- so when the broker is
//    configured, this is a real end-to-end PUT to the queue manager, not a stubbed one, just not
//    through a real external produce -> consume leg (the inbound half of the round trip).

type ResponderStub = { id: string; name: string; status: string; etag: string; activeRevisionId: string | null; technology: string };
type StubRevision = { id: string; stubId: string; state: string; etag: string };
type TestSendResult = { inboundMessageId: string; matchedRuleId: string | null; sends: Array<{ actionId: string; status: string; payload: Record<string, unknown>; error?: string }> };

async function mqConfigured(): Promise<boolean> {
  return (await expectedDeliveryStatus("mq")) === "acknowledged";
}

async function seededField(): Promise<{ id: string; xpath: string }> {
  const fields = await apiJson<{ data: Array<{ id: string; xpath: string }> }>(`/api/v1/message-types/${encodeURIComponent(ENV.messageTypeCode)}/fields`);
  assert.equal(fields.status, 200, "the SIT fixture message type should already be seeded");
  const field = fields.body.data[0];
  assert.ok(field, "the SIT fixture message type should have at least one field");
  return field!;
}

/** Upserts a real, enabled MQ-channel External System fixture -- without a REAL externalSystemId
 *  here, registerDataResponders.ts's own checkExternalSystem() would reject this save at 422
 *  before the test ever reached the broker (an mq-technology stub needs an mq-channel
 *  connection, not a kafka one, same rule the kafka SIT case's own destination fixture proves). */
async function mqDestination(): Promise<{ externalSystemId: string; topic: string }> {
  const id = "sit_dr_mq_dest";
  const topic = "DEV.QUEUE.1";
  const upserted = await apiJson<{ id: string; channel: string }>(`/api/v1/external-systems/${id}`, {
    method: "PUT", body: JSON.stringify({ name: "SIT Data Responder MQ destination", channel: "mq", topic, enabled: true }),
  });
  assert.equal(upserted.status, 200, "could not provision the real MQ External System fixture this test's receipt action produces to");
  assert.equal(upserted.body.channel, "mq");
  return { externalSystemId: upserted.body.id, topic };
}

async function publishedMqStub(): Promise<{ stub: ResponderStub; revision: StubRevision; field: { id: string; xpath: string } }> {
  const field = await seededField();
  const destination = await mqDestination();
  const name = stubs.name("SIT-DR-mq");
  const stub = (await apiJson<ResponderStub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name, technology: "mq", topic: "IN.QUEUE.SIT" }) })).body;
  assert.equal(stub.technology, "mq");
  const draft = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;
  const matchRule = { name: "Field present", condition: { kind: "compare", path: { xpath: field.xpath, fieldId: field.id }, operator: "exists" }, messageTypeCode: ENV.messageTypeCode };
  const receipt = {
    id: "receipt-1", kind: "receipt", name: "Receipt", deliveryMode: "immediate", messageTypeCode: ENV.messageTypeCode,
    destination, // a real externalSystemId -- without one, sendOne() would report "failed: No destination queue configured", never a true send
    fieldMappings: [{ kind: "fixedValue", fixedValue: "ACCP", destFieldRef: { xpath: field.xpath, fieldId: field.id } }],
  };
  const saved = await apiJson<StubRevision & { etag: string }>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT", headers: { "if-match": draft.etag }, body: JSON.stringify({ topic: "IN.QUEUE.SIT", matchRules: [matchRule], responseActions: [receipt] }),
  });
  assert.equal(saved.status, 200);
  const published = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}/publish`, {
    method: "POST", headers: { "if-match": saved.body.etag }, body: "{}",
  });
  assert.equal(published.status, 200, "a correctly configured mq revision (real message type, a resolvable match rule, a queue name, and a receipt with a real destination queue) must publish");
  return { stub, revision: published.body, field };
}

test("Data Responder MQ technology: test-send drives the real match -> response-build -> putToMq pipeline", async () => {
  const { stub, field } = await publishedMqStub();
  const matching = await apiJson<TestSendResult>(`/api/v1/data-responders/${stub.id}/test-send`, {
    method: "POST", body: JSON.stringify({ sampleMessage: { [field.id]: "present" } }),
  });
  assert.equal(matching.status, 200);
  assert.ok(matching.body.matchedRuleId, "a sample message carrying the matched field must match the published rule");
  assert.equal(matching.body.sends.length, 1, "the one enabled receipt action should have been scheduled");
  const mqReady = await mqConfigured();
  assert.equal(
    matching.body.sends[0]!.status,
    mqReady ? "sent" : "failed",
    mqReady ? "SBE_MQ_REST is configured in this environment -- the receipt must actually be PUT to the queue, not merely scheduled" : "with no queue manager configured, the send must report failed, never a silently fabricated 'sent'"
  );

  const notMatching = await apiJson<TestSendResult>(`/api/v1/data-responders/${stub.id}/test-send`, {
    method: "POST", body: JSON.stringify({ sampleMessage: {} }),
  });
  assert.equal(notMatching.status, 200);
  assert.equal(notMatching.body.matchedRuleId, null, "a sample message missing the matched field must not match");
  assert.equal(notMatching.body.sends.length, 0, "no response action fires when nothing matched");
});

test("Data Responder MQ technology: activate/pause/resume/stop behave correctly for both a configured and an unconfigured queue manager", async () => {
  const { stub } = await publishedMqStub();
  const mqReady = await mqConfigured();

  const activated = await apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/activate`, { method: "POST", body: "{}" });
  if (mqReady) {
    assert.equal(activated.status, 200, "activation must succeed for real when the queue manager is actually reachable");
    assert.equal(activated.body.status, "connecting");

    const paused = await apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/pause`, { method: "POST", body: "{}" });
    assert.equal(paused.status, 200);
    assert.equal(paused.body.status, "paused");

    const resumed = await apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/resume`, { method: "POST", body: "{}" });
    assert.equal(resumed.status, 200);

    const stopped = await apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/stop`, { method: "POST", body: "{}" });
    assert.equal(stopped.status, 200);
    assert.equal(stopped.body.status, "stopped");
  } else {
    // Never a fabricated success -- activation must refuse plainly, the UI's "MQ broker not
    // configured" state has something real to point at.
    assert.equal(activated.status, 422, "activation must refuse, not silently succeed, when SBE_MQ_REST is unset");
  }
});
