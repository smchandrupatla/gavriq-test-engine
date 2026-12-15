import { test, after } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";
import { must } from "../lib/must.ts";

// KAN-2543 (part of KAN-2525): Make current on message definitions, test cases and test suites,
// through the real API. Each asset is created (v1), edited (v2), then v1 is made current: the
// content comes back, the restore is a NEW version (v3) of its own, v2 stays in the list and the
// History carries asset.version.made_current. Content only: a definition's status stays what it
// was, a test case's visibility stays what it was. A suite version naming a test case that has
// since been deleted is refused with 422 and the suite is unchanged.
// Not covered here: the Make current button and its confirmation (the panel's tests,
// tests/asset-activity-panel-ui.test.ts) and the patch mapping (tests/version-restore.test.ts).

type Version = { id: string; versionNumber: number; isCurrent: boolean };
type Entry = { action: string };

const cleanups: Array<() => Promise<void>> = [];
after(async () => { for (const clean of cleanups.reverse()) await clean().catch(() => undefined); });

async function versions(base: string, id: string): Promise<{ list: Version[]; supportsRestore: boolean }> {
  const res = await apiJson<{ data: Version[]; meta: { supportsRestore: boolean } }>(`${base}/${id}/versions`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { list: [...res.body.data].sort((a, b) => a.versionNumber - b.versionNumber), supportsRestore: res.body.meta.supportsRestore };
}

async function historyActions(base: string, id: string): Promise<string[]> {
  const res = await apiJson<{ data: Entry[] }>(`${base}/${id}/history`);
  assert.equal(res.status, 200);
  return res.body.data.map((e) => e.action);
}

async function makeCurrent(base: string, id: string, versionId: string) {
  return apiJson(`${base}/${id}/versions/${versionId}/restore`, { method: "POST", body: "{}" });
}

test("a message definition: v1 made current restores its content, never its status, and adds v3", async () => {
  const name = correlationId("SIT-KAN2543-def");
  const created = await apiJson<{ id: string; etag: string }>("/api/v1/definitions", { method: "POST", body: JSON.stringify({ name, description: "first", status: "active" }) });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.id;
  cleanups.push(async () => { await apiJson(`/api/v1/definitions/${id}`, { method: "DELETE" }); });

  const edited = await apiJson<{ etag: string }>(`/api/v1/definitions/${id}`, { method: "PUT", headers: { "if-match": created.body.etag }, body: JSON.stringify({ name: `${name} edited`, description: "second", status: "draft" }) });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));

  const before = await versions("/api/v1/definitions", id);
  assert.equal(before.supportsRestore, true, "definitions now support Make current");
  assert.deepEqual(before.list.map((v) => v.versionNumber), [1, 2]);

  const restored = await makeCurrent("/api/v1/definitions", id, must(before.list[0], "the first version before").id);
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  const now = await apiJson<{ name: string; description: string; status: string }>(`/api/v1/definitions/${id}`);
  assert.equal(now.body.name, name);
  assert.equal(now.body.description, "first");
  assert.equal(now.body.status, "draft", "status is not restored: making a version current never publishes or unpublishes");

  const after3 = await versions("/api/v1/definitions", id);
  assert.deepEqual(after3.list.map((v) => v.versionNumber), [1, 2, 3], "the restore is a new version; v2 stays");
  assert.ok((await historyActions("/api/v1/definitions", id)).includes("asset.version.made_current"));
});

