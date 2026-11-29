import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId, expectedDeliveryStatus, pollUntil } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

// IMP-INT002 (KAN-2176): companion to sit/cases/125 (api). sit/cases/81-data-responder-kafka-
// round-trip.sit.ts already states, plainly, that this SIT harness has no configured network
// access to the Redpanda REST Proxy, so it can only prove the OUTBOUND half of the Kafka round
// trip (test-send -> produce) plus the activate/pause/resume/stop lifecycle -- never through a
// real Data Feeder, and never the inbound consume -> match -> respond leg. This file closes that
// specific gap: it drives the SAME pipeline through an actual, saved Data Feeder pointed at a
// real, pre-created topic (so a cold REST Proxy never has to auto-create one -- see
// docker-compose.yml's kafka-topics service and 81's own note on why that hangs rather than
// fails fast), and -- whenever SBE_REDPANDA_PROXY is genuinely configured on the deployed stack
// -- activates the Responder's own live consumer and waits for it to independently receive,
// match and echo the message back out, asserting content/encoding fidelity on that echo.
//
// Honestly stated limitation (confirmed live, 2026-11-21): SBE_REDPANDA_PROXY was NOT set on the
// deployed api/worker containers when this file was last run against the shared local stack,
// even though the redpanda broker container itself was up -- so the "configured" branch below
// has been written and reviewed but never actually observed passing in this environment. The
// "not configured" branch (both tests) was run live and passes. Setting SBE_REDPANDA_PROXY and
// restarting api/worker to exercise the configured branch was deliberately not done from this
// session, because api/worker are the SAME shared containers every other interactive worktree on
// this host currently relies on -- that verification is left for release-gate time or a session
// that owns the stack for itself.

type ResponderStub = { id: string; name: string; status: string; etag: string; technology: string; activeRevisionId: string | null };
type StubRevision = { id: string; stubId: string; state: string; etag: string };
type Delivery = { id: string; actionId: string; status: string; responseBody: Record<string, unknown> | null };

const INBOUND_TOPIC = "fraud.events"; // pre-created by docker-compose.yml's kafka-topics service
const RESPONSE_TOPIC = "sandbench.out"; // also pre-created; deliberately different from INBOUND_TOPIC so the Responder's own echo can never be re-consumed by its own subscription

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

/** Feeder-side: a real, enabled kafka-channel External System whose topic is the Responder's
 *  own inbound subscription -- the literal "Feeder wired to Responder" configuration. */
async function feederSource(): Promise<string> {
  const id = "sit_df_kafka_responder_src";
  const upserted = await apiJson<{ id: string; channel: string }>(`/api/v1/external-systems/${id}`, {
    method: "PUT", body: JSON.stringify({ name: "SIT Data Feeder -> Data Responder (kafka)", channel: "kafka", topic: INBOUND_TOPIC, enabled: true }),
  });
  assert.equal(upserted.status, 200);
  assert.equal(upserted.body.channel, "kafka");
  return upserted.body.id;
}

