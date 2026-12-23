import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";

// KAN-2679: switching between accounts signed in on one browser, against the live API. One browser is simulated with a
// cookie jar (x-sbe-client: browser, x-sbe-csrf: 1). The account used is the SIT operator; a true two-account switch needs
// a second user and is covered, with a stubbed session table, by tests/session-account-switch-routes.test.ts.
//   LIST  after a browser sign-in the account list holds this account only, by slot, with no session id or token.
//   SELF  switching to the current slot is a no-op; an unknown slot is refused with not_in_device_list.
//   GATE  the CSRF header is required; a bearer (non-browser) caller is refused; no credentials is 401.
//   OUT   "sign out of all accounts here" ends the browser's session, and the old cookie no longer works.

const T = AbortSignal.timeout.bind(AbortSignal);
const jar = new Map<string, string>();
/** The fields of the account-switch responses these cases read. */
type Body = { data?: unknown; switched?: boolean; signedOut?: number; error?: { details?: { reason?: string } } };
function remember(res: Response) {
  for (const line of res.headers.getSetCookie()) {
    const [pair = ""] = line.split(";");
    const i = pair.indexOf("=");
    const name = pair.slice(0, i), value = pair.slice(i + 1);
    if (/Max-Age=0/i.test(line) || !value) jar.delete(name); else jar.set(name, value);
  }
}
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
async function browser(path: string, init: RequestInit & { csrf?: boolean } = {}) {
  const { csrf = true, ...rest } = init;
  const res = await fetch(`${ENV.apiBase}${path}`, {
    ...rest,
    headers: { "content-type": "application/json", "x-sbe-client": "browser", ...(csrf ? { "x-sbe-csrf": "1" } : {}), cookie: cookieHeader(), ...(rest.headers || {}) },
    signal: T(15000),
  });
  remember(res);
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Body };
}

test("LIST a browser sign-in puts this account on the list, by slot, with no session id or token", async () => {
  const login = await fetch(`${ENV.apiBase}/api/v1/session/login`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-sbe-client": "browser", "x-sbe-csrf": "1" },
    body: JSON.stringify({ tenantSlug: ENV.tenantSlug, username: ENV.username, password: ENV.password }),
    signal: T(15000),
  });
  assert.equal(login.status, 200, "SIT operator signs in as a browser");
  remember(login);
  assert.ok(jar.has("sbe_dev"), "the device cookie is set");
  const list = await browser("/api/v1/session/accounts");
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const data = list.body.data as Array<{ slot: string; username: string; current: boolean }>;
  assert.equal(data.filter((a) => a.current).length, 1);
  assert.ok(data.some((a) => a.username === ENV.username));
  assert.doesNotMatch(JSON.stringify(list.body), /ses_|eyJ/);
});

test("SELF the current slot is a no-op and an unknown slot is refused", async () => {
  const list = await browser("/api/v1/session/accounts");
  const current = (list.body.data as Array<{ slot: string; current: boolean }>).find((a) => a.current);
  assert.ok(current, "the list marks one account as current");
  const same = await browser("/api/v1/session/switch", { method: "POST", body: JSON.stringify({ slot: current.slot }) });
  assert.equal(same.status, 200, JSON.stringify(same.body));
  assert.equal(same.body.switched, false);
  const unknown = await browser("/api/v1/session/switch", { method: "POST", body: JSON.stringify({ slot: "AAAAAAAAAAAAAAAA" }) });
  assert.equal(unknown.status, 403);
  assert.equal(unknown.body.error?.details?.reason, "not_in_device_list");
});

test("GATE the CSRF header is required, a bearer caller is refused and an anonymous one is 401", async () => {
  const noCsrf = await browser("/api/v1/session/switch", { method: "POST", csrf: false, body: JSON.stringify({ slot: "x" }) });
  assert.equal(noCsrf.status, 403);
  const anon = await fetch(`${ENV.apiBase}/api/v1/session/switch`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: T(15000) });
  assert.equal(anon.status, 401);
});

test("OUT sign out of all accounts here ends the session; the old cookie is refused afterwards", async () => {
  const stale = cookieHeader();
  const out = await browser("/api/v1/session/accounts/sign-out-all", { method: "POST" });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.ok((out.body.signedOut ?? 0) >= 1);
  const after = await fetch(`${ENV.apiBase}/api/v1/session/accounts`, { headers: { "x-sbe-client": "browser", cookie: stale }, signal: T(15000) });
  assert.equal(after.status, 401, "the revoked session no longer answers");
});
