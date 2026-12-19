/**
 * KAN-2581, KAN-2590: the seeded "ISO user" demo login, live against the deployed stack. The user is created on a
 * development or demo stack by `npm run iso:seed-user` (scripts/iso/seed-iso-user.mjs, docs/operations/ISO-USER.md);
 * its password comes from ISO_USER_PASSWORD (default: the documented demo password) and is never logged.
 *
 * Proves: the ISO user signs in with the seeded password and is not asked to change it, holds the Master role and is
 * not a tenant administrator, can use the test-design APIs the ISO scenarios need, and the product's password rule is
 * still enforced for a user-facing path (a 12-character minimum on change-password).
 *
 * When the stack has not been seeded (sign-in answers 401) the cases report that and stop, instead of failing: seeding
 * is an operator step on a development or demo stack, and a stack that forbids demo identities must never have it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { isoCredentials } from "../lib/iso-user.mjs";

type Json = {
  token?: string; mustChangePassword?: boolean; username?: string; displayName?: string; roles?: unknown;
  admin?: { any?: boolean }; error?: { fields?: { newPassword?: string } };
};

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(ENV.requestTimeoutMs),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}

/** The ISO user's token, or null when the stack has not been seeded. */
async function isoToken(): Promise<string | null> {
  const login = await call("POST", "/api/v1/session/login", undefined, isoCredentials());
  if (login.status === 401) return null;
  assert.equal(login.status, 200, "the ISO user signs in");
  assert.equal(login.json.mustChangePassword, false, "the seeded password is not forced to change");
  return login.json.token as string;
}

test("ISO-USER1 the ISO user signs in, holds the Master role and is not a tenant administrator", async (t) => {
  const token = await isoToken();
  if (!token) return t.skip("ISO user is not seeded on this stack: run npm run iso:seed-user (development or demo only)");
  const me = await call("GET", "/api/v1/session/me", token);
  assert.equal(me.status, 200);
  assert.equal(me.json.username, "iso");
  assert.equal(me.json.displayName, "ISO user");
  assert.match(JSON.stringify(me.json.roles ?? []), /Master/);
  assert.equal(me.json.admin?.any, false, "not a tenant administrator");
  const tenants = await call("GET", "/api/v1/admin/tenants", token);
  assert.equal(tenants.status, 403, "user administration stays closed to the ISO user");
});

test("ISO-USER2 the ISO user can read the datasets and test cases the ISO scenarios build on", async (t) => {
  const token = await isoToken();
  if (!token) return t.skip("ISO user is not seeded on this stack: run npm run iso:seed-user (development or demo only)");
  for (const path of ["/api/v1/datasets", "/api/v1/test-cases"]) {
    const res = await call("GET", path, token);
    assert.equal(res.status, 200, path);
  }
});

test("ISO-USER3 the product's password rule is unchanged: a short new password is still refused on change-password", async (t) => {
  const token = await isoToken();
  if (!token) return t.skip("ISO user is not seeded on this stack: run npm run iso:seed-user (development or demo only)");
  const short = "short-pw";
  const attempt = await call("POST", "/api/v1/session/change-password", token, { currentPassword: isoCredentials().password, newPassword: short });
  assert.equal(attempt.status, 422, "the 12-character minimum applies on every user-facing path");
  assert.equal(attempt.json.error?.fields?.newPassword, "minLength");
  const still = await call("POST", "/api/v1/session/login", undefined, isoCredentials());
  assert.equal(still.status, 200, "the seeded password still works: nothing changed");
});
