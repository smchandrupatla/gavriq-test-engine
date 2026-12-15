import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";
import { must } from "../lib/must.ts";

// KAN-2500 (UC-configurationUsers, UC-api-keys): acting on a user who is an administrator needs
// role:admin. A key scoped only to users:reset-password / users:write may administer ordinary
// members but must not reset an administrator's password, edit, delete or sign them out. Two
// throwaway accounts are created through the SIT session: an ordinary member and a second
// administrator (holding the Admin system role). Keys and users are removed at the end.

const suffix = Math.random().toString(16).slice(2, 8);
type Json = { id?: string; etag?: unknown; error?: { message?: string }; temporaryPassword?: unknown; [key: string]: unknown };
const keys: string[] = [];
const users: string[] = [];
let tenantId = "";

async function withKey(secret: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    method, headers: { "content-type": "application/json", "x-api-key": secret, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Json };
}

async function makeKey(scopes: string[]) {
  const created = await apiJson<{ data: { id: string; secret: string } }>("/api/v1/api-keys", { method: "POST", body: JSON.stringify({ name: `sit kan-2500 ${suffix} ${scopes.join("+")}`, scopes }) });
  assert.equal(created.status, 201);
  keys.push(created.body.data.id);
  return created.body.data;
}

async function makeUser(label: string, roleIds: string[]) {
  const username = `k2500${suffix}.${label}`;
  const made = await apiJson<Json>(`/api/v1/admin/tenants/${tenantId}/users`, {
    method: "POST",
    body: JSON.stringify({ username, displayName: `K2500 ${suffix} ${label}`, email: `${username}@example.invalid`, password: `Kan2500-${suffix}-Pass!9`, securityQuestion: "Marker?", securityAnswer: suffix }),
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  users.push(made.body.id as string);
  if (roleIds.length) {
    // Create takes no roles; the session administrator assigns them with an edit.
    const listed = await apiJson<{ data: Json[] }>(`/api/v1/admin/tenants/${tenantId}/users`);
    const etag = String(listed.body.data?.find((u) => u.id === made.body.id)?.etag ?? "");
    const granted = await apiJson<Json>(`/api/v1/admin/tenants/${tenantId}/users/${made.body.id}`, { method: "PATCH", headers: { "if-match": etag }, body: JSON.stringify({ roleIds }) });
    assert.equal(granted.status, 200, JSON.stringify(granted.body));
  }
  return made.body.id as string;
}

after(async () => {
  for (const id of keys) await apiJson(`/api/v1/api-keys/${id}`, { method: "DELETE" });
  if (!users.length) return;
  const listed = await apiJson<{ data: Json[] }>(`/api/v1/admin/tenants/${tenantId}/users`);
  for (const id of users) {
    const etag = String(listed.body.data?.find((u) => u.id === id)?.etag ?? "");
    const gone = await apiJson(`/api/v1/admin/tenants/${tenantId}/users/${id}`, { method: "DELETE", headers: { "if-match": etag } });
    if (gone.status >= 400 && gone.status !== 404) console.warn(`SIT cleanup: user ${id} was left behind (${gone.status})`);
  }
});

test("KAN-2500 a users:reset-password or users:write key cannot act on an administrator, but can on an ordinary member", async () => {
  const tenants = await apiJson<{ data: Array<{ id: string; slug: string }> }>("/api/v1/admin/tenants");
  assert.equal(tenants.status, 200);
  tenantId = must(tenants.body.data.find((t) => t.slug === ENV.tenantSlug) ?? tenants.body.data[0], "a tenant").id;
  const roles = await apiJson<{ data: Array<{ id: string; name: string; system: boolean }> }>(`/api/v1/admin/tenants/${tenantId}/roles`);
  assert.equal(roles.status, 200);
  const adminRole = roles.body.data.find((r) => r.system && r.name === "Admin");
  assert.ok(adminRole, "the Admin system role exists");

  const member = await makeUser("member", []);
  const secondAdmin = await makeUser("admin2", [adminRole.id]);
  const base = `/api/v1/admin/tenants/${tenantId}/users`;

  const resetKey = await makeKey(["users:reset-password"]);
  const writeKey = await makeKey(["users:write"]);

  const refused = await withKey(resetKey.secret, "POST", `${base}/${secondAdmin}/password-reset`, {});
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
  assert.match(String(refused.body.error?.message), /administrator.*role:admin/i);
  assert.equal(refused.body.temporaryPassword, undefined, "no temporary password is returned");

  const listed = await apiJson<{ data: Json[] }>(base);
  const etag = String(listed.body.data.find((u) => u.id === secondAdmin)?.etag);
  assert.equal((await withKey(writeKey.secret, "PATCH", `${base}/${secondAdmin}`, { email: `hijacked-${suffix}@example.invalid` }, { "if-match": etag })).status, 403, "edit an administrator");
  assert.equal((await withKey(writeKey.secret, "DELETE", `${base}/${secondAdmin}`, undefined, { "if-match": etag })).status, 403, "delete an administrator");
  assert.equal((await withKey(writeKey.secret, "POST", `${base}/${secondAdmin}/sessions/revoke`, {})).status, 403, "sign an administrator out");

  const stillThere = await apiJson<{ data: Json[] }>(base);
  assert.equal(stillThere.body.data.find((u) => u.id === secondAdmin)?.email, `k2500${suffix}.admin2@example.invalid`, "the administrator's email is unchanged");

  const ok = await withKey(resetKey.secret, "POST", `${base}/${member}/password-reset`, {});
  assert.equal(ok.status, 200, `an ordinary member can still be reset: ${JSON.stringify(ok.body)}`);
});

test("KAN-2500 a key that also holds role:admin may reset an administrator's password", async () => {
  assert.ok(users.length >= 2, "the first test created the second administrator");
  const secondAdmin = must(users[1], "the second administrator");
  const key = await makeKey(["users:reset-password", "role:admin"]);
  const res = await withKey(key.secret, "POST", `/api/v1/admin/tenants/${tenantId}/users/${secondAdmin}/password-reset`, {});
  assert.equal(res.status, 200, JSON.stringify(res.body));
});
