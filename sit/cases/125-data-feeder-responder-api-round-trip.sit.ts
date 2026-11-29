import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId, pollUntil } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

// IMP-INT002 (KAN-2176): Sand Bench ships Testhub counterpart desks for manual send/receive
// testing (API :8093, MQ :8092, Kafka :8095 -- see apps/web/public/js/preview-parts/part-06.js)
// and Data Feeder/Data Responder already have technology adapters for Kafka/MQ/FTP/API
// (db/migrations/096-100_data_responder_*_technology.sql). sit/cases/81c-data-responder-api-
// round-trip.sit.ts already proves the Responder's own inbound handling in isolation (a plain
// fetch straight at /api/v1/data-responders/inbound), but nothing in this repo had ever driven
// that inbound call FROM a real, configured Data Feeder -- the actual "Feeder is wired to
// Responder" claim this spec exists to prove, continuously, as automated regression rather than
// a one-off manual click.
//
// A real, confirmed gap surfaced while building this: a Data Feeder has no way to shape its
// delivered body as { token, payload } -- it always posts a dataset message's own content
// verbatim (either the Message Designer's { name, format, content } envelope for a "named"
// message, or the flat generated business object for an "assembled" one), so the api-technology
// inbound route's body-only token contract could never be reached by a Feeder at all. Fixed in
// apps/api/src/modules/registerDataResponders.ts's inbound route (this same change): a bearer
// token on the Authorization header now resolves exactly like a body token, with the whole body
// then treated as the payload -- unit-tested in tests/data-responder-routes-unit.test.ts. This
// case is the live proof the fix actually closes the loop.
//
// 'api' technology needs no broker/profile (SBE_REDPANDA_PROXY/SBE_MQ_REST/SBE_FTP_URL) to prove
// a genuine round trip: apiDeliveryUrl() in delivery.ts sends straight to an absolute endpoint
// regardless of SBE_API_DELIVERY_BASE, so this case runs fully live, every time, with zero extra
// stack configuration -- unlike its Kafka/MQ/FTP siblings (126/127/128), which depend on a real
// broker being configured on the deployed stack (see those files for the documented, honestly-
// stated limitation that implies for what they can prove in THIS environment today).

type ResponderStub = { id: string; name: string; status: string; etag: string; technology: string; activeRevisionId: string | null };
type StubRevision = { id: string; stubId: string; state: string; etag: string; apiToken?: string | null };
type Delivery = { id: string; actionId: string; status: string; responseBody: Record<string, unknown> | null; createdAt: string };

// The API's own internal docker-network address, exactly as docker-compose.yml's testhub
// service already is for every other channel's simulator (SBE_STUB_BASE: http://testhub:8091)
// -- a self-referential delivery target, independent of ENV.apiBase (which is this SIT harness's
// OWN entry point, reachable from wherever it happens to run, host or container; the delivery
// itself always executes inside the api/worker container, which only ever knows the service by
// its compose network name).
const INTERNAL_INBOUND_URL = "http://api:8787/api/v1/data-responders/inbound";

async function seededField(): Promise<{ id: string; xpath: string }> {
  const fields = await apiJson<{ data: Array<{ id: string; xpath: string }> }>(`/api/v1/message-types/${encodeURIComponent(ENV.messageTypeCode)}/fields`);
  assert.equal(fields.status, 200, "the SIT fixture message type should already be seeded");
  const field = fields.body.data[0];
  assert.ok(field, "the SIT fixture message type should have at least one field");
  return field!;
}

async function publishedEchoStub(field: { id: string; xpath: string }): Promise<{ stub: ResponderStub; token: string }> {
  const name = correlationId("SIT-DFDR-api");
  const stub = (await apiJson<ResponderStub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name, technology: "api" }) })).body;
  assert.equal(stub.technology, "api");
  const draft = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;
  const matchRule = { name: "Field present", condition: { kind: "compare", path: { xpath: field.xpath, fieldId: field.id }, operator: "exists" }, messageTypeCode: ENV.messageTypeCode };
  // fieldRef (not fixedValue): copies the INBOUND value straight through to the result's own
  // payload, independently of anything this test already knows -- the one assertion below that
  // actually proves content fidelity through the real match -> mapping pipeline, not merely
  // "some response arrived".
  const result = {
    id: "echo-1", kind: "result", name: "Echo result", deliveryMode: "immediate", messageTypeCode: ENV.messageTypeCode,
    fieldMappings: [{ kind: "fieldRef", sourceFieldRef: { xpath: field.xpath, fieldId: field.id }, destFieldRef: { xpath: field.xpath, fieldId: field.id } }],
  };
  const saved = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT", headers: { "if-match": draft.etag }, body: JSON.stringify({ matchRules: [matchRule], responseActions: [result] }),
  });
  assert.equal(saved.status, 200);
  const published = await apiJson<StubRevision & { apiToken?: string | null }>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}/publish`, {
    method: "POST", headers: { "if-match": saved.body.etag }, body: "{}",
  });
  assert.equal(published.status, 200);
  assert.ok(published.body.apiToken, "publishing an api-technology revision must return a raw, show-once token");
  const activated = await apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/activate`, { method: "POST", body: "{}" });
  assert.equal(activated.status, 200);
  assert.equal(activated.body.status, "answering");
  return { stub: { ...stub, activeRevisionId: published.body.id }, token: published.body.apiToken! };
}

/** Upserts (idempotent) a real, enabled, api-channel External System whose endpoint IS the
 *  Responder's own inbound route and whose own headers carry the live bearer token -- a Data
 *  Feeder pointed at this connection is, structurally, "a Feeder wired to a Responder", exactly
 *  the configuration surface the operator asked to see proven. The token travels in the
 *  Authorization header (the fallback this same spec adds to registerDataResponders.ts) because
 *  ApiAdapter.send() posts the dataset message's own content verbatim as the body, with headers
 *  taken straight from the saved connection. */
