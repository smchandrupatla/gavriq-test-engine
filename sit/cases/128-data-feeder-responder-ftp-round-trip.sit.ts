import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId, expectedDeliveryStatus, pollUntil } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

// IMP-INT002 (KAN-2176): companion to sit/cases/125 (api), 126 (kafka) and 127 (mq). sit/cases/
// 81e-data-responder-ftp-round-trip.sit.ts already states, plainly, that this SIT harness has no
// configured network access to the real pure-ftpd container, so it can only prove the OUTBOUND
// half (test-send -> uploadToFtp) plus the activate/pause/resume/stop lifecycle -- never through
// a real Data Feeder, and never the inbound poll -> match -> respond leg. This file closes that
// gap the same way 126/127 do for Kafka/MQ: a real, saved Data Feeder pointed at a dedicated
// inbound directory, and -- whenever SBE_FTP_URL is genuinely configured -- activation of the
// Responder's own live poll consumer, which must independently pick up the dropped file, match
// it, and echo the field back to a different outbound directory.
//
// Honestly stated limitation (confirmed live, 2026-11-21): SBE_FTP_URL was NOT set on the
// deployed api/worker containers when this file was last run against the shared local stack,
// even though the real pure-ftpd container itself was up -- so the "configured" branch below has
// been written and reviewed but never actually observed passing in this environment. The "not
// configured" branch (both tests) was run live and passes. Setting SBE_FTP_URL and restarting
// api/worker to exercise the configured branch was deliberately not done from this session, for
// the same shared-stack reason sit/cases/126 states for Kafka.

type ResponderStub = { id: string; name: string; status: string; etag: string; technology: string; activeRevisionId: string | null };
type StubRevision = { id: string; stubId: string; state: string; etag: string };
type Delivery = { id: string; actionId: string; status: string; responseBody: Record<string, unknown> | null };

const INBOUND_DIR = "/inbound/sit-feeder-responder-roundtrip";
const RESPONSE_DIR = "/outbound/sit-feeder-responder-roundtrip"; // deliberately a different directory so the Responder's own echo is never re-polled as its own input

async function ftpConfigured(): Promise<boolean> {
  return (await expectedDeliveryStatus("ftp")) === "acknowledged";
}

async function seededField(): Promise<{ id: string; xpath: string }> {
  const fields = await apiJson<{ data: Array<{ id: string; xpath: string }> }>(`/api/v1/message-types/${encodeURIComponent(ENV.messageTypeCode)}/fields`);
  assert.equal(fields.status, 200, "the SIT fixture message type should already be seeded");
  const field = fields.body.data[0];
  assert.ok(field, "the SIT fixture message type should have at least one field");
  return field!;
}

/** Feeder-side: a real, enabled file/ftp-family External System whose directory is the
 *  Responder's own inbound poll path -- the literal "Feeder wired to Responder" configuration.
 *  FTP connections are stored with channel:"file" + family:"ftp" (DeliveryChannel has no "ftp"
 *  literal of its own) -- same convention sit/cases/81e's own fixture already follows. */
async function feederSource(): Promise<string> {
  const id = "sit_df_ftp_responder_src";
  // Trailing slash matters (delivery.ts's uniqueFtpPath doc comment): without it, the endpoint
  // is treated as a FILE path template and the upload lands as a sibling file one level up
  // (e.g. "/inbound/sit-feeder-responder-roundtrip-<unique>.dat" instead of a file inside
  // "/inbound/sit-feeder-responder-roundtrip/") -- confirmed live 2026-11-22, the original cause
  // of this test never finding anything in the directory the poller actually lists.
  const upserted = await apiJson<{ id: string; channel: string }>(`/api/v1/external-systems/${id}`, {
    method: "PUT", body: JSON.stringify({ name: "SIT Data Feeder -> Data Responder (ftp)", channel: "file", endpoint: `${INBOUND_DIR}/`, enabled: true }),
  });
  assert.equal(upserted.status, 200);
  assert.equal(upserted.body.channel, "file");
  return upserted.body.id;
}

