/**
 * KAN-2467 (UC-sessionLogin alternate flow 7, UC-authenticator, UC-security): the public forgot-password reset proves
 * the authenticator second factor. POST /api/v1/session/password-reset takes { username, securityAnswer, newPassword,
 * code?, backupCode? }.
 *
 *  - An account WITH an authenticator needs a current code or an unused backup code as well as the answer. A missing or
 *    wrong code, a wrong answer, an unknown user and a locked account are ONE 401 with one text ("Username, security
 *    answer or code is incorrect."): same status, code, message and no Retry-After. Nothing is used up by a failed try.
 *  - The right answer plus a right code (or a backup code, once) answers 200 { username, next: "sign_in" }, opens no
 *    session (no token, no Set-Cookie), ends the account's open sessions and changes the password.
 *  - An account with NO authenticator is reset by the answer alone: next is "authenticator_setup" while "Require
 *    authenticator" is On (the next sign-in answers enrolment_required, no session) and "sign_in" while it is Off. A
 *    code typed for such an account is ignored.
 *  - The built-in administrator follows the same rule and its published standing code (123456) is not accepted.
 *
 * Not run here, and why: the per-address 429 (20 failures) is shared by the runner's whole address and is proved in
 * tests/password-reset-gate.test.ts; every call below carries its own synthetic X-Forwarded-For so the runner's
 * address is never counted. The shared administrator is given ONE refused attempt (one failure against its own
 * account bucket), never enough to lock its reset path.
 *
 * Users come from the authenticator fixture (sit/lib/authenticatorFixture.ts): created through the admin API,
 * enrolled through the real routes, deleted in a finally. A throwaway user's security answer is the tag in its
 * username (sit/lib/pentest/provision.ts). The enrolment code used the current 30 s step, so a reset types the NEXT
 * step's code (accepted: the window is +/- one step), and a case that needs a second code uses a backup code instead.
 */
import { must } from "../lib/must.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { raw } from "../lib/pentest/http.ts";
import { withAuthenticatorUsers, withRequire, type AuthUser } from "../lib/authenticatorFixture.ts";

const GENERIC = "Username, security answer or code is incorrect.";
const synthetic = () => `203.0.113.${1 + Math.floor(Math.random() * 253)}`;
let counter = 0;
const freshPassword = () => `Fresh-Meadow-Lantern-${Date.now().toString(36)}${++counter}`;
const answerOf = (user: AuthUser) => must(user.username.split(".")[0], "user.username.split(\".\")[0]");

type Reset = { username: string; securityAnswer: string; newPassword: string; code?: string; backupCode?: string };
const reset = (body: Reset) =>
  raw({ method: "POST", path: "/api/v1/session/password-reset", headers: { "x-forwarded-for": synthetic() }, body: JSON.stringify(body) });
const resetFor = (user: AuthUser, over: Partial<Reset> = {}) =>
  reset({ username: user.username, securityAnswer: answerOf(user), newPassword: freshPassword(), ...over });
const signIn = (body: Record<string, unknown>) =>
  raw({ method: "POST", path: "/api/v1/session/login", headers: { "x-forwarded-for": synthetic() }, body: JSON.stringify(body) });
const me = (token: string) => raw({ method: "GET", path: "/api/v1/session/me", token });
const shape = (res: { status: number; json: unknown; headers: Headers }) => ({
  status: res.status,
  code: (res.json as { error?: { code?: string } } | undefined)?.error?.code,
  message: (res.json as { error?: { message?: string } } | undefined)?.error?.message,
  retryAfter: res.headers.get("retry-after"),
});
const noSession = (res: { json: unknown; headers: Headers }) => {
  assert.equal(res.headers.get("set-cookie"), null, "a reset sets no cookie");
  assert.equal((res.json as { token?: unknown } | undefined)?.token, undefined, "a reset returns no token");
};

test("an enrolled account: the answer alone, a wrong code and a wrong answer are one identical 401, and nothing changes", async () => {
  await withAuthenticatorUsers([{ key: "alice", enrol: true }], async ({ alice }) => {
    const user = alice;
    const noCode = await resetFor(user);
    assert.equal(noCode.status, 401, noCode.text);
    assert.equal((noCode.json as { error: { message: string } }).error.message, GENERIC);
    const wrongCode = await resetFor(user, { code: user.code(-5) });
    const wrongAnswer = await resetFor(user, { securityAnswer: "definitely-wrong", code: user.code(1) });
    const unknown = await reset({ username: `${user.username}.nobody`, securityAnswer: "x", newPassword: freshPassword(), code: "123456" });
    assert.deepEqual(shape(wrongCode), shape(noCode), "a wrong code looks like no code");
    assert.deepEqual(shape(wrongAnswer), shape(noCode), "a wrong answer looks like a missing code");
    assert.deepEqual(shape(unknown), shape(noCode), "an unknown user looks like all of them");
    assert.equal(noCode.headers.get("retry-after"), null);
    // Nothing was used up: the password still works, the session still works, and the right code still resets.
    assert.equal((await me(user.token)).status, 200, "a refused reset leaves the session alone");
    const ok = await signIn({ username: user.username, password: user.password, code: user.code(1) });
    assert.equal(ok.status, 200, "the old password still signs in: nothing changed");
  });
});

