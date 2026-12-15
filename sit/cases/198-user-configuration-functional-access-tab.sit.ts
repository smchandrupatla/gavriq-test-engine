/**
 * KAN-2466 (parent KAN-2396; supersedes KAN-2438's User roles tab): User configuration is one tabbed page --
 * Users, Roles and Functional access -- and Functional access is no longer a tab of User roles. Two cases
 * against the deployed stack, no case-specific data:
 *
 *  1. HTTP: user-configuration.html is a tabbed host (Users, Roles, Functional access) guarded for people
 *     who can view users, and serves the shared tab script; user-roles.html is the Roles screen only and
 *     carries the redirect for its previous #functional-access address; the menu definition served to the
 *     browser lists User configuration and Active connections only (no Users, User roles or Functional
 *     access item); the console serves the Functional access screen the tab embeds; and a genuinely
 *     non-admin user is refused (403) on the roles APIs behind the Roles tab while an administrator is not.
 *  2. Browser (Selenium profile): User configuration opens on Users, the Roles tab and the Functional access
 *     tab load their screens and put their ids on the address, and both old addresses (/?page=functionalAccess
 *     and user-roles.html#functional-access) land on the Functional access tab.
 *
 * The Test Engine catalogue scans for calls of test with a literal name, so every case name here is a literal.
 */
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { sharedBrowser, waitFor, waitVisible, click, count, attribute } from "../lib/selenium/flow.mjs";
import { screenFetch } from "../lib/screens.ts";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

