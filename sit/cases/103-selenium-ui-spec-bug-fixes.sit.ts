/**
 * Sand Bench — UI specification bug fixes, browser side (Test Engine)
 *
 * The screen half of the fixes proven on the API by 100-ui-spec-bug-fixes.sit.ts, driven through the real console in a
 * real browser (Selenium) and confirmed through the API, never from the page's own rendering alone:
 *
 *   KAN-1963  Data access: sharing finds people by searching; a short search offers nobody
 *   KAN-1970  Logging: the screen shows the saved values and Save never resets what was not touched; bad input is caught
 *   KAN-1960  Users: the built-in administrator's username is read-only, there is no Reset password for it
 *
 * Skipped (recorded, not failed) when no Selenium endpoint is reachable.
 */
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { click, exists, pageText, saveShot, sharedBrowser, typeInto, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";
import { ENV } from "../lib/env.ts";
import { acceptTemporaryPassword } from "../lib/forcedPasswordChange.ts";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 20000, ...o });

type Json = Record<string, any>;
const nonce = Date.now().toString(36);
const PASSWORD = `Sel-${nonce}-Password-1`;
const created: Array<{ id: string; etag?: string }> = [];
let tenantId = "";
let ownerToken = "";
let datasetOf: { id: string; etag: string } | null = null;

async function raw(method: string, path: string, token: string | undefined, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${ENV.apiBase}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  return { status: response.status, body: (await response.json().catch(() => ({}))) as Json };
}
async function adminToken() {
  const login = await raw("POST", "/api/v1/session/login", undefined, { username: ENV.username, password: ENV.password });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return login.body.token as string;
}

after(async () => {
  if (datasetOf && ownerToken) {
    const gone = await raw("DELETE", `/api/v1/datasets/${datasetOf.id}`, ownerToken, undefined, { "if-match": datasetOf.etag });
    if (gone.status >= 400 && gone.status !== 404) console.warn(`SIT cleanup: dataset ${datasetOf.id} was left behind (${gone.status})`);
  }
  if (!created.length) return;
  const token = await adminToken();
  const listed = ((await raw("GET", `/api/v1/admin/tenants/${tenantId}/users`, token)).body.data as Json[] | undefined) || [];
  for (const user of created) {
    const gone = await raw("DELETE", `/api/v1/admin/tenants/${tenantId}/users/${user.id}`, token, undefined, { "if-match": String(listed.find((u) => u.id === user.id)?.etag ?? "") });
    if (gone.status >= 400 && gone.status !== 404) console.warn(`SIT cleanup: user ${user.id} was left behind (${gone.status})`);
  }
});

/** Opens a console page as a given user: the token the console reads from storage is replaced, then the page loads. */
async function openAs(token: string, path: string) {
  const sess = await browser.signedIn();
  await browser.open("/");
  await sess.exec(
    "for (const s of [sessionStorage, localStorage]) { s.setItem('sbe_token', arguments[0]); s.setItem('sbe.token', arguments[0]); s.removeItem('sbe_session'); } window.__sbeToken = arguments[0];",
    [token],
  );
  await browser.open(path);
  return sess;
}

