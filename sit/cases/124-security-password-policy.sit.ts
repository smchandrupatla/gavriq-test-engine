/**
 * Sand Bench — password policy: last-10 reuse ban and identifying-content ban (IMP-PWD001)
 *
 * Exercises the forgot-password path (POST /api/v1/session/password-reset) end to end
 * against a throwaway self-signed-up account, never the seeded admin/demo accounts: those
 * are shared by every other SIT case and by the operator, and this feature actually changes
 * the stored credential on a successful call, so reusing them here would corrupt other
 * cases' fixtures and the operator's own sign-in.
 *
 * Covers (per account, freshly created by this file):
 *   - sign-up with a password, security question/answer and an optional date of birth
 *   - one successful reset (this is also what seeds password_history with the original password)
 *   - reset refused when the new password repeats the just-retired password (reuse, last-10)
 *   - reset refused when the new password contains the account's username
 *   - reset refused when the new password contains the date of birth on file
 *   - reset refused when the new password contains the security-question answer
 *   - a clean new password still succeeds
 *   - no rejection ever leaks a hash, the pepper or a stack trace
 *
 * The admin reset path (POST /api/v1/admin/tenants/:tenantId/users/:userId/password-reset,
 * tenantAdmin.ts resetTenantUserPassword) and the forced self-service change-password path
 * (POST /api/v1/session/change-password) share the same passwordPolicy.ts checks -- see
 * tests/password-policy-paths.test.ts for fake-pool coverage of all three -- but are not
 * exercised live here: the admin path needs an administrator session plus a disposable
 * target user, and the forced-change path needs an account with must_change_password = true,
 * which self-signup never sets. Left for a follow-up slice, the same incremental pattern
 * 98/98b/98c already use for client-acceptance SIT cases.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";

const SIGNUP = `${ENV.apiBase}/api/v1/session/signup`;
const RESET = `${ENV.apiBase}/api/v1/session/password-reset`;
const NO_SECRET_LEAK = /password_hash|jwtSecret|pepper|argon2|node:internal|at Object\.<anonymous>/i;

function uniqueUsername(): string {
  return `pwdpolicy-sit-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function signUpFixture() {
  const username = uniqueUsername();
  const originalPassword = "Original-Fixture-Password-1";
  const securityQuestion = "What city did this fixture sign up from?";
  const securityAnswer = "Riverside Harbor";
  const dateOfBirth = "1991-06-15";
  const signup = await postJson(SIGNUP, {
    username,
    password: originalPassword,
    securityQuestion,
    securityAnswer,
    dateOfBirth,
  });
  return { username, originalPassword, securityAnswer, dateOfBirth, signup };
}

test("IMP-PWD001 setup: a throwaway account can sign up with a security question, answer and optional date of birth", async () => {
  const fixture = await signUpFixture();
  assert.equal(fixture.signup.status, 201, `setup: signup must succeed to run the rest of this file (${JSON.stringify(fixture.signup.json)})`);
  assert.ok(!NO_SECRET_LEAK.test(JSON.stringify(fixture.signup.json)));
});

test("IMP-PWD001: a password reset that reuses the just-retired password is refused (last-10 history)", async () => {
  const fixture = await signUpFixture();
  if (fixture.signup.status !== 201) return; // setup test above already reports this failure

  const firstReset = await postJson(RESET, {
    username: fixture.username,
    securityAnswer: fixture.securityAnswer,
    newPassword: "First-Replacement-Password-2",
  });
  assert.equal(firstReset.status, 200, `a clean first reset must succeed (${JSON.stringify(firstReset.json)})`);

  const reuseOriginal = await postJson(RESET, {
    username: fixture.username,
    securityAnswer: fixture.securityAnswer,
    newPassword: fixture.originalPassword,
  });
  assert.equal(reuseOriginal.status, 422, `reusing the original (now-historical) password must be refused, got ${JSON.stringify(reuseOriginal.json)}`);
  assert.equal(reuseOriginal.json?.error?.fields?.newPassword, "reused");
  assert.ok(!NO_SECRET_LEAK.test(JSON.stringify(reuseOriginal.json)));

  const reuseCurrent = await postJson(RESET, {
    username: fixture.username,
    securityAnswer: fixture.securityAnswer,
    newPassword: "First-Replacement-Password-2",
  });
  assert.equal(reuseCurrent.status, 422, "reusing the current password must also be refused");
  assert.equal(reuseCurrent.json?.error?.fields?.newPassword, "reused");
});

test("IMP-PWD001: a password reset is refused when the new password contains the username, date of birth or security answer", async () => {
  const fixture = await signUpFixture();
  if (fixture.signup.status !== 201) return;

  const containsUsername = await postJson(RESET, {
    username: fixture.username,
    securityAnswer: fixture.securityAnswer,
    newPassword: `secret-${fixture.username}-end`,
  });
  assert.equal(containsUsername.status, 422, `a password containing the username must be refused, got ${JSON.stringify(containsUsername.json)}`);
  assert.equal(containsUsername.json?.error?.fields?.newPassword, "containsUsername");

  const containsDob = await postJson(RESET, {
    username: fixture.username,
    securityAnswer: fixture.securityAnswer,
    newPassword: `secret-${fixture.dateOfBirth}-end`,
  });
  assert.equal(containsDob.status, 422, `a password containing the date of birth must be refused, got ${JSON.stringify(containsDob.json)}`);
  assert.equal(containsDob.json?.error?.fields?.newPassword, "containsDateOfBirth");

  const containsAnswer = await postJson(RESET, {
    username: fixture.username,
    securityAnswer: fixture.securityAnswer,
    newPassword: `secret-${fixture.securityAnswer.toLowerCase()}-end`,
  });
  assert.equal(containsAnswer.status, 422, `a password containing the security answer must be refused, got ${JSON.stringify(containsAnswer.json)}`);
  assert.equal(containsAnswer.json?.error?.fields?.newPassword, "containsSecurityAnswer");

  // None of the rejections above actually changed the stored credential, so the original
  // password (never yet retired in this test) still signs the account's reset in.
  const cleanReset = await postJson(RESET, {
    username: fixture.username,
    securityAnswer: fixture.securityAnswer,
    newPassword: "Totally-Unrelated-Password-9",
  });
  assert.equal(cleanReset.status, 200, `a password clean of all three rules must still succeed, got ${JSON.stringify(cleanReset.json)}`);
});

test("IMP-PWD001: rejection bodies never leak a password hash, the pepper or a stack trace", async () => {
  const fixture = await signUpFixture();
  if (fixture.signup.status !== 201) return;
  const rejected = await postJson(RESET, {
    username: fixture.username,
    securityAnswer: fixture.securityAnswer,
    newPassword: fixture.originalPassword, // reused on its own first reset -- a guaranteed match
  });
  assert.equal(rejected.status, 422);
  assert.ok(!NO_SECRET_LEAK.test(JSON.stringify(rejected.json)));
});