function request(method: string, url: string, token: string | undefined, body?: unknown) {
  return fetch(url, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
}
type ApiBody = { token?: string; data?: Array<{ id?: string }> };
async function apiJson(path: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const response = await request(opts.method || "GET", `${ENV.apiBase}${path}`, opts.token, opts.body);
  return { status: response.status, body: (await response.json().catch(() => ({}))) as ApiBody };
}

test("user configuration tabs: the page is a guarded tabbed host, the menu has no Users, User roles or Functional access item, and a non-admin is refused on the roles APIs behind the Roles tab", async () => {
  const response = await screenFetch(`${ENV.webBase}/user-configuration.html`, { redirect: "follow", signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /data-require-admin="viewUsers"/, "User configuration is guarded for people who can view users");
  assert.match(html, /role="tablist"/);
  for (const id of ["users", "roles", "functional-access"]) assert.match(html, new RegExp(`data-tab="${id}"`), `the ${id} tab`);
  assert.match(html, /\/js\/app-config-tabs\.js/);
  const roles = await (await screenFetch(`${ENV.webBase}/user-roles.html`, { redirect: "follow", signal: AbortSignal.timeout(15000) })).text();
  assert.doesNotMatch(roles, /role="tablist"|panel-functional-access/, "User roles is the Roles screen only");
  assert.match(roles, /user-configuration\.html#functional-access/, "and redirects its previous #functional-access address");
  const nav = await (await fetch(`${ENV.webBase}/js/sbe-nav.js`, { signal: AbortSignal.timeout(15000) })).text();
  assert.doesNotMatch(nav, /"page": "functionalAccess"/, "the menu lists no Functional access item");
  assert.doesNotMatch(nav, /"label": "User roles"/, "the menu lists no User roles item");
  assert.match(nav, /"page": "configurationUserConfiguration"/, "User configuration stays in the menu");
  const embedded = await screenFetch(`${ENV.webBase}/?page=functionalAccess&embed=1`, { signal: AbortSignal.timeout(15000) });
  assert.equal(embedded.status, 200, "the console serves the screen the Functional access tab embeds");

  const tag = `sit${Date.now().toString(36)}`;
  const login = await apiJson("/api/v1/session/login", { method: "POST", body: { username: ENV.username, password: ENV.password } });
  const adminToken = login.body?.token as string;
  assert.ok(adminToken, "admin sign-in");
  const tenants = await apiJson("/api/v1/admin/tenants", { token: adminToken });
  const tenantId = tenants.body?.data?.[0]?.id;
  const username = `${tag}.uctabs`;
  const password = `UcTabs-${tag}-Pw1`;
  const created = await apiJson(`/api/v1/admin/tenants/${tenantId}/users`, {
    method: "POST", token: adminToken,
    body: { username, displayName: `KAN-2466 non-admin ${tag}`, email: `${tag}.uctabs@example.invalid`, password, securityQuestion: "What is the KAN-2466 marker?", securityAnswer: tag },
  });
  assert.equal(created.status, 201, `create non-admin user: ${JSON.stringify(created.body)}`);
  const signedIn = await apiJson("/api/v1/session/login", { method: "POST", body: { username, password } });
  const token = signedIn.body?.token as string;
  assert.ok(token, "non-admin sign-in");

  const base = `/api/v1/admin/tenants/${tenantId}`;
  const refused: Array<[string, string, unknown]> = [
    ["GET", `${base}/roles`, undefined],
    ["GET", `${base}/permissions`, undefined],
    ["POST", `${base}/roles`, { name: `${tag} role`, permissions: ["catalogue:read"] }],
    ["PATCH", `${base}/roles/does-not-exist`, { description: "x" }],
    ["DELETE", `${base}/roles/does-not-exist`, undefined],
  ];
  for (const [method, path, body] of refused) {
    const refusal = await request(method, `${ENV.apiBase}${path}`, token, body);
    assert.equal(refusal.status, 403, `${method} ${path} as a non-admin must be 403, got ${refusal.status}`);
  }
  const allowed = await request("GET", `${ENV.apiBase}${base}/roles`, adminToken);
  assert.equal(allowed.status, 200, "an administrator still reads the roles");
});

test("user configuration tabs: opens on Users, Roles and Functional access load in their tabs, both old Functional access addresses land on the tab, User roles has no tab strip", async (t: TestContext) => {
  if (!(await browser.available("user-configuration-tabs"))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  await browser.open("/user-configuration.html");
  await waitVisible(sess, ".bento-tabs");
  assert.equal(await count(sess, ".bento-tab"), 3, "Users, Roles and Functional access");
  assert.equal(await attribute(sess, "#tab-users", "aria-selected"), "true", "Users is the first tab");

  await click(sess, "#tab-roles");
  await waitFor(async () => (await attribute(sess, "#panel-roles iframe", "src")) !== null, { message: "Roles to start loading its screen" });
  assert.equal(await attribute(sess, "#tab-roles", "aria-selected"), "true");
  assert.ok(String(await sess.url()).endsWith("#roles"), `the address keeps the tab: ${await sess.url()}`);

  await click(sess, "#tab-functional-access");
  await waitFor(async () => (await attribute(sess, "#panel-functional-access iframe", "src")) !== null, { message: "Functional access to start loading its screen" });
  assert.equal(await attribute(sess, "#tab-functional-access", "aria-selected"), "true");
  assert.ok(String(await sess.url()).endsWith("#functional-access"), `the address keeps the tab: ${await sess.url()}`);

  await click(sess, "#tab-users");
  assert.equal(await attribute(sess, "#tab-users", "aria-selected"), "true");
  assert.ok(String(await sess.url()).endsWith("#users"));

  await browser.open("/?page=functionalAccess");
  await waitFor(async () => String(await sess.url()).includes("/user-configuration.html#functional-access"), { message: "the old Functional access address to redirect to its tab" });
  await waitVisible(sess, ".bento-tabs");
  assert.equal(await attribute(sess, "#tab-functional-access", "aria-selected"), "true");

  await browser.open("/user-roles.html");
  await waitVisible(sess, "#tar-card");
  assert.equal(await count(sess, ".bento-tab"), 0, "User roles has no tab strip");
  await browser.open("/user-roles.html#functional-access");
  await waitFor(async () => String(await sess.url()).includes("/user-configuration.html#functional-access"), { message: "the previous Functional access address (KAN-2438) to redirect to the new tab" });
});
