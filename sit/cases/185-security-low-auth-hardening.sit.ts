import { must } from "../lib/must.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { raw } from "../lib/pentest/http.ts";
import { adminToken, defaultTenantId, withThrowawayUsers } from "../lib/pentest/provision.ts";
import { acceptTemporaryPassword } from "../lib/forcedPasswordChange.ts";

// KAN-2442 (F12) and KAN-2443 (F13), UC-sessionLogin: the server enforces a pending password change
// (an administrator-issued temporary password) and a failed sign-in answers the same, and costs the
// same, whether or not the username exists. Both run against the live stack as the SIT operator and
// skip, with the reason, where the operator cannot sign in (a hosted instance with its own admin
// password). KAN-2445 (client address) is configuration and KAN-2446 (delivery address pinning) needs
// a rebinding name server, so both are pinned by DB-free tests (tests/trust-proxy-config.test.ts,
// tests/delivery-guard-pinning.test.ts) rather than here.

const tag = `sit${Date.now().toString(36)}`;
const TEMPORARY = `Temp-${tag}-Pw!42`;

async function operator(t: TestContext): Promise<string | null> {
  try {
    return await adminToken();
  } catch (error) {
    t.skip(`the SIT operator cannot sign in on this stack (${(error as Error).message.slice(0, 120)})`);
    return null;
  }
}

async function deleteUser(token: string, tenantId: string, userId: string) {
  const list = await raw({ method: "GET", path: `/api/v1/admin/tenants/${tenantId}/users`, token });
  const row = ((list.json as { data?: Array<{ id: string; etag: string }> })?.data || []).find((u) => u.id === userId);
  if (row) await raw({ method: "DELETE", path: `/api/v1/admin/tenants/${tenantId}/users/${userId}`, token, headers: { "if-match": row.etag } });
}

test("KAN-2442: an administrator-issued temporary password opens only session/me, change-password and logout until it is changed", async (t) => {
  const admin = await operator(t);
  if (!admin) return;
  const tenantId = await defaultTenantId();
  const username = `${tag}.forced`;
  const created = await raw({ method: "POST", path: `/api/v1/admin/tenants/${tenantId}/users`, token: admin, body: JSON.stringify({
    username, displayName: `KAN-2442 ${tag}`, email: `${username}@example.invalid`, password: TEMPORARY, securityQuestion: "Marker?", securityAnswer: tag,
  }) });
  assert.equal(created.status, 201, created.text);
  const userId = (created.json as { id: string }).id;
  try {
    const login = await raw({ method: "POST", path: "/api/v1/session/login", body: JSON.stringify({ username, password: TEMPORARY }) });
    assert.equal(login.status, 200, login.text);
    assert.equal((login.json as { mustChangePassword: boolean }).mustChangePassword, true);
    const token = (login.json as { token: string }).token;

    const me = await raw({ method: "GET", path: "/api/v1/session/me", token });
    assert.equal(me.status, 200, "session/me stays open: the console needs it to show the forced-password card");
    assert.equal((me.json as { mustChangePassword: boolean }).mustChangePassword, true);

    for (const [method, path] of [["GET", "/api/v1/test-cases"], ["GET", "/api/v1/session/profile"], ["GET", "/api/v1/session/sessions"], ["GET", "/api/v1/api-keys"]] as const) {
      const res = await raw({ method, path, token });
      assert.equal(res.status, 403, `${method} ${path} must be refused while the password change is pending, got ${res.status}`);
      assert.equal((res.json as { error?: { code?: string } })?.error?.code, "password_change_required", `${method} ${path}`);
    }

    await acceptTemporaryPassword({ token, temporaryPassword: TEMPORARY });
    const after = await raw({ method: "GET", path: "/api/v1/test-cases", token });
    assert.equal(after.status, 200, "the same token works as soon as the password has been changed");
    assert.equal(((await raw({ method: "GET", path: "/api/v1/session/me", token })).json as { mustChangePassword: boolean }).mustChangePassword, false);
  } finally {
    await deleteUser(admin, tenantId, userId);
  }
});

test("KAN-2442: the built-in administrator is never held at the change-password gate", async (t) => {
  const admin = await operator(t);
  if (!admin) return;
  assert.equal((await raw({ method: "GET", path: "/api/v1/test-cases", token: admin })).status, 200);
  assert.equal(((await raw({ method: "GET", path: "/api/v1/session/me", token: admin })).json as { mustChangePassword: boolean }).mustChangePassword, false);
});

test("KAN-2443: an unknown username and a wrong password for a real one get the same 401, in about the same time", async (t) => {
  if (!(await operator(t))) return;
  // A synthetic client address keeps these failures out of the runner's own throttle bucket (the default
  // TRUST_PROXY range honours X-Forwarded-For from a private proxy; where it is not honoured, a handful of
  // failures against the runner's address is still far below the 50-per-address limit).
  const address = `203.0.113.${1 + Math.floor(Math.random() * 253)}`;
  const attempt = async (username: string) => {
    const started = process.hrtime.bigint();
    const res = await raw({ method: "POST", path: "/api/v1/session/login", headers: { "x-forwarded-for": address }, body: JSON.stringify({ username, password: "definitely-not-the-password" }) });
    return { status: res.status, body: res.text.replace(/"requestId":"[^"]*"/, ""), ms: Number(process.hrtime.bigint() - started) / 1e6 };
  };
  const median = (values: number[]) => must([...values].sort((a, b) => a - b)[Math.floor(values.length / 2)], "[...values].sort((a, b) => a - b)[Math.floor(va...");
  const unknown: Array<Awaited<ReturnType<typeof attempt>>> = [];
  const known: Array<Awaited<ReturnType<typeof attempt>>> = [];
  // The real account is a throwaway one: five wrong passwords is the lock-out limit, and using the shared SIT operator
  // locked it for fifteen minutes, which failed every later case that signs in as the administrator.
  await withThrowawayUsers(1, `${tag}k`, async ([user]) => {
    const real = must(user, "user").username;
    for (let i = 0; i < 5; i += 1) {
      unknown.push(await attempt(`${tag}.nobody${i}`));
      known.push(await attempt(real));
    }
  });
  for (const r of [...unknown, ...known]) {
    assert.equal(r.status, 401);
    assert.equal(r.body, must(known[0], "known[0]").body, "an unknown username answers byte-for-byte like a wrong password");
  }
  // Before KAN-2443 the unknown path returned before any argon2 work (a few milliseconds against tens). Over a real
  // network this bound is loose on purpose: it fails only when the unknown path is clearly the cheaper one.
  assert.ok(median(unknown.map((r) => r.ms)) >= median(known.map((r) => r.ms)) * 0.4,
    `unknown median ${median(unknown.map((r) => r.ms)).toFixed(1)} ms vs known median ${median(known.map((r) => r.ms)).toFixed(1)} ms`);
});
