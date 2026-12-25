/**
 * KAN-2451 T9: the administrator side of the authenticator second factor, over real HTTP against the deployed stack
 * (UC-authenticator, UC-configurationUsers): the Require On/Off switch, the standing backup code and the reset of a
 * user's authenticator.
 *
 *  - switch On then Off round trip; every case that turns Require On puts it back to Off in a finally (test stacks
 *    seed Off, see AUTHENTICATOR_REQUIRE_DEFAULT), so a failure here never leaves every other case signing in to
 *    "enrolment required".
 *  - a person without users:write gets 403 on every administrator route and nothing changes.
 *  - an administrator reset ends the user's open session at once (the old token answers 401) and deletes the
 *    authenticator and backup codes; the user then enrols again at the next sign-in while Require is On, and signs in
 *    with a password only while it is Off.
 *  - the built-in administrator cannot be reset (409), and an administrator cannot reset themselves.
 *  - changing the standing backup code needs the password, makes 123456 stop working for the built-in administrator
 *    and the new code work; it is put back to 123456 in a finally.
 *
 * Dummy users come from sit/lib/authenticatorFixture.ts (created through the admin API, enrolled through the real
 * routes, deleted in a finally). The product never accepts a client-chosen TOTP secret, so there is no preloaded
 * secret: the fixture computes codes from the secret the enrolment returned.
 *
 * The two cases that sign in as a dummy user, and the one that starts an enrolment from a ticket, rely on the one-page
 * sign-in and the forced-enrolment routes of KAN-2451 T6 (POST /api/v1/session/login with `code`/`backupCode`, and
 * POST /api/v1/session/login/enrol/start with `{ ticket }`); the fixture's enrolment relies on T8's /me/authenticator
 * routes and the case skips, saying so, while those are not on the stack.
 *
 * Throttle hygiene: no wrong password is sent for the shared admin (one wrong standing code at most), and every
 * anonymous sign-in carries its own synthetic X-Forwarded-For so the runner's address is never counted.
 */
import { must } from "../lib/must.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { raw } from "../lib/pentest/http.ts";
import { adminToken } from "../lib/pentest/provision.ts";
import { putRequireOff, withAuthenticatorUsers, withRequire, type AuthUser, type AuthUserSpec } from "../lib/authenticatorFixture.ts";

const SETTINGS = "/api/v1/settings/authenticator";
const synthetic = () => `203.0.113.${1 + Math.floor(Math.random() * 253)}`;
const j = (value: unknown) => JSON.stringify(value);
// The settings and status answers are read field by field in the assertions below; the fields they read are named
// here so no `any` (and no lint suppression) is needed. Anything else stays `unknown`.
interface AnswerData {
  require?: string;
  coverage?: { activeUsers?: unknown };
  reset?: boolean;
  sessionsEnded?: unknown;
  builtin?: boolean;
  standingCodeIsDefault?: boolean;
  backupCodes?: { remaining?: number; total?: number };
  [field: string]: unknown;
}
const data = (res: { json: unknown }): AnswerData => (res.json as { data?: AnswerData } | undefined)?.data ?? {};
const errorMessage = (res: { json: unknown }) => (res.json as { error?: { message?: string } } | undefined)?.error?.message ?? "";

async function operator(t: TestContext): Promise<string | null> {
  try { return await adminToken(); } catch (error) { t.skip(`the SIT operator cannot sign in on this stack (${(error as Error).message.slice(0, 120)})`); return null; }
}

/** Runs `fn` with dummy users; skips (with the reason) while the self-service enrolment routes of T8 are not deployed. */
async function withUsers<T>(t: TestContext, spec: AuthUserSpec[], fn: (users: Record<string, AuthUser>) => Promise<T>): Promise<T | undefined> {
  try {
    return await withAuthenticatorUsers(spec, fn);
  } catch (error) {
    const message = (error as Error).message;
    if (/^authenticator enrolment of .* failed at enrol(\/confirm)?: 404 /.test(message)) { t.skip("the self-service enrolment routes (POST /api/v1/me/authenticator/enrol) are not on this stack yet"); return undefined; }
    throw error;
  }
}

const me = async (token: string) => raw({ method: "GET", path: "/api/v1/session/me", token });
const ownUserId = async (token: string) => String(((await me(token)).json as { userId?: string } | undefined)?.userId ?? "");

