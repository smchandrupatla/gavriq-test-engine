/**
 * Sand Bench -- public signup default and authenticator enrolment (KAN-2427, KAN-2429)
 *
 * Security review F7: POST /api/v1/session/signup was public and, with no invite configured, created
 * an active account. Default now: an invite is required on every hosted classification (demo, uat,
 * preproduction, production); development and test stay open. This case does not know which
 * classification the stack under test runs as, so it accepts exactly the two consistent outcomes and
 * rejects every other:
 *   - open stack (201): the new account exists, signs in, and holds no administrator power;
 *   - closed stack (401): the refusal names the invite and NO account was created (a sign-in with the
 *     same credentials fails).
 *
 * Security review F9: the TOTP authenticator's public /auth/signup minted unbound secrets and its login
 * resolved to the first (administrator) membership. KAN-2451 removed both routes (enrolment now needs a
 * session and goes through /me/authenticator, sign-in takes the code beside the password), so an anonymous
 * caller gets no secret and no token from either path, and the route that replaced them is not public.
 *
 * The throwaway signup account cannot be deleted without an administrator session (no public delete),
 * so it is left behind with a unique name, as 124-security-password-policy and 129-my-account-profile do.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";

const SIGNUP = `${ENV.apiBase}/api/v1/session/signup`;
const LOGIN = `${ENV.apiBase}/api/v1/session/login`;
const ME = `${ENV.apiBase}/api/v1/session/me`;
const AUTH_SIGNUP = `${ENV.apiBase}/api/v1/auth/signup`;
const AUTH_LOGIN = `${ENV.apiBase}/api/v1/auth/login`;

type PostJson = { token?: string; error?: { message?: string }; data?: { secret?: unknown } };

async function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ENV.requestTimeoutMs),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as PostJson };
}

const username = `sec-f7-sit-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
const password = `Sit-Signup-Default-${Math.floor(Math.random() * 100000)}-Zq9!`;

test("signup without an invite is either refused with no account, or creates an account with no administrator power", async () => {
  const res = await post(SIGNUP, { username, password, securityQuestion: "Which stack?", securityAnswer: "Granite harbour" });
  if (res.status === 429) return; // the per-address signup throttle (10/h) is shared with other SIT cases; nothing to assert
  assert.ok(res.status === 201 || res.status === 401, `expected 201 (open stack) or 401 (invite required), got ${res.status}: ${JSON.stringify(res.json)}`);
  if (res.status === 401) {
    assert.match(String(res.json.error?.message ?? ""), /invite/i, "the refusal says an invite is needed");
    const login = await post(LOGIN, { username, password });
    assert.equal(login.status, 401, "a refused signup created no account");
    return;
  }
  const login = await post(LOGIN, { username, password });
  assert.equal(login.status, 200, JSON.stringify(login.json));
  const me = await fetch(ME, { headers: { authorization: `Bearer ${login.json.token}` }, signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
  assert.equal(me.status, 200);
  const profile = (await me.json()) as { admin?: unknown; data?: { admin?: unknown } };
  const admin = (profile.admin ?? profile.data?.admin) as Record<string, unknown> | undefined;
  if (admin && typeof admin === "object") {
    for (const [key, value] of Object.entries(admin)) assert.equal(value, false, `a self-signed account must not hold administrator capability "${key}"`);
  }
});

test("the signup answer never leaks a secret or a stack trace", async () => {
  const res = await post(SIGNUP, { username: `${username}-b`, password, securityQuestion: "q", securityAnswer: "a", inviteToken: "not-a-real-invite" });
  assert.ok([201, 401, 422, 429].includes(res.status), `unexpected ${res.status}`);
  assert.doesNotMatch(JSON.stringify(res.json), /password_hash|jwtSecret|pepper|node:internal|at Object\.<anonymous>/i);
});

test("an anonymous caller cannot enrol an authenticator secret: the old public route is gone", async () => {
  const res = await post(AUTH_SIGNUP, { name: "Visitor", email: "visitor@example.invalid" });
  assert.ok([401, 404].includes(res.status), `expected 401 or 404, got ${res.status}: ${JSON.stringify(res.json)}`);
  assert.equal(res.json.data?.secret, undefined, "no secret is minted for an anonymous caller");
});

test("a code-only authenticator login never signs in: the old route is gone, and the password sign-in refuses a code on its own", async () => {
  for (const body of [{ email: `nobody-${Date.now()}@example.invalid`, code: "000000" }, { code: "000000" }, { code: "123456" }]) {
    const res = await post(AUTH_LOGIN, body);
    assert.ok([401, 404, 422, 429].includes(res.status), `expected a refusal, got ${res.status}`);
    assert.equal(res.json.token, undefined, "no token is issued");
    const viaSession = await post(LOGIN, body);
    assert.ok([401, 404, 422, 429].includes(viaSession.status), `expected a refusal from the session sign-in too, got ${viaSession.status}`);
    assert.equal(viaSession.json.token, undefined, "no token is issued without a username and password");
  }
});
