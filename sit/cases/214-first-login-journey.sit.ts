/**
 * KAN-2470 (first sign-in journey; spec docs/ui/specs/first-login-journey.md, mockup docs/ui/mockups/first-login/index.html,
 * approved 2026-12-06). Live against the deployed stack:
 *
 *  1. HTTP, no sign-in: the sign-in page carries the three guidance sentences (G1 always, G2 and G3 hidden), the forced card
 *     is one form with its four rules listed and a Sign out link, and js/first-login.js is served before live-bind.js.
 *  2. HTTP: GET /api/v1/ux/first-run needs a session and answers the tenant's real counts (a step is Done exactly when its
 *     count is above zero), not fixed zeros.
 *  3. Browser, sign-in: a refused sign-in shows the banner's one line plus "Still stuck?" and "A code works once."; the
 *     hint under the code box is there before anything is typed.
 *  4. Browser, forced card (disposable administrator-created users): the rules show before typing; a password with the
 *     username is refused with one alert, the rule marked and the boxes emptied; Sign out returns to sign-in with the
 *     signed-out line; Enter in the confirm box saves and opens the console.
 *  5. Browser, Overview: the Get started panel shows exactly when the tenant has a step still To do, with matching tags.
 *
 * The Test Engine catalogue scans for calls of test with a literal name, so every case name here is a literal.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { ENV } from "../lib/env.ts";
import { fetchSource, withPage, openConsole } from "../lib/pentest/browser.ts";

const G1 = "First time, or no authenticator app yet? Leave this empty. You will be asked to set one up.";
const G2 = "Still stuck? After five wrong attempts an account waits 15 minutes. Lost your phone or backup codes? Ask an administrator to reset your authenticator.";
const G3 = "A code works once. If you just set up the app, wait for the next code.";
const RULES = ["At least 12 characters", "Not a common or repeated password", "Does not contain your username or date of birth", "Not one of your last 10 passwords"];

const web = (path: string) => `${ENV.webBase}${path}`;

type Body = {
  token?: string; id?: string; mustChangePassword?: boolean;
  data?: Array<{ id: string; etag?: string }>;
  steps?: Array<{ id: string; done: boolean; count: number }>;
};

async function call(method: string, path: string, token?: string, body?: unknown, extra: Record<string, string> = {}) {
  const res = await fetch(web(path), {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Body };
}

async function adminToken(): Promise<string> {
  const login = await call("POST", "/api/v1/session/login", undefined, { username: ENV.username, password: ENV.password });
  assert.equal(login.status, 200, "setup: the SIT operator signs in");
  return login.json.token as string;
}

function tagName(): string {
  return `fl${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/** Runs `fn` with a throwaway administrator-created user (temporary password, so the forced card shows); always deletes it. */
async function withForcedUser(fn: (user: { username: string; password: string }) => Promise<void>): Promise<void> {
  const username = tagName();
  const password = `Temp-${username}-Pw1`;
  const token = await adminToken();
  const tenants = await call("GET", "/api/v1/admin/tenants", token);
  assert.equal(tenants.status, 200, "setup: tenants list");
  const tenantId = (tenants.json.data ?? [])[0]?.id ?? "";
  const created = await call("POST", `/api/v1/admin/tenants/${tenantId}/users`, token, {
    username, displayName: `First login ${username}`, email: `${username}@example.invalid`, password,
    securityQuestion: "First sign-in journey marker?", securityAnswer: username,
  });
  assert.equal(created.status, 201, `setup: disposable user created (${JSON.stringify(created.json)})`);
  const userId = created.json.id as string;
  try {
    await fn({ username, password });
  } finally {
    const fresh = await adminToken().catch(() => "");
    if (fresh) {
      const users = await call("GET", `/api/v1/admin/tenants/${tenantId}/users`, fresh);
      const row = (users.json.data ?? []).find((u) => u.id === userId);
      if (row) await call("DELETE", `/api/v1/admin/tenants/${tenantId}/users/${userId}`, fresh, undefined, { "if-match": row.etag ?? "" }).catch(() => {});
    }
  }
}

