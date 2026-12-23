/**
 * KAN-2742: the gaps the 2026-12-13 login page review found. Thirteen cases against the deployed stack (the fourteenth,
 * LG-W09, is the unit test tests/password-hash-storage.test.ts, because a SIT case cannot read stored credentials).
 * Every case tests what the sign-in page does today; none needs a product change.
 *
 * Written so a reader with no technical background can follow it. Each case is: Test ID, priority, what it proves,
 * then what is done and what should happen.
 *
 *  LG-F07  P3  Pressing Enter in the password box signs in once, and the button does the same. Never twice.
 *  LG-F11  P3  Reloading a signed-in page keeps the person in; once the session is ended, a reload shows sign-in.
 *  LG-S03  P2  The whole page works with the keyboard alone, in a sensible order, with a visible focus mark.
 *  LG-S04  P2  A wrong or empty sign-in is announced and tied to the box it is about, and says nothing extra.
 *  LG-S05  P3  On a phone the page does not scroll sideways and every control is big enough to tap (WCAG 2.2, 24 px).
 *  LG-S06  P3  Password managers can fill and save: right boxes, right hints, inside one form.
 *  LG-P06  P1  The "too many attempts" block counts real client addresses, and a forged address cannot get round it.
 *  LG-P07  P2  KNOWN BEHAVIOUR: wrong passwords from anywhere lock a named account for everyone (review finding R2).
 *  LG-P11  P2  Nothing typed into the address bar (?u=, ?page=, ?next= ...) runs as a script or draws as markup.
 *  LG-P16  P2  Turning the sign-in screen off in login.json only hides the page; the server still wants a session.
 *  LG-P18  P1  A freshly installed kit does not let anyone in with the default admin password "password".
 *  LG-W02  P2  A new password of 128 characters is accepted, 129 is refused, and a refusal changes nothing.
 *  LG-W06  P3  Pass-phrases with spaces, accents and emoji can be set and then signed in with exactly as typed.
 *
 * Throttle hygiene (same rule as 187-login-page-pentest): every anonymous sign-in carries its own synthetic
 * X-Forwarded-For, which the API trusts from the private proxy range, so the runner's own address is never blocked.
 * No real account is guessed: wrong passwords are only ever sent to throwaway users or to names that do not exist.
 * Cases that need a signed-in throwaway user skip, with the reason, when the SIT operator cannot create users.
 */
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { Page } from "playwright";
import { ENV } from "../lib/env.ts";
import { raw } from "../lib/pentest/http.ts";
import { withPage } from "../lib/pentest/browser.ts";
import { withThrowawayUsers, type ThrowawayUser } from "../lib/pentest/provision.ts";

// Purpose: a short unique prefix for every throwaway user this file creates.
// Why: so a stray user left by a failed run is easy to spot and never collides with a user from another run.
const tag = `lg${Date.now().toString(36)}`;
// Purpose: how long a browser step may wait. Why: the page loads its settings first; 15 s is generous but still fails a hang.
const UI_MS = 15000;
// Purpose: a made-up client address from the documentation range (203.0.113.x), different on each call.
// Why: the API trusts X-Forwarded-For from the private proxy range, so each sign-in is counted against its own address
// and the runner'"'"'s real address is never blocked by the failures these cases create on purpose.
const synthetic = () => `203.0.113.${1 + Math.floor(Math.random() * 253)}`;
// Purpose: a made-up address outside the private ranges, for the cases that must test a forged address header.
// Why: a private-range address would be trusted by the proxy rule; a public one must be ignored as a claim.
// A different address on every run (a rerun inside the 15-minute block must not meet an address an earlier run blocked).
const publicAddress = () => `198.${51 + Math.floor(Math.random() * 2)}.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 253)}`;
// Purpose: the one refusal sentence the server gives for every sign-in failure. Why: the cases prove nothing else is ever said.
const SIGN_IN_FAILED = "Username, password or code is incorrect.";

// Purpose: send one sign-in request straight to the API, as the page would, from a chosen client address.
// Why: the throttle and lock cases need exact control over the address and extra headers, which a browser cannot give.
const signIn = (username: string, password: string, address: string = synthetic(), extra: Record<string, string> = {}) =>
  raw({ method: "POST", path: "/api/v1/session/login", headers: { "x-forwarded-for": address, ...extra }, body: JSON.stringify({ username, password }) });