async function publishedKafkaStub(field: { id: string; xpath: string }): Promise<ResponderStub> {
  const name = correlationId("SIT-DFDR-kafka");
  const stub = (await apiJson<ResponderStub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name, technology: "kafka", topic: INBOUND_TOPIC }) })).body;
  const draft = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;
  const matchRule = { name: "Field present", condition: { kind: "compare", path: { xpath: field.xpath, fieldId: field.id }, operator: "exists" }, messageTypeCode: ENV.messageTypeCode };
  // ext_fraud ships enabled, kafka-channel, by default (externalSystems.ts's DEFAULT_EXTERNAL_SYSTEMS)
  // -- used only so checkExternalSystem() accepts a real, channel-matching connection; the actual
  // outbound topic is RESPONSE_TOPIC below, read straight off destination.topic (dataResponderConsumer.ts's
  // sendOne() never reads the chosen external system's own stored topic column).
  const receipt = {
    id: "echo-1", kind: "receipt", name: "Echo receipt", deliveryMode: "immediate", messageTypeCode: ENV.messageTypeCode,
    destination: { kind: "externalSystem", externalSystemId: "ext_fraud", topic: RESPONSE_TOPIC },
    fieldMappings: [{ kind: "fieldRef", sourceFieldRef: { xpath: field.xpath, fieldId: field.id }, destFieldRef: { xpath: field.xpath, fieldId: field.id } }],
  };
  const saved = await apiJson<StubRevision & { etag: string }>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT", headers: { "if-match": draft.etag }, body: JSON.stringify({ topic: INBOUND_TOPIC, matchRules: [matchRule], responseActions: [receipt] }),
  });
  assert.equal(saved.status, 200);
  const published = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}/publish`, {
    method: "POST", headers: { "if-match": saved.body.etag }, body: "{}",
  });
  assert.equal(published.status, 200);
  return { ...stub, activeRevisionId: published.body.id };
}

/** Assembles one REAL, schema-generated message (not hand-authored JSON) -- a "named" dataset
 *  message (POST /datasets/:id/messages) always stores and delivers the literal { name, format,
 *  content } envelope verbatim (confirmed empirically while building this spec), which the
 *  Responder's own match engine can never match a real field against. Assembly delivers the
 *  flat, real business object instead, keyed by fieldId, exactly like test-send's own
 *  sampleMessage -- and returns the field's own generated value so the caller can assert the
 *  Responder echoed it back unchanged, rather than asserting a literal this test chose. */
async function runFeederInto(externalSystemId: string, field: { id: string }): Promise<{ feederId: string; datasetId: string; runId: string; value: string }> {
  const datasetName = correlationId("SIT-DFDR-kafka-dataset");
  const dataset = await apiJson<{ id: string }>("/api/v1/datasets", { method: "POST", body: JSON.stringify({ name: datasetName, messageTypeCode: ENV.messageTypeCode }) });
  assert.ok([200, 201].includes(dataset.status), `dataset create: ${dataset.status}`);
  const assembled = await apiJson<{ count: number }>(`/api/v1/datasets/${dataset.body.id}/assemble`, {
    method: "POST", body: JSON.stringify({ items: [{ kind: "messageType", ref: ENV.messageTypeCode, count: 1 }] }),
  });
  assert.equal(assembled.status, 200, `dataset assemble: ${assembled.status}`);
  assert.equal(assembled.body.count, 1);
  const stored = await apiJson<{ data: Array<{ payload: Record<string, unknown> }> }>(`/api/v1/datasets/${dataset.body.id}/messages`);
  assert.equal(stored.status, 200);
  const value = stored.body.data[0]?.payload[field.id];
  assert.ok(typeof value === "string" && value.length > 0, "the assembled message must carry a real, non-empty value for the matched field");

  const start = new Date(Date.now() + 60_000).toISOString();
  const end = new Date(Date.now() + 62_000).toISOString();
  const feeder = await apiJson<{ id: string }>("/api/v1/data-feeders", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("SIT-DFDR-kafka-feeder"), description: "IMP-INT002 continuous Feeder -> Responder (kafka) round trip",
      datasets: [{ datasetId: dataset.body.id, weight: 100 }], repeatCount: 1, sendOrder: "sequential", externalSystemId,
      windowStart: start, windowEnd: end, pacing: { mode: "fixed", intervalSeconds: 0.01 }, spikes: [], seed: 1,
    }),
  });
  assert.equal(feeder.status, 201, `feeder create: ${feeder.status}`);
  const started = await apiJson<{ id: string; messageCount: number }>(`/api/v1/data-feeders/${feeder.body.id}/runs`, { method: "POST", body: JSON.stringify({ startMode: "now" }) });
  assert.equal(started.status, 201, `run start: ${started.status}`);
  return { feederId: feeder.body.id, datasetId: dataset.body.id, runId: started.body.id, value };
}

const createdFeederIds: string[] = [];
const createdDatasetIds: string[] = [];
const createdStubIds: string[] = [];
const activatedStubIds: string[] = [];

test("a Data Feeder wired to a Data Responder's kafka-technology topic reports the correct delivery outcome for the broker's current state", async () => {
  const field = await seededField();
  const externalSystemId = await feederSource();
  const kafkaReady = await kafkaConfigured();

  const { feederId, datasetId, runId } = await runFeederInto(externalSystemId, field);
  createdFeederIds.push(feederId);
  createdDatasetIds.push(datasetId);

  const finished = await pollUntil(
    async () => apiJson<{ status: string; sent: number; failed: number; blocked: number }>(`/api/v1/data-feeder-runs/${runId}`),
    (result) => result.status === 200 && ["completed", "failed", "cancelled"].includes(result.body.status),
    { timeoutMs: 15_000, intervalMs: 250 },
  );
  assert.equal(finished.status, 200);
  assert.equal(finished.body.status, "completed", "a Feeder run must always reach a terminal state, whether or not a real broker is configured");
  assert.equal(finished.body.sent, 1, kafkaReady ? "with Redpanda configured, the message must be genuinely produced" : "with no broker configured, delivery.ts's own dev/demo/test simulation still counts as sent, never silently dropped");
  assert.equal(finished.body.failed, 0, "never a silently fabricated failure either");
});

test("Data Responder kafka-technology: activation, and the genuine inbound round trip once a broker is configured", async () => {
  const field = await seededField();
  const stub = await publishedKafkaStub(field);
  createdStubIds.push(stub.id);
  const kafkaReady = await kafkaConfigured();

  const activated = await apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/activate`, { method: "POST", body: "{}" });
  if (!kafkaReady) {
    assert.equal(activated.status, 422, "activation must refuse plainly when SBE_REDPANDA_PROXY is unset, never fabricate a live consumer");
    return;
  }
  activatedStubIds.push(stub.id);
  assert.equal(activated.status, 200, "activation must succeed for real once the broker is actually reachable");
  assert.equal(activated.body.status, "polling");

  const externalSystemId = await feederSource();
  const { feederId, datasetId, runId, value } = await runFeederInto(externalSystemId, field);
  createdFeederIds.push(feederId);
  createdDatasetIds.push(datasetId);

  const finished = await pollUntil(
    async () => apiJson<{ status: string; sent: number }>(`/api/v1/data-feeder-runs/${runId}`),
    (result) => result.status === 200 && result.body.status === "completed",
    { timeoutMs: 15_000, intervalMs: 250 },
  );
  assert.equal(finished.body.status, "completed");
  assert.equal(finished.body.sent, 1);

  // The genuine inbound leg: the Responder's own live consumer (polling INBOUND_TOPIC
  // independently, on its own schedule) must pick up the record the Feeder just produced, match
  // it, and echo the field back out through a real receipt send -- proving the full Feeder ->
  // real broker -> Responder round trip, not merely that the Feeder's own produce succeeded.
  const deliveries = await pollUntil(
    async () => apiJson<{ data: Delivery[] }>(`/api/v1/data-responders/${stub.id}/deliveries`),
    (result) => result.status === 200 && result.body.data.some((d) => d.status === "sent"),
    { timeoutMs: 30_000, intervalMs: 1000 },
  );
  const sentDelivery = deliveries.body.data.find((d) => d.status === "sent");
  assert.ok(sentDelivery, "the Responder's live Kafka consumer must have genuinely received and matched the Feeder's message");
  assert.equal(
    sentDelivery!.responseBody?.[field.id], value,
    "the Responder's echoed field must equal, byte for byte, the exact value the Feeder produced -- proving content and encoding survived the full Feeder -> real broker -> Responder round trip"
  );
});

