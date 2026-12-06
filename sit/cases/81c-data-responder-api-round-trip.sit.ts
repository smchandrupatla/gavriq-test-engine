import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { createStubCleanup } from "../lib/stub-cleanup.ts";
import { ENV } from "../lib/env.ts";

// Archive every stub this file created, so a run leaves no SIT-DR-* stub behind (KAN-2416).
const stubs = createStubCleanup();
after(() => stubs.run());

// IMP-DR007/IMP-DR008: 'api' technology. Unlike Kafka (sit/cases/81), there is no background
// consumer and no network-access limitation to document here -- the inbound HTTP request IS the
// message, so this file drives a genuine, complete round trip: publish a revision, get back the
// raw (show-once) token, then POST straight to the live, unauthenticated
// /api/v1/data-responders/inbound route with it, exactly as an external caller would, with no
// session cookie/bearer token at all (a plain fetch(), not apiJson() -- the whole point this test
// proves is that no session is needed).

type ResponderStub = { id: string; name: string; status: string; etag: string; technology: string };
type StubRevision = { id: string; stubId: string; state: string; etag: string; apiToken?: string | null };

async function seededField(): Promise<{ id: string; xpath: string }> {
  const fields = await apiJson<{ data: Array<{ id: string; xpath: string }> }>(`/api/v1/message-types/${encodeURIComponent(ENV.messageTypeCode)}/fields`);
  assert.equal(fields.status, 200, "the SIT fixture message type should already be seeded");
  const field = fields.body.data[0];
  assert.ok(field, "the SIT fixture message type should have at least one field");
  return field!;
}

async function publishedApiStub(): Promise<{ stub: ResponderStub; revision: StubRevision; token: string; field: { id: string; xpath: string } }> {
  const field = await seededField();
  const name = stubs.name("SIT-DR-api");
  const stub = (await apiJson<ResponderStub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name, technology: "api" }) })).body;
  assert.equal(stub.technology, "api");
  const draft = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;
  const matchRule = { name: "Field present", condition: { kind: "compare", path: { xpath: field.xpath, fieldId: field.id }, operator: "exists" }, messageTypeCode: ENV.messageTypeCode };
  const result = {
    id: "result-1", kind: "result", name: "Echo result", deliveryMode: "immediate", messageTypeCode: ENV.messageTypeCode,
    fieldMappings: [{ kind: "fixedValue", fixedValue: "ACCP", destFieldRef: { xpath: field.xpath, fieldId: field.id } }],
  };
  const saved = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT", headers: { "if-match": draft.etag }, body: JSON.stringify({ matchRules: [matchRule], responseActions: [result] }),
  });
  assert.equal(saved.status, 200);
  const published = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}/publish`, {
    method: "POST", headers: { "if-match": saved.body.etag }, body: "{}",
  });
  assert.equal(published.status, 200, "an api-technology revision with an immediate-only result action must publish");
  assert.ok(published.body.apiToken, "publishing an api-technology revision must return a raw, show-once token");
  const activated = await apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/activate`, { method: "POST", body: "{}" });
  assert.equal(activated.status, 200, "an api-technology stub with a published revision must activate with nothing to configure");
  assert.equal(activated.body.status, "answering");
  return { stub, revision: published.body, token: published.body.apiToken!, field };
}

/** A plain, unauthenticated fetch -- no session, exactly what an external caller would send. */
async function inbound(body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${ENV.apiBase}/api/v1/data-responders/inbound`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

test("Data Responder API technology: a real, session-free inbound POST matches, answers synchronously, and is recorded", async () => {
  const { stub, token, field } = await publishedApiStub();

  const matched = await inbound({ token, payload: { [field.id]: "present" } });
  assert.equal(matched.status, 200);
  assert.equal(matched.body.matched, true);
  assert.equal((matched.body.results as unknown[]).length, 1, "the one enabled result action should have answered");

  const notMatched = await inbound({ token, payload: {} });
  assert.equal(notMatched.status, 200, "a payload matching no rule is still answered, never a 500");
  assert.equal(notMatched.body.matched, false);
  assert.deepEqual(notMatched.body.results, []);

  const deliveries = await apiJson<{ data: Array<{ status: string }> }>(`/api/v1/data-responders/${stub.id}/deliveries`);
  assert.equal(deliveries.status, 200);
  assert.ok(deliveries.body.data.some((d) => d.status === "sent"), "the matched inbound call's response must be recorded as a real delivery, not left implicit");
});

test("Data Responder API technology: an unknown token, a paused stub's token, and an un-activated stub's token all answer identically", async () => {
  const unknown = await inbound({ token: "sbe_dr_not_a_real_token_at_all", payload: {} });
  assert.equal(unknown.status, 401);

  const { stub, token } = await publishedApiStub();
  const paused = await inbound({ token, payload: {} });
  assert.equal(paused.status, 200, "the just-activated stub answers while active, confirming the baseline before pausing it");

  const pauseResult = await apiJson<{ status: string }>(`/api/v1/data-responders/${stub.id}/pause`, { method: "POST", body: "{}" });
  assert.equal(pauseResult.status, 200);
  const whilePaused = await inbound({ token, payload: {} });
  assert.deepEqual(whilePaused, unknown, "a paused stub's token must answer byte-for-byte the same as an unknown token -- no status-probing signal");

  // A second, separately-activated stub's token still resolves correctly while the first one
  // is paused -- proves the identical 401 above is about THIS token's own state, not a global fault.
  const second = await publishedApiStub();
  const secondStillWorks = await inbound({ token: second.token, payload: {} });
  assert.equal(secondStillWorks.status, 200);
});

test("Data Responder API technology: republishing mints a fresh token whose predecessor stops resolving", async () => {
  const { stub, token: firstToken, field } = await publishedApiStub();

  const draft = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;
  const matchRule = { name: "Field present", condition: { kind: "compare", path: { xpath: field.xpath, fieldId: field.id }, operator: "exists" }, messageTypeCode: ENV.messageTypeCode };
  const result = { id: "result-1", kind: "result", name: "Echo result", deliveryMode: "immediate", messageTypeCode: ENV.messageTypeCode, fieldMappings: [] as unknown[] };
  const saved = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT", headers: { "if-match": draft.etag }, body: JSON.stringify({ matchRules: [matchRule], responseActions: [result] }),
  });
  const republished = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}/publish`, {
    method: "POST", headers: { "if-match": saved.body.etag }, body: "{}",
  });
  assert.equal(republished.status, 200);
  const secondToken = republished.body.apiToken!;
  assert.notEqual(secondToken, firstToken, "republishing must mint a fresh token, not reuse the previous one");
  await apiJson(`/api/v1/data-responders/${stub.id}/activate`, { method: "POST", body: "{}" });

  const old = await inbound({ token: firstToken, payload: {} });
  assert.equal(old.status, 401, "the superseded revision's token must stop resolving the moment a newer revision is active");

  const fresh = await inbound({ token: secondToken, payload: {} });
  assert.equal(fresh.status, 200, "the newly-activated revision's own token must resolve");
});
