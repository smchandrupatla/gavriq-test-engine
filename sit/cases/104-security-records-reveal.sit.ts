/**
 * Sand Bench — Security records, reveal and secrets (Test Engine)
 *
 * KAN-1975: the Security screen's protected records and secrets were unaudited and the revealed plaintext was written
 * into the status line. Proven on the live stack, as real users, through the API and (when a Selenium endpoint is
 * reachable) the real Security screen:
 *
 *   - only a user with security:manage can protect, reveal, store or read a secret; everyone else is 403, nobody 401
 *   - a protected record is stored encrypted, listed, and reveals exactly what was protected; an unknown id is 404
 *   - a stored secret is never echoed back (only its length), and reading one needs the same permission
 *   - the screen shows a revealed value in its own box, not the status line, and clears the box after 20 seconds
 *
 * The audit rows and `biz.security.*` events each action raises live in the database and on the event bus; they are
 * proven by tests/security-audit-persistence.test.ts (commit-gate tier). This case does not change the platform-wide
 * encryption switches, and it never rotates the key.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { sharedBrowser, waitFor as baseWaitFor, saveShot } from "../lib/selenium/flow.mjs";
import { ENV } from "../lib/env.ts";
import { acceptTemporaryPassword } from "../lib/forcedPasswordChange.ts";

type Json = Record<string, any>;
const nonce = Date.now().toString(36);
const PASSWORD = `Sec-${nonce}-Password-1`;
const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 20000, ...o });

async function call(method: string, path: string, token: string | undefined, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${ENV.apiBase}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  return { status: response.status, body: (await response.json().catch(() => ({}))) as Json };
}

let adminToken = "";
let memberToken = "";
let tenantId = "";
let memberId = "";
const SECRET_PLAINTEXT = `card-${nonce}-4111-1111`;
let recordId = "";

before(async () => {
  const login = await call("POST", "/api/v1/session/login", undefined, { username: ENV.username, password: ENV.password });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  adminToken = login.body.token;
  const tenants = await call("GET", "/api/v1/admin/tenants", adminToken);
  tenantId = ((tenants.body.data as Json[]).find((t) => t.slug === ENV.tenantSlug) ?? tenants.body.data[0]).id;
  const made = await call("POST", `/api/v1/admin/tenants/${tenantId}/users`, adminToken, {
    username: `sec${nonce}.member`, displayName: `Security member ${nonce}`, email: `sec${nonce}.member@example.invalid`, password: PASSWORD,
    securityQuestion: "What is the marker?", securityAnswer: nonce,
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  memberId = made.body.id;
  const member = await call("POST", "/api/v1/session/login", undefined, { username: `sec${nonce}.member`, password: PASSWORD });
  assert.equal(member.status, 200, JSON.stringify(member.body));
  // KAN-2442: finish the forced change of the admin-issued password, or every call below answers 403 password_change_required.
  memberToken = (await acceptTemporaryPassword({ token: member.body.token, temporaryPassword: PASSWORD })).token;
});

after(async () => {
  // Whatever an earlier failure left behind: the record and the secret this run made (KAN-2045 gave them a delete).
  if (recordId) await call("DELETE", `/api/v1/security/records/${recordId}`, adminToken);
  await call("DELETE", `/api/v1/security/secrets/sit-${nonce}`, adminToken);
  if (!memberId) return;
  const listed = ((await call("GET", `/api/v1/admin/tenants/${tenantId}/users`, adminToken)).body.data as Json[] | undefined) || [];
  const gone = await call("DELETE", `/api/v1/admin/tenants/${tenantId}/users/${memberId}`, adminToken, undefined, { "if-match": String(listed.find((u) => u.id === memberId)?.etag ?? "") });
  if (gone.status >= 400 && gone.status !== 404) console.warn(`SIT cleanup: user ${memberId} was left behind (${gone.status})`);
});

test("KAN-1975: protecting, revealing and storing secrets needs security:manage; a signed-out caller is 401", async () => {
  // Key rotation and replacing the policies are left out on purpose: if their guard ever regressed, this loop would rotate the
  // shared key or wipe the policies. Their guard is the same securityAdmin() the routes below share.
  const attempts: Array<[string, string, unknown?]> = [
    ["POST", "/api/v1/security/records", { resource: "sit", data: "x" }],
    ["GET", "/api/v1/security/records/rec_does_not_exist"],
    ["PUT", `/api/v1/security/secrets/sit-${nonce}`, { value: "x" }],
    ["GET", `/api/v1/security/secrets/sit-${nonce}`],
    ["POST", "/api/v1/security/remediate"],
    ["PATCH", "/api/v1/security/encryption", {}],
  ];
  for (const [method, path, body] of attempts) {
    const member = await call(method, path, memberToken, body);
    assert.equal(member.status, 403, `${method} ${path} as a member: ${JSON.stringify(member.body)}`);
    const anonymous = await call(method, path, undefined, body);
    assert.equal(anonymous.status, 401, `${method} ${path} signed out: ${JSON.stringify(anonymous.body)}`);
  }
});

test("KAN-1975: a protected record is listed, reveals exactly what was protected, and an unknown id is 404", async () => {
  const protectedRow = await call("POST", "/api/v1/security/records", adminToken, { resource: `sit-${nonce}`, data: SECRET_PLAINTEXT });
  assert.equal(protectedRow.status, 200, JSON.stringify(protectedRow.body));
  recordId = protectedRow.body.id;
  assert.ok(recordId);
  assert.ok(!JSON.stringify(protectedRow.body).includes(SECRET_PLAINTEXT), "the protect answer never carries the plaintext");

  const listed = await call("GET", "/api/v1/security/records?pageSize=50", adminToken);
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const row = ((listed.body.data ?? listed.body.rows ?? []) as Json[]).find((r) => r.id === recordId);
  assert.ok(row, "the new record is listed");
  assert.ok(!JSON.stringify(listed.body).includes(SECRET_PLAINTEXT), "the list never carries the plaintext");

  const revealed = await call("GET", `/api/v1/security/records/${recordId}`, adminToken);
  assert.equal(revealed.status, 200, JSON.stringify(revealed.body));
  assert.equal(revealed.body.data, SECRET_PLAINTEXT, "the reveal returns exactly what was protected");

  const missing = await call("GET", "/api/v1/security/records/rec_does_not_exist", adminToken);
  assert.ok(missing.status === 404 || missing.status === 400, `an unknown record is refused: ${missing.status} ${JSON.stringify(missing.body)}`);
});

test("KAN-1975: a stored secret is never echoed back, only its length", async () => {
  const path = `sit-${nonce}`;
  const value = `secret-value-${nonce}`;
  const stored = await call("PUT", `/api/v1/security/secrets/${path}`, adminToken, { value });
  assert.equal(stored.status, 200, JSON.stringify(stored.body));
  assert.ok(!JSON.stringify(stored.body).includes(value), "the store answer does not echo the value");
  const read = await call("GET", `/api/v1/security/secrets/${path}`, adminToken);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(read.body.present, true);
  assert.equal(read.body.length, value.length);
  assert.ok(!JSON.stringify(read.body).includes(value), "the read answer does not echo the value");
});

test("KAN-1975: the Security screen shows a revealed value in its own box, not the status line, and clears it after 20 seconds", async (t) => {
  if (!recordId) { t.skip("no protected record from the previous case"); return; }
  if (!(await browser.available("security-reveal"))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  await browser.open("/");
  await sess.exec("for (const s of [sessionStorage, localStorage]) { s.setItem('sbe_token', arguments[0]); s.setItem('sbe.token', arguments[0]); s.removeItem('sbe_session'); }", [adminToken]);
  await browser.open("/security.html?embed=1");
  try {
    await waitFor(async () => Boolean(await sess.exec("var id = arguments[0]; return Array.from(document.querySelectorAll('#rows tr')).some(function (tr) { return tr.textContent.indexOf(id) >= 0; });", [recordId])), { message: "the protected record in the list" });
    await sess.exec(
      "var id = arguments[0]; var tr = Array.from(document.querySelectorAll('#rows tr')).find(function (r) { return r.textContent.indexOf(id) >= 0; }); tr.querySelector('button').click();",
      [recordId],
    );
    await waitFor(async () => String(await sess.exec("var b=document.getElementById('revealed');return b?b.textContent:'';")) === SECRET_PLAINTEXT, { message: "the revealed value in its own box" });
    const status = String(await sess.exec("return document.getElementById('status').textContent;"));
    assert.ok(!status.includes(SECRET_PLAINTEXT), `the status line must not carry the plaintext: ${status}`);
    assert.match(status, /Revealed/);
    await waitFor(async () => String(await sess.exec("var b=document.getElementById('revealed');return b?b.textContent:'x';")) === "", { timeout: 30000, message: "the revealed box to clear itself" });
  } catch (error) {
    await saveShot(sess, "security-reveal-fail");
    throw error;
  }
});

test("KAN-2045: deleting a record or a secret needs security:manage; an administrator deletes both, and a second delete is 404", async () => {
  assert.ok(recordId, "a protected record from the earlier case");
  const secretPath = `sit-${nonce}`;
  for (const path of [`/api/v1/security/records/${recordId}`, `/api/v1/security/secrets/${secretPath}`]) {
    const member = await call("DELETE", path, memberToken);
    assert.equal(member.status, 403, `DELETE ${path} as a member: ${JSON.stringify(member.body)}`);
    const anonymous = await call("DELETE", path, undefined);
    assert.equal(anonymous.status, 401, `DELETE ${path} signed out: ${JSON.stringify(anonymous.body)}`);
  }
  assert.equal((await call("GET", `/api/v1/security/records/${recordId}`, adminToken)).status, 200, "the refused deletes left the record in place");

  const gone = await call("DELETE", `/api/v1/security/records/${recordId}`, adminToken);
  assert.equal(gone.status, 204, JSON.stringify(gone.body));
  assert.equal((await call("GET", `/api/v1/security/records/${recordId}`, adminToken)).status, 404, "a deleted record cannot be revealed");
  assert.equal((await call("DELETE", `/api/v1/security/records/${recordId}`, adminToken)).status, 404, "a second delete is 404");
  const listed = await call("GET", "/api/v1/security/records?pageSize=50", adminToken);
  assert.ok(!((listed.body.data ?? listed.body.rows ?? []) as Json[]).some((r) => r.id === recordId), "a deleted record is not listed");

  assert.equal((await call("DELETE", `/api/v1/security/secrets/${secretPath}`, adminToken)).status, 204);
  assert.equal((await call("GET", `/api/v1/security/secrets/${secretPath}`, adminToken)).status, 404, "a deleted secret is gone");
  assert.equal((await call("DELETE", `/api/v1/security/secrets/${secretPath}`, adminToken)).status, 404, "a second delete is 404");
  assert.equal((await call("DELETE", "/api/v1/security/records/rec_does_not_exist", adminToken)).status, 404);
  recordId = "";
});

test("KAN-2045: the Security screen's Delete button asks first, removes the row and the record", async (t) => {
  if (!(await browser.available("security-delete"))) { t.skip(browser.reason); return; }
  const made = await call("POST", "/api/v1/security/records", adminToken, { resource: `sit-del-${nonce}`, data: `delete-me-${nonce}` });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const id = made.body.id as string;
  const sess = await browser.signedIn();
  await browser.open("/");
  await sess.exec("for (const s of [sessionStorage, localStorage]) { s.setItem('sbe_token', arguments[0]); s.setItem('sbe.token', arguments[0]); s.removeItem('sbe_session'); }", [adminToken]);
  await browser.open("/security.html?embed=1");
  try {
    await waitFor(async () => Boolean(await sess.exec("var id = arguments[0]; return Array.from(document.querySelectorAll('#rows tr')).some(function (tr) { return tr.textContent.indexOf(id) >= 0; });", [id])), { message: "the new record in the list" });
    // The confirmation is stubbed so the case can see what it asks and answer it: declining leaves everything in place.
    const clickDelete = `var id = arguments[0]; var tr = Array.from(document.querySelectorAll('#rows tr')).find(function (r) { return r.textContent.indexOf(id) >= 0; }); tr.querySelector('button[data-action=delete-record]').click();`;
    await sess.exec("window.__asked = []; window.confirm = function (m) { window.__asked.push(m); return false; };");
    await sess.exec(clickDelete, [id]);
    const asked = (await sess.exec("return window.__asked;")) as string[];
    assert.equal(asked.length, 1, "Delete asks first");
    assert.ok(asked[0]!.includes(id), `the question names the record: ${asked[0]}`);
    assert.equal((await call("GET", `/api/v1/security/records/${id}`, adminToken)).status, 200, "declining deleted nothing");
    await sess.exec("window.confirm = function () { return true; };");
    await sess.exec(clickDelete, [id]);
    await waitFor(async () => !(await sess.exec("var id = arguments[0]; return Array.from(document.querySelectorAll('#rows tr')).some(function (tr) { return tr.textContent.indexOf(id) >= 0; });", [id])), { message: "the row to disappear" });
    assert.match(String(await sess.exec("return document.getElementById('status').textContent;")), /Deleted/);
    assert.equal((await call("GET", `/api/v1/security/records/${id}`, adminToken)).status, 404, "the record is gone on the server");
  } catch (error) {
    await saveShot(sess, "security-delete-fail");
    await call("DELETE", `/api/v1/security/records/${id}`, adminToken);
    throw error;
  }
});