async function publishedFtpStub(field: { id: string; xpath: string }): Promise<ResponderStub> {
  const name = correlationId("SIT-DFDR-ftp");
  const stub = (await apiJson<ResponderStub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name, technology: "ftp", topic: INBOUND_DIR }) })).body;
  const draft = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;
  const matchRule = { name: "Field present", condition: { kind: "compare", path: { xpath: field.xpath, fieldId: field.id }, operator: "exists" }, messageTypeCode: ENV.messageTypeCode };
  // ext_ftp ships enabled, file-channel/ftp-family, by default -- used only so
  // checkExternalSystem() accepts a real, family-matching connection; the actual outbound
  // directory is RESPONSE_DIR below, read straight off destination.topic
  // (dataResponderFtpConsumer.ts's sendOne() never reads the chosen external system's own stored
  // endpoint column).
  const receipt = {
    id: "echo-1", kind: "receipt", name: "Echo receipt", deliveryMode: "immediate", messageTypeCode: ENV.messageTypeCode,
    destination: { kind: "externalSystem", externalSystemId: "ext_ftp", topic: RESPONSE_DIR },
    fieldMappings: [{ kind: "fieldRef", sourceFieldRef: { xpath: field.xpath, fieldId: field.id }, destFieldRef: { xpath: field.xpath, fieldId: field.id } }],
  };
  const saved = await apiJson<StubRevision & { etag: string }>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT", headers: { "if-match": draft.etag }, body: JSON.stringify({ topic: INBOUND_DIR, matchRules: [matchRule], responseActions: [receipt] }),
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
  const datasetName = correlationId("SIT-DFDR-ftp-dataset");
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
      name: correlationId("SIT-DFDR-ftp-feeder"), description: "IMP-INT002 continuous Feeder -> Responder (ftp) round trip",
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

test("a Data Feeder wired to a Data Responder's ftp-technology directory reports the correct delivery outcome for the FTP server's current state", async () => {
  const field = await seededField();
  const externalSystemId = await feederSource();
  const ftpReady = await ftpConfigured();

  const { feederId, datasetId, runId } = await runFeederInto(externalSystemId, field);
  createdFeederIds.push(feederId);
  createdDatasetIds.push(datasetId);

  const finished = await pollUntil(
    async () => apiJson<{ status: string; sent: number; failed: number; blocked: number }>(`/api/v1/data-feeder-runs/${runId}`),
    (result) => result.status === 200 && ["completed", "failed", "cancelled"].includes(result.body.status),
    { timeoutMs: 15_000, intervalMs: 250 },
  );
  assert.equal(finished.status, 200);
  assert.equal(finished.body.status, "completed", "a Feeder run must always reach a terminal state, whether or not a real FTP server is configured");
  assert.equal(finished.body.sent, 1, ftpReady ? "with the FTP server configured, the file must be genuinely uploaded" : "with no FTP server configured, delivery.ts's own dev/demo/test simulation still counts as sent, never silently dropped");
  assert.equal(finished.body.failed, 0, "never a silently fabricated failure either");
});

test("Data Responder ftp-technology: activation, and the genuine inbound round trip once an FTP server is configured", async () => {
  const field = await seededField();
  const stub = await publishedFtpStub(field);
  createdStubIds.push(stub.id);
  const ftpReady = await ftpConfigured();

  const activated = await apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/activate`, { method: "POST", body: "{}" });
  if (!ftpReady) {
    assert.equal(activated.status, 422, "activation must refuse plainly when SBE_FTP_URL is unset, never fabricate a live poller");
    return;
  }
  activatedStubIds.push(stub.id);
  assert.equal(activated.status, 200, "activation must succeed for real once the FTP server is actually reachable");
  // Activation records the intent synchronously (status='connecting' on consumer_state) and
  // a background tick flips it to 'polling' once the FTP connection actually succeeds --
  // against a real, freshly-started server this is not instantaneous, so poll the dedicated
  // consumer-status route (the stub's own `status` field is its lifecycle state --
  // draft/active/archived -- not the live connection state) rather than asserting the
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

  // The genuine inbound leg: the Responder's own live poller (polling INBOUND_DIR independently)
  // must pick up the file the Feeder just dropped, match it, and echo the field back to
  // RESPONSE_DIR through a real receipt send.
  const deliveries = await pollUntil(
    async () => apiJson<{ data: Delivery[] }>(`/api/v1/data-responders/${stub.id}/deliveries`),
    (result) => result.status === 200 && result.body.data.some((d) => d.status === "sent"),
    { timeoutMs: 30_000, intervalMs: 1000 },
  );
  const sentDelivery = deliveries.body.data.find((d) => d.status === "sent");
  assert.ok(sentDelivery, "the Responder's live FTP poller must have genuinely received and matched the Feeder's dropped file");
  assert.equal(
    sentDelivery!.responseBody?.[field.id], value,
    "the Responder's echoed field must equal, byte for byte, the exact value the Feeder uploaded -- proving content and encoding survived the full Feeder -> real FTP server -> Responder round trip"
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