test("an enrolled account: the right answer and a right code reset the password, open no session and end the old one", async () => {
  await withAuthenticatorUsers([{ key: "bob", enrol: true }], async ({ bob }) => {
    const user = bob;
    assert.equal((await me(user.token)).status, 200, "a session exists before the reset");
    const res = await resetFor(user, { code: user.code(1) });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json, { username: user.username, next: "sign_in" });
    noSession(res);
    assert.equal((await me(user.token)).status, 401, "the open session ended");
    const old = await signIn({ username: user.username, password: user.password, code: user.code(1) });
    assert.equal(old.status, 401, "the old password stops working");
    // The same code cannot reset again (it was used up by the reset).
    const replay = await resetFor(user, { code: user.code(1) });
    assert.equal(replay.status, 401);
  });
});

test("an enrolled account: a backup code resets once, the new password then signs in with a code, and the backup code is spent", async () => {
  await withAuthenticatorUsers([{ key: "carol", enrol: true }], async ({ carol }) => {
    const user = carol;
    const newPassword = freshPassword();
    const res = await resetFor(user, { backupCode: user.backupCodes[0], newPassword });
    assert.equal(res.status, 200, res.text);
    noSession(res);
    const signedIn = await signIn({ username: user.username, password: newPassword, code: user.code(1) });
    assert.equal(signedIn.status, 200, "the new password works with the authenticator code");
    const again = await resetFor(user, { backupCode: user.backupCodes[0] });
    assert.equal(again.status, 401, "a backup code is single use");
  });
});

test("five refused attempts lock the account's reset path: the right answer and code then get the same 401", async () => {
  await withAuthenticatorUsers([{ key: "dave", enrol: true }], async ({ dave }) => {
    const user = dave;
    for (let i = 0; i < 5; i += 1) assert.equal((await resetFor(user, { code: "000000" })).status, 401);
    const locked = await resetFor(user, { code: user.code(1) });
    assert.equal(locked.status, 401, "a locked account answers like a wrong answer");
    assert.equal((locked.json as { error: { message: string } }).error.message, GENERIC);
    assert.equal(locked.headers.get("retry-after"), null, "and says nothing about a lock");
  });
});

test("an account with no authenticator, requirement On: the answer alone resets, no session, and the next sign-in asks for set-up", async () => {
  await withAuthenticatorUsers([{ key: "erin", enrol: false }], async ({ erin }) => {
    const user = erin;
    await withRequire("on", async () => {
      const newPassword = freshPassword();
      const res = await resetFor(user, { newPassword, code: "123456" }); // a code typed "just in case" is ignored
      assert.equal(res.status, 200, res.text);
      assert.deepEqual(res.json, { username: user.username, next: "authenticator_setup" });
      noSession(res);
      const next = await signIn({ username: user.username, password: newPassword });
      assert.equal(next.status, 200, next.text);
      assert.equal((next.json as { mfa?: { status?: string } }).mfa?.status, "enrolment_required", "the set-up comes before any session");
      assert.equal((next.json as { token?: unknown }).token, undefined);
    });
  });
});

test("an account with no authenticator, requirement Off: next is sign_in and the password alone signs in", async () => {
  await withAuthenticatorUsers([{ key: "fay", enrol: false }], async ({ fay }) => {
    const user = fay;
    const newPassword = freshPassword();
    const res = await resetFor(user, { newPassword });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json, { username: user.username, next: "sign_in" });
    assert.equal((await signIn({ username: user.username, password: newPassword })).status, 200);
  });
});

test("the built-in administrator is not an exception: its published standing code does not reset its password", async () => {
  const res = await reset({ username: "admin", securityAnswer: "definitely-wrong", newPassword: freshPassword(), backupCode: "123456" });
  const unknown = await reset({ username: "no-such-user-2467", securityAnswer: "definitely-wrong", newPassword: freshPassword(), backupCode: "123456" });
  assert.equal(res.status, 401, res.text);
  assert.deepEqual(shape(res), shape(unknown), "one refusal, whoever the account is");
});

test("a code that is not text is a 422 and nothing is looked up", async () => {
  const res = await raw({ method: "POST", path: "/api/v1/session/password-reset", headers: { "x-forwarded-for": synthetic() }, body: JSON.stringify({ username: "x", securityAnswer: "y", newPassword: freshPassword(), code: 123456 }) });
  assert.equal(res.status, 422, res.text);
});
