/**
 * Sand Bench — My Account: voluntary password change and optional contact details (IMP-ACC001)
 *
 * Exercises, against the live deployed stack, a throwaway self-signed-up account (self-signup
 * never sets must_change_password, so this account starts in the voluntary -- not forced --
 * state, exactly the path IMP-ACC001 adds):
 *   - GET /api/v1/session/profile starts blank (display name only, no contact email/phone)
 *   - PATCH /api/v1/session/profile saves contact email and phone, rejects an invalid email
 *   - POST /api/v1/session/change-password with the correct current password succeeds
 *   - the same route with a wrong current password is refused with a validation error, not a 500
 *   - the new password actually signs in; the old one no longer does
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";

const SIGNUP = `${ENV.apiBase}/api/v1/session/signup`;
const LOGIN = `${ENV.apiBase}/api/v1/session/login`;
const PROFILE = `${ENV.apiBase}/api/v1/session/profile`;
const CHANGE_PASSWORD = `${ENV.apiBase}/api/v1/session/change-password`;
const ORIGINAL_PASSWORD = "Original-MyAccount-Password-1";

function uniqueUsername(): string {
  return `myaccount-sit-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

async function callJson(url: string, method: string, body?: unknown, token?: string) {
  const res = await fetch(url, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function signUpAndLogin() {
  const username = uniqueUsername();
  const signup = await callJson(SIGNUP, "POST", {
    username, password: ORIGINAL_PASSWORD, securityQuestion: "Fixture question?", securityAnswer: "fixture-answer",
  });
  assert.equal(signup.status, 201, `setup: signup must succeed to run the rest of this file (${JSON.stringify(signup.json)})`);
  const login = await callJson(LOGIN, "POST", { username, password: ORIGINAL_PASSWORD });
  assert.equal(login.status, 200, `setup: login must succeed (${JSON.stringify(login.json)})`);
  return { username, token: login.json.token as string };
}

test("ACC1 a fresh account's profile starts with only a display name, no contact email or phone", async () => {
  const { token } = await signUpAndLogin();
  const res = await callJson(PROFILE, "GET", undefined, token);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.data.contactEmail, null);
  assert.equal(res.json.data.phone, null);
  assert.ok(res.json.data.displayName, "a display name is always present");
});

test("ACC2 saving contact details persists them, and an invalid email is rejected with a validation error", async () => {
  const { token } = await signUpAndLogin();
  const invalid = await callJson(PROFILE, "PATCH", { contactEmail: "not-an-email" }, token);
  assert.equal(invalid.status, 422, JSON.stringify(invalid.json));
  assert.equal(invalid.json.error?.fields?.contactEmail, "format");

  const saved = await callJson(PROFILE, "PATCH", { contactEmail: "myaccount-sit@example.invalid", phone: "+1 555 0100" }, token);
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal(saved.json.data.contactEmail, "myaccount-sit@example.invalid");
  assert.equal(saved.json.data.phone, "+1 555 0100");

  const reread = await callJson(PROFILE, "GET", undefined, token);
  assert.equal(reread.json.data.contactEmail, "myaccount-sit@example.invalid", "the saved value survives a fresh read");
});

test("ACC3 a voluntary password change needs the correct current password, and the new one actually works", async () => {
  const { username, token } = await signUpAndLogin();
  const newPassword = "Replacement-MyAccount-Password-2";

  const wrong = await callJson(CHANGE_PASSWORD, "POST", { currentPassword: "totally-wrong", newPassword }, token);
  assert.equal(wrong.status, 422, JSON.stringify(wrong.json));
  assert.equal(wrong.json.error?.fields?.currentPassword, "mismatch");

  const changed = await callJson(CHANGE_PASSWORD, "POST", { currentPassword: ORIGINAL_PASSWORD, newPassword }, token);
  assert.equal(changed.status, 200, JSON.stringify(changed.json));

  const loginOld = await callJson(LOGIN, "POST", { username, password: ORIGINAL_PASSWORD });
  assert.equal(loginOld.status, 401, "the old password must no longer work");

  const loginNew = await callJson(LOGIN, "POST", { username, password: newPassword });
  assert.equal(loginNew.status, 200, "the new password must sign in");
});
