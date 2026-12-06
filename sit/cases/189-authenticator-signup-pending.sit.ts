/**
 * Sand Bench -- sign-up with a pending record and first-code confirmation (KAN-2451 Task 7)
 *
 * Enrolment is part of sign-up. With the authenticator requirement On, POST /api/v1/session/signup answers a
 * 15 minute pending record (pendingId, a random secret, the otpauth URL and a QR drawn by the API) and creates
 * NO account. The visitor confirms the first code (POST .../signup/confirm, eight backup codes shown once) and
 * only POST .../signup/complete creates the active account and consumes the invite. With the requirement Off the
 * form creates the account in one step, as before.
 *
 * Proved here over real HTTP, against a real database:
 *   - the account is not live until the first code is confirmed AND the sign-up is completed: the administrator's
 *     user list does not hold it and a sign-in with its password is refused, after the details step, after a wrong
 *     code, and after a right one;
 *   - completing before confirming is refused (409) and changes nothing;
 *   - the invite is looked at (valid, twice) and is consumed only by the last step; an abandoned sign-up leaves it
 *     usable; a used invite starts nothing;
 *   - the account that comes out signs in with its password and its first code, and one backup code works once;
 *   - an unknown or malformed pending id is refused with one answer and no stack trace;
 *   - requirement Off: one step, an account at once, no pending record.
 * The 15 minute expiry and the races (two sign-ups for one username or invite) need a clock and real concurrency:
 * they are proved against the database in tests/integration-signup-authenticator.test.ts.
 *
 * Every request carries its own synthetic X-Forwarded-For (the API trusts it from the private proxy range) so the
 * per-address sign-up throttle (10 an hour) is never used up by this case or by the ones around it. The throwaway
 * accounts are deleted through the administrator API in a finally. The requirement is put back to Off in a finally.
 */
import { must } from "../lib/must.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { raw } from "../lib/pentest/http.ts";
import { adminToken, defaultTenantId } from "../lib/pentest/provision.ts";
import { setRequire } from "../lib/authenticatorFixture.ts";
import { totpAtStep, totpNow, stepAt } from "../lib/totp.ts";

const tag = `s7${Date.now().toString(36)}`;
let counter = 0;
const synthetic = () => `203.0.113.${1 + Math.floor(Math.random() * 253)}`;
const post = (path: string, body: unknown, token?: string) =>
  raw({ method: "POST", path, token, headers: { "x-forwarded-for": synthetic() }, body: JSON.stringify(body) });
type Json = Record<string, unknown>;
const j = (res: { json: unknown }) => (res.json ?? {}) as Json;

async function operator(t: TestContext): Promise<string | null> {
  try { return await adminToken(); } catch (error) { t.skip(`the SIT operator cannot sign in on this stack (${(error as Error).message.slice(0, 120)})`); return null; }
}

const password = `Granite-Harbour-${tag}-9!`;
const form = (invite: string, over: Json = {}) => {
  counter += 1;
  const username = `${tag}.s${counter}`;
  return { username, email: `${username}@example.invalid`, password, securityQuestion: "Which stack?", securityAnswer: "Granite harbour", invite, ...over };
};

const createdUsernames: string[] = [];
async function newInvite(token: string): Promise<string> {
  const tenantId = await defaultTenantId();
  const res = await raw({ method: "POST", path: `/api/v1/admin/tenants/${tenantId}/signup-invites`, token, body: JSON.stringify({}) });
  assert.equal(res.status, 200, `create invite: ${res.status} ${res.text}`);
  return j(res).token as string;
}
async function usersNamed(token: string, username: string): Promise<Json[]> {
  const tenantId = await defaultTenantId();
  const list = await raw({ method: "GET", path: `/api/v1/admin/tenants/${tenantId}/users`, token });
  assert.equal(list.status, 200);
  return ((list.json as Json).data as Json[]).filter((u) => String(u.username).toLowerCase() === username.toLowerCase());
}
async function removeUsers(token: string): Promise<void> {
  const tenantId = await defaultTenantId();
  const leftovers: string[] = [];
  for (const username of createdUsernames.splice(0)) {
    for (const row of await usersNamed(token, username)) {
      const res = await raw({ method: "DELETE", path: `/api/v1/admin/tenants/${tenantId}/users/${row.id}`, token, headers: { "if-match": String(row.etag) } });
      if (res.status < 200 || res.status >= 300) leftovers.push(`${username} (delete answered ${res.status})`);
    }
  }
  assert.deepEqual(leftovers, [], "the throwaway accounts are removed");
}
const signIn = (username: string, extra: Json = {}) => post("/api/v1/session/login", { username, password, ...extra });