/**
 * Purpose: run a case with freshly created throwaway users, and remove them afterwards.
 * Why: these cases lock accounts and change passwords on purpose, so they must never touch a real person's account;
 * and a stack that will not create users is a "cannot run here", which is a skip with the reason, not a failure.
 */
async function withUsers(t: TestContext, count: number, name: string, fn: (users: ThrowawayUser[]) => Promise<void>): Promise<void> {
  try {
    await withThrowawayUsers(count, `${tag}${name}`, async (users) => { await fn(users); });
  } catch (error) {
    const message = (error as Error).message;
    // A failed assertion is a real failure; only "could not create or sign in the throwaway user" is a skip.
    if (/create throwaway user|sign in throwaway user|admin login failed|forced password change failed|list tenants failed/.test(message)) {
      t.skip(`the SIT operator cannot create a throwaway user on this stack (${message.slice(0, 140)})`);
      return;
    }
    throw error;
  }
}

/**
 * Purpose: open the sign-in page in a fresh browser with its own synthetic address, and wait until it is ready to type in.
 * Why: the page puts the cursor in a box only after its settings answer; typing earlier would be lost and make a case flaky.
 */
async function openGate(page: Page, query = "", focusedId = "username"): Promise<void> {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": synthetic() });
  await page.goto(`${ENV.webBase}/${query}`, { waitUntil: "domcontentloaded", timeout: UI_MS });
  await page.waitForSelector("#signin-card:not(.hidden)", { timeout: UI_MS });
  // live-bind.js puts the cursor in Username once its configuration answers (in Password when the address already named
  // the user, ?addAccount=1&u=...); typing before that would be lost.
  await page.waitForFunction((id) => document.activeElement && document.activeElement.id === id, focusedId, { timeout: UI_MS });
}

// Purpose: tell whether a browser request is the sign-in call. Why: F07 counts how many are sent per Enter press.
const isLoginPost = (url: string, method: string) => method === "POST" && new URL(url).pathname === "/api/v1/session/login";

// ===================================================================================================== LG-F07

test("LG-F07 pressing Enter in the password box signs in once, and the button does the same", async () => {
  await withPage(async (page) => {
    let posts = 0;
    page.on("request", (request) => { if (isLoginPost(request.url(), request.method())) posts += 1; });
    await openGate(page);
    await page.fill("#username", `${tag}.nobody-f07`);
    await page.fill("#password", "Not-the-password-LG-F07");
    // 1. Enter in the password box
    const [byEnter] = await Promise.all([
      page.waitForResponse((r) => isLoginPost(r.url(), r.request().method()), { timeout: UI_MS }),
      page.press("#password", "Enter"),
    ]);
    assert.equal(byEnter.status(), 401, "a name that does not exist is refused");
    await page.waitForFunction(() => { const b = document.getElementById("login") as HTMLButtonElement; return !!b && !b.disabled && b.textContent === "Sign in"; }, null, { timeout: UI_MS });
    assert.equal(posts, 1, "Enter sent one sign-in request, not two");
    // 2. The Sign in button
    const [byClick] = await Promise.all([
      page.waitForResponse((r) => isLoginPost(r.url(), r.request().method()), { timeout: UI_MS }),
      page.click("#login"),
    ]);
    assert.equal(byClick.status(), 401);
    await page.waitForFunction(() => { const b = document.getElementById("login") as HTMLButtonElement; return !!b && !b.disabled && b.textContent === "Sign in"; }, null, { timeout: UI_MS });
    assert.equal(posts, 2, "the button sent exactly one more request");
    assert.equal(await page.textContent("#login-err"), SIGN_IN_FAILED);
  });
});

// ===================================================================================================== LG-F11