test("Require switch round trip: On, read back, Off, read back; the public discovery read follows it", async (t) => {
  const admin = await operator(t);
  if (!admin) return;
  try {
    const on = await raw({ method: "PATCH", path: SETTINGS, token: admin, body: j({ require: "on" }) });
    assert.equal(on.status, 200, on.text);
    assert.equal(data(on).require, "on");
    assert.equal(data(await raw({ method: "GET", path: SETTINGS, token: admin })).require, "on");
    const discovery = await raw({ method: "GET", path: "/api/v1/auth/module" });
    assert.equal(discovery.status, 200);
    assert.deepEqual(data(discovery), { require: "on" }, "the sign-in page learns only whether it is required");
  } finally {
    const off = await raw({ method: "PATCH", path: SETTINGS, token: admin, body: j({ require: "off" }) });
    // A refused first try is retried until the switch is Off (it locks out every worker), and the case still fails.
    if (off.status !== 200) await putRequireOff();
    assert.equal(off.status, 200, `Require must be restored to Off: ${off.text}`);
  }
  const view = await raw({ method: "GET", path: SETTINGS, token: admin });
  assert.equal(data(view).require, "off");
  assert.equal(typeof data(view).coverage?.activeUsers, "number", "the screen's confirmation can say how many users it affects");
  assert.ok(!/123456|scrypt|hash/i.test(view.text), "the settings read never carries the standing code or its hash");
  assert.equal(data(await raw({ method: "GET", path: "/api/v1/auth/module" })).require, "off");
});

test("settings refuse the retired fields and bad values, and anonymous callers get 401", async (t) => {
  const admin = await operator(t);
  if (!admin) return;
  for (const body of [{ enabled: true }, { adminCode: "123456" }, { require: "maybe" }, { standingCodeAllowed: "some" }]) {
    const res = await raw({ method: "PATCH", path: SETTINGS, token: admin, body: j(body) });
    assert.equal(res.status, 422, `${j(body)} -> ${res.status} ${res.text}`);
  }
  assert.equal((await raw({ method: "GET", path: SETTINGS })).status, 401);
  assert.equal((await raw({ method: "PATCH", path: SETTINGS, body: j({ require: "off" }) })).status, 401);
});

test("a person without users:write gets 403 on the settings, the standing code and both user routes", async (t) => {
  if (!(await operator(t))) return;
  await withUsers(t, [{ key: "plain", enrol: false }, { key: "target", enrol: false }], async ({ plain, target }) => {
    const token = must(plain, "plain").token;
    assert.equal((await raw({ method: "GET", path: SETTINGS, token })).status, 403);
    assert.equal((await raw({ method: "PATCH", path: SETTINGS, token, body: j({ require: "on" }) })).status, 403);
    assert.equal((await raw({ method: "PUT", path: `${SETTINGS}/standing-code`, token, body: j({ code: "482913", password: must(plain, "plain").password }) })).status, 403);
    assert.equal((await raw({ method: "GET", path: `/api/v1/users/${must(target, "target").id}/authenticator`, token })).status, 403);
    assert.equal((await raw({ method: "POST", path: `/api/v1/users/${must(target, "target").id}/authenticator/reset`, token, body: j({ reason: "no" }) })).status, 403);
    const admin = await adminToken();
    assert.equal(data(await raw({ method: "GET", path: SETTINGS, token: admin })).require, "off", "nothing changed");
  });
});

