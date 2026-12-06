/**
 * KAN-2444 (security review F14, UC-sessionLogin): the built-in administrator has no hard lock, so repeated wrong
 * passwords slow it down with a growing delay instead (LOGIN_MAX_FAILURES wrong passwords inside the window, then
 * LOGIN_ADMIN_BACKOFF_BASE_SECONDS doubling to LOGIN_ADMIN_BACKOFF_MAX_SECONDS). During a delay the answer is the
 * same generic 401 as any failed sign-in; once it has passed the right password works. Ordinary users keep the
 * hard lock.
 *
 * What runs where, and why:
 *  - The shared admin account is never probed with a wrong password here: a few of them would put the account every
 *    other case signs in with into backoff. Its ordinary sign-in is checked, nothing more.
 *  - The built-in account cannot be created through the HTTP API (a throwaway user is always ordinary), so the live
 *    backoff proof needs a throwaway built-in account the operator provisions with `npm run admin` inside the API
 *    container and names in SIT_BACKOFF_USER / SIT_BACKOFF_PASSWORD. Without them that case skips and says so; the
 *    same behaviour is pinned against a real database in tests/login-throttle.test.ts and without one in
 *    tests/admin-login-backoff*.test.ts. Delete the account afterwards (its throttle row expires with the window).
 *  - SIT_LOGIN_MAX_FAILURES (default 5) and SIT_BACKOFF_BASE_SECONDS (default 5) must match the API's settings.
 *  - Every wrong sign-in carries its own synthetic X-Forwarded-For (the API trusts it from the private proxy range),
 *    so the runner's own address never reaches the per-address throttle.
 */
import { must } from "../lib/must.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { raw } from "../lib/pentest/http.ts";
import { adminToken, withThrowawayUsers } from "../lib/pentest/provision.ts";

const synthetic = () => `203.0.113.${1 + Math.floor(Math.random() * 253)}`;
const signIn = (username: string, password: string) =>
  raw({ method: "POST", path: "/api/v1/session/login", headers: { "x-forwarded-for": synthetic() }, body: JSON.stringify({ username, password }) });
const shape = (res: { status: number; json: unknown; headers: Headers }) => ({
  status: res.status,
  code: (res.json as { error?: { code?: string } } | undefined)?.error?.code,
  message: (res.json as { error?: { message?: string } } | undefined)?.error?.message,
  retryAfter: res.headers.get("retry-after"),
});
const maxFailures = Math.max(1, Number(process.env.SIT_LOGIN_MAX_FAILURES) || 5);
const baseSeconds = Math.max(1, Number(process.env.SIT_BACKOFF_BASE_SECONDS) || 5);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("an ordinary user still gets today's hard lock, answered with the same 401 as an unknown user", async () => {
  await withThrowawayUsers(1, `kan2444o${Date.now().toString(36)}`, async ([user]) => {
    for (let i = 0; i < maxFailures; i += 1) assert.equal((await signIn(must(user, "user").username, `wrong-${i}`)).status, 401);
    const locked = await signIn(must(user, "user").username, must(user, "user").password);
    assert.equal(locked.status, 401, "the right password is refused while the account is locked");
    const unknown = await signIn(`nobody.${Date.now().toString(36)}`, "whatever-password");
    assert.deepEqual(shape(locked), shape(unknown), "a locked account looks exactly like a missing one");
  });
});

test("the shared built-in admin still signs in with its password (no regression; no wrong password is sent)", async (t) => {
  let token: string;
  try { token = await adminToken(); } catch (error) { t.skip(`the SIT operator cannot sign in on this stack (${(error as Error).message.slice(0, 120)})`); return; }
  assert.ok(token.length > 20);
  const me = await raw({ method: "GET", path: "/api/v1/session/me", token });
  assert.equal(me.status, 200);
});

test("a built-in account is delayed, not locked: the delay refuses even the right password, then the right password works", async (t) => {
  const username = process.env.SIT_BACKOFF_USER;
  const password = process.env.SIT_BACKOFF_PASSWORD;
  if (!username || !password) {
    t.skip("no throwaway built-in account: provision one with `npm run admin` and set SIT_BACKOFF_USER / SIT_BACKOFF_PASSWORD (a built-in account cannot be created over HTTP)");
    return;
  }
  assert.notEqual(username.toLowerCase(), ENV.username.toLowerCase(), "the shared admin account must not be used for this case");
  for (let i = 0; i < maxFailures; i += 1) assert.equal((await signIn(username, `wrong-${i}-${Date.now()}`)).status, 401);
  const delayed = await signIn(username, password);
  assert.equal(delayed.status, 401, "inside the delay the right password is not accepted yet");
  const unknown = await signIn(`nobody.${Date.now().toString(36)}`, "whatever-password");
  assert.deepEqual(shape(delayed), shape(unknown), "a delayed built-in account looks exactly like a missing one (generic 401, nothing to reveal it)");
  await sleep((baseSeconds + 1.5) * 1000);
  const after = await signIn(username, password);
  assert.equal(after.status, 200, "once the delay has passed the right password works: the account is never locked out");
});

test("a built-in account's delay doubles on the next wrong password after it has passed", async (t) => {
  const username = process.env.SIT_BACKOFF_USER;
  const password = process.env.SIT_BACKOFF_PASSWORD;
  if (!username || !password) {
    t.skip("no throwaway built-in account (see the header of this file)");
    return;
  }
  // The previous case ended with a successful sign-in, which cleared the counter, so this starts from zero.
  for (let i = 0; i < maxFailures; i += 1) assert.equal((await signIn(username, `wrong-${i}-${Date.now()}`)).status, 401);
  await sleep((baseSeconds + 1.5) * 1000);
  assert.equal((await signIn(username, `wrong-next-${Date.now()}`)).status, 401, "after the first delay a wrong password is checked and refused");
  await sleep((baseSeconds + 1.5) * 1000);
  assert.equal((await signIn(username, password)).status, 401, `the second delay (${baseSeconds * 2} s) is still running after ${baseSeconds + 1.5} s`);
  await sleep(baseSeconds * 1000);
  assert.equal((await signIn(username, password)).status, 200, "and the right password works once it has passed");
});
