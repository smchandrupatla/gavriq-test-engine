import { must } from "../lib/must.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

// KAN-2356 (UC-configurationUsers, UC-api-keys): an API key whose scope list does not NAME an
// administrator permission must not administer users, roles or passwords, even though the SIT
// operator is an administrator. A key does administrator work only when its scopes name it
// (users:read, users:write, users:*, ...); the coarse read/write scopes no longer cover it.
// Helper keys are created through the SIT session and revoked at the end.

const suffix = Math.random().toString(16).slice(2, 8);
const attemptUser = `escalated-kan-2356-${suffix}`;

type AuditEvent = { eventCode?: string; payload?: { apiKeyId?: string; scopes?: unknown; status?: unknown; method?: unknown } };
type ErrorBody = { error?: { code?: string; message?: string } };

async function withKey(key: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    method, headers: { "content-type": "application/json", "x-api-key": key },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as ErrorBody };
}

async function makeKey(scopes: string[]) {
  const created = await apiJson<{ data: { id: string; secret: string } }>("/api/v1/api-keys", { method: "POST", body: JSON.stringify({ name: `sit kan-2356 ${suffix} ${scopes.join("+")}`, scopes }) });
  assert.equal(created.status, 201);
  return created.body.data;
}

async function removeKey(id: string) {
  const res = await apiJson(`/api/v1/api-keys/${id}`, { method: "DELETE" });
  assert.equal(res.status, 200, "the helper key is revoked");
}

async function ownTenantId() {
  const res = await apiJson<{ data: Array<{ id: string; slug: string }>; platform?: boolean }>("/api/v1/admin/tenants");
  assert.equal(res.status, 200);
  const own = res.body.data.find((t) => t.slug === ENV.tenantSlug) ?? res.body.data[0];
  assert.ok(own, "the operator's own tenant is listed");
  return { id: own.id, platform: res.body.platform === true, others: res.body.data.filter((t) => t.id !== own.id) };
}

test("KAN-2356 results:read and read+write keys get 403 listing, creating and resetting users, and nothing is created", async () => {
  const tenant = await ownTenantId();
  for (const scopes of [["results:read"], ["read", "write"]]) {
    const key = await makeKey(scopes);
    try {
      const base = `/api/v1/admin/tenants/${tenant.id}`;
      assert.equal((await withKey(key.secret, "GET", `${base}/users`)).status, 403, `${scopes} list users`);
      const create = await withKey(key.secret, "POST", `${base}/users`, { username: attemptUser, displayName: "Escalated", password: "Kan2356-Escalated!42" });
      assert.equal(create.status, 403, `${scopes} create user`);
      assert.equal(create.body.error?.code, "forbidden");
      assert.equal((await withKey(key.secret, "POST", `${base}/users/usr_none/password-reset`, {})).status, 403, `${scopes} reset password`);
      assert.equal((await withKey(key.secret, "POST", `${base}/roles`, {})).status, 403, `${scopes} create role`);
      assert.equal((await withKey(key.secret, "GET", "/api/v1/admin/users")).status, 403, `${scopes} legacy user list`);
    } finally {
      await removeKey(key.id);
    }
  }
  const listed = await apiJson<{ data: Array<{ username: string }> }>(`/api/v1/admin/tenants/${tenant.id}/users`);
  assert.equal(listed.status, 200);
  assert.ok(!listed.body.data.some((u) => u.username === attemptUser), "no user named like the attempt exists");
});

test("KAN-2356 a users:read key lists users but cannot create one", async () => {
  const tenant = await ownTenantId();
  const key = await makeKey(["users:read"]);
  try {
    assert.equal((await withKey(key.secret, "GET", `/api/v1/admin/tenants/${tenant.id}/users`)).status, 200);
    assert.equal((await withKey(key.secret, "POST", `/api/v1/admin/tenants/${tenant.id}/users`, {})).status, 403);
    assert.equal((await withKey(key.secret, "POST", `/api/v1/admin/tenants/${tenant.id}/users/usr_none/password-reset`, {})).status, 403);
  } finally {
    await removeKey(key.id);
  }
});

test("KAN-2356 on a master tenant a narrow key cannot reach another tenant", async () => {
  const tenant = await ownTenantId();
  if (!tenant.platform || !tenant.others.length) return; // single-tenant or non-master target: nothing to cross
  const other = must(tenant.others[0], "tenant.others[0]");
  const key = await makeKey(["results:read"]);
  const usersOnly = await makeKey(["users:read"]);
  try {
    assert.equal((await withKey(key.secret, "GET", `/api/v1/admin/tenants/${other.id}/users`)).status, 403);
    const named = await withKey(usersOnly.secret, "GET", `/api/v1/admin/tenants/${other.id}/users`);
    assert.equal(named.status, 403, "users:read alone does not carry platform:admin");
    assert.match(String(named.body.error?.message), /master tenant administrator/);
  } finally {
    await removeKey(key.id);
    await removeKey(usersOnly.id);
  }
});

test("KAN-2356 the documented automation key (tcg:read) still reads its own screen's API", async () => {
  const key = await makeKey(["tcg:read", "tcg:write"]);
  try {
    assert.equal((await withKey(key.secret, "GET", "/api/v1/test-coverage/repos")).status, 200);
  } finally {
    await removeKey(key.id);
  }
});

test("KAN-2356 a refused scoped key leaves a biz.apikey.request.denied audit event naming the key", async () => {
  const tenant = await ownTenantId();
  const key = await makeKey(["results:read"]);
  try {
    assert.equal((await withKey(key.secret, "GET", `/api/v1/admin/tenants/${tenant.id}/users`)).status, 403);
    let found: AuditEvent | undefined;
    for (let attempt = 0; attempt < 10 && !found; attempt++) {
      const events = await apiJson<{ data: AuditEvent[] }>("/api/v1/events?limit=500");
      assert.equal(events.status, 200);
      found = events.body.data.find((e) => e.eventCode === "biz.apikey.request.denied" && e.payload?.apiKeyId === key.id);
      if (!found) await new Promise((r) => setTimeout(r, 500));
    }
    assert.ok(found, "the denial was audited with the key id");
    const payload = must(found.payload, "the denial event payload");
    assert.deepEqual(payload.scopes, ["results:read"]);
    assert.equal(payload.status, 403);
    assert.equal(payload.method, "GET");
    assert.ok(!JSON.stringify(found).includes(key.secret), "the key secret is never recorded");
  } finally {
    await removeKey(key.id);
  }
});
