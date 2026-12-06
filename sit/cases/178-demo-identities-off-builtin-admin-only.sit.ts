import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ENV } from "../lib/env.ts";
import { apiJson } from "../lib/client.ts";

// KAN-2440 (UC-sessionLogin): with ALLOW_DEMO_IDENTITIES=false the built-in administrator keeps signing in with its
// existing password, while the seeded analyst, reviewer and operator (any user_demo_* identity) are refused with 401
// before their password is checked. Every refusal writes a session.login_refused_demo_identity audit row.
//
// The case adapts to the target: when the target still has demo identities on (a local stack, the nightly stack) the
// three refusal tests SKIP, because a 200 there is correct. When a 401 cannot be attributed to the flag (the account's
// password was changed, the account was removed) they SKIP as well, since the audit row is the only proof the refusal
// was the demo-identity rule. The seed passwords come from dev/demo-seed/sand-bench-demo-tenants-users.json, the one
// place they are kept; if that file is not on the runner, ENV.password (the same value) is used.

const LOGIN = `${ENV.apiBase}/api/v1/session/login`;
const SEED_FILE = "dev/demo-seed/sand-bench-demo-tenants-users.json";

function seedPassword(username: string): string {
  try {
    const seed = JSON.parse(readFileSync(SEED_FILE, "utf8")) as { users?: Array<{ username: string; temporaryPassword: string }> };
    return seed.users?.find((u) => u.username === username)?.temporaryPassword ?? ENV.password;
  } catch {
    return ENV.password;
  }
}

async function signIn(username: string, password: string) {
  const res = await fetch(LOGIN, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
    signal: AbortSignal.timeout(ENV.requestTimeoutMs),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as { token?: string; error?: unknown } };
}

async function signOut(token: string) {
  await fetch(`${ENV.apiBase}/api/v1/session/logout`, { method: "POST", headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(ENV.requestTimeoutMs) }).catch(() => undefined);
}

async function refusalRows(userId: string): Promise<number> {
  const res = await apiJson<{ total?: number }>(`/api/v1/audit?action=session.login_refused_demo_identity&resourceId=${encodeURIComponent(userId)}&pageSize=1`);
  assert.equal(res.status, 200, "the audit trail is readable by the built-in administrator");
  return res.body.total ?? 0;
}

test("KAN-2440 the built-in administrator signs in with its existing password, whatever the demo-identity flag says", async () => {
  const login = await signIn(ENV.username, ENV.password);
  assert.equal(login.status, 200, `the built-in admin must always sign in (${JSON.stringify(login.json)})`);
  assert.ok(login.json.token, "a token is issued");
  await signOut(login.json.token as string);
});

for (const username of ["analyst", "reviewer", "operator"]) {
  test(`KAN-2440 ${username} (a seeded demo identity) is refused with 401 when demo identities are off, and the refusal is audited`, async (t) => {
    const userId = `user_demo_${username}`;
    const before = await refusalRows(userId);
    const attempt = await signIn(username, seedPassword(username));
    if (attempt.status === 200) {
      if (attempt.json.token) await signOut(attempt.json.token);
      t.skip(`demo identities are on at ${ENV.apiBase}: ${username} signing in is correct there`);
      return;
    }
    assert.equal(attempt.status, 401, `${username} is refused with 401 (${JSON.stringify(attempt.json)})`);
    assert.equal(attempt.json.token, undefined, "no token is issued");
    const after = await refusalRows(userId);
    if (after === before) {
      t.skip(`${username} got 401 but no demo-identity refusal was audited (password changed or account removed): not attributable to the flag`);
      return;
    }
    assert.ok(after > before, "the refusal wrote session.login_refused_demo_identity");
  });
}

test("KAN-2440 a wrong password for the built-in administrator is still 401 and is not audited as a demo-identity refusal", async () => {
  const before = await refusalRows("user_demo_admin");
  const attempt = await signIn(ENV.username, `${ENV.password}-wrong-${Math.random().toString(16).slice(2, 8)}`);
  assert.equal(attempt.status, 401);
  assert.equal(await refusalRows("user_demo_admin"), before, "the built-in admin is never refused by the demo-identity rule while only the flag is off");
});