test("an administrator reset ends the user's session, removes the authenticator and codes, and is refused for nothing to reset", async (t) => {
  const admin = await operator(t);
  if (!admin) return;
  await withUsers(t, [{ key: "alice", enrol: true }, { key: "bob", enrol: false }], async ({ alice, bob }) => {
    const status = async () => data(await raw({ method: "GET", path: `/api/v1/users/${must(alice, "alice").id}/authenticator`, token: admin }));
    const before = await status();
    assert.equal(before.enrolled, true);
    assert.equal(before.backupCodes?.remaining, 8);
    assert.equal((await me(must(alice, "alice").token)).status, 200, "her session is open");

    // The reason is required.
    const noReason = await raw({ method: "POST", path: `/api/v1/users/${must(alice, "alice").id}/authenticator/reset`, token: admin, body: j({}) });
    assert.equal(noReason.status, 422);
    assert.equal((await me(must(alice, "alice").token)).status, 200, "a refused reset ends nothing");

    const reset = await raw({ method: "POST", path: `/api/v1/users/${must(alice, "alice").id}/authenticator/reset`, token: admin, body: j({ reason: "Lost phone, identity checked by phone" }) });
    assert.equal(reset.status, 200, reset.text);
    assert.equal(data(reset).reset, true);
    assert.ok(Number(data(reset).sessionsEnded) >= 1);
    assert.ok(!reset.text.includes(String(must(alice, "alice").secret)), "no secret in the answer");
    assert.equal((await me(must(alice, "alice").token)).status, 401, "the old token stops working at once");

    const after = await status();
    assert.equal(after.enrolled, false);
    assert.equal(after.backupCodes?.total, 0);
    assert.ok(after.resetAt && after.resetBy, "who reset it and when is kept");

    // Nothing left to reset; and a user who never set one up has nothing to reset either.
    assert.equal((await raw({ method: "POST", path: `/api/v1/users/${must(alice, "alice").id}/authenticator/reset`, token: admin, body: j({ reason: "again" }) })).status, 409);
    assert.equal((await raw({ method: "POST", path: `/api/v1/users/${must(bob, "bob").id}/authenticator/reset`, token: admin, body: j({ reason: "none to reset" }) })).status, 409);
    assert.equal((await raw({ method: "POST", path: "/api/v1/users/usr_does_not_exist/authenticator/reset", token: admin, body: j({ reason: "x" }) })).status, 404);
  });
});

test("after a reset the user enrols again at the next sign-in while Require is On, and signs in with a password only while it is Off", async (t) => {
  const admin = await operator(t);
  if (!admin) return;
  await withUsers(t, [{ key: "alice", enrol: true }], async ({ alice }) => {
    await withRequire("on", async () => {
      const ok = await must(alice, "alice").signIn();
      assert.equal(ok.status, 200, "an enrolled user signs in with a password and a code");
      assert.ok(ok.json?.token, "a session");

      const reset = await raw({ method: "POST", path: `/api/v1/users/${must(alice, "alice").id}/authenticator/reset`, token: admin, body: j({ reason: "Lost phone" }) });
      assert.equal(reset.status, 200, reset.text);

      const next = await must(alice, "alice").signIn({ code: "" });
      assert.equal(next.status, 200);
      assert.equal(next.json?.token, undefined, "no session is issued");
      assert.equal(next.json?.mfa?.status, "enrolment_required", "she must set up a new authenticator first");
      assert.ok(typeof next.json?.mfa?.ticket === "string" && next.json.mfa.ticket.length >= 32);
    });
    // Require is Off again (restored by withRequire): the same user, still without an authenticator, signs in with a password only.
    const off = await must(alice, "alice").signIn({ code: "" });
    assert.equal(off.status, 200);
    assert.ok(off.json?.token, "a session with the password alone");
    assert.equal(off.json?.mfa, undefined);
  });
});

test("turning Require Off ends an open enrolment: the ticket stops working and the user signs in with the password alone", async (t) => {
  if (!(await operator(t))) return;
  await withUsers(t, [{ key: "carol", enrol: false }], async ({ carol }) => {
    let ticket = "";
    await withRequire("on", async () => {
      const first = await must(carol, "carol").signIn({ code: "" });
      assert.equal(first.json?.mfa?.status, "enrolment_required");
      ticket = String(first.json.mfa.ticket);
      const started = await raw({ method: "POST", path: "/api/v1/session/login/enrol/start", body: j({ ticket }) });
      assert.equal(started.status, 200, "the enrolment is under way");
    });
    // withRequire restored Off, which drops the half-finished enrolment.
    const replay = await raw({ method: "POST", path: "/api/v1/session/login/enrol/start", body: j({ ticket }) });
    assert.ok(replay.status >= 400 && replay.status < 500, `the ticket no longer works: ${replay.status}`);
    assert.ok(!replay.text.includes("secret"), "and answers no secret");
    const plain = await must(carol, "carol").signIn({ code: "" });
    assert.ok(plain.json?.token, "password alone signs her in while Require is Off");
  });
});

