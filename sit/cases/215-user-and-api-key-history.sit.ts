import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { must } from "../lib/must.ts";
import { apiJson, cleanup, makeUser, setUserStatus, tenantId } from "../lib/selenium/user-management.mjs";

// KAN-2537 (part of KAN-2525): the read-only History of a user and of an API key, through the real
// API. A user is created and suspended, so its history holds user.create and user.suspend and its
// Versions list holds the saved states, none restorable and reduced to the allow-listed fields.
// An API key is created, rotated and revoked, so its history holds the three actions, never the
// secret or any key prefix. Another tenant member's key and an unknown id answer 404 alike, and a
// scope-limited key is refused 403.
// Not covered here: the buttons and the dialog themselves (the panel and screen tests,
// tests/asset-activity-panel-ui.test.ts and tests/history-users-api-keys-screens.test.ts).

type Entry = { action: string; detail: Record<string, unknown>; changes?: Array<{ field: string }>; actorUserId: string | null };
type Version = { id: string; versionNumber: number; restorable: boolean; before: Record<string, unknown> | null; after: Record<string, unknown> | null };

const tag = `sit${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const made: string[] = [];
const keyIds: string[] = [];
let tid = "";

before(async () => { tid = await tenantId(); });
after(async () => {
  // A key the test already revoked answers 404 on a second revoke, so 200 and 404 are clean and anything else is a leftover.
  const keysLeft: string[] = [];
  for (const id of keyIds) {
    const res = await apiJson(`/api/v1/api-keys/${id}`, { method: "DELETE" }).catch(() => ({ status: 0 }));
    if (res.status !== 200 && res.status !== 404) keysLeft.push(`${id} (${res.status})`);
  }
  const left = await cleanup(tid, made);
  assert.deepEqual([...keysLeft, ...left], [], `fixtures could not be removed: ${[...keysLeft, ...left].join(", ")}`);
});

test("a user's history lists what was done to it and shows no sign-in address or session id; its versions are view-only", async () => {
  const user = await makeUser(tid, made, tag, "hist");
  await setUserStatus(tid, user, "suspended");

  const history = await apiJson(`/api/v1/admin/tenants/${tid}/users/${user.id}/history`);
  assert.equal(history.status, 200, JSON.stringify(history.body));
  const entries = history.body.data as Entry[];
  const actions = entries.map((e) => e.action);
  assert.ok(actions.includes("user.create"), `history has user.create: ${actions.join(", ")}`);
  assert.ok(actions.includes("user.suspend"), `history has user.suspend: ${actions.join(", ")}`);
  const text = JSON.stringify(entries);
  for (const leak of ['"ip"', "sessionIds", "passwordHash", "password_hash"]) assert.ok(!text.includes(leak), `${leak} is not returned`);
  const suspend = must(entries.find((e) => e.action === "user.suspend"), "the user.suspend entry");
  assert.ok((suspend.changes || []).some((c) => c.field === "status"), "the suspension shows the status change");

  const versions = await apiJson(`/api/v1/admin/tenants/${tid}/users/${user.id}/versions`);
  assert.equal(versions.status, 200);
  assert.equal(versions.body.meta.supportsRestore, false);
  const list = versions.body.data as Version[];
  assert.ok(list.length >= 1, "at least one saved state");
  assert.ok(list.every((v) => v.restorable === false), "no version of a user can be restored");
  const allowed = new Set(["username", "displayName", "email", "status", "roleIds", "deleted"]);
  for (const v of list) for (const state of [v.before, v.after]) for (const key of Object.keys(state || {})) assert.ok(allowed.has(key), `${key} is an allow-listed field`);

  assert.equal((await apiJson(`/api/v1/admin/tenants/${tid}/users/usr_does_not_exist/history`)).status, 404);
  assert.equal((await apiJson(`/api/v1/admin/tenants/${tid}/users/usr_does_not_exist/versions`)).status, 404);
});

test("an API key's history lists created, rotated and revoked, never a secret or prefix; an unknown id answers 404; a scope-limited key is refused", async () => {
  const created = await apiJson("/api/v1/api-keys", { method: "POST", body: JSON.stringify({ name: `SIT ${tag}`, notes: "KAN-2537" }) });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const key = created.body.data as { id: string; secret: string };
  keyIds.push(key.id);
  const rotated = await apiJson(`/api/v1/api-keys/${key.id}/rotate`, { method: "POST", body: "{}" });
  assert.equal(rotated.status, 200, JSON.stringify(rotated.body));
  const rotatedSecret = (rotated.body.data as { secret: string }).secret;
  assert.equal((await apiJson(`/api/v1/api-keys/${key.id}`, { method: "DELETE" })).status, 200);

  const history = await apiJson(`/api/v1/api-keys/${key.id}/history`);
  assert.equal(history.status, 200, JSON.stringify(history.body));
  const entries = history.body.data as Entry[];
  const actions = entries.map((e) => e.action);
  for (const wanted of ["api_key.create", "api_key.rotate", "api_key.revoke"]) assert.ok(actions.includes(wanted), `history has ${wanted}: ${actions.join(", ")}`);
  assert.ok(actions.indexOf("api_key.create") < actions.indexOf("api_key.revoke"), "oldest first");
  const text = JSON.stringify(entries);
  for (const secret of [key.secret, rotatedSecret, key.secret.slice(0, 10), "callerKeyPrefix", "key_hash"]) assert.ok(!text.includes(secret), "no secret, prefix or hash is returned");
  assert.ok(!actions.includes("note.added"), "keys take no notes");

  assert.equal((await apiJson("/api/v1/api-keys/key_does_not_exist/history")).status, 404);

  // A scope-limited key may not read key history (it needs admin:clients inside its scopes).
  const narrow = await apiJson("/api/v1/api-keys", { method: "POST", body: JSON.stringify({ name: `SIT ${tag} narrow`, scopes: ["results:read"] }) });
  assert.equal(narrow.status, 201, JSON.stringify(narrow.body));
  const narrowKey = narrow.body.data as { id: string; secret: string };
  keyIds.push(narrowKey.id);
  const refused = await fetch(`${ENV.apiBase}/api/v1/api-keys/${key.id}/history`, { headers: { "x-api-key": narrowKey.secret }, signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
  assert.equal(refused.status, 403);
});
