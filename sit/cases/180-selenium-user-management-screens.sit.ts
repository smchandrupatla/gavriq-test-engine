// User management screens (KAN-2408, follow-up to KAN-2396 / PR #659): the Users, User roles, Active
// connections and User configuration screens, the User Management menu group and the old addresses
// that now redirect. Selenium, driving the deployed web tier the way an administrator does; every
// effect is confirmed independently through the admin API, and every user a case needs is created
// through the API with a unique tag and deleted again, so no case depends on another's leftovers.
//
// Cases UMG01-UMG06   Users (apps/web/public/user-management.html, js/configuration-users.js)
// Cases UMG07-UMG08   User roles, Active connections
// Cases UMG09-UMG13   User configuration (user-configuration.html, js/configuration-user-limits.js)
// Cases UMG14-UMG16   menu structure and the old addresses
// The administrators-only side of User configuration (a non-admin user) is 180b-*; its API half is 175-*.
//
// The Test Engine catalogue lists cases by scanning for calls of test with a quoted name, so every
// case name below is a literal. Selenium is optional on a stack: with none reachable the cases skip.
import { must } from "../lib/must.ts";
import { after, before, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import {
  attribute, click, count, saveShot, setChecked, sharedBrowser, text, texts, typeInto, waitFor as baseWaitFor, waitVisible,
} from "../lib/selenium/flow.mjs";
import { clickSidebar, sidebarState, titleInfo } from "../lib/selenium/feeder-nav.mjs";
import {
  apiJson, chips, cleanup, contrastOf, ensureSignedIn, lockUser, makeUser, rowActions, setUserStatus, shownUsers, sleep, tenantId, userNamed,
} from "../lib/selenium/user-management.mjs";

const browser = sharedBrowser({ prompts: true });
// A hosted free instance can take a while to answer; every wait here is generous on purpose.
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 60000, ...o });
type Sess = Awaited<ReturnType<typeof browser.fresh>>["sess"];
// Row shapes the helper modules (untyped .mjs) return from the page.
type Chip = { id: string; text: string; title: string | null; pressed: boolean };
type ShownUser = { user: string; status: string; pills: string[] };
type ConnectionRow = { who: string; actions: string[] };
type ApiUser = { status?: string; locked?: boolean; hasPassword?: boolean };
const tag = `sit${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const made: string[] = [];
let tid = "";
let limitBefore: { maxUsers: number; used: number } | null = null;
let signupBefore: Record<string, unknown> | null = null;

before(async () => { tid = await tenantId(); });
after(async () => {
  await browser.close();
  // Put the tenant settings back whatever a case left, then remove the users made here.
  const limitNow = tid && limitBefore ? ((await apiJson(`/api/v1/admin/tenants/${tid}/user-limit`).catch(() => null))?.body as { maxUsers?: number } | undefined) : undefined;
  if (limitNow && limitNow.maxUsers !== must(limitBefore, "limitBefore").maxUsers) await apiJson(`/api/v1/admin/tenants/${tid}/user-limit`, { method: "PATCH", body: JSON.stringify({ maxUsers: must(limitBefore, "limitBefore").maxUsers }) }).catch(() => {});
  const signupNow = tid && signupBefore ? ((await apiJson(`/api/v1/admin/tenants/${tid}/signup-settings`).catch(() => null))?.body as Record<string, unknown> | undefined) : undefined;
  if (signupNow && JSON.stringify([signupNow.signupFrozen, signupNow.adminContactEmail, signupNow.defaultMenuItems]) !== JSON.stringify([must(signupBefore, "signupBefore").signupFrozen, must(signupBefore, "signupBefore").adminContactEmail, must(signupBefore, "signupBefore").defaultMenuItems])) {
    await apiJson(`/api/v1/admin/tenants/${tid}/signup-settings`, {
      method: "PATCH", body: JSON.stringify({ signupFrozen: must(signupBefore, "signupBefore").signupFrozen, adminContactEmail: must(signupBefore, "signupBefore").adminContactEmail, defaultMenuItems: must(signupBefore, "signupBefore").defaultMenuItems }),
    }).catch(() => {});
  }
  const left = await cleanup(tid, made);
  assert.deepEqual(left, [], `fixture users could not be removed: ${left.join(", ")}`);
});

/** Skips when no browser is reachable, screenshots on failure, and runs the body with a signed-in session. */
async function gui(t: TestContext, name: string, body: (sess: Sess) => Promise<void>) {
  if (!(await browser.available(name))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  try { await ensureSignedIn(sess); await body(sess); }
  catch (error) { await saveShot(sess, `user-management-${name}`); throw error; }
}

const snapshot = async () => {
  limitBefore ||= (await apiJson(`/api/v1/admin/tenants/${tid}/user-limit`)).body as { maxUsers: number; used: number };
  signupBefore ||= (await apiJson(`/api/v1/admin/tenants/${tid}/signup-settings`)).body as Record<string, unknown>;
};

/** The console home with its sidebar open (a hosted free instance can be slow to answer, so the wait is long). */
async function openConsoleHome(sess: Sess) {
  await browser.open("/");
  await waitFor(() => sess.find("css selector", "#console-root:not(.hidden) .opsc-sidebar"), { timeout: 90000, message: "the console sidebar" });
  await sleep(600);
}

async function openUsers(sess: Sess, search = "") {
  await browser.open("/user-management.html");
  await waitVisible(sess, "#ta-card");
  await waitFor(async () => (await count(sess, "#ta-chips .ta-chip")) === 4, { message: "the four filter chips" });
  if (search) await typeInto(sess, "#ta-search", search);
}

async function openConfig(sess: Sess) {
  await browser.open("/user-configuration.html");
  await waitVisible(sess, "#ta-limit-card");
  await waitVisible(sess, "#ta-signup-card");
}

const rowButton = (username: string, label: string, displayName: string) => `#ta-rows tr[data-user='${username}'] button[aria-label='${label} ${displayName}']`;
const status = (sess: Sess, css: string) => text(sess, css);
const dialogText = async (sess: Sess) => waitFor(async () => { try { return await sess.alertText(); } catch { return null; } }, { message: "the confirmation dialog" }) as Promise<string>;

