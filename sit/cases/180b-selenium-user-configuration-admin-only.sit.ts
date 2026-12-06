// User configuration is for administrators only (KAN-2408, follow-up to KAN-2396 / PR #659), seen
// from the browser of a user who is NOT an administrator: the menu does not offer the item (nor any
// other User Management item), the screen's address shows "Administrators only" instead of the
// cards, and the API behind it answers 403 to read and to write. The administrator's side of the
// same screen is 180-*; the API-only proof with narrow API keys is 175-*.
//
// The non-admin is a user made through the API for this run (no role, so no administrator
// permission) and deleted again at the end. Its first password is the admin-set one, which the
// product forces a change of, so the case changes it over the API first and then signs in on the
// real sign-in gate, the way the person would.
import { must } from "../lib/must.ts";
import { after, before, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { attribute, click, count, saveShot, sharedBrowser, text, typeInto, waitFor as baseWaitFor, waitVisible } from "../lib/selenium/flow.mjs";
import { sidebarState } from "../lib/selenium/feeder-nav.mjs";
import { apiJson, cleanup, makeUser, sleep, tenantId, tokenFor } from "../lib/selenium/user-management.mjs";

const browser = sharedBrowser({ prompts: true });
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 60000, ...o });
type Sess = Awaited<ReturnType<typeof browser.fresh>>["sess"];
const tag = `sit${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const made: string[] = [];
let tid = "";
let plain: { username: string; password: string; displayName: string } | null = null;
let signedIn: { sess: Sess; close: () => Promise<void> } | null = null;

before(async () => { tid = await tenantId(); });
after(async () => {
  if (signedIn) await signedIn.close();
  await browser.close();
  const left = await cleanup(tid, made);
  assert.deepEqual(left, [], `fixture users could not be removed: ${left.join(", ")}`);
});

const GROUP_ITEMS = ["User Management", "Users", "User roles", "Active connections", "User configuration", "Functional access"];
const SCREENS: Array<[string, string]> = [
  ["/user-configuration.html", "User configuration is for administrators only. Ask an administrator for access."],
  ["/user-management.html", "User administration is for administrators. Ask an administrator for access."],
  ["/active-connections.html", "Active Connections is for administrators. Ask an administrator for access."],
  ["/user-roles.html", "Managing roles is for administrators. Ask an administrator for access."],
];

/** The non-admin's own browser: made once, signed in on the real gate with the password it was given. */
async function nonAdminBrowser(t: TestContext) {
  if (!(await browser.available("umg-admin-only"))) { t.skip(browser.reason); return null; }
  if (!signedIn) {
    const user = await makeUser(tid, made, tag, "plain");
    const { password } = await tokenFor(user);
    plain = { username: user.username, password, displayName: user.displayName };
    const fresh = await browser.fresh();
    const sess = fresh.sess;
    try {
      await sess.go(`${ENV.webBase}/`);
      await waitVisible(sess, "#gate #login", { timeout: 60000 });
      for (const [css, value] of [["#username", plain.username], ["#password", plain.password]] as const) await typeInto(sess, css, value);
      await click(sess, "#gate #login");
      await waitFor(() => sess.find("css selector", "#console-root:not(.hidden) .opsc-sidebar"), { message: "the console to open for the non-admin" });
    } catch (error) {
      await saveShot(sess, "user-configuration-admin-only-signin");
      const page = await sess.exec("return (document.getElementById('login-err')||{}).textContent+' | '+document.body.innerText.slice(0,300);").catch(() => "");
      await fresh.close();
      throw new Error(`the non-admin could not sign in: ${(error as Error).message} (page: ${String(page).replace(/\s+/g, " ")})`);
    }
    signedIn = fresh;
    await sleep(800);
  }
  // Prove the browser really is the non-admin's: a signed-out browser would be refused by the admin guard too, which proves nothing.
  const handle = must(signedIn, "signedIn");
  const who = await handle.sess.exec("try{return JSON.parse(sessionStorage.getItem('sbe_session')||localStorage.getItem('sbe_session')||'null');}catch(e){return null;}");
  assert.equal(who?.username, must(plain, "plain").username, "the browser holds the non-admin's session");
  assert.ok(!who?.admin?.any, `the session carries no administrator right: ${JSON.stringify(who?.admin)}`);
  return handle.sess;
}

async function gui(t: TestContext, name: string, body: (sess: Sess) => Promise<void>) {
  const sess = await nonAdminBrowser(t);
  if (!sess) return;
  try { await body(sess); }
  catch (error) { await saveShot(sess, `user-configuration-admin-only-${name}`); throw error; }
}

test("UMG30 Admin only: a user who is not an administrator is offered no User Management group and none of its items, User configuration included", async (t) => {
  await gui(t, "umg30", async (sess) => {
    await sess.go(`${ENV.webBase}/`);
    await waitFor(() => sess.find("css selector", "#console-root:not(.hidden) .opsc-sidebar"), { message: "the console sidebar" });
    await sleep(800);
    const items = (await sidebarState(sess)).items as string[];
    assert.ok(items.includes("Overview"), `the sidebar is the ordinary workspace menu: ${JSON.stringify(items)}`);
    for (const item of GROUP_ITEMS) assert.ok(!items.includes(item), `the non-admin must not be offered ${item}: ${JSON.stringify(items)}`);
    assert.ok(!items.some((i) => /Configuration User Roles/i.test(i)));
  });
});

test("UMG31 Admin only: the address of User configuration refuses a non-admin with 'Administrators only', shows no cards and no limit, and the other three User Management screens are refused the same way", async (t) => {
  await gui(t, "umg31", async (sess) => {
    for (const [path, apiMessage] of SCREENS) {
      await sess.go(`${ENV.webBase}${path}`);
      await waitVisible(sess, "#sbe-admin-blocked-message", { timeout: 60000 });
      assert.equal(await attribute(sess, "html", "data-sbe-admin-blocked"), "true", `${path}: the page marks itself blocked`);
      assert.match(await text(sess, "#sbe-admin-blocked-message"), /Administrators only/, `${path}: the refusal says why`);
      assert.match(await text(sess, "#sbe-admin-blocked-message"), /restricted to tenant administrators/);
      // Whatever the page loads behind the overlay, the admin cards stay closed and the page says it again in its own status line.
      await waitFor(async () => (await sess.exec("const s=document.querySelector('.ta-status');return s?s.textContent:'';")) === apiMessage, { message: `${path}: the page's own refusal text` });
      assert.equal(await count(sess, ".ta-card:not([hidden])"), 0, `${path}: no card is shown to a non-admin`);
    }
    // User configuration in particular never shows the limit or the sign-up rules to this user.
    await sess.go(`${ENV.webBase}/user-configuration.html`);
    await waitVisible(sess, "#sbe-admin-blocked-message", { timeout: 60000 });
    assert.equal(await sess.exec("return document.getElementById('ta-limit-card').hidden && document.getElementById('ta-signup-card').hidden;"), true);
    assert.equal(await text(sess, "#ta-limit-used"), "", "no user count is leaked");
    assert.equal(await sess.exec("return document.getElementById('ta-admin-contact-email').value;"), "", "no contact email is leaked");
  });
});