async function feederInboundTarget(token: string): Promise<string> {
  const id = "sit_df_api_responder_src";
  const upserted = await apiJson<{ id: string; channel: string }>(`/api/v1/external-systems/${id}`, {
    method: "PUT",
    body: JSON.stringify({ name: "SIT Data Feeder -> Data Responder (api)", channel: "api", endpoint: INTERNAL_INBOUND_URL, headers: { authorization: `Bearer ${token}` }, enabled: true }),
  });
  assert.equal(upserted.status, 200, "could not provision the Feeder-side api External System pointed at the Responder's own inbound route");
  assert.equal(upserted.body.channel, "api");
  return upserted.body.id;
}

const createdFeederIds: string[] = [];
const createdDatasetIds: string[] = [];
const createdStubIds: string[] = [];

test("a Data Feeder wired to a Data Responder's api-technology endpoint completes a genuine, content-verified round trip", async () => {
  const field = await seededField();
  const { stub, token } = await publishedEchoStub(field);
  createdStubIds.push(stub.id);
  const externalSystemId = await feederInboundTarget(token);

  // A real, schema-generated message (not hand-authored JSON) -- this is the exact shape a
  // production Feeder run delivers, and reading its own generated field value back (rather than
  // asserting a literal this test chose) is what proves the value travelled dataset -> Feeder ->
  // JSON over HTTP -> Responder's match engine -> fieldRef mapping -> outbound delivery record
  // unchanged, not merely "a message arrived".
  const datasetName = correlationId("SIT-DFDR-api-dataset");
  const dataset = await apiJson<{ id: string }>("/api/v1/datasets", { method: "POST", body: JSON.stringify({ name: datasetName, messageTypeCode: ENV.messageTypeCode }) });
  assert.ok([200, 201].includes(dataset.status), `dataset create: ${dataset.status}`);
  createdDatasetIds.push(dataset.body.id);
  const assembled = await apiJson<{ count: number }>(`/api/v1/datasets/${dataset.body.id}/assemble`, {
    method: "POST", body: JSON.stringify({ items: [{ kind: "messageType", ref: ENV.messageTypeCode, count: 1 }] }),
  });
  assert.equal(assembled.status, 200, `dataset assemble: ${assembled.status}`);
  assert.equal(assembled.body.count, 1);
  const stored = await apiJson<{ data: Array<{ payload: Record<string, unknown> }> }>(`/api/v1/datasets/${dataset.body.id}/messages`);
  assert.equal(stored.status, 200);
  const encodedValue = stored.body.data[0]?.payload[field.id];
  assert.ok(typeof encodedValue === "string" && encodedValue.length > 0, "the assembled message must carry a real, non-empty value for the matched field");

  const start = new Date(Date.now() + 60_000).toISOString();
  const end = new Date(Date.now() + 62_000).toISOString();
  const feeder = await apiJson<{ id: string }>("/api/v1/data-feeders", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("SIT-DFDR-api-feeder"), description: "IMP-INT002 continuous Feeder -> Responder (api) round trip",
      datasets: [{ datasetId: dataset.body.id, weight: 100 }], repeatCount: 1, sendOrder: "sequential", externalSystemId,
      windowStart: start, windowEnd: end, pacing: { mode: "fixed", intervalSeconds: 0.01 }, spikes: [], seed: 1,
    }),
  });
  assert.equal(feeder.status, 201, `feeder create: ${feeder.status}`);
  createdFeederIds.push(feeder.body.id);

  const started = await apiJson<{ id: string; messageCount: number }>(`/api/v1/data-feeders/${feeder.body.id}/runs`, {
    method: "POST", body: JSON.stringify({ startMode: "now" }),
  });
  assert.equal(started.status, 201, `run start: ${started.status}`);
  assert.equal(started.body.messageCount, 1);

  const finished = await pollUntil(
    async () => apiJson<{ status: string; sent: number; failed: number; blocked: number; testRunId: string }>(`/api/v1/data-feeder-runs/${started.body.id}`),
    (result) => result.status === 200 && ["completed", "failed", "cancelled"].includes(result.body.status),
    { timeoutMs: 15_000, intervalMs: 250 },
  );
  assert.equal(finished.status, 200);
  assert.equal(finished.body.status, "completed", "the Feeder run itself must complete -- the endpoint is the Responder's own live inbound route, always reachable, api needs no broker");
  assert.equal(finished.body.sent, 1, "the one message must be delivered");
  assert.equal(finished.body.failed, 0, "delivering straight to the Responder's inbound route, with a valid bearer token, must never fail");

  // Independent proof, from the RESPONDER's own side, that it genuinely received and processed
  // the message -- not merely that the Feeder's own HTTP call returned 200.
  const deliveries = await pollUntil(
    async () => apiJson<{ data: Delivery[] }>(`/api/v1/data-responders/${stub.id}/deliveries`),
    (result) => result.status === 200 && result.body.data.some((d) => d.status === "sent"),
    { timeoutMs: 10_000, intervalMs: 250 },
  );
  assert.equal(deliveries.status, 200);
  const sentDelivery = deliveries.body.data.find((d) => d.status === "sent");
  assert.ok(sentDelivery, "the Responder must have recorded a real, sent delivery for the Feeder's own message");
  assert.equal(
    sentDelivery!.responseBody?.[field.id], encodedValue,
    "the Responder's echoed field must equal, byte for byte, the exact value the Feeder sent -- proving content and encoding survived the full Feeder -> Responder round trip"
  );
});

after(async () => {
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