// ============================================================================================ Users
test("UMG01 Users: the title, the four filter chips All, Active, Needs attention and Suspended with their tooltips, and counts that match the API", async (t) => {
  await gui(t, "umg01", async (sess) => {
    await openUsers(sess);
    assert.equal((await titleInfo(sess)).text, "Users");
    const found = await chips(sess);
    assert.deepEqual(found.map((c: Chip) => c.id), ["all", "active", "attention", "suspended"]);
    assert.deepEqual(found.map((c: Chip) => c.text.replace(/\s+\d+$/, "")), ["All", "Active", "Needs attention", "Suspended"]);
    assert.deepEqual(found.map((c: Chip) => c.title), [
      "Every user in this tenant.",
      "Users who can sign in.",
      "Needs attention: the account is locked after failed sign-in attempts, or it has no password set yet.",
      "Users an administrator suspended: sign-in is blocked until they are reactivated.",
    ]);
    assert.deepEqual(found.map((c: Chip) => c.pressed), [true, false, false, false], "All is the chip pressed on opening");
    // The counts on the chips are the API's own, read again until the page and the API agree (other sessions may add users).
    await waitFor(async () => {
      const api = ((await apiJson(`/api/v1/admin/tenants/${tid}/users`)).body as { data: ApiUser[] }).data;
      const now = (await chips(sess)).map((c: Chip) => Number(c.text.match(/(\d+)$/)?.[1]));
      const want = [api.length, api.filter((u) => u.status === "active").length, api.filter((u) => u.status !== "deactivated" && (u.locked === true || u.hasPassword === false)).length, api.filter((u) => u.status === "suspended").length];
      return JSON.stringify(now) === JSON.stringify(want) ? now : null;
    }, { message: "the chip counts to match the API" });
  });
});

test("UMG02 Users: the built-in admin and the signed-in user's own row never offer Suspend or Delete, while an ordinary user's row offers both", async (t) => {
  await gui(t, "umg02", async (sess) => {
    const ordinary = await makeUser(tid, made, `${tag}u2`, "ord");
    await openUsers(sess, `${tag}u2`);
    await waitFor(async () => (await rowActions(sess, ordinary.username)) !== null, { message: "the ordinary user's row" });
    const own = await rowActions(sess, ordinary.username);
    assert.ok(own.includes("Suspend") && own.includes("Delete"), `an ordinary user's row must offer Suspend and Delete: ${JSON.stringify(own)}`);
    assert.ok(!own.includes("Built-in") && !own.includes("You"));

    await typeInto(sess, "#ta-search", ENV.username);
    await waitFor(async () => (await rowActions(sess, ENV.username)) !== null, { message: "the signed-in administrator's row" });
    const admin = await rowActions(sess, ENV.username);
    assert.ok(admin.includes("Built-in"), `the built-in admin row is marked Built-in: ${JSON.stringify(admin)}`);
    assert.ok(admin.includes("You"), `the signed-in user's own row is marked You: ${JSON.stringify(admin)}`);
    for (const never of ["Suspend", "Reactivate", "Delete"]) assert.ok(!admin.includes(never), `the built-in admin / own row must not offer ${never}: ${JSON.stringify(admin)}`);
    assert.equal(await count(sess, `#ta-rows tr[data-user='${ENV.username}'] .ta-pill[title*='built-in admin']`), 1, "the Built-in marker explains itself in a tooltip");
  });
});

