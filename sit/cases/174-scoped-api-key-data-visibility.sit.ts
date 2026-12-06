import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

// KAN-2357 (UC-dataAccess, UC-api-keys): an API key's data visibility follows its scope list.
// A key that does not name `*` or role:admin must see only what an ordinary member sees (the
// owner's own assets and what was shared with them), not every user's, even though the SIT
// operator is an administrator. It still acts as that user, so it may use the Data access API for
// the user's own assets. Helper keys are created through the SIT session and revoked at the end.

const suffix = Math.random().toString(16).slice(2, 8);

type AccessBody = { admin?: boolean; me?: { admin?: boolean }; data?: unknown };

async function withKey(key: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    method, headers: { "content-type": "application/json", "x-api-key": key },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as AccessBody };
}

async function makeKey(scopes: string[]) {
  const created = await apiJson<{ data: { id: string; secret: string } }>("/api/v1/api-keys", { method: "POST", body: JSON.stringify({ name: `sit kan-2357 ${suffix} ${scopes.join("+")}`, scopes }) });
  assert.equal(created.status, 201);
  return created.body.data;
}

async function removeKey(id: string) {
  const res = await apiJson(`/api/v1/api-keys/${id}`, { method: "DELETE" });
  assert.equal(res.status, 200, "the helper key is revoked");
}

test("KAN-2357 scope-limited keys are ordinary members on the Data access API; a * key stays an administrator", async () => {
  const session = await apiJson<{ admin: boolean }>("/api/v1/access/me");
  assert.equal(session.status, 200);
  assert.equal(session.body.admin, true, "the SIT operator is an administrator");

  for (const scopes of [["results:read"], ["read"], ["read", "write"], ["users:read"]]) {
    const key = await makeKey(scopes);
    try {
      const me = await withKey(key.secret, "GET", "/api/v1/access/me");
      assert.equal(me.status, 200, `${scopes} still reads its own access profile`);
      assert.equal(me.body.admin, false, `${scopes} is not shown the administrator view`);
      const assets = await withKey(key.secret, "GET", "/api/v1/access/assets");
      assert.equal(assets.status, 200);
      assert.equal(assets.body.me?.admin, false, `${scopes} assets overview is the member view`);
      const viaAdmin = (assets.body.data as Array<{ myLevel: string }>).filter((row) => row.myLevel === "admin");
      assert.deepEqual(viaAdmin, [], `${scopes} lists no asset visible only through administrator visibility`);
      const browse = await withKey(key.secret, "GET", "/api/v1/access/users");
      assert.equal(browse.status, 422, `${scopes} cannot browse the whole directory without a search`);
      const search = await withKey(key.secret, "GET", "/api/v1/access/users?q=ad");
      assert.equal(search.status, 200);
      assert.ok(!(search.body.data as Array<{ admin?: boolean }>).some((u) => u.admin === true), `${scopes} directory search hides administrators`);
    } finally {
      await removeKey(key.id);
    }
  }

  const full = await makeKey(["*"]);
  try {
    const me = await withKey(full.secret, "GET", "/api/v1/access/me");
    assert.equal(me.status, 200);
    assert.equal(me.body.admin, true, "a * key keeps the administrator view");
    assert.equal((await withKey(full.secret, "GET", "/api/v1/access/users")).status, 200, "a * key may browse the whole directory");
  } finally {
    await removeKey(full.id);
  }
});

test("KAN-2357 a scope-limited key cannot manage an asset it does not own", async () => {
  const key = await makeKey(["read", "write"]);
  try {
    const assets = await apiJson<{ data: Array<{ type: string; id: string; myLevel: string }> }>("/api/v1/access/assets");
    assert.equal(assets.status, 200);
    const foreign = assets.body.data.find((row) => row.myLevel === "admin");
    if (!foreign) return; // every visible asset is the operator's own: nothing to cross in this tenant
    const grant = await withKey(key.secret, "PUT", `/api/v1/access/${foreign.type}/${foreign.id}/grants/usr_none`, { level: "view" });
    assert.ok([403, 404].includes(grant.status), `a narrow key must not change grants on someone else's asset (got ${grant.status})`);
    const transfer = await withKey(key.secret, "PUT", `/api/v1/access/${foreign.type}/${foreign.id}/owner`, { userId: "usr_none" });
    assert.ok([403, 404].includes(transfer.status), `a narrow key must not transfer someone else's asset (got ${transfer.status})`);
  } finally {
    await removeKey(key.id);
  }
});
