/**
 * KAN-2637, KAN-2639: the shared public-demo sign-ins, live against a deployed public demo (PUBLIC_DEMO=1). The three
 * accounts (analyst, reviewer, viewer) are created by `scripts/demo/seed-public-demo.mjs` with DEMO_USER_PASSWORD
 * (docs/operations/PUBLIC-DEMO.md); this case reads the same variable and never logs it.
 *
 * Proves: each shared account signs in and is not asked to change the shared password; the viewer holds the Viewer role,
 * can read, and CANNOT write (every write answers 403 "read-only"); the analyst can read the same screens; a shared
 * account cannot change its own password (that would lock every other visitor out); and a wrong password or an unknown
 * username gets the same 401 "Invalid credentials" (no hint whether an account exists).
 *
 * When the stack is not a seeded public demo (no DEMO_USER_PASSWORD in this environment, or sign-in answers 401) the cases
 * report that and stop instead of failing: seeding is an operator step and a stack that is not a public demo must never
 * have these accounts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";

type Json = { token?: string; mustChangePassword?: boolean; username?: string; roles?: unknown; error?: { message?: string } };

const SKIP = "not a seeded public demo here: set DEMO_USER_PASSWORD and run scripts/demo/seed-public-demo.mjs (PUBLIC_DEMO=1 stacks only)";

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(ENV.requestTimeoutMs),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}

/** A shared account's token, or null when this stack is not a seeded public demo. */
async function tokenFor(username: "analyst" | "reviewer" | "viewer"): Promise<string | null> {
  const password = process.env.DEMO_USER_PASSWORD;
  if (!password) return null;
  const login = await call("POST", "/api/v1/session/login", undefined, { username, password });
  if (login.status === 401) return null;
  assert.equal(login.status, 200, `${username} signs in`);
  assert.equal(login.json.mustChangePassword, false, "the shared password is never forced to change");
  return login.json.token as string;
}

test("PUBDEMO1 analyst, reviewer and viewer each sign in, with their own role", async (t) => {
  for (const [username, role] of [["analyst", /Analyst/], ["reviewer", /Reviewer/], ["viewer", /Viewer/]] as const) {
    const token = await tokenFor(username);
    if (!token) return t.skip(SKIP);
    const me = await call("GET", "/api/v1/session/me", token);
    assert.equal(me.status, 200, username);
    assert.equal(me.json.username, username);
    assert.match(JSON.stringify(me.json.roles ?? []), role, `${username} holds its own role`);
  }
});

test("PUBDEMO2 the viewer reads but cannot write: every write is refused 403 read-only", async (t) => {
  const token = await tokenFor("viewer");
  if (!token) return t.skip(SKIP);
  for (const path of ["/api/v1/datasets", "/api/v1/test-cases", "/api/v1/test-suites"]) {
    assert.equal((await call("GET", path, token)).status, 200, `viewer can read ${path}`);
  }
  for (const [method, path] of [["POST", "/api/v1/datasets"], ["POST", "/api/v1/test-cases"], ["POST", "/api/v1/test-suites"], ["POST", "/api/v1/runs"], ["DELETE", "/api/v1/datasets/ds_does_not_exist"]] as const) {
    const res = await call(method, path, token, method === "DELETE" ? undefined : {});
    assert.equal(res.status, 403, `viewer ${method} ${path}`);
    assert.match(res.json.error?.message ?? "", /read-only/i, "the refusal says why");
  }
  assert.notEqual((await call("POST", "/api/v1/session/logout", token, {})).status, 403, "the viewer can still sign out");
});

test("PUBDEMO3 a shared account cannot change its own password, so one visitor cannot lock out the rest", async (t) => {
  for (const username of ["analyst", "viewer"] as const) {
    const token = await tokenFor(username);
    if (!token) return t.skip(SKIP);
    const res = await call("POST", "/api/v1/session/change-password", token, { currentPassword: process.env.DEMO_USER_PASSWORD, newPassword: "A-Different-Pass-77" });
    assert.equal(res.status, 403, username);
    assert.match(res.json.error?.message ?? "", /shared demo/i);
  }
  const again = await tokenFor("analyst");
  assert.ok(again, "the shared password still works");
});

test("PUBDEMO4 sign-in does not say whether an account exists: unknown username and wrong password get the same 401", async (t) => {
  if (!process.env.DEMO_USER_PASSWORD) return t.skip(SKIP);
  const unknown = await call("POST", "/api/v1/session/login", undefined, { username: "no-such-visitor", password: "Whatever-Pass-12345" });
  const wrong = await call("POST", "/api/v1/session/login", undefined, { username: "viewer", password: "Whatever-Pass-12345" });
  assert.equal(unknown.status, 401);
  assert.equal(wrong.status, 401);
  assert.deepEqual(unknown.json.error, wrong.json.error, "one body for both");
});