test("UMG03 Users: the Suspended, Needs attention and Active chips each narrow the list to their own users, and All brings everyone back", async (t) => {
  await gui(t, "umg03", async (sess) => {
    const suspended = await makeUser(tid, made, `${tag}u3`, "sus");
    const locked = await makeUser(tid, made, `${tag}u3`, "lck");
    const plain = await makeUser(tid, made, `${tag}u3`, "pln");
    await setUserStatus(tid, suspended, "suspended");
    await lockUser(tid, locked);
    await openUsers(sess, `${tag}u3`);
    const pick = async (id: string) => { await click(sess, `#ta-chips .ta-chip[data-filter='${id}']`); await waitFor(async () => (await chips(sess)).find((c: Chip) => c.id === id)?.pressed === true, { message: `the ${id} chip to be pressed` }); };
    const names = async () => (await shownUsers(sess)).map((r: ShownUser) => r.user).sort();
    await waitFor(async () => (await names()).length === 3, { message: "the three fixture users" });

    await pick("suspended");
    assert.deepEqual(await names(), [suspended.username], "Suspended shows only the suspended user");
    assert.equal((await shownUsers(sess))[0].status, "Suspended");

    await pick("attention");
    assert.deepEqual(await names(), [locked.username], "Needs attention shows the locked account");
    assert.ok((await shownUsers(sess))[0].pills.includes("Locked"), "the locked account says Locked");

    await pick("active");
    assert.deepEqual(await names(), [locked.username, plain.username].sort(), "Active shows the users who can sign in (a locked account is still Active)");

    await pick("all");
    assert.deepEqual(await names(), [locked.username, plain.username, suspended.username].sort(), "All shows everyone");
    assert.equal(await text(sess, "#ta-count"), "3 of " + (await userNamedCount()), "the count says how many of the tenant's users are shown");
  });
});

async function userNamedCount() { return String((((await apiJson(`/api/v1/admin/tenants/${tid}/users`)).body as { data: ApiUser[] }).data).length); }

test("UMG04 Users: Suspend asks first; declining keeps the user active, accepting suspends them, and Reactivate puts them back", async (t) => {
  await gui(t, "umg04", async (sess) => {
    const user = await makeUser(tid, made, `${tag}u4`, "sp");
    await openUsers(sess, user.username);
    const suspend = rowButton(user.username, "Suspend", user.displayName);
    await waitVisible(sess, suspend);
    await click(sess, suspend);
    assert.equal(await dialogText(sess), `Suspend ${user.displayName}? They are signed out now and cannot sign in until an administrator reactivates them.`);
    await sess.dismissAlert();
    await sleep(800);
    assert.equal((await userNamed(tid, user.username)).status, "active", "declining must leave the user active");

    await click(sess, suspend);
    await dialogText(sess);
    await sess.acceptAlert();
    await waitFor(async () => (await userNamed(tid, user.username)).status === "suspended", { message: "the API to show the user suspended" });
    await waitFor(async () => (await shownUsers(sess)).some((r: ShownUser) => r.user === user.username && r.status === "Suspended"), { message: "the row to read Suspended" });
    assert.ok((await rowActions(sess, user.username)).includes("Reactivate"), "a suspended user's row offers Reactivate");
    assert.ok(!(await rowActions(sess, user.username)).includes("Suspend"));

    await click(sess, rowButton(user.username, "Reactivate", user.displayName));
    await waitFor(async () => (await userNamed(tid, user.username)).status === "active", { message: "the API to show the user active again" });
    await waitFor(async () => (await status(sess, "#ta-status")) === `Reactivated ${user.displayName}.`, { message: "the status line to confirm the reactivation" });
  });
});