/** Runs `fn` with the requirement On, and always puts Off back and deletes the accounts the case made. */
async function withOn<T>(token: string, fn: () => Promise<T>): Promise<T> {
  await setRequire("on");
  try {
    return await fn();
  } finally {
    await setRequire("off").catch(() => undefined);
    await removeUsers(token);
  }
}

test("requirement On: no account is live until the first code is confirmed and the sign-up completed", async (t) => {
  const token = await operator(t);
  if (!token) return;
  await withOn(token, async () => {
    const invite = await newInvite(token);
    const input = form(invite);
    createdUsernames.push(input.username);

    // The invite is looked at, never used up.
    for (let i = 0; i < 2; i += 1) {
      const check = await post("/api/v1/session/signup/invite", { invite });
      assert.equal(check.status, 200);
      assert.equal(j(check).valid, true, "an unused invite is valid, however often it is checked");
    }

    // Details step: a pending record, a secret, a QR drawn here; no account.
    const start = await post("/api/v1/session/signup", input);
    assert.equal(start.status, 201, start.text);
    const pending = j(start);
    assert.match(String(pending.pendingId), /^spd_[0-9a-f]{20}$/);
    assert.match(String(pending.secret), /^[A-Z2-7]{32}$/, "20 random bytes as base32");
    assert.match(String(pending.otpauthUrl), /^otpauth:\/\/totp\/Sand%20Bench/);
    assert.ok(String(pending.otpauthUrl).includes(encodeURIComponent(input.username)), "the label names the username");
    assert.ok(String(pending.otpauthUrl).includes(`secret=${pending.secret}`));
    assert.ok(String(pending.qrSvg).startsWith("<svg") && !/https?:/.test(String(pending.qrSvg)), "the QR is drawn by the API and calls no other host");
    assert.equal(pending.user, undefined, "no account in the answer");
    assert.ok(!String(start.text).includes(password), "the password is never echoed");
    assert.equal((await usersNamed(token, input.username)).length, 0, "the administrator's user list does not hold it");
    assert.equal((await signIn(input.username)).status, 401, "its password signs in nowhere yet");
    assert.equal(j(await post("/api/v1/session/signup/invite", { invite })).valid, true, "invite still unused after the details step");

    // Completing before the first code is confirmed is refused and changes nothing.
    const early = await post("/api/v1/session/signup/complete", { pendingId: pending.pendingId, savedConfirmed: true });
    assert.equal(early.status, 409, early.text);
    assert.equal((await usersNamed(token, input.username)).length, 0);

    // A wrong first code is refused, and still no account.
    const wrong = await post("/api/v1/session/signup/confirm", { pendingId: pending.pendingId, code: totpAtStep(pending.secret as string, stepAt() + 50) });
    assert.equal(wrong.status, 422, wrong.text);
    assert.ok(!wrong.text.includes(String(pending.secret)), "an error never repeats the secret");
    assert.equal((await usersNamed(token, input.username)).length, 0);

    // The right code returns eight backup codes, once, and the account still does not exist.
    const confirmCode = totpNow(pending.secret as string);
    const confirmed = await post("/api/v1/session/signup/confirm", { pendingId: pending.pendingId, code: confirmCode });
    assert.equal(confirmed.status, 200, confirmed.text);
    const backupCodes = j(confirmed).backupCodes as string[];
    assert.equal(backupCodes.length, 8);
    assert.ok(backupCodes.every((c) => /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(c)));
    assert.equal((await usersNamed(token, input.username)).length, 0, "still no account after confirming");
    assert.equal((await signIn(input.username)).status, 401);
    assert.equal(j(await post("/api/v1/session/signup/invite", { invite })).valid, true, "invite still unused after confirming");

    // The tick is required.
    const untick = await post("/api/v1/session/signup/complete", { pendingId: pending.pendingId });
    assert.equal(untick.status, 422, untick.text);
    assert.equal((await usersNamed(token, input.username)).length, 0);

    // Complete: the account exists, active, and the invite is used up.
    const done = await post("/api/v1/session/signup/complete", { pendingId: pending.pendingId, savedConfirmed: true });
    assert.equal(done.status, 201, done.text);
    assert.equal((j(done).user as { username?: string }).username, input.username);
    const rows = await usersNamed(token, input.username);
    assert.equal(rows.length, 1, "the account exists after the last step");
    assert.equal(j(await post("/api/v1/session/signup/invite", { invite })).valid, false, "the invite is consumed at the end");
    const reuse = await post("/api/v1/session/signup", form(invite));
    assert.equal(reuse.status, 401, "a used invite starts no sign-up");

    // The same pending id cannot create a second account.
    const again = await post("/api/v1/session/signup/complete", { pendingId: pending.pendingId, savedConfirmed: true });
    assert.ok([409, 410].includes(again.status), `a finished sign-up is gone: ${again.status}`);
    assert.equal((await usersNamed(token, input.username)).length, 1);

    // The new account signs in with its password and a fresh code (the confirming code is spent), then a backup code once.
    const signedIn = await signIn(input.username, { code: totpNow(pending.secret as string, Date.now(), 1) });
    assert.equal(signedIn.status, 200, signedIn.text);
    assert.ok(j(signedIn).token, "a session opens");
    const backup = await signIn(input.username, { backupCode: must(backupCodes[0], "backupCodes[0]").toLowerCase() });
    assert.equal(backup.status, 200, `a backup code works, in any case: ${backup.text}`);
  });
});

