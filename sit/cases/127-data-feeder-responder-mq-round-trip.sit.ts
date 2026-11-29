import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId, expectedDeliveryStatus, pollUntil } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

// IMP-INT002 (KAN-2176): companion to sit/cases/125 (api) and 126 (kafka). sit/cases/81d-data-
// responder-mq-round-trip.sit.ts already states, plainly, that this SIT harness has no configured
// network access to the real IBM MQ queue manager's mqweb REST API, so it can only prove the
// OUTBOUND half (test-send -> putToMq) plus the activate/pause/resume/stop lifecycle -- never
// through a real Data Feeder, and never the inbound poll -> match -> respond leg. This file
// closes that gap the same way 126 does for Kafka: a real, saved Data Feeder pointed at
// DEV.QUEUE.1 (the IBM MQ Developer image's own pre-created default queue -- guaranteed to exist,
// unlike an arbitrary queue name a REST call cannot create), and -- whenever SBE_MQ_REST is
// genuinely configured -- activation of the Responder's own live poll consumer, which must
// independently dequeue, match and echo the message back to DEV.QUEUE.2 (a different default
// queue, chosen deliberately so the Responder's own echo is never re-consumed by its own poll).
//
// Honestly stated limitation (confirmed live, 2026-11-21): SBE_MQ_REST was NOT set on the
// deployed api/worker containers when this file was last run against the shared local stack,
// even though the mqmgr broker container itself was up -- so the "configured" branch below has
// been written and reviewed but never actually observed passing in this environment. The "not
// configured" branch (both tests) was run live and passes. Setting SBE_MQ_REST and restarting
// api/worker to exercise the configured branch was deliberately not done from this session, for
// the same shared-stack reason sit/cases/126 states for Kafka.

type ResponderStub = { id: string; name: string; status: string; etag: string; technology: string; activeRevisionId: string | null };
type StubRevision = { id: string; stubId: string; state: string; etag: string };
type Delivery = { id: string; actionId: string; status: string; responseBody: Record<string, unknown> | null };

const INBOUND_QUEUE = "DEV.QUEUE.1"; // IBM MQ Developer's own pre-created default queue
const RESPONSE_QUEUE = "DEV.QUEUE.2"; // also pre-created; deliberately different so the Responder's own echo can never be re-consumed by its own poll

async function mqConfigured(): Promise<boolean> {
  return (await expectedDeliveryStatus("mq")) === "acknowledged";
}

/** Drains any leftover message(s) off INBOUND_QUEUE -- a real, point-to-point IBM MQ queue has
 *  no independent read position per test run, so a message this file's own outbound-only test
 *  PUTs and never consumes (or a prior run's, if teardown ever failed to get that far) sits
 *  there until something GETs it, and FIFO means the live poller would match and echo THAT one
 *  back instead of the message this test is about to produce. Capped so a genuinely stuck
 *  queue manager fails fast rather than hanging. Destructive GET, same as the live poller's own
 *  getFromMq() -- this is exactly what that call does, just invoked directly here to clear
 *  state before the assertion that depends on reading only this run's own message. */
function drainOneMessage(): Promise<number | null> {
  return new Promise((resolve) => {
    const url = new URL(`${ENV.mqRestBase}/ibmmq/rest/v2/messaging/qmgr/${encodeURIComponent(ENV.mqQmgr)}/queue/${encodeURIComponent(INBOUND_QUEUE)}/message`);
    import("node:https").then(({ request }) => {
      const req = request(
        url,
        {
          method: "GET",
          rejectUnauthorized: false,
          timeout: 5000,
          headers: {
            authorization: `Basic ${Buffer.from(`${ENV.mqUser}:${ENV.mqPassword}`).toString("base64")}`,
            "ibm-mq-rest-csrf-token": "sandbench",
            accept: "application/json",
          },
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode ?? null));
        },
      );
      req.on("timeout", () => { req.destroy(); resolve(null); });
      req.on("error", () => resolve(null));
      req.end();
    });
  });
}

async function drainInboundQueue(): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const status = await drainOneMessage();
    if (status === null || status === 204 || status < 200 || status >= 300) return;
  }
}

async function seededField(): Promise<{ id: string; xpath: string }> {
  const fields = await apiJson<{ data: Array<{ id: string; xpath: string }> }>(`/api/v1/message-types/${encodeURIComponent(ENV.messageTypeCode)}/fields`);
  assert.equal(fields.status, 200, "the SIT fixture message type should already be seeded");
  const field = fields.body.data[0];
  assert.ok(field, "the SIT fixture message type should have at least one field");
  return field!;
}

/** Feeder-side: a real, enabled mq-channel External System whose queue is the Responder's own
 *  inbound subscription -- the literal "Feeder wired to Responder" configuration. */
async function feederSource(): Promise<string> {
  const id = "sit_df_mq_responder_src";
  const upserted = await apiJson<{ id: string; channel: string }>(`/api/v1/external-systems/${id}`, {
    method: "PUT", body: JSON.stringify({ name: "SIT Data Feeder -> Data Responder (mq)", channel: "mq", queue: INBOUND_QUEUE, enabled: true }),
  });
  assert.equal(upserted.status, 200);
  assert.equal(upserted.body.channel, "mq");
  return upserted.body.id;
}