test("UMG05 Users: the Suspend confirmation is followed by a status line that names what was done", async (t) => {
  await gui(t, "umg05", async (sess) => {
    const user = await makeUser(tid, made, `${tag}u5`, "msg");
    await openUsers(sess, user.username);
    const suspend = rowButton(user.username, "Suspend", user.displayName);
    await waitVisible(sess, suspend);
    await click(sess, suspend);
    await dialogText(sess);
    await sess.acceptAlert();
    await waitFor(async () => (await userNamed(tid, user.username)).status === "suspended", { message: "the API to show the user suspended" });
    await waitFor(async () => (await status(sess, "#ta-status")) !== "Loading users…", { message: "the list to reload" });
    assert.equal(await status(sess, "#ta-status"), `Suspended ${user.displayName}.`);
  });
});

test("UMG06 Users: Delete asks first; declining keeps the user, accepting removes them from the list and the API", async (t) => {
  await gui(t, "umg06", async (sess) => {
    const user = await makeUser(tid, made, `${tag}u6`, "del");
    await openUsers(sess, user.username);
    const remove = rowButton(user.username, "Delete", user.displayName);
    await waitVisible(sess, remove);
    await click(sess, remove);
    assert.equal(await dialogText(sess), `Delete ${user.displayName}? They are signed out now and can no longer sign in. This cannot be undone from this screen.`);
    await sess.dismissAlert();
    await sleep(800);
    assert.ok(await userNamed(tid, user.username), "declining must keep the user");
    assert.ok((await rowActions(sess, user.username)) !== null, "and keep the row");

    await click(sess, remove);
    await dialogText(sess);
    await sess.acceptAlert();
    await waitFor(async () => (await userNamed(tid, user.username)) === null, { message: "the API to no longer list the user" });
    await waitFor(async () => (await rowActions(sess, user.username)) === null, { message: "the row to leave the list" });
    assert.equal(await status(sess, "#ta-status"), `Deleted ${user.displayName}.`);
  });
});

test("UMG07 Users: New user opens the dialog, refuses it empty with the required fields named, and a complete form creates the user", async (t) => {
  await gui(t, "umg07", async (sess) => {
    const username = `${tag}u7.new`;
    await openUsers(sess, `${tag}u7`);
    await click(sess, "#ta-new");
    await waitVisible(sess, "#ta-user-dialog");
    assert.equal(await text(sess, "#ta-user-title"), "New user");
    assert.equal(await text(sess, "#ta-user-save"), "Create user");
    await click(sess, "#ta-user-save");
    await waitFor(async () => (await texts(sess, "#ta-user-form .ta-error")).filter((e: string) => e === "Required.").length >= 5, { message: "the required-field messages" });
    const required = await sess.exec("return [...document.querySelectorAll('#ta-user-form .ta-error')].filter(e=>e.textContent==='Required.').map(e=>e.dataset.errorFor);");
    for (const field of ["displayName", "username", "email", "password", "securityQuestion", "securityAnswer"]) assert.ok(required.includes(field), `${field} must be reported required: ${JSON.stringify(required)}`);
    assert.equal(await userNamed(tid, username), null, "nothing is created by an empty submit");

    const fill = (name: string, value: string) => typeInto(sess, `#ta-user-form [name='${name}']`, value);
    await fill("displayName", `SIT ${tag}u7 new`);
    await fill("username", username);
    await fill("email", `${tag}u7.new@example.invalid`);
    await fill("password", `Initial-${tag}-Password`);
    await fill("securityQuestion", "What is the SIT marker?");
    await fill("securityAnswer", tag);
    made.push(username);
    await click(sess, "#ta-user-save");
    await waitFor(async () => (await userNamed(tid, username)) !== null, { message: "the API to list the new user" });
    await waitFor(async () => !(await sess.exec("return document.getElementById('ta-user-dialog').open;")), { message: "the dialog to close" });
    await waitFor(async () => (await rowActions(sess, username)) !== null, { message: "the new user's row" });
    assert.equal(await status(sess, "#ta-status"), `Created SIT ${tag}u7 new.`);
    assert.equal((await userNamed(tid, username)).status, "active");
  });
});

// ============================================================================ User roles, Active connections
test("UMG08 User roles: the screen is titled, lists roles in a table with its New role button (it is the Roles tab of User configuration, KAN-2466)", async (t) => {
  await gui(t, "umg08", async (sess) => {
    await browser.open("/user-roles.html");
    await waitVisible(sess, "#tar-card");
    assert.equal((await titleInfo(sess)).text, "User roles");
    assert.equal(await text(sess, "#tar-new"), "New role");
    assert.deepEqual((await sess.exec("return [...document.querySelectorAll('#tar-card thead th')].map(h=>h.textContent.trim());")).filter(Boolean), ["Role", "Permissions", "Users", "Actions"]);
    await waitFor(async () => /^\d+ roles? in /.test(await status(sess, "#tar-status")), { message: "the roles summary line" });
    const roles = ((await apiJson(`/api/v1/admin/tenants/${tid}/roles`)).body as { data: ApiUser[] }).data;
    assert.equal(await count(sess, "#tar-rows tr[data-role]"), roles.length, "one row per role the API lists");
    // KAN-2466: User roles is the Roles tab of User configuration now, with no menu item of its own to highlight.
  });
});