test("a test case: v1 made current restores its content, never its visibility", async () => {
  const name = correlationId("SIT-KAN2543-case");
  const created = await apiJson<{ id: string; etag: string; visibility?: string }>("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name, objective: "first", status: "active" }) });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const id = created.body.id;
  cleanups.push(async () => {
    const fresh = await apiJson<{ data: { etag: string } }>(`/api/v1/test-cases/${id}`);
    await apiJson(`/api/v1/test-cases/${id}`, { method: "DELETE", headers: { "if-match": fresh.body.data.etag } });
  });

  const edited = await apiJson<{ data: { etag: string } }>(`/api/v1/test-cases/${id}`, { method: "PUT", headers: { "if-match": created.body.etag }, body: JSON.stringify({ name: `${name} edited`, objective: "second", visibility: "Private" }) });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));

  const before = await versions("/api/v1/test-cases", id);
  assert.equal(before.supportsRestore, true, "test cases now support Make current");
  const v1 = must(before.list[0], "the first version before");
  const restored = await makeCurrent("/api/v1/test-cases", id, v1.id);
  assert.equal(restored.status, 200, JSON.stringify(restored.body));

  const now = await apiJson<{ data: { name: string; objective: string; visibility: string } }>(`/api/v1/test-cases/${id}`);
  assert.equal(now.body.data.name, name);
  assert.equal(now.body.data.objective, "first");
  assert.equal(now.body.data.visibility, "Private", "visibility is not restored: making a version current never changes who can see it");

  const after3 = await versions("/api/v1/test-cases", id);
  assert.ok(after3.list.length > before.list.length, "the restore added a version of its own");
  assert.ok((await historyActions("/api/v1/test-cases", id)).includes("asset.version.made_current"));
});

test("a test suite: v1 made current restores name and cases; a version naming a deleted case is refused and changes nothing", async () => {
  const stamp = correlationId("SIT-KAN2543-suite");
  const caseA = await apiJson<{ id: string }>("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: `${stamp} A`, status: "active" }) });
  const caseB = await apiJson<{ id: string }>("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: `${stamp} B`, status: "active" }) });
  assert.equal(caseA.status, 200);
  assert.equal(caseB.status, 200);
  const dropCase = async (id: string) => {
    const fresh = await apiJson<{ data: { etag: string } }>(`/api/v1/test-cases/${id}`);
    if (fresh.status === 200) await apiJson(`/api/v1/test-cases/${id}`, { method: "DELETE", headers: { "if-match": fresh.body.data.etag } });
  };
  cleanups.push(() => dropCase(caseA.body.id));
  cleanups.push(() => dropCase(caseB.body.id));

  const created = await apiJson<{ id: string; etag: string }>("/api/v1/test-suites", { method: "POST", body: JSON.stringify({ name: stamp, caseIds: [caseA.body.id] }) });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.id;
  cleanups.push(async () => {
    const fresh = await apiJson<{ data: { etag: string } }>(`/api/v1/test-suites/${id}`);
    await apiJson(`/api/v1/test-suites/${id}`, { method: "DELETE", headers: { "if-match": fresh.body.data.etag } });
  });
  const edited = await apiJson(`/api/v1/test-suites/${id}`, { method: "PUT", headers: { "if-match": created.body.etag }, body: JSON.stringify({ name: `${stamp} edited`, caseIds: [caseA.body.id, caseB.body.id] }) });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));

  const before = await versions("/api/v1/test-suites", id);
  assert.equal(before.supportsRestore, true, "test suites now support Make current");
  const restored = await makeCurrent("/api/v1/test-suites", id, must(before.list[0], "the first version before").id);
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  const now = await apiJson<{ data: { name: string; case_ids: string[] } }>(`/api/v1/test-suites/${id}`);
  assert.equal(now.body.data.name, stamp);
  assert.deepEqual(now.body.data.case_ids, [caseA.body.id]);
  assert.ok((await historyActions("/api/v1/test-suites", id)).includes("asset.version.made_current"));

  // Delete case A (the delete itself removes it from every suite), then try to make the version that
  // names it current again: refused, and the refusal changes nothing.
  await dropCase(caseA.body.id);
  const second = await versions("/api/v1/test-suites", id);
  const refused = await makeCurrent("/api/v1/test-suites", id, must(second.list[0], "the first version of the second state").id);
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.match(JSON.stringify(refused.body), /unknown drill ids/);
  const unchanged = await apiJson<{ data: { name: string; case_ids: string[] } }>(`/api/v1/test-suites/${id}`);
  assert.deepEqual(unchanged.body.data.case_ids, [], "the deleted case is gone from the suite and the refused restore did not bring it back");
  assert.equal(unchanged.body.data.name, stamp, "nor did it change the name");
  assert.equal((await versions("/api/v1/test-suites", id)).list.length, second.list.length, "no version was added by the refused restore");
});