test("UMG32 Admin only: the API behind User configuration answers the non-admin 403 on read and on write, and nothing changes", async (t) => {
  await gui(t, "umg32", async () => {
    const { token } = await tokenFor({ username: must(plain, "plain").username, password: must(plain, "plain").password }, { clearForcedChange: false });
    const base = `/api/v1/admin/tenants/${tid}`;
    const asPlain = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`${ENV.apiBase}${base}${path}`, {
        method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(ENV.requestTimeoutMs),
      });
      return res.status;
    };
    const limit = (await apiJson(`${base}/user-limit`)).body as { maxUsers: number };
    const signup = (await apiJson(`${base}/signup-settings`)).body as { signupFrozen: boolean; adminContactEmail: string };
    assert.equal(await asPlain("GET", "/user-limit"), 403, "read the user limit");
    assert.equal(await asPlain("GET", "/signup-settings"), 403, "read the sign-up settings");
    assert.equal(await asPlain("PATCH", "/user-limit", { maxUsers: limit.maxUsers + 1 }), 403, "change the user limit");
    assert.equal(await asPlain("PATCH", "/signup-settings", { signupFrozen: !signup.signupFrozen }), 403, "change the sign-up settings");
    assert.equal(await asPlain("GET", "/users"), 403, "list users");
    const after = {
      limit: ((await apiJson(`${base}/user-limit`)).body as { maxUsers: number }).maxUsers,
      signup: (await apiJson(`${base}/signup-settings`)).body as { signupFrozen: boolean; adminContactEmail: string },
    };
    assert.equal(after.limit, limit.maxUsers, "the refused PATCH did not change the limit");
    assert.equal(after.signup.signupFrozen, signup.signupFrozen, "the refused PATCH did not change the freeze switch");
    assert.equal(after.signup.adminContactEmail, signup.adminContactEmail);
  });
});