test("UMG09 Active connections: the screen is titled, shows the administrator's own live connection with Sign out, and its search narrows the rows", async (t) => {
  await gui(t, "umg09", async (sess) => {
    await browser.open("/active-connections.html");
    await waitVisible(sess, "#tas-card");
    assert.equal((await titleInfo(sess)).text, "Active connections");
    assert.deepEqual((await sess.exec("return [...document.querySelectorAll('#tas-card thead th')].map(h=>h.textContent.trim());")).filter(Boolean), ["User", "Device", "IP", "Signed in", "Last active", "Actions"]);
    await waitFor(async () => /^\d+ active connections?$/.test(await status(sess, "#tas-status")), { message: "the connections summary line" });
    const mine = `#tas-rows tr[data-session]`;
    await typeInto(sess, "#tas-search", ENV.username);
    await waitFor(async () => (await count(sess, mine)) >= 1, { message: "the administrator's own connection" });
    const rows = await sess.exec("return [...document.querySelectorAll('#tas-rows tr[data-session]')].map(r=>({who:r.querySelector('.ta-hint.ta-mono').textContent.trim(),actions:[...r.querySelectorAll('.ta-row-actions button')].map(b=>b.textContent.trim())}));");
    assert.ok(rows.every((r: ConnectionRow) => r.who === ENV.username), `searching for the username shows only that user: ${JSON.stringify(rows)}`);
    assert.ok(rows.every((r: ConnectionRow) => r.actions.includes("Sign out")), "every connection row offers Sign out");
    await typeInto(sess, "#tas-search", `no-such-user-${tag}`);
    await waitFor(async () => (await text(sess, "#tas-list [data-role=empty]")) === "No active connections match these filters.", { message: "the empty search message" });
    await typeInto(sess, "#tas-search", "");
    await waitFor(async () => (await count(sess, mine)) >= 1, { message: "the rows to come back" });
    assert.ok((await sidebarState(sess)).active.includes("Active connections"), "the menu highlights Active connections");
  });
});

// ============================================================================ User configuration
test("UMG10 User configuration: the User limit card shows the count used and remaining, and Save limit is disabled with a visible reason while the limit is unchanged", async (t) => {
  await gui(t, "umg10", async (sess) => {
    await snapshot();
    await openConfig(sess);
    assert.equal((await titleInfo(sess)).text, "User configuration");
    const api = (await apiJson(`/api/v1/admin/tenants/${tid}/user-limit`)).body as { maxUsers: number; used: number };
    assert.equal(await text(sess, "#ta-limit-used"), `${api.used} used · ${api.maxUsers - api.used} remaining of ${api.maxUsers}`);
    assert.equal(await text(sess, "#ta-limit-card .ta-sub"), "Maximum accounts in this tenant. Default: 200.");
    assert.equal(await sess.exec("return document.getElementById('ta-max-users').value;"), String(api.maxUsers));
    assert.equal(await sess.exec("return document.getElementById('ta-limit-save').disabled;"), true);
    assert.equal(await text(sess, "#ta-limit-hint"), "This is the current limit. Change the number to save a new one.", "a disabled Save always says why");
    await typeInto(sess, "#ta-max-users", String(api.maxUsers + 1));
    await waitFor(async () => (await sess.exec("return document.getElementById('ta-limit-save').disabled;")) === false, { message: "Save limit to enable for a new limit" });
    assert.equal(await text(sess, "#ta-limit-hint"), "", "an enabled Save carries no hint");
  });
});