nodeTest("KAN-1963: in Manage access a member finds a colleague by searching, and a one-letter search offers nobody", async (t: TestContext) => {
  if (!(await browser.available("ui-spec-data-access"))) { t.skip(browser.reason); return; }
  const admin = await adminToken();
  const tenants = await raw("GET", "/api/v1/admin/tenants", admin);
  tenantId = ((tenants.body.data as Json[]).find((x) => x.slug === ENV.tenantSlug) ?? tenants.body.data[0]).id;
  const names: Record<string, string> = {};
  for (const suffix of ["owner", "colleague"]) {
    const username = `sel${nonce}.${suffix}`;
    const made = await raw("POST", `/api/v1/admin/tenants/${tenantId}/users`, admin, {
      username, displayName: `Quokka ${nonce} ${suffix}`, email: `${username}@example.invalid`, password: PASSWORD,
      securityQuestion: "What is the marker?", securityAnswer: nonce,
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    created.push({ id: made.body.id });
    assert.ok(made.body.displayName, `setup: the created ${suffix} user must have a displayName`);
    names[suffix] = made.body.displayName;
  }
  const owner = await raw("POST", "/api/v1/session/login", undefined, { username: `sel${nonce}.owner`, password: PASSWORD });
  assert.equal(owner.status, 200, JSON.stringify(owner.body));
  // KAN-2442: finish the forced change of the admin-issued password, or every call below answers 403 password_change_required.
  ownerToken = (await acceptTemporaryPassword({ token: owner.body.token as string, temporaryPassword: PASSWORD })).token;
  const datasetName = `Sel share ${nonce}`;
  const dataset = await raw("POST", "/api/v1/datasets", ownerToken, { name: datasetName });
  assert.equal(dataset.status, 200, JSON.stringify(dataset.body));
  datasetOf = { id: dataset.body.id, etag: dataset.body.etag };

  const sess = await openAs(ownerToken, "/data-access.html");
  try {
    await waitFor(async () => (await pageText(sess)).includes(datasetName), { message: "the member's own dataset to be listed" });
    await click(sess, `[aria-label="Manage access to ${datasetName}"]`);
    await waitFor(() => exists(sess, "#da-share-search"), { message: "the Find a person box" });
    const options = () => sess.exec("return Array.from(document.querySelectorAll('#da-share-user option')).map(function (o) { return o.textContent; });") as Promise<string[]>;

    await typeInto(sess, "#da-share-search", "q");
    await new Promise((r) => setTimeout(r, 1200));
    assert.ok(!(await options()).some((o) => o.includes("Quokka")), "one letter offers nobody");

    await typeInto(sess, "#da-share-search", `Quokka ${nonce} colleague`);
    await waitFor(async () => (await options()).some((o) => o.includes(names.colleague ?? "")), { message: "the colleague to be offered after a real search" });
    assert.ok(!(await options()).some((o) => o.includes(names.owner ?? "")), "the member is not offered themselves");

    // The browser did not pull the whole directory: the API's answer for an empty search is a refusal for a member.
    assert.equal((await raw("GET", "/api/v1/access/users", ownerToken)).status, 422);
  } catch (error) {
    await saveShot(sess, "ui-spec-data-access-fail");
    throw error;
  }
});

nodeTest("KAN-1970 / KAN-2046: the Logging screen shows the running forwarder and retention read-only and offers no Save", async (t: TestContext) => {
  if (!(await browser.available("ui-spec-logging"))) { t.skip(browser.reason); return; }
  const admin = await adminToken();
  const before = await raw("GET", "/api/v1/settings/logging", admin);
  assert.equal(before.status, 200, JSON.stringify(before.body));
  const running = ((before.body as Json).data ?? before.body) as Json;
  const sess = await openAs(admin, "/logging.html");
  try {
    await waitFor(async () => (await sess.exec("var e=document.querySelector('[data-field=retainDays]');return e&&e.value;")) === String(running.retainDays), { message: `the running retention (${running.retainDays}) to fill the field` });
    assert.equal(await sess.exec("return document.querySelector('[data-field=forward]').value;"), String(running.forward), "the running forwarder fills the select");
    assert.equal(await sess.exec("return document.querySelector('[data-field=retainDays]').readOnly;"), true, "retention cannot be edited");
    assert.equal(await sess.exec("return document.querySelector('[data-field=forward]').disabled;"), true, "the forwarder cannot be edited");
    assert.equal(await sess.exec("return !!document.getElementById('screen-action');"), false, "there is no Save");
  } catch (error) {
    await saveShot(sess, "ui-spec-logging-fail");
    throw error;
  }
});

nodeTest("KAN-1960: the Users screen keeps the built-in administrator's username read-only and offers no password reset for it", async (t: TestContext) => {
  if (!(await browser.available("ui-spec-users"))) { t.skip(browser.reason); return; }
  const admin = await adminToken();
  const sess = await openAs(admin, "/configuration-users.html");
  try {
    await waitFor(() => exists(sess, "tr .ta-pill[title*='built-in admin']"), { message: "the Built-in badge on the administrator's row" });
    const row = await sess.exec(
      "var pill=document.querySelector(\"tr .ta-pill[title*='built-in admin']\");var tr=pill.closest('tr');return {buttons:Array.from(tr.querySelectorAll('button')).map(function(b){return b.getAttribute('aria-label')||b.textContent;})};",
    ) as { buttons: string[] };
    assert.ok(row.buttons.some((b) => /^Edit /.test(b)), "Edit is offered");
    assert.ok(!row.buttons.some((b) => /Reset password/.test(b)), "no Reset password for the built-in administrator");
    assert.ok(!row.buttons.some((b) => /^(Delete|Suspend) /.test(b)), "no Delete or Suspend");

    await sess.exec("var pill=document.querySelector(\"tr .ta-pill[title*='built-in admin']\");var b=Array.from(pill.closest('tr').querySelectorAll('button')).find(function(x){return /^Edit /.test(x.getAttribute('aria-label')||'');});b.click();");
    await waitFor(async () => Boolean(await sess.exec("return document.getElementById('ta-user-dialog').open;")), { message: "the edit dialog to open" });
    assert.equal(await sess.exec("return document.getElementById('ta-user-form').elements.username.readOnly;"), true, "the username is read-only");
    assert.equal(await sess.exec("return document.getElementById('ta-user-form').elements.status.disabled;"), true, "the status is locked");
    assert.equal(await sess.exec("return document.getElementById('ta-user-form').elements.username.value;"), ENV.username);
  } catch (error) {
    await saveShot(sess, "ui-spec-users-fail");
    throw error;
  }
});
