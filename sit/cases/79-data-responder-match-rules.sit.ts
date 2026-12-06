import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { createStubCleanup } from "../lib/stub-cleanup.ts";
import { ENV } from "../lib/env.ts";

// Archive every stub this file created, so a run leaves no SIT-DR-* stub behind (KAN-2416).
const stubs = createStubCleanup();
after(() => stubs.run());

type ResponderStub = { id: string; name: string; status: string; etag: string };
type MatchRule = {
  id: string; name: string; enabled: boolean; stopOnMatch: boolean; nullPolicy: string;
  condition: unknown; linkedDefinitionId: string | null; messageTypeCode: string | null;
};
type StubRevision = {
  id: string; stubId: string; revisionNumber: number; state: "draft" | "published" | "superseded";
  externalSystemId: string | null; topic: string; matchRules: MatchRule[]; etag: string;
};
type DryRunResult = { revisionId: string; matchedRuleId: string | null; trace: Array<{ ruleId: string; ruleName: string; outcome: boolean | null; reason?: string }> };
type MessageField = { id: string; xpath: string };

async function seededField(): Promise<MessageField> {
  const fields = await apiJson<{ data: MessageField[] }>(`/api/v1/message-types/${encodeURIComponent(ENV.messageTypeCode)}/fields`);
  assert.equal(fields.status, 200, "the SIT fixture message type should already be seeded");
  const field = fields.body.data[0];
  assert.ok(field, "the SIT fixture message type should have at least one field");
  return field!;
}

test("Data Responder revision: branch a draft, add a match rule, dry run both outcomes, publish, supersede on republish", async () => {
  const field = await seededField();
  const name = stubs.name("SIT-DR-rev");
  const stub = (await apiJson<ResponderStub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name, topic: "screening.request.test" }) })).body;

  const draft1 = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;
  assert.equal(draft1.state, "draft");
  assert.equal(draft1.revisionNumber, 1);

  // A second concurrent draft is refused.
  const secondDraft = await apiJson<unknown>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" });
  assert.equal(secondDraft.status, 409);

  const rule = {
    name: "Field present", enabled: true, stopOnMatch: true, nullPolicy: "false",
    condition: { kind: "compare", path: { xpath: field.xpath, fieldId: field.id }, operator: "exists" },
    messageTypeCode: ENV.messageTypeCode,
  };
  const updated = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft1.id}`, {
    method: "PUT",
    headers: { "if-match": draft1.etag },
    body: JSON.stringify({ topic: "screening.request.test.v2", matchRules: [rule] }),
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.matchRules.length, 1);

  // A sample carrying the field matches; one that omits it does not (operator is "exists").
  const matching = await apiJson<DryRunResult>(`/api/v1/data-responders/${stub.id}/dry-run`, {
    method: "POST", body: JSON.stringify({ revisionId: draft1.id, sampleMessage: { [field.id]: "x" } }),
  });
  assert.equal(matching.status, 200);
  assert.equal(matching.body.matchedRuleId, updated.body.matchRules[0]!.id);
  assert.equal(matching.body.trace[0]!.outcome, true);

  const nonMatching = await apiJson<DryRunResult>(`/api/v1/data-responders/${stub.id}/dry-run`, {
    method: "POST", body: JSON.stringify({ revisionId: draft1.id, sampleMessage: {} }),
  });
  assert.equal(nonMatching.status, 200);
  assert.equal(nonMatching.body.matchedRuleId, null);
  assert.equal(nonMatching.body.trace[0]!.outcome, false);

  const published1 = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft1.id}/publish`, {
    method: "POST", headers: { "if-match": updated.body.etag }, body: "{}",
  });
  assert.equal(published1.status, 200);
  assert.equal(published1.body.state, "published");

  // Publishing an already-published revision is refused.
  const rePublish = await apiJson<unknown>(`/api/v1/data-responders/${stub.id}/revisions/${draft1.id}/publish`, {
    method: "POST", headers: { "if-match": published1.body.etag }, body: "{}",
  });
  assert.equal(rePublish.status, 409);

  // Dry run with no explicit revisionId falls back to the stub's active revision.
  const dryRunNoRevisionId = await apiJson<DryRunResult>(`/api/v1/data-responders/${stub.id}/dry-run`, {
    method: "POST", body: JSON.stringify({ sampleMessage: { [field.id]: "x" } }),
  });
  assert.equal(dryRunNoRevisionId.status, 200);
  assert.equal(dryRunNoRevisionId.body.revisionId, draft1.id);

  // Branch and publish a second revision -- the first must become superseded, never still
  // "published" alongside it.
  const draft2 = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;
  assert.equal(draft2.revisionNumber, 2);
  assert.equal(draft2.matchRules.length, 1, "a new draft branches from the stub's active revision, including its match rules");
  const published2 = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft2.id}/publish`, {
    method: "POST", headers: { "if-match": draft2.etag }, body: "{}",
  });
  assert.equal(published2.status, 200);
  assert.equal(published2.body.state, "published");

  const firstAfter = await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions/${draft1.id}`);
  assert.equal(firstAfter.body.state, "superseded");
});

test("Data Responder revision: invalid condition and stale etag are rejected", async () => {
  const name = stubs.name("SIT-DR-rev-invalid");
  const stub = (await apiJson<ResponderStub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name }) })).body;
  const draft = (await apiJson<StubRevision>(`/api/v1/data-responders/${stub.id}/revisions`, { method: "POST", body: "{}" })).body;

  const badCondition = await apiJson<unknown>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT",
    headers: { "if-match": draft.etag },
    body: JSON.stringify({ topic: "t", matchRules: [{ name: "bad", condition: { kind: "not-a-real-kind" } }] }),
  });
  assert.equal(badCondition.status, 422);

  const staleUpdate = await apiJson<unknown>(`/api/v1/data-responders/${stub.id}/revisions/${draft.id}`, {
    method: "PUT",
    headers: { "if-match": '"not-the-real-etag"' },
    body: JSON.stringify({ topic: "t", matchRules: [] }),
  });
  assert.equal(staleUpdate.status, 412);

  const dryRunNoRevision = await apiJson<unknown>(`/api/v1/data-responders/${stub.id}/dry-run`, { method: "POST", body: JSON.stringify({ sampleMessage: {} }) });
  assert.equal(dryRunNoRevision.status, 200, "a draft with no match rules yet still dry-runs cleanly (an empty trace, no match)");
});