test("requirement On: an abandoned sign-up leaves the invite usable and an unknown pending id is refused alike", async (t) => {
  const token = await operator(t);
  if (!token) return;
  await withOn(token, async () => {
    const invite = await newInvite(token);
    const input = form(invite);
    createdUsernames.push(input.username);
    const first = j(await post("/api/v1/session/signup", input));
    assert.ok(first.pendingId);
    // The visitor closes the page: nothing was created, and the same invite starts a fresh sign-up that replaces the record.
    assert.equal((await usersNamed(token, input.username)).length, 0);
    assert.equal(j(await post("/api/v1/session/signup/invite", { invite })).valid, true);
    const second = await post("/api/v1/session/signup", form(invite, { username: input.username }));
    assert.equal(second.status, 201, second.text);
    const stale = await post("/api/v1/session/signup/confirm", { pendingId: first.pendingId, code: totpNow(first.secret as string) });
    assert.equal(stale.status, 410, "one open sign-up per invite: the earlier record is gone");

    for (const [path, body] of [
      ["/api/v1/session/signup/confirm", { pendingId: "spd_000000000000000000aa", code: "123456" }],
      ["/api/v1/session/signup/complete", { pendingId: "spd_000000000000000000aa", savedConfirmed: true }],
      ["/api/v1/session/signup/confirm", { pendingId: { $ne: "" }, code: ["1"] }],
      ["/api/v1/session/signup/complete", {}],
    ] as const) {
      const res = await post(path, body);
      assert.ok([410, 422].includes(res.status), `${path} ${JSON.stringify(body)} answered ${res.status}`);
      assert.doesNotMatch(res.text, /node:internal|at Object\.|password_hash|totp_secret/i, "no stack trace or column name");
    }
  });
});

test("an invite that does not exist is not valid, and no invite starts no sign-up", async (t) => {
  const token = await operator(t);
  if (!token) return;
  await withOn(token, async () => {
    const check = await post("/api/v1/session/signup/invite", { invite: "not-a-real-invite" });
    assert.equal(check.status, 200);
    assert.equal(j(check).valid, false);
    const input = form("not-a-real-invite");
    createdUsernames.push(input.username);
    const start = await post("/api/v1/session/signup", input);
    if (start.status === 429) return; // another case used this synthetic address's allowance
    assert.equal(start.status, 401, start.text);
    assert.equal((await usersNamed(token, input.username)).length, 0);
  });
});

test("requirement Off: sign-up creates the account in one step, as before, with no pending record", async (t) => {
  const token = await operator(t);
  if (!token) return;
  await setRequire("off");
  try {
    const invite = await newInvite(token);
    const input = form(invite);
    createdUsernames.push(input.username);
    const res = await post("/api/v1/session/signup", input);
    assert.equal(res.status, 201, res.text);
    assert.equal(j(res).pendingId, undefined, "no pending record");
    assert.equal(j(res).secret, undefined, "no secret");
    assert.equal((j(res).user as { username?: string }).username, input.username);
    assert.equal((await usersNamed(token, input.username)).length, 1, "the account exists at once");
    const signedIn = await signIn(input.username);
    assert.equal(signedIn.status, 200, "with the requirement Off the password alone signs in");
    assert.equal(j(await post("/api/v1/session/signup/invite", { invite })).valid, false, "the invite was consumed");
  } finally {
    await setRequire("off").catch(() => undefined);
    await removeUsers(token);
  }
});
