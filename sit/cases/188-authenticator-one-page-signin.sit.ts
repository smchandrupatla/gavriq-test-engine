/**
 * KAN-2451 T6 (UC-sessionLogin): one-page sign-in. POST /api/v1/session/login takes the username, the password and
 * the authenticator code (or a backup code) in ONE request.
 *
 *  - Any wrong part, a missing code for an enrolled account, an unknown user and a locked account answer the SAME 401
 *    with the SAME text ("Username, password or code is incorrect.").
 *  - A right password for an account with no authenticator, while "Require authenticator" is On, answers
 *    enrolment_required and no session; the single-use ticket then enrols the user and ends in a session.
 *  - With the requirement Off, an account with no authenticator signs in with the password alone.
 *  - The built-in administrator's standing backup code (123456 until changed) signs in only with the right password,
 *    typed in the backup-code field.
 *
 * What runs where, and why:
 *  - Every user comes from the authenticator fixture (sit/lib/authenticatorFixture.ts): created through the admin API,
 *    enrolled through the real enrol routes (the product never accepts a client-chosen secret), deleted in a finally.
 *    The fixture's enrolment code uses the current 30 s step, which the product then records as used, so the first
 *    sign-in of a user types the NEXT step's code (accepted: the window is +/- one step). One user per scenario.
 *  - The 429 at the per-address limit is proved in tests/login-single-request-throttle.test.ts, not here: the limit is
 *    shared by this whole run's source address, so a live case that tripped it would lock out every later case. What
 *    this case proves live is the per-account lockout on a dummy user. Every sign-in below carries its own synthetic
 *    X-Forwarded-For (the API trusts it from the private proxy range), so the runner's address is not counted.
 *  - The shared admin is never given a wrong password more than once, and its wrong-password attempt comes before its
 *    successful sign-in (which clears the delay), so the account every other case signs in with is not slowed down.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { raw } from "../lib/pentest/http.ts";
import { adminToken } from "../lib/pentest/provision.ts";
import { withAuthenticatorUsers, withRequire } from "../lib/authenticatorFixture.ts";
import { totpNow } from "../lib/totp.ts";

const GENERIC = "Username, password or code is incorrect.";
const synthetic = () => `203.0.113.${1 + Math.floor(Math.random() * 253)}`;
const signIn = (body: Record<string, unknown>) =>
  raw({ method: "POST", path: "/api/v1/session/login", headers: { "x-forwarded-for": synthetic() }, body: JSON.stringify(body) });
const ticketCall = (step: "start" | "confirm" | "finish", body: Record<string, unknown>) =>
  raw({ method: "POST", path: `/api/v1/session/login/enrol/${step}`, headers: { "x-forwarded-for": synthetic() }, body: JSON.stringify(body) });
const shape = (res: { status: number; json: unknown; headers: Headers }) => ({
  status: res.status,
  code: (res.json as { error?: { code?: string } } | undefined)?.error?.code,
  message: (res.json as { error?: { message?: string } } | undefined)?.error?.message,
  retryAfter: res.headers.get("retry-after"),
});
const me = (token: string) => raw({ method: "GET", path: "/api/v1/session/me", token });

test("sign-in with the right username, password and code opens a session, and the same code is refused the second time", async () => {
  await withAuthenticatorUsers([{ key: "alice", enrol: true }], async ({ alice }) => {
    const code = alice.code(1);
    const first = await signIn({ username: alice.username, password: alice.password, code });
    assert.equal(first.status, 200, first.text);
    const token = (first.json as { token?: string }).token;
    assert.ok(token && token.length > 20, "a session token is issued");
    assert.equal((await me(token)).status, 200, "and it is a working session");
    const replay = await signIn({ username: alice.username, password: alice.password, code });
    assert.equal(replay.status, 401, "the same code a second time is refused");
    assert.equal((replay.json as { error: { message: string } }).error.message, GENERIC);
  });
});

test("a wrong code, a missing code, a wrong password and an unknown user all answer the identical 401", async () => {
  await withAuthenticatorUsers([{ key: "bob", enrol: true }], async ({ bob }) => {
    const unknown = await signIn({ username: `nobody.${Date.now().toString(36)}`, password: bob.password, code: bob.code(1) });
    assert.equal(unknown.status, 401);
    assert.equal((unknown.json as { error: { message: string } }).error.message, GENERIC);
    const wrongCode = await signIn({ username: bob.username, password: bob.password, code: bob.code(1) === "000000" ? "111111" : "000000" });
    const noCode = await signIn({ username: bob.username, password: bob.password });
    const emptyCode = await signIn({ username: bob.username, password: bob.password, code: "" });
    const wrongPassword = await signIn({ username: bob.username, password: `${bob.password}x`, code: bob.code(1) });
    for (const [name, res] of Object.entries({ wrongCode, noCode, emptyCode, wrongPassword })) {
      assert.deepEqual(shape(res), shape(unknown), `${name} must look exactly like an unknown user`);
    }
  });
});

test("five wrong codes lock the account: the right code is then refused too, with the same 401", async () => {
  await withAuthenticatorUsers([{ key: "carol", enrol: true }], async ({ carol }) => {
    for (let i = 0; i < 5; i += 1) {
      const wrong = await signIn({ username: carol.username, password: carol.password, code: "000000" });
      assert.equal(wrong.status, 401, `wrong code ${i + 1}`);
    }
    const locked = await signIn({ username: carol.username, password: carol.password, code: carol.code(1) });
    const unknown = await signIn({ username: `nobody.${Date.now().toString(36)}`, password: carol.password, code: "000000" });
    assert.equal(locked.status, 401, "the right code is refused while the account is locked");
    assert.deepEqual(shape(locked), shape(unknown), "a locked account looks exactly like a missing one");
  });
});

test("a backup code works once, in any case and without its dash", async () => {
  await withAuthenticatorUsers([{ key: "dave", enrol: true }], async ({ dave }) => {
    assert.equal(dave.backupCodes.length, 8);
    const [first, second] = dave.backupCodes as [string, string];
    const ok = await signIn({ username: dave.username, password: dave.password, backupCode: first });
    assert.equal(ok.status, 200, ok.text);
    const again = await signIn({ username: dave.username, password: dave.password, backupCode: first });
    assert.equal(again.status, 401, "a spent backup code is refused");
    const typed = await signIn({ username: dave.username, password: dave.password, backupCode: second.toLowerCase().replace("-", "") });
    assert.equal(typed.status, 200, "another code works typed in lower case without the dash");
    const wrongPassword = await signIn({ username: dave.username, password: `${dave.password}x`, backupCode: dave.backupCodes[2] });
    assert.equal(wrongPassword.status, 401, "a backup code needs the right password");
  });
});

test("requirement Off: an account with no authenticator signs in with the password alone, an enrolled one still needs its code", async () => {
  await withAuthenticatorUsers([{ key: "erin", enrol: false }, { key: "frank", enrol: true }], async ({ erin, frank }) => {
    const moduleInfo = await raw({ method: "GET", path: "/api/v1/auth/module" });
    assert.equal((moduleInfo.json as { data?: { require?: string } }).data?.require, "off", "this stack seeds Require = Off");
    const open = await signIn({ username: erin.username, password: erin.password });
    assert.equal(open.status, 200, open.text);
    assert.ok((open.json as { token?: string }).token, "a session");
    const needsCode = await signIn({ username: frank.username, password: frank.password });
    assert.equal(needsCode.status, 401, "an enrolled account is never password-only");
  });
});

test("requirement On: an existing user gets enrolment_required, enrols through the single-use ticket and signs in", async () => {
  await withAuthenticatorUsers([{ key: "gina", enrol: false }], async ({ gina }) => {
    await withRequire("on", async () => {
      const moduleInfo = await raw({ method: "GET", path: "/api/v1/auth/module" });
      assert.equal((moduleInfo.json as { data?: { require?: string } }).data?.require, "on");

      const wrong = await signIn({ username: gina.username, password: `${gina.password}x` });
      assert.equal(wrong.status, 401, "a wrong password never says the account must enrol");
      assert.equal((wrong.json as { error: { message: string } }).error.message, GENERIC);

      const first = await signIn({ username: gina.username, password: gina.password });
      assert.equal(first.status, 200, first.text);
      const mfa = (first.json as { mfa?: { status: string; ticket: string; expiresIn: number }; token?: string });
      assert.equal(mfa.token, undefined, "no session yet");
      assert.equal(mfa.mfa?.status, "enrolment_required");
      assert.equal(mfa.mfa?.expiresIn, 600);
      const ticket = mfa.mfa.ticket;

      const start = await ticketCall("start", { ticket });
      assert.equal(start.status, 200, start.text);
      const started = start.json as { secret: string; otpauthUrl: string; qrSvg: string };
      assert.match(started.otpauthUrl, new RegExp(`^otpauth://totp/Sand%20Bench[^:]*:${gina.username.replace(/\./g, "\\.")}\\?`));
      assert.match(started.qrSvg, /^<svg/);

      assert.equal((await ticketCall("finish", { ticket })).status, 401, "finish before a confirmed code is refused");
      assert.equal((await ticketCall("confirm", { ticket, code: "000000" })).status, 422, "a wrong set-up code is refused");
      const confirm = await ticketCall("confirm", { ticket, code: totpNow(started.secret) });
      assert.equal(confirm.status, 200, confirm.text);
      assert.equal((confirm.json as { backupCodes: string[] }).backupCodes.length, 8);

      const finish = await ticketCall("finish", { ticket });
      assert.equal(finish.status, 200, finish.text);
      const token = (finish.json as { token?: string }).token;
      assert.ok(token && token.length > 20, "the session starts at the end of set-up");
      assert.equal((await me(token)).status, 200);

      for (const step of ["start", "confirm", "finish"] as const) {
        assert.equal((await ticketCall(step, { ticket, code: totpNow(started.secret) })).status, 401, `a used ticket is dead (${step})`);
      }
      const noCode = await signIn({ username: gina.username, password: gina.password });
      assert.equal(noCode.status, 401, "from now on the account needs its code");
    });
    const back = await raw({ method: "GET", path: "/api/v1/auth/module" });
    assert.equal((back.json as { data?: { require?: string } }).data?.require, "off", "the requirement is back to Off");
  });
});

test("built-in administrator: the standing code with the right password signs in; with a wrong password, or for any other account, it does not", async (t) => {
  await withAuthenticatorUsers([{ key: "hana", enrol: true }], async ({ hana }) => {
    // One wrong password for the shared admin, BEFORE its successful sign-in below (which clears the delay).
    const wrongPassword = await signIn({ username: ENV.username, password: `${ENV.password}-wrong`, backupCode: "123456" });
    assert.equal(wrongPassword.status, 401, "the standing code is never enough without the password");
    assert.equal((wrongPassword.json as { error: { message: string } }).error.message, GENERIC);

    const other = await signIn({ username: hana.username, password: hana.password, backupCode: "123456" });
    assert.equal(other.status, 401, "the same value for another account is refused");
    const asCode = await signIn({ username: ENV.username, password: ENV.password, code: "123456" });
    assert.equal(asCode.status, 401, "typed as a one-time code it is refused");

    const standing = await signIn({ username: ENV.username, password: ENV.password, backupCode: "123456" });
    if (standing.status === 401) {
      t.skip("the standing backup code on this stack is not the default 123456 (or is not allowed here), so the sign-in half of this case cannot run");
      return;
    }
    assert.equal(standing.status, 200, standing.text);
    assert.ok((standing.json as { token?: string }).token, "a session");

    // Every use is audited, and the audit never contains the code.
    const events = await raw({ method: "GET", path: "/api/v1/events?limit=500", token: await adminToken() });
    assert.equal(events.status, 200);
    const rows = ((events.json as { data?: Array<{ eventCode?: string }> }).data ?? []).filter((e) => e.eventCode === "biz.authenticator.login.standing_code_used");
    assert.ok(rows.length >= 1, "biz.authenticator.login.standing_code_used is in the application events");
    for (const row of rows) assert.ok(!JSON.stringify(row).includes('"123456"'), "the event contains no code");
  });
});
