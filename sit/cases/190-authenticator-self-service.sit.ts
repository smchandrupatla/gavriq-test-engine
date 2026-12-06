/**
 * Sand Bench -- authenticator self-service API (KAN-2451 T8)
 *
 * Live cases for /api/v1/me/authenticator*: a signed-in person sets up, replaces-checks, regenerates and
 * removes their own authenticator. Every user is a throwaway created through the admin API and deleted in a
 * finally (sit/lib/authenticatorFixture.ts); the codes are computed from the secret the API returned with the
 * independent RFC 6238 helper (sit/lib/totp.ts).
 *
 *   - set up: status Off, enrol returns a secret + otpauth URL + local QR picture, wrong confirm code is refused
 *     and changes nothing, the right code turns it on and returns eight backup codes once;
 *   - the label: issuer "Sand Bench" (and " (<environment>)" when the stack is not production), user name in it;
 *   - status never carries the secret or any backup code;
 *   - regenerate: a wrong proof is refused (and is not a 401, which would sign the browser out), the right
 *     one returns a fresh batch and the old batch no longer works;
 *   - remove: needs proof, then status is Off again;
 *   - changing the password keeps the same authenticator valid (the two are independent);
 *   - anonymous callers get 401 on every route.
 */
import { must } from "../lib/must.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { raw } from "../lib/pentest/http.ts";
import { totpNow } from "../lib/totp.ts";
import { withAuthenticatorUsers, type AuthUser } from "../lib/authenticatorFixture.ts";

const BASE = "/api/v1/me/authenticator";

async function call(user: AuthUser, method: string, path: string, body?: unknown) {
  return raw({ method, path, token: user.token, body: body === undefined ? undefined : JSON.stringify(body) });
}
/**
 * True once POST /api/v1/session/login asks an enrolled user for the second factor (KAN-2451 T6). Until it does, a password
 * alone signs in and the "old backup code is refused at sign-in" checks below have nothing to observe; the API-visible
 * checks (status counts, the new batch) still run, and these two switch on by themselves when T6 lands.
 */
async function loginEnforcesSecondFactor(user: AuthUser): Promise<boolean> {
  return (await user.signIn({ code: "" })).status !== 200;
}

type AuthStatus = { enrolled: boolean; enrolledAt?: unknown; environment?: string; backupCodes: { total: number; remaining: number } };
type EnrolStart = { secret: string; otpauthUrl: string; qrSvg: string; issuer: string };
type ApiError = { error?: { fields?: Record<string, string> } };
type BackupCodes = { backupCodes: string[] };

const status = async (user: AuthUser) => (await call(user, "GET", BASE)).json as AuthStatus;