test("UMG11 User configuration: a limit below the current user count shows a warning and keeps Save limit disabled; so does an empty or out-of-range value", async (t) => {
  await gui(t, "umg11", async (sess) => {
    await snapshot();
    await openConfig(sess);
    const used = ((await apiJson(`/api/v1/admin/tenants/${tid}/user-limit`)).body as { used: number }).used;
    assert.ok(used >= 2, "the tenant has at least two users, so a limit below the count can be typed");
    await typeInto(sess, "#ta-max-users", String(used - 1));
    await waitFor(async () => (await text(sess, "#ta-limit-hint")).includes("already exist"), { message: "the below-count warning" });
    assert.equal(await text(sess, "#ta-limit-hint"), `${used} accounts already exist, so the limit cannot go below ${used}. Suspend or delete users first, or choose ${used} or more.`);
    assert.match(await attribute(sess, "#ta-limit-hint", "class"), /ta-form-error/, "the warning is styled as an error");
    assert.equal(await sess.exec("return document.getElementById('ta-limit-save').disabled;"), true, "Save limit stays disabled below the count");
    for (const bad of ["0", "10001", ""]) {
      await typeInto(sess, "#ta-max-users", bad);
      await waitFor(async () => (await text(sess, "#ta-limit-hint")) === "Enter a whole number from 1 to 10,000.", { message: `the range message for "${bad}"` });
      assert.equal(await sess.exec("return document.getElementById('ta-limit-save').disabled;"), true);
    }
    assert.equal((await apiJson(`/api/v1/admin/tenants/${tid}/user-limit`)).body.maxUsers, must(limitBefore, "limitBefore").maxUsers, "nothing was saved");
  });
});

test("UMG12 User configuration: a valid new limit saves, the screen says so and shows the new figures, and the API agrees (the limit is put back afterwards)", async (t) => {
  await gui(t, "umg12", async (sess) => {
    await snapshot();
    await openConfig(sess);
    const target = must(limitBefore, "limitBefore").maxUsers === 250 ? 251 : 250;
    await typeInto(sess, "#ta-max-users", String(target));
    await waitFor(async () => (await sess.exec("return document.getElementById('ta-limit-save').disabled;")) === false, { message: "Save limit to enable" });
    await click(sess, "#ta-limit-save");
    await waitFor(async () => (await status(sess, "#ta-status")) === "User limit saved.", { message: "the saved message" });
    assert.equal((await apiJson(`/api/v1/admin/tenants/${tid}/user-limit`)).body.maxUsers, target);
    assert.match(await text(sess, "#ta-limit-used"), new RegExp(`remaining of ${target}$`));
    assert.equal(await sess.exec("return document.getElementById('ta-limit-save').disabled;"), true, "Save limit disables again once saved");
    assert.equal(await text(sess, "#ta-limit-hint"), "This is the current limit. Change the number to save a new one.");
    const back = await apiJson(`/api/v1/admin/tenants/${tid}/user-limit`, { method: "PATCH", body: JSON.stringify({ maxUsers: must(limitBefore, "limitBefore").maxUsers }) });
    assert.equal(back.status, 200, "the original limit is restored");
  });
});

test("UMG13 User configuration: the Sign-ups freeze switch, the admin contact email and the default menu items each enable Save sign-up settings, and undoing the change disables it again with a hint", async (t) => {
  await gui(t, "umg13", async (sess) => {
    await snapshot();
    await openConfig(sess);
    const disabled = () => sess.exec("return document.getElementById('ta-signup-save').disabled;");
    assert.equal(await disabled(), true);
    assert.equal(await text(sess, "#ta-signup-hint"), "No changes to save.");
    assert.match(await text(sess, "#ta-signup-card"), /Freeze new sign-ups\. A blocked visitor is told to contact the administrator\./);

    // The freeze switch.
    const was = await sess.exec("return document.getElementById('ta-signup-frozen').checked;");
    await setChecked(sess, "#ta-signup-frozen", !was);
    await waitFor(async () => (await disabled()) === false, { message: "Save to enable after the switch" });
    assert.equal(await text(sess, "#ta-signup-hint"), "");
    await setChecked(sess, "#ta-signup-frozen", was);
    await waitFor(async () => (await disabled()) === true, { message: "Save to disable after undoing the switch" });
    assert.equal(await text(sess, "#ta-signup-hint"), "No changes to save.");

    // The admin contact email.
    const email = await sess.exec("return document.getElementById('ta-admin-contact-email').value;");
    await typeInto(sess, "#ta-admin-contact-email", `changed.${tag}@example.invalid`);
    await waitFor(async () => (await disabled()) === false, { message: "Save to enable after typing an email" });
    await typeInto(sess, "#ta-admin-contact-email", email);
    await waitFor(async () => (await disabled()) === true, { message: "Save to disable after restoring the email" });

    // The default menu items: one checkbox per workspace item, each with its label.
    const labels = await texts(sess, "#ta-default-menu-checklist label");
    const api = (await apiJson(`/api/v1/admin/tenants/${tid}/signup-settings`)).body as { allMenuKeys: string[]; defaultMenuItems: string[] };
    assert.equal(labels.length, api.allMenuKeys.length, "one checkbox per menu key the API offers");
    assert.ok(labels.includes("Overview") && labels.includes("Rule Bench") && labels.includes("Reports"));
    const first = "#ta-default-menu-checklist input[type=checkbox]";
    const ticked = await sess.exec("return document.querySelector(arguments[0]).checked;", [first]);
    await setChecked(sess, first, !ticked);
    await waitFor(async () => (await disabled()) === false, { message: "Save to enable after changing a menu item" });
    await setChecked(sess, first, ticked);
    await waitFor(async () => (await disabled()) === true, { message: "Save to disable after restoring the menu item" });
    assert.equal(await sess.exec("return [...document.querySelectorAll('#ta-default-menu-checklist input:checked')].length;"), api.defaultMenuItems.length, "ticked boxes match the saved default menu items");
  });
});

