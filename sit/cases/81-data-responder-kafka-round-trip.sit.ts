import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, expectedDeliveryStatus } from "../lib/client.ts";
import { createStubCleanup } from "../lib/stub-cleanup.ts";
import { ENV } from "../lib/env.ts";

// Archive every stub this file created, so a run leaves no SIT-DR-* stub behind (KAN-2416).
const stubs = createStubCleanup();
after(() => stubs.run());

// IMP-DR004: the live Kafka consumer. Confirmed limitation, stated plainly rather than silently
// worked around: this SIT harness has no configured network access to the Redpanda REST Proxy
// itself (sit/lib/env.ts carries no SBE_REDPANDA_PROXY-equivalent), so a genuine external
// producer -> Data Responder's own consumer round trip cannot be driven from this test file the
// way sit/cases/20-kafka-round-trip.sit.ts drives the *application's own* produce path. What IS
// provable here, deterministically, against the real deployed application:
//  - activate/pause/resume/stop against a real published revision, with the correct behaviour in
//    both possible broker states (configured vs not), detected via GET /ready's delivery.configured
//    (the same capability check sit/lib/client.ts's expectedDeliveryStatus() already uses).
//  - POST /test-send drives the exact same match -> buildResponsePayload -> produceToRedpanda code
//    path the live consumer uses (ResponderDispatcher.sendOne(), reused directly, not duplicated),
//    against a real, upserted Kafka-channel External System fixture (kafkaDestination() below) --
//    so when the broker is configured, this is a real end-to-end produce, not a stubbed one, just
//    not through a real external produce -> consume leg (the inbound half of the round trip).

type ResponderStub = { id: string; name: string; status: string; etag: string; activeRevisionId: string | null };
type StubRevision = { id: string; stubId: string; state: string; etag: string };
type TestSendResult = { inboundMessageId: string; matchedRuleId: string | null; sends: Array<{ actionId: string; status: string; payload: Record<string, unknown>; error?: string }> };

async function kafkaConfigured(): Promise<boolean> {
  return (await expectedDeliveryStatus("kafka")) === "acknowledged";
}

async function seededField(): Promise<{ id: string; xpath: string }> {
  const fields = await apiJson<{ data: Array<{ id: string; xpath: string }> }>(`/api/v1/message-types/${encodeURIComponent(ENV.messageTypeCode)}/fields`);
  assert.equal(fields.status, 200, "the SIT fixture message type should already be seeded");
  const field = fields.body.data[0];
  assert.ok(field, "the SIT fixture message type should have at least one field");
  return field!;
}

/** Upserts (idempotent: PUT by a fixed id either creates or just confirms) a real, enabled
 *  Kafka-channel External System fixture, the same way sit/cases/80's destination-rejection test
 *  reads an existing one rather than fabricating a destination the route layer would refuse.
 *  Without a REAL externalSystemId here, registerDataResponders.ts's own checkExternalSystem()
 *  would reject this save at 422 before the test ever reached the broker -- see "A chosen
 *  connection ... must be a real, enabled Kafka-channel External System" in
 *  docs/use-cases/data-responders.md. */
async function kafkaDestination(): Promise<{ externalSystemId: string; topic: string }> {
  const id = "sit_dr_kafka_dest";
  // "sandbench.out" is one of the fixed topics docker-compose.yml's kafka-topics service
  // pre-creates before anything can produce -- this REST Proxy does not reliably auto-create a
  // topic on first produce (confirmed directly against a real deployed Redpanda broker during
  // this spec's own live verification: a produce to a never-created topic hangs until the
  // broker-side timeout, rather than failing fast or auto-creating), so a brand-new topic name
  // here would make this case flaky/slow against a real stack rather than deterministic.
  const topic = "sandbench.out";
  const upserted = await apiJson<{ id: string; channel: string }>(`/api/v1/external-systems/${id}`, {
    method: "PUT", body: JSON.stringify({ name: "SIT Data Responder Kafka destination", channel: "kafka", topic, enabled: true }),
  });
  assert.equal(upserted.status, 200, "could not provision the real Kafka External System fixture this test's receipt action produces to");
  assert.equal(upserted.body.channel, "kafka");
  return { externalSystemId: upserted.body.id, topic };
}