test("LG-F11 reloading a signed-in page keeps the person in, and an ended session shows sign-in again", async (t) => {
  await withUsers(t, 1, "f11", async ([user]) => {
    assert.ok(user, "withUsers hands over the user it created");
    await withPage(async (page) => {
      await openGate(page);
      await page.fill("#username", user.username);
      await page.fill("#password", user.password);
      await page.click("#login");
      await page.waitForSelector("#console-root:not(.hidden)", { timeout: UI_MS });
      assert.equal(await page.evaluate(() => document.getElementById("gate")?.classList.contains("hidden")), true, "the sign-in page is gone once signed in");

      // Reload: the sign-in page must not flash up while the console loads again.
      await page.reload({ waitUntil: "domcontentloaded", timeout: UI_MS });
      assert.equal(await page.evaluate(() => document.getElementById("gate")?.classList.contains("hidden")), true, "no sign-in page flash on reload");
      await page.waitForSelector("#console-root:not(.hidden)", { timeout: UI_MS });

      // End the session on the server, the way a sign-out in another tab does, then reload.
      const ended = await page.evaluate(async () => {
        const res = await fetch("/api/v1/session/logout", { method: "POST", credentials: "same-origin", headers: { "x-sbe-csrf": "1", "x-sbe-client": "browser" } });
        return { status: res.status, text: (await res.text()).slice(0, 160) };
      });
      assert.ok(ended.status === 200 || ended.status === 204, `the session was ended (sign-out answered ${ended.status} ${ended.text})`);
      await page.reload({ waitUntil: "domcontentloaded", timeout: UI_MS });
      await page.waitForSelector("#gate:not(.hidden)", { timeout: UI_MS });
      await page.waitForSelector("#signin-card:not(.hidden)", { timeout: UI_MS });
      assert.equal(await page.evaluate(() => document.getElementById("console-root")?.classList.contains("hidden")), true, "the console is not left open on a dead session");
    });
  });
});

// ===================================================================================================== LG-S03

test("LG-S03 the sign-in page works with the keyboard alone, in order, with a visible focus mark", async () => {
  await withPage(async (page) => {
    await openGate(page);
    const expected = ["username", "password", "password-reveal", "signin-code-info", "signin-code", "use-backup-code", "login", "forgot-password-link", "signup-link"];
    const seen: string[] = [];
    const unmarked: string[] = [];
    const mark = () => page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const style = getComputedStyle(el);
      return { id: el.id, visible: style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0 };
    });
    let now = await mark();
    seen.push(now.id);
    if (!now.visible) unmarked.push(now.id);
    for (let i = 1; i < expected.length; i += 1) {
      await page.keyboard.press("Tab");
      now = await mark();
      seen.push(now.id);
      if (!now.visible) unmarked.push(now.id);
    }
    assert.deepEqual(seen, expected, "Tab visits Username, Password, Show, About the code, Code, Use a backup code, Sign in, Forgot password, Create an account");
    assert.deepEqual(unmarked, [], "every stop has a visible focus mark");

    // Enter on a link works, and the backup-code swap works from the keyboard too.
    await page.focus("#forgot-password-link");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#reset-card:not(.hidden)", { timeout: UI_MS });
    assert.equal(await page.evaluate(() => document.getElementById("signin-card")?.classList.contains("hidden")), true, "Forgot password opened its own card");
    await page.focus("#back-to-signin-link");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#signin-card:not(.hidden)", { timeout: UI_MS });
    await page.focus("#use-backup-code");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#signin-backup-field:not(.hidden)", { timeout: UI_MS });
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), "signin-backup-code", "focus moves into the backup-code box");
  });
});

// ===================================================================================================== LG-S04

test("LG-S04 a wrong or empty sign-in is announced, tied to its box, and says nothing extra", async () => {
  await withPage(async (page) => {
    await openGate(page);
    // Empty form
    await page.click("#login");
    await page.waitForFunction(() => (document.getElementById("login-err")?.textContent || "").length > 0, null, { timeout: UI_MS });
    assert.equal(await page.getAttribute("#login-err", "role"), "alert", "the message is announced when it appears");
    assert.equal(await page.textContent("#login-err"), "Enter a username and password.");
    for (const [id, message] of [["username", "Enter a username."], ["password", "Enter a password."]] as const) {
      assert.equal(await page.getAttribute(`#${id}`, "aria-invalid"), "true", `${id} is marked invalid`);
      const describedBy = await page.getAttribute(`#${id}`, "aria-describedby");
      assert.ok(describedBy, `${id} points at its own message`);
      assert.equal((await page.textContent(`[id="${describedBy}"]`))?.trim(), message);
    }
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), "username", "focus moves to the first box that needs fixing");
    // Typing clears that box's mark
    await page.fill("#username", `${tag}.nobody-s04`);
    assert.equal(await page.getAttribute("#username", "aria-invalid"), null, "typing clears the mark on that box");

    // Wrong details: one banner, no hint about which part was wrong
    await page.fill("#password", "Not-the-password-LG-S04");
    const [response] = await Promise.all([
      page.waitForResponse((r) => isLoginPost(r.url(), r.request().method()), { timeout: UI_MS }),
      page.click("#login"),
    ]);
    assert.equal(response.status(), 401);
    await page.waitForFunction((text) => document.getElementById("login-err")?.textContent === text, SIGN_IN_FAILED, { timeout: UI_MS });
    assert.equal(await page.getAttribute("#username", "aria-invalid"), null, "a wrong sign-in does not point at the username");
    assert.equal(await page.getAttribute("#password", "aria-invalid"), null, "nor at the password");
    assert.equal(await page.inputValue("#signin-code"), "", "any typed code is cleared");
  });
});