async function signInForForcedCard(page: Page, user: { username: string; password: string }) {
  await page.goto(web("/"), { waitUntil: "networkidle", timeout: 30000 });
  await page.locator("#username").fill(user.username);
  await page.locator("#password").fill(user.password);
  await page.locator("#login").click();
  await page.waitForSelector("#forced-password-card:not(.hidden)", { timeout: 20000 });
}

test("the sign-in page carries the guidance sentences and the forced card is one form with its four rules", async () => {
  const res = await fetchSource("/");
  assert.equal(res.status, 200);
  const html = res.text;
  assert.ok(html.includes(G1), "G1 is in the page");
  assert.match(html, /id="login-help"[^>]*class="[^"]*\bhidden\b[^>]*>[^<]*Still stuck\?/s, "G2 is in the page, hidden until a refusal");
  assert.ok(html.includes(G2), "G2 wording");
  assert.ok(html.includes(G3), "G3 wording");
  assert.match(html, /<form id="forced-password-form"/);
  assert.match(html, /<h2 id="forced-password-title" aria-level="1">Choose a new password<\/h2>/);
  for (const rule of RULES) assert.ok(html.includes(rule), `rule: ${rule}`);
  assert.match(html, /id="forced-signout"[^>]*>Sign out</);
  assert.ok(html.indexOf("/js/first-login.js") > 0 && html.indexOf("/js/first-login.js") < html.indexOf("/js/live-bind.js"), "first-login.js loads before live-bind.js");
  const js = await fetchSource("/js/first-login.js");
  assert.equal(js.status, 200);
  assert.ok(js.text.includes("Upload a scheme"), "the module is served");
});

test("GET /api/v1/ux/first-run needs a session and answers the tenant's real counts", async () => {
  const anonymous = await call("GET", "/api/v1/ux/first-run");
  assert.equal(anonymous.status, 401, "no session, no answer");
  const signedIn = await call("GET", "/api/v1/ux/first-run", await adminToken());
  assert.equal(signedIn.status, 200);
  const steps = signedIn.json.steps ?? [];
  assert.deepEqual(steps.map((s) => s.id), ["upload", "define", "generate", "run"]);
  for (const step of steps) {
    assert.equal(typeof step.count, "number", `${step.id} has a real count`);
    assert.equal(step.done, step.count > 0, `${step.id}: Done exactly when its count is above zero`);
  }
});

test("a refused sign-in shows the one-line banner plus the still-stuck line and the one-time-code hint", async () => {
  await withPage(async (page) => {
    await page.goto(web("/"), { waitUntil: "networkidle", timeout: 30000 });
    assert.equal(await page.locator("#signin-code-hint").isVisible(), false, "G1 stays collapsed until asked for");
    await page.locator("#signin-code-info").click();
    assert.equal(await page.locator("#signin-code-hint").isVisible(), true, "G1 shows after the information button is pressed");
    assert.equal((await page.locator("#signin-code-hint").textContent())?.trim(), G1);
    assert.equal(await page.locator("#login-help").isVisible(), false, "G2 stays out of the first view");
    assert.equal(await page.locator("#signin-code-replay-hint").isVisible(), false, "G3 stays out of the first view");
    await page.locator("#username").fill(`nobody.${tagName()}`);
    await page.locator("#password").fill("Not-A-Real-Password-1");
    await page.locator("#login").click();
    await page.waitForSelector("#login-help:not(.hidden)", { timeout: 15000 });
    assert.equal((await page.locator("#login-err").textContent())?.trim(), "Username, password or code is incorrect.", "the banner keeps its one line");
    assert.equal((await page.locator("#login-help").textContent())?.trim(), G2);
    assert.equal((await page.locator("#signin-code-replay-hint").textContent())?.trim(), G3);
    assert.equal(await page.locator("#signin-code-replay-hint").isVisible(), true);
  });
});

