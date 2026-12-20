/**
 * KAN-2406 (parent KAN-2397): Application Configuration is 6 screens, four of them tabbed
 * (Defaults & limits, Lists & naming, Events, Security & access), and the whole group is
 * administrators-only. Two cases against the deployed stack, no case-specific data:
 *
 *  1. HTTP: each of the four host pages and every old address that now redirects to a tab is
 *     served, carries the administrators-only guard and (old addresses) the redirect to its tab;
 *     and a genuinely non-admin user is refused on the config APIs behind the tabs while an
 *     administrator is not.
 *  2. Browser (Selenium profile): the Events screen opens on its first tab, each tab loads its
 *     screen, the hash follows the tab, and an old address (/configuration-eventing.html) lands on
 *     the Events screen's Eventing tab instead of the retired standalone page.
 *
 * The Test Engine catalogue scans for calls of test with a literal name, so every case name
 * here is a literal.
 */
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { acceptTemporaryPassword } from "../lib/forcedPasswordChange.ts";
import { sharedBrowser, waitFor, waitVisible, click, count, attribute } from "../lib/selenium/flow.mjs";
import { screenFetch } from "../lib/screens.ts";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

const HOSTS = ["/app-config-defaults.html", "/app-config-lists.html", "/app-config-events.html", "/app-config-security.html"];
const OLD_ADDRESSES = [
  "/configuration-environment-defaults.html", "/configuration-data-retention.html", "/configuration-import-schema-limits.html", "/configuration.html",
  "/configuration-app-configs.html", "/configuration-list-boxes.html", "/naming.html",
  "/configuration-eventing.html", "/application-events.html", "/event-framework.html",
  "/configuration-api-access.html", "/security.html", "/authenticator.html",
];
const GUARD = /data-require-admin="any"/;

async function page(path: string) {
  const response = await screenFetch(`${ENV.webBase}${path}`, { redirect: "follow", signal: AbortSignal.timeout(15000) });
  return { status: response.status, html: await response.text() };
}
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

test("application configuration tabs: host pages and old addresses are served admin-guarded, and a non-admin is refused on the config APIs", async () => {
  for (const path of HOSTS) {
    const { status, html } = await page(path);
    assert.equal(status, 200, `${path} must be served`);
    assert.match(html, GUARD, `${path} must be administrators-only`);
    assert.match(html, /role="tablist"/, `${path} must be a tabbed page`);
  }
  for (const path of OLD_ADDRESSES) {
    const { status, html } = await page(path);
    assert.equal(status, 200, `${path} must still be served (it is the tab's content)`);
    assert.match(html, GUARD, `${path} must be administrators-only`);
    assert.match(html, /\/js\/app-config-tabs\.js/, `${path} must redirect to its tab when opened directly`);
  }

  const tag = `sit${Date.now().toString(36)}`;
  const login = await apiJson("/api/v1/session/login", { method: "POST", body: { username: ENV.username, password: ENV.password } });
  const adminToken = login.body?.token as string;
  assert.ok(adminToken, "admin sign-in");
  const tenants = await apiJson("/api/v1/admin/tenants", { token: adminToken });
  const tenantId = tenants.body?.data?.[0]?.id;
  const username = `${tag}.cfgtab`;
  const password = `CfgTab-${tag}-Pw1`;
  const created = await apiJson(`/api/v1/admin/tenants/${tenantId}/users`, {
    method: "POST", token: adminToken,
    body: { username, displayName: `KAN-2406 non-admin ${tag}`, email: `${tag}.cfgtab@example.invalid`, password, securityQuestion: "What is the KAN-2406 marker?", securityAnswer: tag },
  });
  assert.equal(created.status, 201, `create non-admin user: ${JSON.stringify(created.body)}`);
  const signedIn = await apiJson("/api/v1/session/login", { method: "POST", body: { username, password } });
  assert.ok(signedIn.body?.token, "non-admin sign-in");
  // KAN-2442: finish the forced change of the admin-issued password, or every refusal below would be 403 password_change_required.
  const token = (await acceptTemporaryPassword({ token: signedIn.body.token as string, temporaryPassword: password })).token;

  const refused: Array<[string, string, unknown]> = [
    ["GET", "/api/v1/settings", undefined],
    ["PATCH", "/api/v1/settings/data-retention", { value: { days: 1 } }],
    ["PATCH", "/api/v1/settings/eventing", { enabled: false }],
    ["PATCH", "/api/v1/events/framework", { enabled: false }],
    ["PATCH", "/api/v1/events/headers", { value: {} }],
    ["POST", "/api/v1/list-boxes/sourceFormat/items", { value: "X", label: "X" }],
    ["PUT", "/api/v1/settings/import-schema", { maxFileSizeBytes: 2048 }],
  ];
  for (const [method, path, body] of refused) {
    const response = await request(method, `${ENV.apiBase}${path}`, token, body);
    assert.equal(response.status, 403, `${method} ${path} as a non-admin must be 403, got ${response.status}`);
  }
  const allowed = await request("GET", `${ENV.apiBase}/api/v1/settings`, adminToken);
  assert.equal(allowed.status, 200, "an administrator still reads /api/v1/settings");
});

test("application configuration tabs: the Events screen opens on Eventing, each tab loads its screen, and an old address lands on its tab", async (t: TestContext) => {
  if (!(await browser.available("app-config-tabs"))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  await browser.open("/app-config-events.html");
  await waitVisible(sess, ".bento-tabs");
  assert.equal(await count(sess, ".bento-tab"), 4, "Eventing, Event catalog, Application events, Event framework");
  assert.equal(await attribute(sess, "#tab-eventing", "aria-selected"), "true", "the first tab is selected by default");

  for (const id of ["event-catalog", "application-events", "event-framework", "eventing"]) {
    await click(sess, `#tab-${id}`);
    await waitFor(async () => (await attribute(sess, `#panel-${id} iframe`, "src")) !== null, { message: `${id} to start loading its screen` });
    assert.equal(await attribute(sess, `#tab-${id}`, "aria-selected"), "true");
    assert.ok(String(await sess.url()).endsWith(`#${id}`), `the address keeps the tab: ${await sess.url()}`);
  }

  await browser.open("/configuration-eventing.html");
  await waitFor(async () => String(await sess.url()).includes("#eventing"), { message: "the old Eventing address to redirect to its tab" });
  await waitVisible(sess, ".bento-tabs");
  assert.equal(await attribute(sess, "#tab-eventing", "aria-selected"), "true");
});