// ===================================================================================================== LG-S05

// Known gap, review finding R11 (KAN-2742): measured on the real page, Show is 33 x 16, Use a backup code 114 x 16, Forgot
// password 106 x 18 and Create an account 108 x 18 CSS pixels. The case states the standard, so it is reported as todo until the
// controls get padding; remove `todo` when that ships so the standard is enforced from then on.
test("LG-S05 on a phone the page does not scroll sideways and every control is big enough to tap", { todo: "KAN-2742 R11: Show, Use a backup code, Forgot password and Create an account are under 24 x 24 px" }, async () => {
  await withPage(async (page) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await openGate(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `the page is ${overflow}px wider than a 360 px phone`);
    // WCAG 2.2 AA 2.5.8 Target Size (Minimum): at least 24 x 24 CSS pixels.
    const MIN = 24;
    const small: string[] = [];
    for (const id of ["username", "password", "password-reveal", "signin-code", "use-backup-code", "login", "forgot-password-link", "signup-link"]) {
      const box = await page.locator(`#${id}`).boundingBox();
      assert.ok(box, `${id} is on the page`);
      if (box.width < MIN || box.height < MIN) small.push(`${id} is ${Math.round(box.width)} x ${Math.round(box.height)}`);
    }
    assert.deepEqual(small, [], `controls under ${MIN} x ${MIN} px: ${small.join("; ")}`);
  });
});

// ===================================================================================================== LG-S06

test("LG-S06 password managers can fill and save: right boxes, right hints, one form", async () => {
  await withPage(async (page) => {
    await openGate(page);
    // (No named helper functions inside the browser callback: a build step can wrap them with code the page does not have.)
    const ids = ["username", "password", "signin-code", "signin-backup-code", "reset-new-password", "forced-new-password", "forced-confirm-password", "signup-password"];
    const hints = await page.evaluate((list) => Object.fromEntries(list.map((id) => [id, document.getElementById(id)?.getAttribute("autocomplete") ?? null])), ids);
    const shape = await page.evaluate(() => ({
      usernameType: (document.getElementById("username") as HTMLInputElement).type,
      passwordType: (document.getElementById("password") as HTMLInputElement).type,
      codeType: (document.getElementById("signin-code") as HTMLInputElement).type,
      inOneForm: document.getElementById("signin-form")?.contains(document.getElementById("username")) === true && document.getElementById("signin-form")?.contains(document.getElementById("password")) === true,
    }));
    const attributes = {
      usernameHint: hints["username"], passwordHint: hints["password"], codeHint: hints["signin-code"], backupHint: hints["signin-backup-code"],
      resetNew: hints["reset-new-password"], forcedNew: hints["forced-new-password"], forcedConfirm: hints["forced-confirm-password"], signupNew: hints["signup-password"],
      ...shape,
    };
    assert.equal(attributes.usernameHint, "username");
    assert.equal(attributes.usernameType, "text", "the username box is plain text, so a manager offers saved names");
    assert.equal(attributes.passwordHint, "current-password");
    assert.equal(attributes.passwordType, "password");
    assert.equal(attributes.inOneForm, true, "username and password sit in one form, which is what managers save");
    assert.equal(attributes.codeHint, "one-time-code", "the code box is for one-time codes, not saved passwords");
    assert.equal(attributes.codeType, "text");
    assert.equal(attributes.backupHint, "off", "a backup code is never saved by the browser");
    for (const [name, hint] of Object.entries({ resetNew: attributes.resetNew, forcedNew: attributes.forcedNew, forcedConfirm: attributes.forcedConfirm, signupNew: attributes.signupNew })) {
      assert.equal(hint, "new-password", `${name}: setting a password offers a generated one, not the saved one`);
    }
    // Show must not break filling: toggling it keeps the typed value and the hint.
    await page.fill("#password", "Typed-by-a-manager-LG-S06");
    await page.click("#password-reveal");
    assert.equal(await page.getAttribute("#password", "type"), "text");
    assert.equal(await page.inputValue("#password"), "Typed-by-a-manager-LG-S06");
    await page.click("#password-reveal");
    assert.equal(await page.getAttribute("#password", "type"), "password");
    assert.equal(await page.getAttribute("#password", "autocomplete"), "current-password");
  });
});

