import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { createStubCleanup } from "../lib/stub-cleanup.ts";
import { ENV } from "../lib/env.ts";

// Archive every stub this file created, so a run leaves no SIT-DR-* stub behind (KAN-2416).
const stubs = createStubCleanup();
after(() => stubs.run());

type ResponderStub = { id: string; name: string; status: string; etag: string };
type FieldMapping = { kind: string; sourceFieldRef?: unknown; fixedValue?: unknown; destFieldRef: unknown };
type ResponseAction = {
  id: string; kind: string; name: string; deliveryMode: string; delayMs: number | null; dependsOnActionId: string | null;
  destination: { kind: string; externalSystemId: string | null; topic: string | null };
  responseSchemaRef: { definitionId: string | null; messageTypeCode: string | null } | null;
  fieldMappings: FieldMapping[];
};
type StubRevision = { id: string; stubId: string; revisionNumber: number; state: string; externalSystemId: string | null; topic: string; responseActions: ResponseAction[]; etag: string };
type PreviewResult = { actionId: string; payload: Record<string, unknown>; problems: Array<{ mappingIndex: number; message: string }> };
type MessageField = { id: string; xpath: string };

async function seededField(): Promise<MessageField> {
  const fields = await apiJson<{ data: MessageField[] }>(`/api/v1/message-types/${encodeURIComponent(ENV.messageTypeCode)}/fields`);
  assert.equal(fields.status, 200, "the SIT fixture message type should already be seeded");
  const field = fields.body.data[0];
  assert.ok(field, "the SIT fixture message type should have at least one field");
  return field!;
}

test("Data Responder response actions: save, preview a resolving mapping, publish", async () => {
  const field = await seededField();
  const name = stubs.name("SIT-DR-resp");
  const stub = (await apiJson<ResponderStub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name, topic: "screening.request.test" }) })).body;
  const draft = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;

  const receipt = {
    id: "receipt-1", kind: "receipt", name: "Receipt", deliveryMode: "immediate",
    fieldMappings: [{ kind: "fixedValue", fixedValue: "ACCP", destFieldRef: { xpath: field.xpath, fieldId: field.id } }],
  };
  const result = {
    id: "result-1", kind: "result", name: "Result", deliveryMode: "dependent", dependsOnActionId: "receipt-1",
    messageTypeCode: ENV.messageTypeCode,
    fieldMappings: [{ kind: "fieldRef", sourceFieldRef: { xpath: field.xpath, fieldId: field.id }, destFieldRef: { xpath: field.xpath, fieldId: field.id } }],
  };
  const saved = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT", headers: { "if-match": draft.etag }, body: JSON.stringify({ topic: "screening.request.test.v2", responseActions: [receipt, result] }),
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.responseActions.length, 2);
  const savedReceipt = saved.body.responseActions.find((a) => a.kind === "receipt")!;
  const savedResult = saved.body.responseActions.find((a) => a.kind === "result")!;
  assert.equal(savedResult.dependsOnActionId, savedReceipt.id, "dependsOnActionId must resolve to the receipt's real, freshly-generated id, not the client-supplied placeholder");

  // Preview the receipt: fixedValue needs no inbound catalogue, so even with an empty sample
  // message this must resolve cleanly (no destCatalog chosen for the receipt either here, so a
  // problem is expected and reported -- not a crash).
  const previewReceipt = await apiJson<PreviewResult>(`/api/v1/data-responders/${stub.id}/preview-response`, {
    method: "POST", body: JSON.stringify({ revisionId: draft.id, actionId: savedReceipt.id, sampleMessage: {} }),
  });
  assert.equal(previewReceipt.status, 200);
  assert.equal(previewReceipt.body.problems.length, 1, "no destination schema was chosen for the receipt, so the mapping is reported, not silently guessed");

  // Preview the result: this one has a real messageTypeCode, and its fieldRef mapping reads
  // from the same fixture field it writes to -- must resolve with no problems.
  const previewResult = await apiJson<PreviewResult>(`/api/v1/data-responders/${stub.id}/preview-response`, {
    method: "POST", body: JSON.stringify({ revisionId: draft.id, actionId: savedResult.id, sampleMessage: { [field.id]: "a value" } }),
  });
  assert.equal(previewResult.status, 200);
  assert.deepEqual(previewResult.body.problems, []);
  assert.equal(previewResult.body.payload[field.id], "a value");

  // Publish must still refuse: the receipt action has a mapping but no responseSchemaRef chosen
  // (the receipt's own schema was deliberately left unset above) -- the result action alone
  // resolving is not enough.
  const rejectedPublish = await apiJson<unknown>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}/publish`, {
    method: "POST", headers: { "if-match": saved.body.etag }, body: "{}",
  });
  assert.equal(rejectedPublish.status, 422, "publish must refuse while the receipt action has mappings but no schema chosen");

  // Fix it: give the receipt the same seeded message type, then publish succeeds. Resend both
  // actions with their ORIGINAL client-supplied ids ("receipt-1"/"result-1") unchanged -- a full
  // save resolves dependsOnActionId against the OTHER actions' ids/clientRefs present in this
  // SAME request, never against a previous save's real server id, so result's own
  // dependsOnActionId: "receipt-1" (already set on the `result` object) must stay exactly as is.
  const fixed = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT",
    headers: { "if-match": saved.body.etag },
    body: JSON.stringify({
      topic: "screening.request.test.v2",
      responseActions: [{ ...receipt, messageTypeCode: ENV.messageTypeCode }, result],
    }),
  });
  assert.equal(fixed.status, 200);
  const published = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}/publish`, {
    method: "POST", headers: { "if-match": fixed.body.etag }, body: "{}",
  });
  assert.equal(published.status, 200);
  assert.equal(published.body.state, "published");
});

test("Data Responder response actions: a dependsOnActionId cycle is rejected at save, and publish refuses a non-Kafka destination", async () => {
  const name = stubs.name("SIT-DR-resp-invalid");
  const stub = (await apiJson<ResponderStub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name }) })).body;
  const draft = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;

  const a = { id: "a", kind: "result", deliveryMode: "dependent", dependsOnActionId: "b" };
  const b = { id: "b", kind: "result", deliveryMode: "dependent", dependsOnActionId: "a" };
  const cyclic = await apiJson<unknown>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT", headers: { "if-match": draft.etag }, body: JSON.stringify({ topic: "t", responseActions: [a, b] }),
  });
  assert.equal(cyclic.status, 422);

  const systems = await apiJson<{ data: Array<{ id: string; channel: string }> }>("/api/v1/external-systems");
  assert.equal(systems.status, 200);
  const nonKafka = systems.body.data.find((row) => row.channel !== "kafka");
  if (!nonKafka) return; // environment has no non-Kafka external system fixture to exercise this against

  const badDestination = { id: "c", kind: "result", deliveryMode: "immediate", destination: { externalSystemId: nonKafka.id } };
  const saved = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT", headers: { "if-match": draft.etag }, body: JSON.stringify({ topic: "t", responseActions: [badDestination] }),
  });
  assert.equal(saved.status, 200, "a draft with an invalid destination must still save -- only publish is strict");
  const rejected = await apiJson<unknown>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}/publish`, {
    method: "POST", headers: { "if-match": saved.body.etag }, body: "{}",
  });
  assert.equal(rejected.status, 422, "a non-Kafka destination must block publish, the same as the revision's own connection");
});