test("the built-in administrator's authenticator cannot be reset, and nobody resets their own", async (t) => {
  const admin = await operator(t);
  if (!admin) return;
  const own = await ownUserId(admin);
  assert.ok(own, "the operator's own user id is known");
  const res = await raw({ method: "POST", path: `/api/v1/users/${own}/authenticator/reset`, token: admin, body: j({ reason: "try" }) });
  assert.equal(res.status, 409, res.text);
  assert.match(errorMessage(res), /built-in|My profile/i);
  const status = await raw({ method: "GET", path: `/api/v1/users/${own}/authenticator`, token: admin });
  assert.equal(status.status, 200);
  assert.equal(data(status).builtin, true);
});

test("the standing backup code: changing it needs the password, 123456 then stops working for the built-in administrator and the new code works", async (t) => {
  const admin = await operator(t);
  if (!admin) return;
  const NEW = String(100000 + Math.floor(Math.random() * 800000));
  const put = (body: unknown) => raw({ method: "PUT", path: `${SETTINGS}/standing-code`, token: admin, body: j(body) });
  const signInAdmin = (backupCode: string) => raw({ method: "POST", path: "/api/v1/session/login", headers: { "x-forwarded-for": synthetic() }, body: j({ username: ENV.username, password: ENV.password, backupCode }) });
  assert.equal((await put({ code: NEW })).status, 422, "the password is required");
  assert.equal((await put({ code: "12", password: ENV.password })).status, 422, "6 to 12 digits");
  assert.equal((await put({ code: NEW, password: `${ENV.password}-wrong` })).status, 422, "a wrong password changes nothing");
  assert.equal(data(await raw({ method: "GET", path: SETTINGS, token: admin })).standingCodeIsDefault, true, "still the default");

  let changed = false;
  try {
    await withRequire("on", async () => {
      const done = await put({ code: NEW, password: ENV.password });
      assert.equal(done.status, 200, done.text);
      changed = true;
      assert.equal(data(done).standingCodeIsDefault, false);
      assert.ok(!done.text.includes(NEW), "the new code is never echoed");
      const view = await raw({ method: "GET", path: SETTINGS, token: admin });
      assert.equal(data(view).standingCodeIsDefault, false, "the warning for the published default is gone");
      assert.ok(!view.text.includes(NEW));

      const old = await signInAdmin("123456");
      assert.equal(old.status, 401, "123456 stops working");
      const fresh = await signInAdmin(NEW);
      assert.equal(fresh.status, 200, fresh.text);
      assert.ok((fresh.json as { token?: string }).token, "the new code signs the built-in administrator in after its password");
    });
  } finally {
    if (changed) {
      const back = await put({ code: "123456", password: ENV.password });
      assert.equal(back.status, 200, `the standing code must be restored to 123456: ${back.text}`);
      assert.equal(data(back).standingCodeIsDefault, true);
    }
  }
});

// KAN-2460: an API key, however it is scoped, never changes an authenticator or the requirement; a person does.
test("an API key with users:write gets 403 on reset, Require and the standing code, and the settings are unchanged", async (t) => {
  if (!(await operator(t))) return;
  const admin = await adminToken();
  const created = await raw({ method: "POST", path: "/api/v1/api-keys", token: admin, body: j({ name: `sit kan-2460 ${Math.random().toString(16).slice(2, 8)}`, scopes: ["users:write", "users:read"] }) });
  if (created.status !== 201) { t.skip(`an API key cannot be created on this stack (${created.status})`); return; }
  const key = data(created) as { id: string; secret: string };
  try {
    const withKey = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`${ENV.apiBase}${path}`, { method, headers: { "content-type": "application/json", "x-api-key": key.secret }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
      return res.status;
    };
    assert.equal(await withKey("PATCH", SETTINGS, { require: "on" }), 403);
    assert.equal(await withKey("PUT", `${SETTINGS}/standing-code`, { code: "482913", password: "x" }), 403);
    assert.equal(await withKey("POST", "/api/v1/users/usr_nobody/authenticator/reset", { reason: "no" }), 403, "refused before the user is even looked up");
    assert.equal(data(await raw({ method: "GET", path: SETTINGS, token: admin })).require, "off", "nothing changed");
  } finally {
    await raw({ method: "DELETE", path: `/api/v1/api-keys/${key.id}`, token: admin });
  }
});
