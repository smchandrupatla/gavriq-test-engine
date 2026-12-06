/**
 * KAN-2495 (UC-sessionLogin alternate flow 7, UC-security), pentest style: the public forgot-password reset
 * (POST /api/v1/session/password-reset) never resets an account with administrator power on a security answer alone.
 *
 *  - The built-in administrator and any holder of the system Admin role, with no authenticator, get the SAME generic 401
 *    as a wrong answer or an unknown user (status, code, message, no Retry-After), even with the right answer, so the
 *    refusal also says nothing about which accounts are administrators. The way back is the host-side `recover-admin`
 *    command (docs/operations/RUNBOOK.md), not this route.
 *  - An ordinary account with no authenticator is still reset by the answer alone (the control that shows the refusal
 *    is about administrator power, not a broken route).
 *  - The demo seed no longer ships one shared answer for the built-in administrator. The repository's old shared
 *    answer ("sydney") must not open it on any stack.
 *
 * Non-destructive for the shared administrator. The new password of its attempt CONTAINS the answer it carries, so if a
 * stack did accept the answer, the next rule (a password may not contain the security answer) would answer 422 and
 * change nothing: the case fails on the status without ever changing the shared administrator's password. The
 * Admin-role user is a throwaway, deleted in a finally.
 * Every call carries its own synthetic X-Forwarded-For so the runner's address is never counted; the shared
 * administrator receives two refused attempts, never enough to lock its reset path (5).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { raw } from "../lib/pentest/http.ts";
import { withThrowawayUsers } from "../lib/pentest/provision.ts";
import { ENV } from "../lib/env.ts";
import { must } from "../lib/must.ts";

const GENERIC = "Username, security answer or code is incorrect.";
const synthetic = () => `203.0.113.${1 + Math.floor(Math.random() * 253)}`;
const tag = `sit2495${Date.now().toString(36)}`;

type Reset = { username: string; securityAnswer: string; newPassword: string };
const reset = (body: Reset) =>
  raw({ method: "POST", path: "/api/v1/session/password-reset", headers: { "x-forwarded-for": synthetic() }, body: JSON.stringify(body) });
const shape = (res: { status: number; json: unknown; headers: Headers }) => ({
  status: res.status,
  code: (res.json as { error?: { code?: string } } | undefined)?.error?.code,
  message: (res.json as { error?: { message?: string } } | undefined)?.error?.message,
  retryAfter: res.headers.get("retry-after"),
});
const signIn = (username: string, password: string) =>
  raw({ method: "POST", path: "/api/v1/session/login", headers: { "x-forwarded-for": synthetic() }, body: JSON.stringify({ username, password }) });

test("a holder of the system Admin role with no authenticator is refused on the right answer: one generic 401, nothing changes", async () => {
  await withThrowawayUsers(2, tag, async ([adminUser, plainUser], { adminToken: operator, tenantId }) => {
    const admin = must(adminUser, "throwaway administrator");
    const plain = must(plainUser, "throwaway ordinary user");
    const roles = await raw({ method: "GET", path: `/api/v1/admin/tenants/${tenantId}/roles`, token: operator });
    const adminRole = ((roles.json as { data: Array<{ id: string; name: string; system?: boolean }> }).data).find((r) => r.system && r.name === "Admin");
    assert.ok(adminRole, "the tenant has a system Admin role");
    const adminRoleId = must(adminRole, "system Admin role").id;
    const list = await raw({ method: "GET", path: `/api/v1/admin/tenants/${tenantId}/users`, token: operator });
    const row = ((list.json as { data: Array<{ id: string; etag: string }> }).data).find((u) => u.id === admin.id);
    assert.ok(row, "the throwaway administrator is listed");
    const etag = must(row, "listed user").etag;
    const granted = await raw({ method: "PATCH", path: `/api/v1/admin/tenants/${tenantId}/users/${admin.id}`, token: operator, headers: { "if-match": etag }, body: JSON.stringify({ roleIds: [adminRoleId] }) });
    assert.equal(granted.status, 200, granted.text);

    const newPassword = `Fresh-Meadow-Lantern-${Date.now().toString(36)}`;
    const right = await reset({ username: admin.username, securityAnswer: tag, newPassword });
    assert.equal(right.status, 401, `an administrator is not reset by the answer alone: ${right.text}`);
    assert.equal((right.json as { error: { message: string } }).error.message, GENERIC);
    const wrong = await reset({ username: admin.username, securityAnswer: "definitely-wrong", newPassword });
    const unknown = await reset({ username: `${admin.username}.nobody`, securityAnswer: "x", newPassword });
    assert.deepEqual(shape(right), shape(wrong), "the refusal looks like a wrong answer");
    assert.deepEqual(shape(right), shape(unknown), "and like an unknown user");
    assert.equal(right.headers.get("retry-after"), null);
    assert.equal(right.headers.get("set-cookie"), null);
    assert.equal((right.json as { token?: unknown }).token, undefined);

    assert.equal((await signIn(admin.username, admin.password)).status, 200, "the administrator's password did not change");

    // Control: an ordinary account with no authenticator is still reset by the answer alone.
    const ok = await reset({ username: plain.username, securityAnswer: tag, newPassword });
    assert.equal(ok.status, 200, ok.text);
    assert.equal((await signIn(plain.username, newPassword)).status, 200);
  });
});

test("the built-in administrator: the repository's old shared seed answer no longer opens the reset", async () => {
  const unknown = await reset({ username: `${tag}.nobody`, securityAnswer: "sydney", newPassword: "Sydney-Harbour-Lantern-77" });
  const res = await reset({ username: ENV.username, securityAnswer: "sydney", newPassword: "Sydney-Harbour-Lantern-77" });
  assert.equal(res.status, 401, `the shared answer must not be accepted for the built-in administrator (a 422 means it was): ${res.text}`);
  assert.deepEqual(shape(res), shape(unknown), "one refusal, whoever the account is");
});