test("the forced password card shows its rules before typing and refuses a password with the username in one alert", async () => {
  await withForcedUser(async (user) => {
    await withPage(async (page) => {
      await signInForForcedCard(page, user);
      assert.equal(await page.locator("#forced-password-title").isVisible(), true);
      const rules = await page.locator("#forced-password-rules li").allTextContents();
      assert.deepEqual(rules.map((text) => text.trim()), RULES, "the four rules are visible before the first keystroke");
      assert.equal(await page.locator("#forced-signout").isVisible(), true);

      const bad = `${user.username}-Strong#9`;
      await page.locator("#forced-new-password").fill(bad);
      await page.locator("#forced-confirm-password").fill(bad);
      assert.match((await page.locator("#forced-rule-length").getAttribute("class")) || "", /\bmet\b/, "the length rule ticks");
      await page.locator("#forced-password-submit").click();
      await page.waitForFunction(() => (document.getElementById("forced-password-err")?.textContent || "").length > 0, undefined, { timeout: 15000 });
      assert.match((await page.locator("#forced-password-err").textContent()) || "", /username/i, "the banner names the rule");
      assert.equal(await page.locator("#forced-password-err").getAttribute("role"), "alert");
      assert.equal(await page.locator("#forced-new-password").getAttribute("aria-invalid"), "true");
      assert.match((await page.locator("#forced-rule-identity").getAttribute("class")) || "", /\bfailed\b/, "the rule the server named is marked");
      assert.equal(await page.locator("#forced-new-password").inputValue(), "", "the password boxes are emptied");
      assert.equal(await page.locator("#forced-confirm-password").inputValue(), "");
      assert.equal(await page.locator("#console-root .opsc-sidebar").isVisible().catch(() => false), false, "the console stays closed");
    });
  });
});

test("Sign out on the forced card ends the session and the sign-in page says so", async () => {
  await withForcedUser(async (user) => {
    await withPage(async (page) => {
      await signInForForcedCard(page, user);
      await page.locator("#forced-signout").click();
      await page.waitForSelector("#signed-out-note:not(.hidden)", { timeout: 20000 });
      assert.equal((await page.locator("#signed-out-note").textContent())?.trim(), "You have been signed out.");
      assert.equal(await page.locator("#signin-card").isVisible(), true);
      // the restricted session is gone: the same password still shows the forced card (the change was never made)
      const again = await call("POST", "/api/v1/session/login", undefined, { username: user.username, password: user.password });
      assert.equal(again.status, 200);
      assert.equal(again.json.mustChangePassword, true, "the change is still pending: signing out did not skip it");
    });
  });
});

test("Enter in the confirm box saves the new password and opens the console", async () => {
  await withForcedUser(async (user) => {
    await withPage(async (page) => {
      await signInForForcedCard(page, user);
      const chosen = `Chosen-${tagName()}-Pw#7`;
      await page.locator("#forced-new-password").fill(chosen);
      await page.locator("#forced-confirm-password").fill(chosen);
      await page.locator("#forced-confirm-password").press("Enter");
      await page.waitForSelector("#forced-password-card.hidden", { state: "attached", timeout: 20000 });
      await page.waitForSelector("#console-root .opsc-sidebar", { timeout: 20000 });
      const signedIn = await call("POST", "/api/v1/session/login", undefined, { username: user.username, password: chosen });
      assert.equal(signedIn.status, 200, "the new password works");
      assert.notEqual(signedIn.json.mustChangePassword, true);
    });
  });
});

test("the Overview shows the Get started panel exactly when a step is still To do, tagged from the real counts", async () => {
  const answer = await call("GET", "/api/v1/ux/first-run", await adminToken());
  const steps = answer.json.steps ?? [];
  const todo = steps.filter((s) => !s.done).length;
  await withPage(async (page) => {
    await openConsole(page);
    await page.waitForSelector(".opsc-hero-title", { timeout: 20000 });
    await page.waitForFunction(() => !/Loading/.test(document.querySelector(".opsc-stats")?.textContent || ""), undefined, { timeout: 15000 });
    const panel = page.locator("[data-sbe-get-started]");
    if (todo === 0) {
      await page.waitForTimeout(1500);
      assert.equal(await panel.count(), 0, "all four done: the panel is not drawn");
    } else {
      await panel.waitFor({ state: "visible", timeout: 15000 });
      assert.equal(await panel.locator("h2").textContent(), "Get started");
      assert.equal(await panel.locator("li").count(), 4);
      assert.equal(await panel.locator(".sbe-getstarted-tag.done").count(), 4 - todo, "Done tags match the counts");
      assert.equal(await panel.locator("button.sbe-getstarted-go").count(), 4, "each step opens its screen");
    }
  });
});