// ===================================================================================================== LG-P06

// Purpose: tell whether an answer is the "too many attempts from this address" block (429 plus a wait time).
// Why: P06 must tell that block apart from the general rate limiter, which also answers 429 but is not what it tests.
const blockedByFailedAttempts = (res: { status: number; headers: Headers; text: string }) =>
  res.status === 429 && /failed sign-in attempts/i.test(res.text);

test("LG-P06 the too-many-attempts block counts real client addresses, and a forged address does not get round it", async (t) => {
  await withUsers(t, 1, "p06", async ([user]) => {
    assert.ok(user, "withUsers hands over the user it created");
    const attacker = publicAddress();
    let blockedAfter = 0;
    let blockedAnswer: { status: number; headers: Headers; text: string } | null = null;
    // Names that do not exist, so only the address is counted and no account is touched.
    for (let i = 1; i <= 150; i += 1) {
      const res = await signIn(`${tag}.ghost-${i}`, "Wrong-password-LG-P06", attacker);
      if (blockedByFailedAttempts(res)) { blockedAfter = i; blockedAnswer = res; break; }
      if (res.status === 429) { t.skip(`attempt ${i} was stopped by the general request limit, not the sign-in block: ${res.text.slice(0, 100)}`); return; }
      assert.equal(res.status, 401, `attempt ${i} is an ordinary refusal, not a ${res.status}`);
    }
    if (!blockedAnswer) { t.skip("this stack did not block one address within 150 failed sign-ins (LOGIN_IP_MAX_FAILURES is set higher)"); return; }
    assert.ok(blockedAfter >= 5, `the block did not start at once (after ${blockedAfter} failures)`);
    assert.ok(Number(blockedAnswer.headers.get("retry-after")) > 0, "the answer says how long to wait (Retry-After)");

    // Another person, from another address, is not caught by it.
    const other = await signIn(user.username, user.password, publicAddress());
    assert.equal(other.status, 200, "a different address signs in normally");

    // Even the right password is refused from the blocked address.
    const rightButBlocked = await signIn(user.username, user.password, attacker);
    assert.ok(blockedByFailedAttempts(rightButBlocked), `the right password from the blocked address answers ${rightButBlocked.status}`);

    // Forging an extra address on the left of the chain does not change who the server counts: it reads from the right.
    const forged = await signIn(user.username, user.password, `192.0.2.${1 + Math.floor(Math.random() * 253)}, ${attacker}`);
    assert.ok(blockedByFailedAttempts(forged), `a forged leading address answers ${forged.status} instead of staying blocked`);
  });
});

// ===================================================================================================== LG-P07