test("UMG14 User configuration: freezing sign-ups and saving works end to end (the screen says so and the API agrees), and the setting is put back", async (t) => {
  await gui(t, "umg14", async (sess) => {
    await snapshot();
    await openConfig(sess);
    const was = await sess.exec("return document.getElementById('ta-signup-frozen').checked;");
    await setChecked(sess, "#ta-signup-frozen", !was);
    await waitFor(async () => (await sess.exec("return document.getElementById('ta-signup-save').disabled;")) === false, { message: "Save to enable" });
    await click(sess, "#ta-signup-save");
    await waitFor(async () => (await status(sess, "#ta-status")) === "Sign-up settings saved.", { message: "the saved message" });
    assert.equal(((await apiJson(`/api/v1/admin/tenants/${tid}/signup-settings`)).body as { signupFrozen: boolean }).signupFrozen, !was);
    assert.equal(await sess.exec("return document.getElementById('ta-signup-save').disabled;"), true, "Save disables again once saved");
    assert.equal(await text(sess, "#ta-signup-hint"), "No changes to save.");
    const back = await apiJson(`/api/v1/admin/tenants/${tid}/signup-settings`, { method: "PATCH", body: JSON.stringify({ signupFrozen: must(signupBefore, "signupBefore").signupFrozen, adminContactEmail: must(signupBefore, "signupBefore").adminContactEmail, defaultMenuItems: must(signupBefore, "signupBefore").defaultMenuItems }) });
    assert.equal(back.status, 200, "the original sign-up settings are restored");
  });
});

test("UMG15 User configuration: both Save buttons are readable (text against background) in their enabled and disabled states, and a disabled one always has a visible hint beside it", async (t) => {
  await gui(t, "umg15", async (sess) => {
    await snapshot();
    await openConfig(sess);
    const used = ((await apiJson(`/api/v1/admin/tenants/${tid}/user-limit`)).body as { used: number; maxUsers: number });
    for (const [button, hint] of [["#ta-limit-save", "#ta-limit-hint"], ["#ta-signup-save", "#ta-signup-hint"]]) {
      const off = await contrastOf(sess, button);
      assert.equal(off.disabled, true);
      assert.ok(off.ratio >= 3, `${button} is readable while disabled (contrast ${off.ratio.toFixed(2)}, opacity ${off.opacity})`);
      assert.ok(off.opacity >= 0.4, `${button} is not faded to invisibility while disabled (opacity ${off.opacity})`);
      assert.notEqual(await text(sess, hint), "", `${button} is disabled with a visible hint`);
      assert.equal(await sess.exec("const h=document.querySelector(arguments[0]);return !!(h.offsetWidth||h.offsetHeight||h.getClientRects().length);", [hint]), true, `${hint} is on screen`);
    }
    await typeInto(sess, "#ta-max-users", String(used.maxUsers + 1));
    await setChecked(sess, "#ta-signup-frozen", !(await sess.exec("return document.getElementById('ta-signup-frozen').checked;")));
    await waitFor(async () => (await contrastOf(sess, "#ta-limit-save")).disabled === false && (await contrastOf(sess, "#ta-signup-save")).disabled === false, { message: "both Save buttons to enable" });
    for (const button of ["#ta-limit-save", "#ta-signup-save"]) {
      const on = await contrastOf(sess, button);
      assert.ok(on.ratio >= 4.5, `${button} is readable while enabled (contrast ${on.ratio.toFixed(2)})`);
      assert.equal(on.opacity, 1);
      assert.ok(on.text.length > 0);
    }
  });
});

// ============================================================================ menu structure and old addresses
// KAN-2466: Users, User roles and Functional access are the three tabs of User configuration, not menu items.
const USER_MANAGEMENT_ITEMS = ["User configuration", "Active connections"];