async function publishedKafkaStub(): Promise<{ stub: ResponderStub; revision: StubRevision; field: { id: string; xpath: string } }> {
  const field = await seededField();
  const destination = await kafkaDestination();
  const name = stubs.name("SIT-DR-kafka");
  const stub = (await apiJson<ResponderStub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name, topic: "screening.request.test" }) })).body;
  const draft = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;
  const matchRule = { name: "Field present", condition: { kind: "compare", path: { xpath: field.xpath, fieldId: field.id }, operator: "exists" }, messageTypeCode: ENV.messageTypeCode };
  const receipt = {
    id: "receipt-1", kind: "receipt", name: "Receipt", deliveryMode: "immediate", messageTypeCode: ENV.messageTypeCode,
    destination, // a real externalSystemId -- without one, sendOne() would report "failed: No destination topic configured", never a true produce
    fieldMappings: [{ kind: "fixedValue", fixedValue: "ACCP", destFieldRef: { xpath: field.xpath, fieldId: field.id } }],
  };
  const saved = await apiJson<StubRevision & { etag: string }>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT", headers: { "if-match": draft.etag }, body: JSON.stringify({ topic: "screening.request.test", matchRules: [matchRule], responseActions: [receipt] }),
  });
  assert.equal(saved.status, 200);
  const published = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}/publish`, {
    method: "POST", headers: { "if-match": saved.body.etag }, body: "{}",
  });
  assert.equal(published.status, 200, "a correctly configured revision (real message type, a resolvable match rule, and a receipt with a real destination) must publish");
  return { stub, revision: published.body, field };
}

test("Data Responder test-send drives the real match -> response-build -> produce pipeline", async () => {
  const { stub, field } = await publishedKafkaStub();
  const matching = await apiJson<TestSendResult>(`/api/v1/data-responders/${stub.id}/test-send`, {
    method: "POST", body: JSON.stringify({ sampleMessage: { [field.id]: "present" } }),
  });
  assert.equal(matching.status, 200);
  assert.ok(matching.body.matchedRuleId, "a sample message carrying the matched field must match the published rule");
  assert.equal(matching.body.sends.length, 1, "the one enabled receipt action should have been scheduled");
  const kafkaReady = await kafkaConfigured();
  assert.equal(
    matching.body.sends[0]!.status,
    kafkaReady ? "sent" : "failed",
    kafkaReady ? "SBE_REDPANDA_PROXY is configured in this environment -- the receipt must actually be produced, not merely scheduled" : "with no broker configured, the send must report failed, never a silently fabricated 'sent'"
  );

  const notMatching = await apiJson<TestSendResult>(`/api/v1/data-responders/${stub.id}/test-send`, {
    method: "POST", body: JSON.stringify({ sampleMessage: {} }),
  });
  assert.equal(notMatching.status, 200);
  assert.equal(notMatching.body.matchedRuleId, null, "a sample message missing the matched field must not match");
  assert.equal(notMatching.body.sends.length, 0, "no response action fires when nothing matched");
});

test("Data Responder activate/pause/resume/stop behave correctly for both a configured and an unconfigured Kafka broker", async () => {
  const { stub } = await publishedKafkaStub();
  const kafkaReady = await kafkaConfigured();

  const activated = await apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/activate`, { method: "POST", body: "{}" });
  if (kafkaReady) {
    assert.equal(activated.status, 200, "activation must succeed for real when the broker is actually reachable");
    assert.equal(activated.body.status, "polling");

    const paused = await apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/pause`, { method: "POST", body: "{}" });
    assert.equal(paused.status, 200);
    assert.equal(paused.body.status, "paused");

    const resumed = await apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/resume`, { method: "POST", body: "{}" });
    assert.equal(resumed.status, 200);

    const stopped = await apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/stop`, { method: "POST", body: "{}" });
    assert.equal(stopped.status, 200);
    assert.equal(stopped.body.status, "stopped");
  } else {
    // Never a fabricated success -- activation must refuse plainly, the UI's "Kafka broker not
    // configured" state has something real to point at.
    assert.equal(activated.status, 422, "activation must refuse, not silently succeed, when SBE_REDPANDA_PROXY is unset");
  }
});
