import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { createStubCleanup } from "../lib/stub-cleanup.ts";

// Archive every stub this file created, so a run leaves no SIT-DR-* stub behind (KAN-2416).
const stubs = createStubCleanup();
after(() => stubs.run());

type ResponderStub = { id: string; status: string; etag: string };
type Attachment = { id: string; stubId: string; serviceType: string; serviceId: string; serviceName: string };

test("Data Responder attachments: attach to a Test Suite, reject a duplicate, block delete while attached, then delete cleanly once detached", async () => {
  const name = stubs.name("SIT-DR-attach");

  const stub = await apiJson<ResponderStub>("/api/v1/data-responders", {
    method: "POST",
    body: JSON.stringify({ name, topic: "screening.request.test" }),
  });
  assert.equal(stub.status, 201);

  // Archive is required before delete is even attempted -- checked here, with zero
  // attachments yet, so this genuinely exercises the archive-required path on its own,
  // distinct from the attachment-blocked path tested further down.
  const deleteBeforeArchive = await apiJson<unknown>(`/api/v1/data-responders/${encodeURIComponent(stub.body.id)}`, {
    method: "DELETE",
    headers: { "if-match": stub.body.etag },
  });
  assert.equal(deleteBeforeArchive.status, 409, "deleting a non-archived stub must be refused");

  const archived = await apiJson<ResponderStub>(`/api/v1/data-responders/${encodeURIComponent(stub.body.id)}/archive`, {
    method: "POST",
    headers: { "if-match": stub.body.etag },
    body: "{}",
  });
  assert.equal(archived.status, 200);

  const suite = await apiJson<{ id: string }>("/api/v1/test-suites", {
    method: "POST",
    body: JSON.stringify({ name: stubs.name("SIT-DR-attach-suite") }),
  });
  assert.equal(suite.status, 201);

  const attached = await apiJson<Attachment>(`/api/v1/data-responders/${encodeURIComponent(stub.body.id)}/attachments`, {
    method: "POST",
    body: JSON.stringify({ serviceType: "test_suite", serviceId: suite.body.id, relationship: "exercised-by" }),
  });
  assert.equal(attached.status, 201, "attach should be accepted even on an archived stub");
  assert.equal(attached.body.serviceType, "test_suite");
  assert.equal(attached.body.serviceId, suite.body.id);

  const duplicate = await apiJson<unknown>(`/api/v1/data-responders/${encodeURIComponent(stub.body.id)}/attachments`, {
    method: "POST",
    body: JSON.stringify({ serviceType: "test_suite", serviceId: suite.body.id }),
  });
  assert.equal(duplicate.status, 409, "the same stub+service attached twice must be refused, not silently duplicated");

  const listed = await apiJson<{ data: Attachment[] }>(`/api/v1/data-responders/${encodeURIComponent(stub.body.id)}/attachments`);
  assert.equal(listed.status, 200);
  assert.equal(listed.body.data.length, 1);

  const blockedDelete = await apiJson<{ blockers: { attachments: Attachment[]; pendingDeliveries: number } }>(
    `/api/v1/data-responders/${encodeURIComponent(stub.body.id)}`,
    { method: "DELETE", headers: { "if-match": archived.body.etag } }
  );
  assert.equal(blockedDelete.status, 409, "delete must be blocked while an attachment still exists");
  assert.equal(blockedDelete.body.blockers.attachments.length, 1, "the blocker response should name the attachment");

  const detached = await apiJson<unknown>(`/api/v1/data-responders/${encodeURIComponent(stub.body.id)}/attachments/${encodeURIComponent(attached.body.id)}`, {
    method: "DELETE",
  });
  assert.equal(detached.status, 204);

  const clearedDelete = await apiJson<unknown>(`/api/v1/data-responders/${encodeURIComponent(stub.body.id)}`, {
    method: "DELETE",
    headers: { "if-match": archived.body.etag },
  });
  assert.equal(clearedDelete.status, 204, "delete should succeed once the blocking attachment is gone");

  const getDeleted = await apiJson<unknown>(`/api/v1/data-responders/${encodeURIComponent(stub.body.id)}`);
  assert.equal(getDeleted.status, 200, "a deleted stub is still directly readable (soft delete), same as an archived one");
});

test("Data Responder deliveries: GET returns an empty, well-shaped list for a stub with no inbound traffic yet", async () => {
  const name = stubs.name("SIT-DR-deliveries");
  const stub = await apiJson<ResponderStub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name, topic: "screening.request.test" }) });
  assert.equal(stub.status, 201);
  const deliveries = await apiJson<{ data: unknown[] }>(`/api/v1/data-responders/${encodeURIComponent(stub.body.id)}/deliveries`);
  assert.equal(deliveries.status, 200);
  assert.deepEqual(deliveries.body.data, []);
});

test("Data Responder attachments: an unsupported service type and a service id that doesn't exist are both rejected before any row is written", async () => {
  const name = stubs.name("SIT-DR-attach-invalid");
  const stub = await apiJson<ResponderStub>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name, topic: "t" }) });
  assert.equal(stub.status, 201);

  const unsupported = await apiJson<unknown>(`/api/v1/data-responders/${encodeURIComponent(stub.body.id)}/attachments`, {
    method: "POST",
    body: JSON.stringify({ serviceType: "webhook", serviceId: "x" }),
  });
  assert.equal(unsupported.status, 422);

  const missingService = await apiJson<unknown>(`/api/v1/data-responders/${encodeURIComponent(stub.body.id)}/attachments`, {
    method: "POST",
    body: JSON.stringify({ serviceType: "test_suite", serviceId: "ts_does_not_exist_zzz" }),
  });
  assert.equal(missingService.status, 422);

  const listed = await apiJson<{ data: unknown[] }>(`/api/v1/data-responders/${encodeURIComponent(stub.body.id)}/attachments`);
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body.data, []);
});
