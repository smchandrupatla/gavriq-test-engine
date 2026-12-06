import { must } from "../lib/must.ts";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { createStubCleanup } from "../lib/stub-cleanup.ts";
import { ENV } from "../lib/env.ts";

// KAN-2465 (Story KAN-2409): the Test stubs detail page and wizard step 4 now tell the truth about an
// API stub: it answers only while activated. This pins the live facts those screens read -- a published,
// never-activated API stub is `not_activated` and its inbound route answers 401; after Activate it is
// `answering` and answers; after Pause it is `paused` and answers 401 again; Resume brings it back.

const stubs = createStubCleanup();
after(() => stubs.run());

type ResponderStub = { id: string; technology: string };
type StubRevision = { id: string; etag: string; apiToken?: string | null };
type ConsumerStatus = { activated: boolean; status: string };

async function publishedApiStub(): Promise<{ stub: ResponderStub; token: string }> {
  const fields = await apiJson<{ data: Array<{ id: string; xpath: string }> }>(`/api/v1/message-types/${encodeURIComponent(ENV.messageTypeCode)}/fields`);
  assert.equal(fields.status, 200, "the SIT fixture message type should already be seeded");
  const field = must(fields.body.data[0], "fields.body.data[0]");
  const stub = (await apiJson<ResponderStub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name: stubs.name("SIT-DR-api-state"), technology: "api" }) })).body;
  const draft = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;
  const rule = { name: "Field present", condition: { kind: "compare", path: { xpath: field.xpath, fieldId: field.id }, operator: "exists" }, messageTypeCode: ENV.messageTypeCode };
  const result = { id: "result-1", kind: "result", name: "Echo result", deliveryMode: "immediate", messageTypeCode: ENV.messageTypeCode, fieldMappings: [{ kind: "fixedValue", fixedValue: "ACCP", destFieldRef: { xpath: field.xpath, fieldId: field.id } }] };
  const saved = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, { method: "PUT", headers: { "if-match": draft.etag }, body: JSON.stringify({ matchRules: [rule], responseActions: [result] }) });
  assert.equal(saved.status, 200);
  const published = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}/publish`, { method: "POST", headers: { "if-match": saved.body.etag }, body: "{}" });
  assert.equal(published.status, 200);
  assert.ok(published.body.apiToken);
  return { stub, token: published.body.apiToken };
}

async function inboundStatus(token: string): Promise<number> {
  const res = await fetch(`${ENV.apiBase}/api/v1/data-responders/inbound`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, payload: {} }), signal: AbortSignal.timeout(10_000) });
  return res.status;
}

async function consumerStatus(id: string): Promise<ConsumerStatus> {
  const res = await apiJson<ConsumerStatus>(`/api/v1/data-responders/${id}/consumer-status`);
  assert.equal(res.status, 200, "consumer-status answers for an API stub too");
  return res.body;
}

test("an API stub is published but not answering until activated; pause stops it, resume restarts it", async () => {
  const { stub, token } = await publishedApiStub();
  assert.deepEqual(await consumerStatus(stub.id), { activated: false, status: "not_activated", revisionId: null, lastError: null });
  assert.equal(await inboundStatus(token), 401, "published but never activated: the inbound route refuses the token");

  assert.equal((await apiJson(`/api/v1/data-responders/${stub.id}/activate`, { method: "POST", body: "{}" })).status, 200);
  assert.equal((await consumerStatus(stub.id)).status, "answering");
  assert.equal(await inboundStatus(token), 200);

  assert.equal((await apiJson(`/api/v1/data-responders/${stub.id}/pause`, { method: "POST", body: "{}" })).status, 200);
  assert.equal((await consumerStatus(stub.id)).status, "paused");
  assert.equal(await inboundStatus(token), 401, "paused: refused again");

  assert.equal((await apiJson(`/api/v1/data-responders/${stub.id}/resume`, { method: "POST", body: "{}" })).status, 200);
  assert.equal((await consumerStatus(stub.id)).status, "answering");
  assert.equal(await inboundStatus(token), 200);
});