test("set up: enrol returns the key, link and QR, a wrong code changes nothing, the right code turns it on once", async () => {
  await withAuthenticatorUsers([{ key: "u", enrol: false }], async ({ u }) => {
    const before = await status(u);
    assert.equal(before.enrolled, false, "starts with no authenticator");

    const start = await call(u, "POST", `${BASE}/enrol`, {});
    assert.equal(start.status, 200, start.text);
    const s = start.json as EnrolStart;
    assert.match(s.secret, /^[A-Z2-7]{16,}$/, "a base32 setup key");
    assert.match(s.otpauthUrl, /^otpauth:\/\/totp\//);
    assert.ok(s.qrSvg.startsWith("<svg"), "the QR picture is drawn by the API, no image host involved");
    assert.ok(!/<script|href=|onload|<image/i.test(s.qrSvg), "the picture holds drawing tags only");
    assert.equal(start.headers.get("cache-control"), "no-store");

    // label: Sand Bench, then the environment unless production, then the user name
    const url = new URL(s.otpauthUrl);
    const label = decodeURIComponent(url.pathname.replace(/^\//, ""));
    assert.ok(label.includes(u.username), `label ${label} names the user`);
    assert.ok(label.startsWith("Sand Bench"), `label ${label} starts with the product name`);
    assert.equal(url.searchParams.get("issuer"), s.issuer);
    if (before.environment !== "production") {
      assert.match(s.issuer, /^Sand Bench \(.+\)$/, "non-production stacks name the environment");
    }
    assert.equal(url.searchParams.get("secret"), s.secret);

    // still Off: nothing is on until the code is confirmed
    assert.equal((await status(u)).enrolled, false);

    const wrong = await call(u, "POST", `${BASE}/enrol/confirm`, { code: aWrongCode(s.secret) });
    assert.equal(wrong.status, 422);
    assert.equal((wrong.json as ApiError).error?.fields?.code, "incorrect");
    assert.equal((await status(u)).enrolled, false, "a wrong code does not turn it on");

    u.secret = s.secret;
    const ok = await call(u, "POST", `${BASE}/enrol/confirm`, { code: u.code() });
    assert.equal(ok.status, 200, ok.text);
    const codes = (ok.json as BackupCodes).backupCodes;
    assert.equal(codes.length, 8);
    assert.equal(new Set(codes).size, 8, "eight different codes");
    assert.equal(ok.headers.get("cache-control"), "no-store");

    const after = await status(u);
    assert.equal(after.enrolled, true);
    assert.equal(after.backupCodes.total, 8);
    assert.equal(after.backupCodes.remaining, 8);
    const dump = JSON.stringify(after);
    assert.ok(!dump.includes(s.secret), "the status never carries the setup key");
    for (const code of codes) assert.ok(!dump.includes(code), "the status never carries a backup code");
  });
});

/** A 6-digit code that is none of the codes the server would accept right now (steps -1, 0, +1). */
function aWrongCode(secret: string): string {
  const live = [-1, 0, 1].map((offset) => totpNow(secret, Date.now(), offset));
  return must(["000000", "000001"].find((c) => !live.includes(c)), "[\"000000\", \"000001\"].find((c) => !live.includes...");
}

test("regenerate: a wrong proof is a 422 (not a 401), the right one returns a new batch and the old batch stops working", async () => {
  await withAuthenticatorUsers([{ key: "u", enrol: true }], async ({ u }) => {
    const oldCodes = u.backupCodes;
    assert.equal(oldCodes.length, 8);

    const badPassword = await call(u, "POST", `${BASE}/backup-codes/regenerate`, { reauth: { password: "not-my-password-1A!" } });
    assert.equal(badPassword.status, 422);
    assert.notEqual(badPassword.status, 401, "401 would sign the browser out");
    assert.equal((badPassword.json as ApiError).error?.fields?.reauth, "incorrect");
    assert.equal((await status(u)).backupCodes.remaining, 8, "a refused proof changes nothing");

    const missing = await call(u, "POST", `${BASE}/backup-codes/regenerate`, {});
    assert.equal(missing.status, 422);

    const both = await call(u, "POST", `${BASE}/backup-codes/regenerate`, { reauth: { password: u.password, code: "123456" } });
    assert.equal(both.status, 422, "exactly one proof is accepted");

    // the next step's code: the confirm in the fixture already spent the current one
    const res = await call(u, "POST", `${BASE}/backup-codes/regenerate`, { reauth: { code: u.code(1) } });
    assert.equal(res.status, 200, res.text);
    const fresh = (res.json as BackupCodes).backupCodes;
    assert.equal(fresh.length, 8);
    assert.ok(fresh.every((c) => !oldCodes.includes(c)), "a new batch");
    assert.equal(res.headers.get("cache-control"), "no-store");

    // the old batch is dead, the new one works (once)
    const afterRegenerate = await status(u);
    assert.equal(afterRegenerate.backupCodes.total, 8, "one batch of eight, not sixteen");
    assert.equal(afterRegenerate.backupCodes.remaining, 8);
    if (await loginEnforcesSecondFactor(u)) {
      const oldTry = await u.signIn({ backupCode: oldCodes[0] });
      assert.notEqual(oldTry.status, 200, "an old backup code no longer signs in");
      const newTry = await u.signIn({ backupCode: fresh[0] });
      assert.equal(newTry.status, 200, JSON.stringify(newTry.json));
      const reuse = await u.signIn({ backupCode: fresh[0] });
      assert.notEqual(reuse.status, 200, "a backup code works once");
      assert.equal((await status(u)).backupCodes.remaining, 7);
    }
  });
});

test("remove: needs a proof, then the authenticator is off and sign-in asks for the password only", async () => {
  await withAuthenticatorUsers([{ key: "u", enrol: true }], async ({ u }) => {
    const bad = await call(u, "DELETE", BASE, { reauth: { code: aWrongCode(must(u.secret, "u.secret")) } });
    assert.equal(bad.status, 422);
    assert.equal((await status(u)).enrolled, true, "a refused proof leaves it on");

    const ok = await call(u, "DELETE", BASE, { reauth: { password: u.password } });
    assert.equal(ok.status, 200, ok.text);
    assert.equal((ok.json as { removed?: boolean }).removed, true);
    assert.equal((await status(u)).enrolled, false);

    u.secret = null;
    const login = await u.signIn();
    assert.equal(login.status, 200, "password alone signs in again");
    assert.equal((await status(u)).backupCodes.total, 0, "the backup codes went with it");

    const again = await call(u, "DELETE", BASE, { reauth: { password: u.password } });
    assert.equal(again.status, 404, "nothing left to remove");
  });
});

test("changing the password keeps the same authenticator valid", async () => {
  await withAuthenticatorUsers([{ key: "u", enrol: true }], async ({ u }) => {
    const before = await status(u);
    const newPassword = `${u.password}-Changed7!`;
    const change = await call(u, "POST", "/api/v1/session/change-password", { currentPassword: u.password, newPassword });
    assert.equal(change.status, 200, change.text);
    u.password = newPassword;

    const after = await status(u);
    assert.equal(after.enrolled, true);
    assert.equal(after.enrolledAt, before.enrolledAt, "the authenticator was not re-made");
    assert.equal(after.backupCodes.remaining, 8);

    // the same app still works with the new password: a password proof still passes, and (once sign-in asks for the
    // second factor) the next code from the same app signs in
    const proof = await call(u, "POST", `${BASE}/backup-codes/regenerate`, { reauth: { password: newPassword } });
    assert.equal(proof.status, 200, "the new password proves it is the same person");
    if (await loginEnforcesSecondFactor(u)) {
      const code = await u.signIn({ code: u.code(1) });
      assert.equal(code.status, 200, JSON.stringify(code.json));
    }
  });
});

test("every route needs a session", async () => {
  for (const [method, path] of [
    ["GET", BASE],
    ["POST", `${BASE}/enrol`],
    ["POST", `${BASE}/enrol/confirm`],
    ["POST", `${BASE}/backup-codes/regenerate`],
    ["DELETE", BASE],
    ["PUT", `${BASE}/standing-code`],
  ] as const) {
    const res = await raw({ method, path, body: method === "GET" ? undefined : "{}" });
    assert.equal(res.status, 401, `${method} ${path} answered ${res.status} without a session`);
  }
});