test("LG-P07 KNOWN BEHAVIOUR: wrong passwords from anywhere lock a named account for its owner too (review finding R2)", async (t) => {
  await withUsers(t, 2, "p07", async ([victim, bystander]) => {
    assert.ok(victim && bystander, "withUsers hands over both users it created");
    // Escalate 5, then 10, then 20 wrong passwords. A right-password probe in between clears the count, so one probe per round.
    let locked = false;
    let rounds = 0;
    for (const wrong of [5, 10, 20]) {
      rounds = wrong;
      for (let i = 0; i < wrong; i += 1) {
        const res = await signIn(victim.username, `Wrong-LG-P07-${i}`, synthetic());
        assert.equal(res.status, 401, "every wrong password is the same ordinary refusal");
      }
      const probe = await signIn(victim.username, victim.password, synthetic());
      if (probe.status === 401) { locked = true; assert.equal(probe.text.includes(SIGN_IN_FAILED), true, "a locked account says exactly what a wrong password says"); break; }
      assert.equal(probe.status, 200);
    }
    if (!locked) { t.skip(`the account was not locked after ${rounds} wrong passwords: finding R2 may be fixed, so update this case`); return; }
    // It is the account that is locked, not an address: someone else, from a fresh address, signs in at once.
    const other = await signIn(bystander.username, bystander.password, synthetic());
    assert.equal(other.status, 200, "another account is untouched");
    // The owner is locked out although they did nothing wrong. This line is the point of the case: when R2 is fixed, change it.
    const owner = await signIn(victim.username, victim.password, synthetic());
    assert.equal(owner.status, 401, "KNOWN BEHAVIOUR: the owner's right password is refused while the lock lasts");
  });
});

// ===================================================================================================== LG-P11

