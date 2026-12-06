import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

// KAN-2433 (uniform list framework, L2b) on the deployed stack: what a person saved for a list --
// columns, sort, page size, and named views -- round-trips per user; another credential cannot see it;
// an API key is refused (these are a person's own screen settings); hostile list keys never reach the
// database. Everything created is removed at the end.

type Row = Record<string, unknown>;
const suffix = Math.random().toString(16).slice(2, 8);
const LIST = `zz-sit-list-${suffix}`;
const BASE = `/api/v1/user-prefs/lists/${LIST}`;

async function anonymous(method: string, path: string, body?: unknown) {
  const res = await fetch(`${ENV.apiBase}${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  return res.status;
}

test("LF-API1 saved columns, sort and page size round-trip, replace as a whole, and reset by delete", async () => {
  assert.equal((await apiJson<{ data: unknown }>(BASE)).body.data, null, "nothing saved yet means the list's defaults");
  const created = await apiJson<{ data: Row }>(BASE, { method: "PUT", body: JSON.stringify({ columns: ["name", "status", "updated_at"], sort: [{ key: "updated_at", dir: "desc" }, { key: "name", dir: "asc" }], pageSize: 25 }) });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.data.columns, ["name", "status", "updated_at"], "the saved order is the display order");
  const replaced = await apiJson<{ data: Row }>(BASE, { method: "PUT", body: JSON.stringify({ columns: ["status"] }) });
  assert.equal(replaced.status, 200);
  assert.deepEqual([replaced.body.data.sort, replaced.body.data.pageSize], [[], null], "PUT replaces the whole choice");
  const listed = await apiJson<{ data: Array<{ listKey: string }> }>("/api/v1/user-prefs/lists");
  assert.ok(listed.body.data.some((p) => p.listKey === LIST));
  assert.equal((await apiJson(BASE, { method: "PUT", body: JSON.stringify({ pageSize: 1 }) })).status, 422);
  assert.equal((await apiJson(BASE, { method: "PUT", body: JSON.stringify({ owner_user_id: "someone-else" }) })).status, 422, "the owner is never taken from the request");
  assert.equal((await apiJson(BASE, { method: "DELETE" })).status, 200);
  assert.equal((await apiJson(BASE, { method: "DELETE" })).status, 404, "a second reset finds nothing to remove");
});

test("LF-API2 saved views: create with a default, rename, replace the definition, one default per list, delete", async () => {
  const a = await apiJson<{ data: Row }>(`${BASE}/views`, { method: "POST", body: JSON.stringify({ name: "Active", isDefault: true, definition: { q: "name*", filters: [{ col: "status", op: "in", value: ["active"] }], sort: [{ key: "name", dir: "asc" }], columns: ["name", "status"] } }) });
  assert.equal(a.status, 201);
  const b = await apiJson<{ data: Row }>(`${BASE}/views`, { method: "POST", body: JSON.stringify({ name: "Everything", isDefault: true, definition: {} }) });
  assert.equal(b.status, 201);
  const list = await apiJson<{ data: Row[] }>(`${BASE}/views`);
  assert.deepEqual(list.body.data.map((v) => [v.name, v.isDefault]), [["Everything", true], ["Active", false]]);
  assert.equal((await apiJson(`${BASE}/views`, { method: "POST", body: JSON.stringify({ name: "ACTIVE", definition: {} }) })).status, 409, "a view name is unique per list, ignoring case");
  const renamed = await apiJson<{ data: Row }>(`${BASE}/views/${String(a.body.data.id)}`, { method: "PATCH", body: JSON.stringify({ name: "Active only" }) });
  assert.equal(renamed.body.data.name, "Active only");
  assert.deepEqual((renamed.body.data.definition as Row).filters, [{ col: "status", op: "in", value: ["active"] }], "a partial update keeps the rest");
  assert.equal((await apiJson(`${BASE}/views`, { method: "POST", body: JSON.stringify({ name: "Bad", definition: { filters: [{ col: "a", op: "like", value: "x" }] } }) })).status, 422);
  for (const id of [String(a.body.data.id), String(b.body.data.id)]) assert.equal((await apiJson(`${BASE}/views/${id}`, { method: "DELETE" })).status, 200);
  assert.equal((await apiJson(`${BASE}/views/${String(a.body.data.id)}`)).status, 404, "a deleted view is gone");
});

test("LF-API3 the routes need a session, refuse an API key, and refuse a hostile list key", async () => {
  assert.equal(await anonymous("GET", BASE), 401);
  assert.equal(await anonymous("PUT", BASE, { pageSize: 25 }), 401);
  const key = await apiJson<{ data: { id: string; secret: string } }>("/api/v1/api-keys", { method: "POST", body: JSON.stringify({ name: `sit list prefs ${suffix}` }) });
  assert.equal(key.status, 201);
  try {
    const res = await fetch(`${ENV.apiBase}${BASE}`, { headers: { authorization: `Bearer ${key.body.data.secret}` }, signal: AbortSignal.timeout(15000) });
    assert.equal(res.status, 403, "an API key has no screen settings");
  } finally {
    await apiJson(`/api/v1/api-keys/${key.body.data.id}`, { method: "DELETE" });
  }
  for (const hostile of ["Bad%20Key", encodeURIComponent("a'; DROP TABLE user_list_prefs;--"), "x".repeat(81), "..%2f..%2fetc"]) {
    const res = await apiJson(`/api/v1/user-prefs/lists/${hostile}`);
    assert.ok([404, 422].includes(res.status), `${hostile}: ${res.status}`);
  }
});
