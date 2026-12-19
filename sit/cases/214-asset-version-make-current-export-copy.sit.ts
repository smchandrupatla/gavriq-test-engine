import { test, after } from "node:test";
import assert from "node:assert/strict";
import { apiFetch, apiJson, correlationId } from "../lib/client.ts";
import { must } from "../lib/must.ts";

// KAN-2534 (part of KAN-2525): Make current, Export and Save as new asset on a stored version,
// through the real API on one asset type that supports a restore (a detection rule). A rule is
// edited three times (v1..v4 counting its creation), then v2 is made current: the rule gets its
// OWN new version v5 (a copy of v2), v3 and v4 stay in the list, and the audit trail carries
// asset.version.made_current. Export returns v2's saved state as a JSON attachment and audits
// asset.version.exported; saved-as-new records the copy's id (audit asset.version.saved_as_new)
// and refuses an id with characters outside the allowed set.
// Not covered here: the buttons themselves (the panel's own tests, tests/asset-activity-panel-ui.test.ts,
// and the Selenium cases 125/141 drive them) and a version stored as too large (unit-tested).

type Rule = { id: string; etag: string; description?: string };
type Version = { id: string; versionNumber: number; isCurrent: boolean; after: Record<string, unknown> | null };
type AuditRow = { action: string; resource_id: string; after_state?: Record<string, unknown> | null };

const TYPE = "pain.001.001.09";
const AMOUNT = { xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Amt/InstdAmt", fieldId: "instdAmt" };
const CONDITION = { kind: "compare", path: AMOUNT, operator: "between", values: [9000, 9999.99] };
const createdIds: string[] = [];

after(async () => {
  for (const id of createdIds) {
    const fresh = await apiJson<{ data: Rule }>(`/api/v1/rules/${id}`);
    if (fresh.status === 200) await apiJson(`/api/v1/rules/${id}`, { method: "DELETE", headers: { "if-match": fresh.body.data.etag } });
  }
});

async function auditActions(id: string): Promise<string[]> {
  const res = await apiJson<{ data: AuditRow[] }>(`/api/v1/audit?resourceType=detection_rule&resourceId=${encodeURIComponent(id)}&pageSize=200`);
  assert.equal(res.status, 200);
  return res.body.data.map((r) => r.action);
}

test("make current adds a new version and keeps the others; export is a JSON attachment; saved-as-new is audited; all three are audited", async () => {
  const name = correlationId("SIT-KAN2534");
  const created = await apiJson<Rule>("/api/v1/rules", { method: "POST", body: JSON.stringify({ name, category: "aml", severity: "high", condition: CONDITION, messageTypeCode: TYPE }) });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const id = created.body.id;
  createdIds.push(id);
  let etag = created.body.etag;
  for (let i = 1; i <= 3; i += 1) {
    const put = await apiJson<Rule>(`/api/v1/rules/${id}`, { method: "PUT", headers: { "if-match": etag }, body: JSON.stringify({ name, category: "aml", severity: "high", condition: CONDITION, messageTypeCode: TYPE, description: `edit ${i}` }) });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    etag = put.body.etag;
  }

  const read = async () => {
    const res = await apiJson<{ data: Version[]; meta: { supportsRestore: boolean } }>(`/api/v1/rules/${id}/versions`);
    assert.equal(res.status, 200);
    return res.body;
  };
  const before = await read();
  assert.equal(before.meta.supportsRestore, true);
  const byNumber = [...before.data].sort((a, b) => a.versionNumber - b.versionNumber);
  assert.deepEqual(byNumber.map((v) => v.versionNumber), [1, 2, 3, 4], "creation plus three edits");
  const v2 = must(byNumber[1], "version 2");
  assert.equal(v2.after?.description, "edit 1");

  // Export v2: JSON attachment named after the type, id and number.
  const exportRes = await apiFetch(`/api/v1/rules/${id}/versions/${v2.id}/export`);
  assert.equal(exportRes.status, 200);
  assert.match(exportRes.headers.get("content-disposition") ?? "", /attachment;.*v2\.json/);
  assert.match(exportRes.headers.get("content-type") ?? "", /application\/json/);
  const exported = (await exportRes.json()) as { versionNumber: number; resourceId: string; snapshot: Record<string, unknown> };
  assert.equal(exported.versionNumber, 2);
  assert.equal(exported.resourceId, id);
  assert.equal(exported.snapshot.description, "edit 1");
  assert.equal((await apiJson(`/api/v1/rules/${id}/versions/nope-${id}/export`)).status, 404, "an unknown version cannot be exported");

  // Make v2 current: a NEW version v5 that copies v2; v3 and v4 stay.
  const made = await apiJson(`/api/v1/rules/${id}/versions/${v2.id}/restore`, { method: "POST", body: "{}" });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const after1 = await read();
  const numbers = [...after1.data].map((v) => v.versionNumber).sort((a, b) => a - b);
  assert.deepEqual(numbers, [1, 2, 3, 4, 5], "v3 and v4 are kept and the copy is v5");
  const v5 = must(after1.data.find((v) => v.versionNumber === 5), "version 5");
  assert.equal(v5.isCurrent, true, "the copy is the current version");
  assert.equal(v5.after?.description, "edit 1", "v5 holds v2's saved state");
  const live = await apiJson<{ data: Rule }>(`/api/v1/rules/${id}`);
  assert.equal(live.body.data.description, "edit 1", "the live rule matches v2");

  // Save as new: the browser reports the copy's id; a bad id is refused.
  const copyId = `drl_sit_${Date.now().toString(36)}`;
  const recorded = await apiJson<{ data: { recorded: boolean } }>(`/api/v1/rules/${id}/versions/${v2.id}/saved-as-new`, { method: "POST", body: JSON.stringify({ newResourceId: copyId }) });
  assert.equal(recorded.status, 200);
  assert.equal(recorded.body.data.recorded, true);
  assert.equal((await apiJson(`/api/v1/rules/${id}/versions/${v2.id}/saved-as-new`, { method: "POST", body: JSON.stringify({ newResourceId: "bad id/with spaces" }) })).status, 422);
  assert.equal((await apiJson(`/api/v1/rules/${id}/versions/nope-${id}/saved-as-new`, { method: "POST", body: JSON.stringify({ newResourceId: copyId }) })).status, 404);

  const actions = await auditActions(id);
  for (const wanted of ["asset.version.made_current", "asset.version.exported", "asset.version.saved_as_new"]) assert.ok(actions.includes(wanted), `the audit trail has ${wanted}`);
});