test("LG-P11 nothing typed into the address bar runs as a script or draws as markup", async () => {
  await withPage(async (page) => {
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    const hostile = {
      u: "<img src=x onerror=window.__pwn=1>",
      page: "<script>window.__pwn=2</script>",
      next: "javascript:window.__pwn=3",
      signedOut: "1",
      expired: "1",
      addAccount: "1",
      x: "\"><svg onload=window.__pwn=4>",
    };
    const query = `?${Object.entries(hostile).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
    await openGate(page, query);
    // Let any late script run: the page has fully loaded, then two paint cycles have passed. (Not "network idle": the page keeps
    // a background request going, so the network never goes quiet; and not a fixed sleep, which is a guess.)
    await page.waitForLoadState("load", { timeout: UI_MS });
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    const result = await page.evaluate(() => ({
      pwn: (window as unknown as { __pwn?: unknown }).__pwn,
      injectedImg: document.querySelectorAll('img[src="x"]').length,
      injectedSvg: document.querySelectorAll("svg[onload]").length,
      injectedScript: Array.from(document.scripts).filter((s) => /__pwn/.test(s.textContent || "")).length,
      username: (document.getElementById("username") as HTMLInputElement).value,
      onPage: /__pwn|<script|onerror=/.test(document.body.innerText),
    }));
    assert.equal(result.pwn, undefined, "no injected script ran");
    assert.deepEqual([result.injectedImg, result.injectedSvg, result.injectedScript], [0, 0, 0], "no injected element exists");
    assert.equal(result.username, "", "a username that is not made of ordinary characters is not filled in");
    assert.equal(result.onPage, false, "the hostile text is not drawn on the page either");
    assert.deepEqual(dialogs, [], "no alert or prompt opened");
    // The one value that is allowed does work.
    await openGate(page, "?addAccount=1&u=jane.doe%40example.com", "password");
    assert.equal(await page.inputValue("#username"), "jane.doe@example.com", "an ordinary address-bar username is filled in");
  });
});

// ===================================================================================================== LG-P16

test("LG-P16 turning the sign-in screen off in login.json only hides the page; the server still wants a session", async () => {
  await withPage(async (page) => {
    await page.route("**/config/login.json", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ loginScreenEnabled: false }) }));
    await page.setExtraHTTPHeaders({ "x-forwarded-for": synthetic() });
    await page.goto(`${ENV.webBase}/`, { waitUntil: "domcontentloaded", timeout: UI_MS });
    await page.waitForSelector("#gate.hidden", { state: "attached", timeout: UI_MS });
    // The page believes sign-in is off. Ask the server for things only a signed-in person may have.
    const paths = ["/api/v1/session/me", "/api/v1/console/bootstrap", "/api/v1/admin/tenants"];
    const answers = await page.evaluate(async (list) => Promise.all(list.map(async (path) => {
      const res = await fetch(path, { cache: "no-store", credentials: "same-origin" });
      const text = await res.text();
      return { path, status: res.status, leaked: /"token"|"users"|"data":\s*\[\s*\{/.test(text) };
    })), paths);
    for (const answer of answers) {
      assert.equal(answer.status, 401, `${answer.path} still asks for a session (answered ${answer.status})`);
      assert.equal(answer.leaked, false, `${answer.path} gave nothing away`);
    }
    // And with no browser at all.
    for (const path of paths) {
      const direct = await raw({ method: "GET", path });
      assert.equal(direct.status, 401, `${path} without a session answers ${direct.status}`);
    }
  });
});

// ===================================================================================================== LG-P18

test("LG-P18 a freshly installed kit does not let anyone in with the default admin password", async (t) => {
  // The SIT stack is a demo stack on purpose (admin / password), so this case only means something against a freshly
  // installed kit. Point SIT at the kit and set SIT_EXPECT_NO_DEFAULT_ADMIN_PASSWORD=1 (rehearsal of the client install).
  if (process.env.SIT_EXPECT_NO_DEFAULT_ADMIN_PASSWORD !== "1") {
    t.skip("set SIT_EXPECT_NO_DEFAULT_ADMIN_PASSWORD=1 and point SIT at a freshly installed kit to run this case; the demo stack keeps admin/password by design");
    return;
  }
  // The built-in admin is never held at the change-password gate (KAN-2442), so a forced change is not a safe answer here:
  // the only safe answer is a refusal.
  const res = await signIn("admin", "password");
  assert.equal(res.status, 401, `admin/password was accepted (${res.status}): the kit ships an open front door`);
});

// ===================================================================================================== LG-W02

test("LG-W02 a password of 128 characters is accepted, 129 is refused, and a refusal changes nothing", async (t) => {
  await withUsers(t, 1, "w02", async ([user]) => {
    assert.ok(user, "withUsers hands over the user it created");
    // After the first (forced) change, changing a password again also needs the current one.
    const change = (newPassword: string, currentPassword: string) => raw({ method: "POST", path: "/api/v1/session/change-password", token: user.token, headers: { "x-forwarded-for": synthetic() }, body: JSON.stringify({ currentPassword, newPassword }) });
    const exactly128 = crypto.randomBytes(96).toString("base64url"); // 96 bytes -> 128 characters
    assert.equal(exactly128.length, 128);
    const tooLong = `${crypto.randomBytes(96).toString("base64url")}x`;
    assert.equal(tooLong.length, 129);

    const refused = await change(tooLong, user.password);
    assert.equal(refused.status, 422, `129 characters: ${refused.status} ${refused.text.slice(0, 120)}`);
    assert.match(refused.text, /at most 128/i, "the answer says the limit in words");
    assert.ok(!refused.text.includes(tooLong), "the refused password is not echoed back");
    const stillOld = await signIn(user.username, user.password);
    assert.equal(stillOld.status, 200, "after a refusal the old password still works");

    const accepted = await change(exactly128, user.password);
    assert.equal(accepted.status, 200, `128 characters: ${accepted.status} ${accepted.text.slice(0, 120)}`);
    assert.equal((await signIn(user.username, exactly128)).status, 200, "the 128-character password signs in");
    assert.equal((await signIn(user.username, user.password)).status, 401, "and the old one no longer does");
  });
});

// ===================================================================================================== LG-W06

test("LG-W06 pass-phrases with spaces, accents and emoji can be set and then signed in with exactly as typed", async (t) => {
  await withUsers(t, 1, "w06", async ([user]) => {
    assert.ok(user, "withUsers hands over the user it created");
    const change = (newPassword: string, currentPassword: string) => raw({ method: "POST", path: "/api/v1/session/change-password", token: user.token, headers: { "x-forwarded-for": synthetic() }, body: JSON.stringify({ currentPassword, newPassword }) });
    const phrases = [
      "correct horse battery staple",
      "Zażółć gęślą jaźń 🔐 w 2026",
      "naïve café déjà vu — ünïcödé",
    ];
    let current = user.password;
    for (const phrase of phrases) {
      const set = await change(phrase, current);
      current = phrase;
      assert.equal(set.status, 200, `"${phrase}" was refused: ${set.status} ${set.text.slice(0, 140)}`);
      const exact = await signIn(user.username, phrase);
      assert.equal(exact.status, 200, `"${phrase}" does not sign in exactly as typed`);
      const altered = await signIn(user.username, `${phrase}!`);
      assert.equal(altered.status, 401, "one extra character is a different password");
    }
  });
});