async function publishedMqStub(field: { id: string; xpath: string }): Promise<ResponderStub> {
  const name = correlationId("SIT-DFDR-mq");
  const stub = (await apiJson<ResponderStub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name, technology: "mq", topic: INBOUND_QUEUE }) })).body;
  const draft = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;
  const matchRule = { name: "Field present", condition: { kind: "compare", path: { xpath: field.xpath, fieldId: field.id }, operator: "exists" }, messageTypeCode: ENV.messageTypeCode };
  // ext_core ships enabled, mq-channel, by default -- used only so checkExternalSystem() accepts
  // a real, channel-matching connection; the actual outbound queue is RESPONSE_QUEUE below, read
  // straight off destination.topic (dataResponderMqConsumer.ts's sendOne() never reads the
  // chosen external system's own stored queue column).
  const receipt = {
    id: "echo-1", kind: "receipt", name: "Echo receipt", deliveryMode: "immediate", messageTypeCode: ENV.messageTypeCode,
    destination: { kind: "externalSystem", externalSystemId: "ext_core", topic: RESPONSE_QUEUE },
    fieldMappings: [{ kind: "fieldRef", sourceFieldRef: { xpath: field.xpath, fieldId: field.id }, destFieldRef: { xpath: field.xpath, fieldId: field.id } }],
  };
  const saved = await apiJson<StubRevision & { etag: string }>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT", headers: { "if-match": draft.etag }, body: JSON.stringify({ topic: INBOUND_QUEUE, matchRules: [matchRule], responseActions: [receipt] }),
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
  const datasetName = correlationId("SIT-DFDR-mq-dataset");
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
      name: correlationId("SIT-DFDR-mq-feeder"), description: "IMP-INT002 continuous Feeder -> Responder (mq) round trip",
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

test("a Data Feeder wired to a Data Responder's mq-technology queue reports the correct delivery outcome for the queue manager's current state", async () => {
  const field = await seededField();
  const externalSystemId = await feederSource();
  const mqReady = await mqConfigured();

  const { feederId, datasetId, runId } = await runFeederInto(externalSystemId, field);
  createdFeederIds.push(feederId);
  createdDatasetIds.push(datasetId);

  const finished = await pollUntil(
    async () => apiJson<{ status: string; sent: number; failed: number; blocked: number }>(`/api/v1/data-feeder-runs/${runId}`),
    (result) => result.status === 200 && ["completed", "failed", "cancelled"].includes(result.body.status),
    { timeoutMs: 15_000, intervalMs: 250 },
  );
  assert.equal(finished.status, 200);
  assert.equal(finished.body.status, "completed", "a Feeder run must always reach a terminal state, whether or not a real queue manager is configured");
  assert.equal(finished.body.sent, 1, mqReady ? "with the queue manager configured, the message must be genuinely PUT" : "with no queue manager configured, delivery.ts's own dev/demo/test simulation still counts as sent, never silently dropped");
  assert.equal(finished.body.failed, 0, "never a silently fabricated failure either");
});

test("Data Responder mq-technology: activation, and the genuine inbound round trip once a queue manager is configured", async () => {
  const field = await seededField();
  const stub = await publishedMqStub(field);
  createdStubIds.push(stub.id);
  const mqReady = await mqConfigured();

  // Drain any leftover message the outbound-only test above (or a prior run) left sitting on
  // INBOUND_QUEUE -- BEFORE activation, not after: the background poller starts its very first
  // tick as soon as the queue manager connection succeeds, so draining after activation races
  // that tick and can still lose to it. See drainInboundQueue()'s own comment for why a shared
  // point-to-point queue needs this at all and Kafka's per-run random consumer group does not.
  // Two passes with a short settle gap: the outbound-only test's own run is reported
  // "completed" by the API as soon as its send is dispatched, which can race slightly ahead of
  // the broker PUT actually landing on the queue -- confirmed live (a single drain pass
  // sometimes still missed it). The second pass catches anything that landed in that gap.
  if (mqReady) {
    await drainInboundQueue();
    await new Promise((r) => setTimeout(r, 500));
    await drainInboundQueue();
  }

  const activated = await apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/activate`, { method: "POST", body: "{}" });
  if (!mqReady) {
    assert.equal(activated.status, 422, "activation must refuse plainly when SBE_MQ_REST is unset, never fabricate a live poller");
    return;
  }
  activatedStubIds.push(stub.id);
  assert.equal(activated.status, 200, "activation must succeed for real once the queue manager is actually reachable");
  // Activation records the intent synchronously (status='connecting' on consumer_state) and
  // a background tick flips it to 'polling' once the REST connection to the queue manager
  // actually succeeds -- against a real, freshly-started mqmgr this is not instantaneous, so
  // poll the dedicated consumer-status route (the stub's own `status` field is its lifecycle
  // state -- draft/active/archived -- not the live connection state) rather than asserting the
  // activate response body itself already says "polling".
  const polling = await pollUntil(
    async () => apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/consumer-status`),
    (result) => result.status === 200 && result.body.status === "polling",
    { timeoutMs: 15_000, intervalMs: 250 },
  );
  assert.equal(polling.body.status, "polling");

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

  // The genuine inbound leg: the Responder's own live poller (polling INBOUND_QUEUE
  // independently) must dequeue the message the Feeder just PUT, match it, and echo the field
  // back out to RESPONSE_QUEUE through a real receipt send.
  const deliveries = await pollUntil(
    async () => apiJson<{ data: Delivery[] }>(`/api/v1/data-responders/${stub.id}/deliveries`),
    (result) => result.status === 200 && result.body.data.some((d) => d.status === "sent"),
    { timeoutMs: 30_000, intervalMs: 1000 },
  );
  const sentDelivery = deliveries.body.data.find((d) => d.status === "sent");
  assert.ok(sentDelivery, "the Responder's live MQ poller must have genuinely received and matched the Feeder's message");
  assert.equal(
    sentDelivery!.responseBody?.[field.id], value,
    "the Responder's echoed field must equal, byte for byte, the exact value the Feeder PUT -- proving content and encoding survived the full Feeder -> real queue manager -> Responder round trip"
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
