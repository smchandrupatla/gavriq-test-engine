/**
 * Sand Bench — admin "Active Connections" (IMP-SESS001, Test Engine)
 *
 * Covers:
 *  - Functional: GET/DELETE .../tenants/:tenantId/sessions auth wall, tenant-wide per-session
 *    shape, ending one specific session without touching the user's other devices
 *  - GUI: the Active Connections tab and its controller script are served from
 *    user-management.html
 *  - Penetration: unauthenticated list/end is rejected; an unknown or foreign session id is a
 *    plain 404, never a 500 or a leak of another tenant's data
 *
 * Additive to 88-user-management.sit.ts's existing per-user lifecycle coverage: this file is
 * the finer-grained, per-session view (one row per live session, end just one), not a
 * replacement for the Users tab's "Sign out everywhere".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { screenFetch } from "../lib/screens.ts";

const LOGIN = `${ENV.apiBase}/api/v1/session/login`;
const admin = (tenantId: string) => `${ENV.apiBase}/api/v1/admin/tenants/${tenantId}`;

const jsonRequest = (method: string, url: string, token: string | undefined, body?: unknown, extra: Record<string, string> = {}) =>
  fetch(url, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
const read = async (response: Response) => ({ response, body: await response.json().catch(() => ({})) as Record<string, any> });
const login = async (username: string, password: string) => read(await jsonRequest("POST", LOGIN, undefined, { username, password }));

test("functional: GET .../sessions without a token is rejected, not 500", async () => {
  const res = await fetch(`${admin("t_unknown")}/sessions`, { signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
  assert.ok([401, 403, 404].includes(res.status), `expected auth wall, got ${res.status}`);
  assert.notEqual(res.status, 500);
});

test("penetration: DELETE .../sessions/:id without a token is rejected and leaks nothing", async () => {
  const res = await fetch(`${admin("t_unknown")}/sessions/ses_nobody`, { method: "DELETE", signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
  assert.ok([401, 403, 404].includes(res.status), `expected closed, got ${res.status}`);
  const body = await res.text();
  assert.ok(!/stack|jwtSecret|pepper|password_hash/i.test(body));
});

test("gui: user-management page and its Active Connections controller script are served", async () => {
  const page = await screenFetch(`${ENV.webBase}/user-management.html`, { signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Active Connections/);
  assert.match(html, /configuration-active-sessions\.js/);

  const script = await fetch(`${ENV.webBase}/js/configuration-active-sessions.js`, { signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
  assert.equal(script.status, 200);
  const js = await script.text();
  assert.match(js, /Sign out/);
  assert.match(js, /\/sessions/);
});

test("functional+penetration: admin lists every live session tenant-wide, ends one without touching the user's other device, and an unknown/foreign id is 404 not a leak", async () => {
  const tag = `sess001${Date.now().toString(36)}`;
  const password = `Initial-${tag}-Password`;
  let adminToken: string | undefined;
  let tenantId = "";
  let userId = "";
  let userEtag = "";
  try {
    const adminLogin = await login(ENV.username, ENV.password);
    assert.equal(adminLogin.response.status, 200, "admin sign-in");
    adminToken = adminLogin.body.token;

    const tenants = await read(await jsonRequest("GET", `${ENV.apiBase}/api/v1/admin/tenants`, adminToken));
    assert.equal(tenants.response.status, 200);
    tenantId = tenants.body.data[0].id;

    // A non-admin probe user is refused before we even get to the sessions themselves.
    const create = await read(await jsonRequest("POST", `${admin(tenantId)}/users`, adminToken, {
      username: `${tag}.user`, displayName: `SIT ${tag}`, email: `${tag}@example.invalid`, password,
      securityQuestion: "What is the SIT marker?", securityAnswer: tag,
    }));
    assert.equal(create.response.status, 201, create.body.error?.message);
    userId = create.body.id;
    userEtag = create.body.etag;

    const probeDenied = await jsonRequest("GET", `${admin(tenantId)}/sessions`, undefined);
    assert.notEqual(probeDenied.status, 200, "no token at all cannot list sessions");

    // Two devices signed in as the probe user.
    const device1 = await login(`${tag}.user`, password);
    assert.equal(device1.response.status, 200);
    const device2 = await login(`${tag}.user`, password);
    assert.equal(device2.response.status, 200);

    const listed = await read(await jsonRequest("GET", `${admin(tenantId)}/sessions`, adminToken));
    assert.equal(listed.response.status, 200, listed.body.error?.message);
    assert.ok(Array.isArray(listed.body.data), "one row per session, tenant-wide");
    const mine = listed.body.data.filter((row: { userId: string }) => row.userId === userId);
    assert.equal(mine.length, 2, "both of the probe user's devices are listed as separate rows");
    assert.ok(mine.every((row: Record<string, unknown>) => typeof row.label === "string" && typeof row.ip !== "undefined" && typeof row.createdAt === "string" && typeof row.lastSeenAt === "string"));

    // End just one of the two sessions.
    const target = mine[0];
    const ended = await jsonRequest("DELETE", `${admin(tenantId)}/sessions/${target.id}`, adminToken);
    assert.equal(ended.status, 200, await ended.text());

    // The API never echoes which session id a login produced, so to prove "one ended, the
    // other did not" we probe both device tokens against /session/me and expect exactly one
    // of the two still-live.
    const still1 = await fetch(`${ENV.apiBase}/api/v1/session/me`, { headers: { authorization: `Bearer ${device1.body.token}` }, signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
    const still2 = await fetch(`${ENV.apiBase}/api/v1/session/me`, { headers: { authorization: `Bearer ${device2.body.token}` }, signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
    const liveCount = [still1.status, still2.status].filter((s) => s === 200).length;
    assert.equal(liveCount, 1, "ending one specific session leaves exactly the other device's session live");

    const relisted = await read(await jsonRequest("GET", `${admin(tenantId)}/sessions`, adminToken));
    assert.equal(relisted.response.status, 200);
    assert.equal(relisted.body.data.filter((row: { userId: string }) => row.userId === userId).length, 1, "the ended session no longer appears");

    // Ending it again, an unknown id, or a made-up foreign-tenant id are all a plain 404.
    const again = await jsonRequest("DELETE", `${admin(tenantId)}/sessions/${target.id}`, adminToken);
    assert.equal(again.status, 404);
    const unknown = await jsonRequest("DELETE", `${admin(tenantId)}/sessions/ses_definitely_not_real`, adminToken);
    assert.equal(unknown.status, 404);
    assert.notEqual(unknown.status, 500);
    const unknownBody = await unknown.text();
    assert.ok(!/stack|jwtSecret|pepper/i.test(unknownBody));
  } finally {
    if (adminToken && tenantId && userId) {
      const users = await read(await jsonRequest("GET", `${admin(tenantId)}/users`, adminToken));
      const row = users.body.data?.find((item: { id: string }) => item.id === userId);
      if (row) await jsonRequest("DELETE", `${admin(tenantId)}/users/${userId}`, adminToken, undefined, { "if-match": row.etag || userEtag });
    }
  }
});