after(async () => {
  for (const stubId of activatedStubIds) {
    const row = await apiJson<{ etag?: string }>(`/api/v1/data-responders/${stubId}`);
    if (row.status === 200) await apiJson(`/api/v1/data-responders/${stubId}/stop`, { method: "POST", body: "{}" }).catch(() => {});
  }
  for (const feederId of createdFeederIds) {
    const row = await apiJson<{ etag?: string; status?: string }>(`/api/v1/data-feeders/${feederId}`);
    if (row.status === 200 && row.body.status !== "archived") {
      await apiJson(`/api/v1/data-feeders/${feederId}/archive`, { method: "POST", headers: { "if-match": row.body.etag || "" }, body: "{}" });
    }
  }
  for (const datasetId of createdDatasetIds) {
    const dataset = await apiJson<{ etag?: string }>(`/api/v1/datasets/${datasetId}`);
    if (dataset.status === 200) await apiJson(`/api/v1/datasets/${datasetId}`, { method: "DELETE", headers: { "if-match": dataset.body.etag || "" } });
  }
  for (const stubId of createdStubIds) {
    const row = await apiJson<{ etag?: string; status?: string }>(`/api/v1/data-responders/${stubId}`);
    if (row.status === 200 && row.body.status !== "archived") {
      await apiJson(`/api/v1/data-responders/${stubId}/archive`, { method: "POST", headers: { "if-match": row.body.etag || "" }, body: "{}" });
    }
  }
});
