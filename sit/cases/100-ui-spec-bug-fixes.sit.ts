/**
 * Sand Bench — UI specification bug fixes, live regression (Test Engine)
 *
 * One permanent, re-runnable case per fix from the screen-by-screen UI specification review, proven against the live
 * stack as real users: a built-in administrator and an ordinary member created for the run.
 *
 *   KAN-1963  Data access directory is searched, not browsed (GET /api/v1/access/users)
 *   KAN-1970  Logging settings: administrators only to change, validated (PUT /api/v1/settings/logging)
 *   KAN-1972  Eventing settings: administrators only to change (PUT /api/v1/settings/eventing)
 *   KAN-1979  Analytics ingest: administrators only, bad bodies refused (POST /api/v1/analytics/volume/ingest)
 *   KAN-1960  The built-in administrator's username cannot be changed (PATCH /api/v1/admin/tenants/:t/users/:u)
 *   KAN-1981  Schema Canvas drafts: saved, listed, read back, 404 for an unknown id (/api/v1/catalog/schemas/drafts)
 *
 * Cross-tenant isolation of the schema drafts needs a second tenant and is covered by tests/schema-canvas-tenant.test.ts;
 * this case proves the same-tenant contract and the authorization lines on the deployed stack.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { acceptTemporaryPassword } from "../lib/forcedPasswordChange.ts";

type Json = Record<string, any>;
const TAG = `uib${Date.now().toString(36)}`;
const PASSWORD = `Uib-${TAG}-Password-1`;

async function call(method: string, path: string, token: string | undefined, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${ENV.apiBase}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  return { status: response.status, body: (await response.json().catch(() => ({}))) as Json };
}

async function signIn(username: string, password: string): Promise<string> {
  const session = await call("POST", "/api/v1/session/login", undefined, { username, password });
  assert.equal(session.status, 200, `sign in ${username}: ${JSON.stringify(session.body)}`);
  return session.body.token;
}

let adminToken = "";
let memberToken = "";
let tenantId = "";
const created: string[] = [];

before(async () => {
  adminToken = await signIn(ENV.username, ENV.password);
  const tenants = await call("GET", "/api/v1/admin/tenants", adminToken);
  assert.equal(tenants.status, 200, JSON.stringify(tenants.body));
  tenantId = ((tenants.body.data as Json[]).find((t) => t.slug === ENV.tenantSlug) ?? tenants.body.data[0]).id;
  for (const suffix of ["member", "colleague"]) {
    const user = await call("POST", `/api/v1/admin/tenants/${tenantId}/users`, adminToken, {
      username: `${TAG}.${suffix}`, displayName: `Zebra ${TAG} ${suffix}`, email: `${TAG}.${suffix}@example.invalid`, password: PASSWORD,
      securityQuestion: "What is the marker?", securityAnswer: TAG,
    });
    assert.equal(user.status, 201, `create ${suffix}: ${JSON.stringify(user.body)}`);
    created.push(user.body.id);
  }
  // KAN-2442: finish the forced change of the admin-issued password, or every call below answers 403 password_change_required.
  memberToken = (await acceptTemporaryPassword({ token: await signIn(`${TAG}.member`, PASSWORD), temporaryPassword: PASSWORD })).token;
});

after(async () => {
  const listed = (await call("GET", `/api/v1/admin/tenants/${tenantId}/users`, adminToken)).body.data as Json[] | undefined;
  for (const id of created) {
    // Deleting a user needs the current ETag in If-Match.
    const gone = await call("DELETE", `/api/v1/admin/tenants/${tenantId}/users/${id}`, adminToken, undefined, { "if-match": String(listed?.find((u) => u.id === id)?.etag ?? "") });
    if (gone.status >= 400 && gone.status !== 404) console.warn(`SIT cleanup: user ${id} was left behind (${gone.status})`);
  }
});

test("KAN-1963: a member must search the directory; a search is capped and never shows administrators", async () => {
  for (const q of ["", "a"]) {
    const refused = await call("GET", `/api/v1/access/users?q=${q}`, memberToken);
    assert.equal(refused.status, 422, `q="${q}": ${JSON.stringify(refused.body)}`);
  }
  assert.equal((await call("GET", "/api/v1/access/users", memberToken)).status, 422, "no search at all is refused");
  const found = await call("GET", `/api/v1/access/users?q=${encodeURIComponent(`Zebra ${TAG} colleague`)}`, memberToken);
  assert.equal(found.status, 200, JSON.stringify(found.body));
  assert.ok(found.body.data.length >= 1 && found.body.data.length <= 20);
  assert.ok(found.body.data.some((p: Json) => p.username === `${TAG}.colleague`), "the colleague is found by display name");
  for (const person of found.body.data) assert.ok(!("admin" in person), "no administrator flag is shown to a member");
  const wildcard = await call("GET", "/api/v1/access/users?q=%25_", memberToken);
  assert.equal(wildcard.status, 200);
  assert.ok(wildcard.body.data.length < 20, "percent and underscore are literal, not a match-everything pattern");
  const full = await call("GET", "/api/v1/access/users", adminToken);
  assert.equal(full.status, 200, "an administrator still gets the full list");
  assert.ok(full.body.data.length >= 3);
});

test("KAN-1970: logging settings can be changed only by an administrator, and every attempt to change them is refused", async () => {
  assert.equal((await call("PUT", "/api/v1/settings/logging", memberToken, { forward: "off" })).status, 403);
  assert.equal((await call("PUT", "/api/v1/settings/logging", undefined, { forward: "off" })).status, 401);
  for (const retainDays of [0, 3651, 1.5, "7"]) {
    const bad = await call("PUT", "/api/v1/settings/logging", adminToken, { retainDays });
    assert.equal(bad.status, 422, `retainDays ${JSON.stringify(retainDays)}: ${JSON.stringify(bad.body)}`);
  }
  assert.equal((await call("PUT", "/api/v1/settings/logging", adminToken, { forward: "nowhere" })).status, 422);
  // KAN-2039 / KAN-2046: the forwarder and the retention are set by the deployment, so a well-formed value is refused too.
  const refused = await call("PUT", "/api/v1/settings/logging", adminToken, { forward: "off", retainDays: 30 });
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  const read = await call("GET", "/api/v1/settings/logging", adminToken);
  assert.equal(read.status, 200);
  assert.equal(read.body.data.retainSource, "environment", "the retention shown is the one running");
});

test("KAN-1972: eventing settings can be changed only by an administrator", async () => {
  assert.equal((await call("PUT", "/api/v1/settings/eventing", memberToken, { enabled: true })).status, 403);
  assert.equal((await call("PATCH", "/api/v1/settings/eventing", memberToken, { enabled: true })).status, 403);
  assert.equal((await call("PUT", "/api/v1/settings/eventing", undefined, { enabled: true })).status, 401);
  assert.equal((await call("GET", "/api/v1/settings/eventing", adminToken)).status, 200);
});

test("KAN-1979: analytics ingest needs an administrator and refuses malformed or oversized bodies", async () => {
  const path = "/api/v1/analytics/volume/ingest";
  assert.equal((await call("POST", path, memberToken, { samples: [] })).status, 403);
  assert.equal((await call("POST", path, undefined, { samples: [] })).status, 401);
  assert.equal((await call("POST", path, adminToken, { samples: "not a list" })).status, 422);
  assert.equal((await call("POST", path, adminToken, { samples: Array.from({ length: 5001 }, () => ({})) })).status, 422, "too many rows");
  const ok = await call("POST", path, adminToken, { samples: [{ at: new Date().toISOString(), count: 1 }] });
  assert.ok(ok.status < 300, `a well-formed body is accepted: ${ok.status} ${JSON.stringify(ok.body)}`);
});

test("KAN-1960: the built-in administrator's username cannot be changed", async () => {
  const users = await call("GET", `/api/v1/admin/tenants/${tenantId}/users`, adminToken);
  assert.equal(users.status, 200, JSON.stringify(users.body));
  const builtin = (users.body.data as Json[]).find((u) => u.username === ENV.username);
  assert.ok(builtin, "the built-in administrator is listed");
  const renamed = await call("PATCH", `/api/v1/admin/tenants/${tenantId}/users/${builtin.id}`, adminToken, { username: `${TAG}.renamed` }, { "if-match": builtin.etag });
  if (renamed.status === 200) {
    // A stack without the fix accepted the rename: put the name back before failing, so a red run never strands the sign-in.
    const fresh = ((await call("GET", `/api/v1/admin/tenants/${tenantId}/users`, adminToken)).body.data as Json[]).find((u) => u.id === builtin.id);
    const restored = await call("PATCH", `/api/v1/admin/tenants/${tenantId}/users/${builtin.id}`, adminToken, { username: ENV.username }, { "if-match": String(fresh?.etag ?? renamed.body.etag) });
    assert.equal(restored.status, 200, `the rename was accepted AND could not be undone: ${JSON.stringify(restored.body)}`);
  }
  assert.equal(renamed.status, 409, JSON.stringify(renamed.body));
  assert.match(JSON.stringify(renamed.body), /builtin_user_protected/);
  const after = await call("GET", `/api/v1/admin/tenants/${tenantId}/users`, adminToken);
  assert.ok((after.body.data as Json[]).some((u) => u.username === ENV.username), "the username is unchanged");
});

test("KAN-1981: a Schema Canvas draft is saved, listed, read back, and an unknown id is 404", async () => {
  const draft = { name: `Uib ${TAG}`, format: "xml", root: "Document", tree: { name: "Document", kind: "group", children: [{ name: "MsgId", type: "string", required: true, maxLength: 35 }] } };
  assert.equal((await call("POST", "/api/v1/catalog/schemas/drafts", undefined, draft)).status, 401);
  const saved = await call("POST", "/api/v1/catalog/schemas/drafts", adminToken, draft);
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const id = saved.body.data.id as string;
  try {
    const list = await call("GET", "/api/v1/catalog/schemas/drafts", adminToken);
    assert.ok((list.body.data as Json[]).some((d) => d.id === id), "the draft is listed");
    assert.equal((await call("GET", `/api/v1/catalog/schemas/drafts/${id}`, adminToken)).status, 200);
    assert.equal((await call("GET", "/api/v1/catalog/schemas/drafts/sch_does_not_exist", adminToken)).status, 404);
  } finally {
    await call("DELETE", `/api/v1/catalog/schemas/drafts/${id}`, adminToken);
  }
  assert.equal((await call("GET", `/api/v1/catalog/schemas/drafts/${id}`, adminToken)).status, 404, "a deleted draft is gone");
});
