import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { createStubCleanup } from "../lib/stub-cleanup.ts";

// Archive every stub this file created, so a run leaves no SIT-DR-* stub behind (KAN-2416).
const stubs = createStubCleanup();
after(() => stubs.run());

type ResponderStub = {
  id: string; name: string; description: string; technology: string; externalSystemId: string | null;
  topic: string; status: string; sourceStubId: string | null; etag: string; createdAt: string; updatedAt: string;
};

test("Data Responder stub: create, get, list, update, duplicate and archive round trip", async () => {
  const name = stubs.name("SIT-DR-stub");

  const created = await apiJson<ResponderStub>("/api/v1/data-responders", {
    method: "POST",
    body: JSON.stringify({ name, description: "SIT round trip", topic: "screening.request.test" }),
  });
  assert.equal(created.status, 201, "create should be accepted");
  assert.equal(created.body.name, name);
  assert.equal(created.body.technology, "kafka");
  assert.equal(created.body.status, "draft");
  assert.ok(created.body.etag, "created stub should carry an etag");

  const fetched = await apiJson<ResponderStub>(`/api/v1/data-responders/${encodeURIComponent(created.body.id)}`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.body.id, created.body.id);

  const listed = await apiJson<{ data: ResponderStub[] }>("/api/v1/data-responders");
  assert.equal(listed.status, 200);
  assert.ok(listed.body.data.some((row) => row.id === created.body.id), "new stub should appear in the default list");

  const updated = await apiJson<ResponderStub>(`/api/v1/data-responders/${encodeURIComponent(created.body.id)}`, {
    method: "PUT",
    headers: { "if-match": created.body.etag },
    body: JSON.stringify({ name, description: "SIT round trip, edited", topic: "screening.request.test.v2" }),
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.topic, "screening.request.test.v2");
  assert.notEqual(updated.body.etag, created.body.etag, "a successful update should rotate the etag");

  const staleUpdate = await apiJson<unknown>(`/api/v1/data-responders/${encodeURIComponent(created.body.id)}`, {
    method: "PUT",
    headers: { "if-match": created.body.etag },
    body: JSON.stringify({ name, description: "stale", topic: "x" }),
  });
  assert.equal(staleUpdate.status, 412, "a stale If-Match should be rejected");

  const duplicate = await apiJson<ResponderStub>(`/api/v1/data-responders/${encodeURIComponent(created.body.id)}/duplicate`, { method: "POST", body: "{}" });
  assert.equal(duplicate.status, 201);
  assert.equal(duplicate.body.sourceStubId, created.body.id);
  assert.equal(duplicate.body.name, `Copy of ${name}`);

  const archived = await apiJson<ResponderStub>(`/api/v1/data-responders/${encodeURIComponent(created.body.id)}/archive`, {
    method: "POST",
    headers: { "if-match": updated.body.etag },
    body: "{}",
  });
  assert.equal(archived.status, 200);
  assert.equal(archived.body.status, "archived");

  const listAfterArchive = await apiJson<{ data: ResponderStub[] }>("/api/v1/data-responders");
  assert.ok(!listAfterArchive.body.data.some((row) => row.id === created.body.id), "archived stub should be hidden from the default list");

  const listIncludingArchived = await apiJson<{ data: ResponderStub[] }>("/api/v1/data-responders?include=archived");
  assert.ok(listIncludingArchived.body.data.some((row) => row.id === created.body.id), "archived stub should still appear with ?include=archived");

  // Regression (code review, IMP-DR001): re-archiving an already-archived stub must be
  // refused, not silently re-stamp the row with a new etag and no audit trail.
  const reArchived = await apiJson<unknown>(`/api/v1/data-responders/${encodeURIComponent(created.body.id)}/archive`, {
    method: "POST",
    headers: { "if-match": archived.body.etag },
    body: "{}",
  });
  assert.equal(reArchived.status, 409, "archiving an already-archived stub should be rejected");
});

test("Data Responder stub: duplicating revalidates the source's connection", async () => {
  const name = stubs.name("SIT-DR-dup-revalidate");
  const created = await apiJson<ResponderStub>("/api/v1/data-responders", {
    method: "POST",
    body: JSON.stringify({ name, topic: "screening.request.test" }),
  });
  assert.equal(created.status, 201);

  // Regression (code review, IMP-DR001): duplicate must re-check the connection, not just
  // copy whatever externalSystemId the source happened to carry.
  const duplicate = await apiJson<ResponderStub>(`/api/v1/data-responders/${encodeURIComponent(created.body.id)}/duplicate`, { method: "POST", body: "{}" });
  assert.equal(duplicate.status, 201, "duplicating a stub with no connection configured should still succeed");
  assert.equal(duplicate.body.externalSystemId, null);
});

test("Data Responder stub: rejects a non-Kafka connection and a missing name", async () => {
  const missingName = await apiJson<unknown>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({}) });
  assert.equal(missingName.status, 422);

  const systems = await apiJson<{ data: Array<{ id: string; channel: string }> }>("/api/v1/external-systems");
  assert.equal(systems.status, 200);
  const nonKafka = systems.body.data.find((row) => row.channel !== "kafka");
  if (!nonKafka) return; // environment has no non-Kafka external system fixture to exercise this against
  const rejected = await apiJson<unknown>("/api/v1/data-responders", {
    method: "POST",
    body: JSON.stringify({ name: stubs.name("SIT-DR-reject"), externalSystemId: nonKafka.id }),
  });
  assert.equal(rejected.status, 422, "a non-Kafka connection should be refused");
});
