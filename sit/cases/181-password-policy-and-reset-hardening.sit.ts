/**
 * Sand Bench -- KAN-2426 / KAN-2430 (security review F6 and F10): one password policy on every path that
 * sets a password, and a hardened, audited, non-enumerating forgot-password route.
 *
 * Reachable paths exercised live (no seeded admin or demo credential is ever changed; every account used is a
 * throwaway this file creates and removes):
 *   - POST /api/v1/session/signup                     (public)  1-char and common passwords refused, no account made
 *   - POST /api/v1/admin/tenants/:id/users            (admin)   short password refused on the highlighted field
 *   - POST /api/v1/admin/tenants/:id/users/:id/password-reset (admin) admin-chosen short password refused
 *   - POST /api/v1/session/password-reset             (public)  short new password refused even with a wrong answer
 *                                                               (policy first, no oracle); unknown user and wrong
 *                                                               answer answer identically; failures are audited
 *   - sign-in with an existing short password is NOT subject to the policy (the seeded admin keeps 'password')
 *
 * The per-address throttle (PWRESET_IP_MAX_FAILURES) is covered by tests/password-reset-gate.test.ts and is
 * deliberately not driven live: tripping it would lock the SIT runner's own address for every later case.
 * Only the first-admin and set-password operator commands are not reachable over HTTP; they are covered in
 * tests/password-policy-enforcement-paths.test.ts.
 */
import { must } from "../lib/must.ts";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { apiJson } from "../lib/client.ts";

const API = ENV.apiBase;
const tag = `pw${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const NO_SECRET_LEAK = /password_hash|jwtSecret|pepper|argon2|node:internal|at Object\.<anonymous>/i;

type ErrorBody = { error?: { message?: string; fields?: Record<string, string> } };

async function postJson(path: string, body: unknown) {
  const res = await fetch(`${API}${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json: ErrorBody = {};
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}

const fixture = {
  username: `${tag}.fixture`,
  password: `Fixture-${tag}-Start-1`,
  securityQuestion: "What is the KAN-2426 fixture question?",
  securityAnswer: `Answer ${tag}`,
  id: "",
  etag: "",
  tenantId: "",
};

async function tenantId(): Promise<string> {
  if (fixture.tenantId) return fixture.tenantId;
  const res = await apiJson<{ data: Array<{ id: string; slug: string }> }>("/api/v1/admin/tenants");
  assert.equal(res.status, 200);
  fixture.tenantId = must((res.body.data.find((t) => t.slug === ENV.tenantSlug) ?? res.body.data[0]), "(res.body.data.find((t) => t.slug === ENV.tenan...").id;
  return fixture.tenantId;
}

const adminCreate = async (username: string, password: unknown) => apiJson<ErrorBody & { id: string; etag: string }>(`/api/v1/admin/tenants/${await tenantId()}/users`, {
  method: "POST",
  body: JSON.stringify({ username, displayName: `KAN-2426 ${username}`, email: `${username}@example.invalid`, password, securityQuestion: fixture.securityQuestion, securityAnswer: fixture.securityAnswer }),
});

// Best-effort teardown: the throwaway account is soft-deleted again so reruns do not accumulate users.
after(async () => {
  if (!fixture.id) return;
  await apiJson(`/api/v1/admin/tenants/${await tenantId()}/users/${fixture.id}`, { method: "DELETE", headers: { "if-match": fixture.etag } }).catch(() => undefined);
});

test("KAN-2426 sign-up refuses a 1-character and a common password, and creates no account", async () => {
  const username = `${tag}.signup`;
  const one = await postJson("/api/v1/session/signup", { username, password: "x", securityQuestion: "Q?", securityAnswer: "A" });
  assert.equal(one.status, 422, one.text);
  assert.equal(one.json?.error?.fields?.password, "minLength");
  const common = await postJson("/api/v1/session/signup", { username, password: "password1234", securityQuestion: "Q?", securityAnswer: "A" });
  assert.equal(common.status, 422, common.text);
  assert.equal(common.json?.error?.fields?.password, "common");
  const login = await postJson("/api/v1/session/login", { username, password: "x" });
  assert.equal(login.status, 401, "no account was created by either refused sign-up");
  assert.ok(!NO_SECRET_LEAK.test(one.text + common.text));
});

test("KAN-2426 admin create-user refuses a short password on the highlighted field", async () => {
  const short = await adminCreate(`${tag}.short`, "x");
  assert.equal(short.status, 422, JSON.stringify(short.body));
  assert.equal(short.body?.error?.fields?.password, "minLength");
  const absent = await adminCreate(`${tag}.absent`, "");
  assert.equal(absent.status, 422);
  assert.equal(absent.body?.error?.fields?.password, "required");
});

test("KAN-2426 setup: a throwaway account with a compliant password is created by the admin", async () => {
  const created = await adminCreate(fixture.username, fixture.password);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  fixture.id = created.body.id;
  fixture.etag = created.body.etag;
  assert.ok(fixture.id && fixture.etag);
});