test("UMG16 Menu: the User Management group lists User configuration and Active connections in that order (Users, Roles and Functional access are tabs of User configuration), and no 'Configuration User Roles' item", async (t) => {
  await gui(t, "umg16", async (sess) => {
    await openConsoleHome(sess);
    await waitFor(async () => (await sidebarState(sess)).items.includes("User Management"), { message: "the User Management group" });
    await sess.exec("const g=[...document.querySelectorAll('.opsc-sidebar .opsc-navitem')].find(e=>e.textContent.trim().replace(/\\s+/g,' ')==='User Management');if(g&&!g.classList.contains('expanded-parent'))g.click();return !!g;");
    await waitFor(async () => (await sidebarState(sess)).items.includes("Active connections"), { message: "the group to open" });
    const items = (await sidebarState(sess)).items as string[];
    const from = items.indexOf("User Management");
    assert.deepEqual(items.slice(from + 1, from + 1 + USER_MANAGEMENT_ITEMS.length), USER_MANAGEMENT_ITEMS);
    assert.ok(!items.some((i) => /Configuration User Roles/i.test(i)), `the retired item is gone: ${JSON.stringify(items)}`);
    assert.ok(!items.includes("User management"), "the single old 'User management' item is gone too");
    for (const tab of ["Users", "User roles", "Functional access"]) assert.ok(!items.includes(tab), `${tab} is a tab of User configuration, not a menu item: ${JSON.stringify(items)}`);
  });
});

/** Opens a screen from the User Management group in the menu, the way a person does, and checks where it landed. */
async function openFromMenu(sess: Sess, label: string, doc: string) {
  await openConsoleHome(sess);
  await clickSidebar(sess, "User Management", label);
  await waitFor(async () => (await titleInfo(sess)).text === label, { message: `the title ${label}` });
  assert.equal(await attribute(sess, "meta[name='sbe-doc']", "content"), doc, "the document behind the opaque address is the right one");
  await waitFor(async () => (await sidebarState(sess)).active.includes(label), { message: `the menu to highlight ${label}` });
}

test("UMG17 Menu: User Management > User configuration opens the page on its Users tab (KAN-2466)", async (t) => {
  await gui(t, "umg17", async (sess) => {
    await openFromMenu(sess, "User configuration", "/user-configuration.html");
    await waitFor(async () => (await attribute(sess, "#tab-users", "aria-selected")) === "true", { message: "the Users tab to be selected" });
    assert.deepEqual((await sess.exec("return [...document.querySelectorAll('.bento-tab:not([hidden])')].map(b=>b.textContent.trim());")), ["Users", "Roles", "Functional access"]);
  });
});
test("UMG18 Roles tab: user-configuration.html#roles opens the Roles tab, which frames the User roles screen (KAN-2466)", async (t) => {
  await gui(t, "umg18", async (sess) => {
    await browser.open("/user-configuration.html#roles");
    await waitFor(async () => (await attribute(sess, "#tab-roles", "aria-selected")) === "true", { message: "the Roles tab to be selected" });
    assert.match(String(await attribute(sess, "#panel-roles iframe", "src")), /\/user-roles\.html\?embed=1/);
  });
});
test("UMG19 Menu: User Management > Active connections opens the Active connections screen", async (t) => {
  await gui(t, "umg19", (sess) => openFromMenu(sess, "Active connections", "/active-connections.html"));
});
test("UMG20 Menu: User Management > User configuration opens the User configuration screen", async (t) => {
  await gui(t, "umg20", (sess) => openFromMenu(sess, "User configuration", "/user-configuration.html"));
});

test("UMG21 Old addresses: user-management.html#roles lands on User roles, #sessions on Active connections, and the retired configuration-user-roles.html on User roles", async (t) => {
  await gui(t, "umg21", async (sess) => {
    const land = async (path: string, title: string, doc: string) => {
      await browser.open("/");
      await sess.go(`${ENV.webBase}${path}`);
      await waitFor(async () => (await titleInfo(sess)).text === title && (await attribute(sess, "meta[name='sbe-doc']", "content")) === doc, { message: `${path} to land on ${title}` });
    };
    await land("/user-management.html#roles", "User roles", "/user-roles.html");
    await land("/user-management.html#sessions", "Active connections", "/active-connections.html");
    await land("/configuration-user-roles.html", "User roles", "/user-roles.html");
    // The plain address keeps the Users screen (no hash, no redirect).
    await land("/user-management.html", "Users", "/user-management.html");
  });
});