test("KAN-2426 admin reset-password refuses an admin-chosen short password, and the account is unchanged", async () => {
  if (!fixture.id) return;
  const refused = await apiJson<ErrorBody>(`/api/v1/admin/tenants/${await tenantId()}/users/${fixture.id}/password-reset`, { method: "POST", body: JSON.stringify({ password: "x" }) });
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.equal(refused.body?.error?.fields?.password, "minLength");
  const stillWorks = await postJson("/api/v1/session/login", { username: fixture.username, password: fixture.password });
  assert.equal(stillWorks.status, 200, "the original password still signs in");
});

test("KAN-2426 forgot-password refuses a short new password before the answer is even checked (no oracle), account unchanged", async () => {
  if (!fixture.id) return;
  const wrongAnswerShort = await postJson("/api/v1/session/password-reset", { username: fixture.username, securityAnswer: "definitely wrong", newPassword: "x" });
  assert.equal(wrongAnswerShort.status, 422, wrongAnswerShort.text);
  assert.equal(wrongAnswerShort.json?.error?.fields?.newPassword, "minLength");
  const unknownShort = await postJson("/api/v1/session/password-reset", { username: `${tag}.nobody`, securityAnswer: "x", newPassword: "x" });
  assert.equal(unknownShort.status, 422, "an unknown username gets the same policy answer");
  const correctShort = await postJson("/api/v1/session/password-reset", { username: fixture.username, securityAnswer: fixture.securityAnswer, newPassword: "short" });
  assert.equal(correctShort.status, 422);
  const stillWorks = await postJson("/api/v1/session/login", { username: fixture.username, password: fixture.password });
  assert.equal(stillWorks.status, 200);
});

test("KAN-2430 an unknown user and a wrong answer answer identically (no username enumeration)", async () => {
  if (!fixture.id) return;
  const strong = "Compliant-New-Password-77";
  const unknown = await postJson("/api/v1/session/password-reset", { username: `${tag}.nobody`, securityAnswer: "x", newPassword: strong });
  const wrong = await postJson("/api/v1/session/password-reset", { username: fixture.username, securityAnswer: "wrong answer", newPassword: strong });
  assert.equal(unknown.status, 401, unknown.text);
  assert.equal(wrong.status, 401, wrong.text);
  assert.deepEqual(unknown.json?.error?.message, wrong.json?.error?.message);
  assert.deepEqual(unknown.json?.error?.fields ?? {}, wrong.json?.error?.fields ?? {});
  assert.ok(!NO_SECRET_LEAK.test(unknown.text + wrong.text));
});

test("KAN-2430 the built-in admin on the public path: a wrong answer is the same generic 401 (KAN-2495: the right answer alone no longer resets it either)", async () => {
  const res = await postJson("/api/v1/session/password-reset", { username: ENV.username, securityAnswer: "kan-2430 wrong answer", newPassword: "Compliant-New-Password-77" });
  assert.equal(res.status, 401, res.text);
  const signIn = await postJson("/api/v1/session/login", { username: ENV.username, password: ENV.password });
  assert.equal(signIn.status, 200, "and its existing (short, seeded) password still signs in: the policy never applies to sign-in");
});

test("KAN-2430 every failed attempt is audited (address and attempted name, no answer, no password)", async () => {
  if (!fixture.id) return;
  const res = await apiJson<{ data: Array<{ action: string; resource_id: string; detail: Record<string, unknown> }> }>(
    `/api/v1/audit?action=user.self_service_password_reset_failed&resourceId=${encodeURIComponent(`pwreset:${fixture.username}`)}&pageSize=20`,
  );
  assert.equal(res.status, 200);
  assert.ok(res.body.data.length >= 1, "the wrong-answer attempt left an audit row");
  const row = must(res.body.data[0], "res.body.data[0]");
  assert.equal(row.detail.attemptedUsername, fixture.username);
  assert.ok(typeof row.detail.ip === "string" && row.detail.ip.length > 0);
  assert.ok(!/wrong answer|Compliant-New-Password/.test(JSON.stringify(row)), "no secret material in the audit row");
});

test("KAN-2426 a compliant forgot-password reset still succeeds, is audited, and the new password signs in", async () => {
  if (!fixture.id) return;
  const next = `Fixture-${tag}-Next-2`;
  const ok = await postJson("/api/v1/session/password-reset", { username: fixture.username, securityAnswer: fixture.securityAnswer, newPassword: next });
  assert.equal(ok.status, 200, ok.text);
  const login = await postJson("/api/v1/session/login", { username: fixture.username, password: next });
  assert.equal(login.status, 200);
  const audit = await apiJson<{ data: unknown[] }>(`/api/v1/audit?action=user.self_service_password_reset&resourceId=${fixture.id}&pageSize=5`);
  assert.equal(audit.status, 200);
  assert.ok(audit.body.data.length >= 1);
});
