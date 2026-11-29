/**
 * Sand Bench — IMP-LOAD001: 100 users created, each signs in, resets their forgotten
 * password via the security-answer flow, signs back in with the new password, and signs out.
 *
 * Purpose (IMP-LOAD001): no existing test provisions a realistic batch of users and drives
 * each through the full forgot-password/reset/logout journey. This is both a functional
 * proof at scale and a fixture the admin Active Connections screen (IMP-SESS001) and the
 * concurrency case (IMP-LOAD002) can reuse later.
 *
 * Why the admin create API, not self-signup: POST /api/v1/session/signup is throttled per
 * client address (SIGNUP_MAX_ATTEMPTS, default 10 per hour -- loginThrottle.ts's
 * signupThrottleSettings/signupKey) and that counter is bumped on every attempt, success or
 * not. A single SIT run creating 100 accounts from one address would trip that limit after
 * the 10th user and silently turn the remaining 90 into 429s that have nothing to do with the
 * behaviour under test. The authenticated admin endpoint
 * (POST /api/v1/admin/tenants/:tenantId/users, tenantAdmin.ts createTenantUser) has no such
 * per-address limit, only the tenant's own maxUsers ceiling (200 by default; this batch adds
 * 100 against the seeded tenant's existing ~16, well inside it). The actual behaviour this
 * case exercises -- the public forgot-password/security-answer reset, a second real sign-in,
 * and sign-out -- still goes through the exact same public endpoints the UI uses
 * (POST /api/v1/session/login, POST /api/v1/session/password-reset, POST
 * /api/v1/session/logout); only account *provisioning* takes the admin shortcut.
 *
 * Each of the 100 users gets a username built from one run-scoped tag plus its own index
 * (deterministic suffix), so no two users in the batch -- or across repeated runs -- collide;
 * duplication is avoided by construction, never silently tolerated.
 *
 * Every user's five-step journey (create -> sign in -> forgot-password reset -> sign in again
 * -> sign out) runs inside its own try/catch so one user's failure is recorded against that
 * user alone and never aborts or hides the other 99 real results. All outcomes are collected
 * first; the final assertion lists every failing user by name and by the step it failed at --
 * "97/100 passed" is not an acceptable report here, the three names are.
 *
 * Teardown: every user this case creates is deleted again (soft-delete via the same admin
 * API, DELETE /api/v1/admin/tenants/:tenantId/users/:userId) in a finally block, best-effort,
 * so a failed journey still gets cleaned up and the tenant's user list does not grow by 100
 * disabled rows every time this case runs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";

const LOGIN = `${ENV.apiBase}/api/v1/session/login`;
const RESET = `${ENV.apiBase}/api/v1/session/password-reset`;
const LOGOUT = `${ENV.apiBase}/api/v1/session/logout`;
const ADMIN_TENANTS = `${ENV.apiBase}/api/v1/admin/tenants`;

const USER_COUNT = 100;
const CONCURRENCY = 10;
const REQUEST_TIMEOUT_MS = 10000;

type JsonResult = { status: number; json: Record<string, any> };

async function postJson(url: string, body: unknown, token?: string): Promise<JsonResult> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function getJson(url: string, token: string): Promise<JsonResult> {
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function deleteJson(url: string, token: string, ifMatch: string): Promise<JsonResult> {
  const res = await fetch(url, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}`, "if-match": ifMatch },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

type Fixture = {
  index: number;
  username: string;
  email: string;
  displayName: string;
  initialPassword: string;
  newPassword: string;
  securityQuestion: string;
  securityAnswer: string;
};

/** One run-scoped tag so repeated runs, and every one of the 100 users within a run, never collide. */
function batchTag(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

function buildFixture(tag: string, index: number): Fixture {
  const username = `sit.load001.${tag}.u${index}`;
  return {
    index,
    username,
    email: `${username}@example.invalid`,
    displayName: `SIT Load001 User ${index}`,
    initialPassword: `Init-${tag}-${index}-Qx7`,
    newPassword: `Reset-${tag}-${index}-Pw2`,
    securityQuestion: "What marker did this SIT fixture sign up with?",
    securityAnswer: `marker-${tag}-${index}`,
  };
}

type Outcome = {
  username: string;
  userId?: string;
  etag?: string;
  step: "create" | "login1" | "reset" | "login2" | "logout" | "done";
  ok: boolean;
  error?: string;
};

/**
 * Runs one user's full create -> login -> forgot-password reset -> re-login -> logout journey.
 * Never throws: every failure is caught and returned as a non-ok Outcome naming the step and
 * the reason, so the caller can run all 100 of these concurrently without one rejection losing
 * track of the other 99.
 */
async function runUserJourney(adminToken: string, tenantId: string, fixture: Fixture): Promise<Outcome> {
  const outcome: Outcome = { username: fixture.username, step: "create", ok: false };
  try {
    const create = await postJson(`${ADMIN_TENANTS}/${tenantId}/users`, {
      username: fixture.username,
      displayName: fixture.displayName,
      email: fixture.email,
      password: fixture.initialPassword,
      securityQuestion: fixture.securityQuestion,
      securityAnswer: fixture.securityAnswer,
    }, adminToken);
    assert.equal(create.status, 201, `create failed for ${fixture.username}: ${JSON.stringify(create.json)}`);
    assert.ok(create.json?.id, `create response for ${fixture.username} is missing an id: ${JSON.stringify(create.json)}`);
    assert.ok(create.json?.etag, `create response for ${fixture.username} is missing an etag: ${JSON.stringify(create.json)}`);
    outcome.userId = create.json.id;
    outcome.etag = create.json.etag;

    outcome.step = "login1";
    const login1 = await postJson(LOGIN, { username: fixture.username, password: fixture.initialPassword });
    assert.equal(login1.status, 200, `initial sign-in failed for ${fixture.username}: ${JSON.stringify(login1.json)}`);
    assert.ok(login1.json?.token, `initial sign-in for ${fixture.username} returned no token`);
    assert.equal(login1.json?.user?.username, fixture.username, `initial sign-in for ${fixture.username} returned the wrong identity`);

    outcome.step = "reset";
    const reset = await postJson(RESET, {
      username: fixture.username,
      securityAnswer: fixture.securityAnswer,
      newPassword: fixture.newPassword,
    });
    assert.equal(reset.status, 200, `forgot-password reset failed for ${fixture.username}: ${JSON.stringify(reset.json)}`);
    assert.equal(reset.json?.username, fixture.username, `reset response for ${fixture.username} named the wrong account`);

    outcome.step = "login2";
    const login2 = await postJson(LOGIN, { username: fixture.username, password: fixture.newPassword });
    assert.equal(login2.status, 200, `re-sign-in with the new password failed for ${fixture.username}: ${JSON.stringify(login2.json)}`);
    const sessionToken: string | undefined = login2.json?.token;
    assert.ok(sessionToken, `re-sign-in for ${fixture.username} returned no token`);
    // Deliberately NOT verifying here that the retired initial password now gets a 401: every
    // wrong-password attempt on POST /api/v1/session/login also counts against this whole
    // process's shared per-client-address throttle (loginThrottle.ts, default 50 failures/15
    // minutes) -- not per-account. Across 100 users that is 100 guaranteed "failures" from one
    // address, which trips the address lock well before the batch finishes and then 429s every
    // remaining real login, including the administrator's own. The retired-password rejection
    // itself is already covered on a single throwaway account by
    // sit/cases/124-security-password-policy.sit.ts; this file only needs every login it makes
    // to be one that is supposed to succeed.

    outcome.step = "logout";
    const logout = await postJson(LOGOUT, {}, sessionToken);
    assert.equal(logout.status, 200, `sign-out failed for ${fixture.username}: ${JSON.stringify(logout.json)}`);
    assert.equal(logout.json?.revoked, true, `sign-out for ${fixture.username} did not report a revoked session`);
    // The signed-out token must genuinely be dead: the same session route refuses it now.
    const afterLogout = await postJson(LOGOUT, {}, sessionToken);
    assert.equal(afterLogout.status, 401, `token for ${fixture.username} still authenticates after sign-out`);

    outcome.step = "done";
    outcome.ok = true;
    return outcome;
  } catch (error) {
    outcome.ok = false;
    outcome.error = error instanceof Error ? error.message : String(error);
    return outcome;
  }
}

/** Runs `fn` over `items` with at most `limit` in flight at once, preserving input order in the result. */
async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      // i is in range (checked on the line above), so this element is a T, not T | undefined.
      results[i] = await fn(items[i] as T);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function adminLogin(): Promise<string> {
  const login = await postJson(LOGIN, { username: ENV.username, password: ENV.password });
  assert.equal(login.status, 200, `setup: administrator sign-in must succeed to run this case (${JSON.stringify(login.json)})`);
  return login.json.token as string;
}

async function resolveDefaultTenantId(adminToken: string): Promise<string> {
  const tenants = await getJson(ADMIN_TENANTS, adminToken);
  assert.equal(tenants.status, 200, `setup: could not list tenants (${JSON.stringify(tenants.json)})`);
  const rows: Array<{ id: string; slug: string; isMaster?: boolean }> = tenants.json?.data || [];
  const defaultTenant = rows.find((row) => row.slug === "default") ?? rows.find((row) => row.isMaster) ?? rows[0];
  assert.ok(defaultTenant?.id, "setup: no default tenant found to provision the batch into");
  return defaultTenant.id;
}

/** Best-effort soft-delete of every user this case created, regardless of how its journey ended. */
async function teardown(adminToken: string, tenantId: string, outcomes: Outcome[]): Promise<string[]> {
  const problems: string[] = [];
  for (const outcome of outcomes) {
    if (!outcome.userId || !outcome.etag) continue; // create itself never succeeded; nothing to delete
    try {
      const deleted = await deleteJson(`${ADMIN_TENANTS}/${tenantId}/users/${outcome.userId}`, adminToken, outcome.etag);
      if (deleted.status !== 200) problems.push(`${outcome.username}: delete returned ${deleted.status} ${JSON.stringify(deleted.json)}`);
    } catch (error) {
      problems.push(`${outcome.username}: delete threw ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return problems;
}

test(
  "IMP-LOAD001: 100 distinct users each create, sign in, reset their forgotten password, sign in again and sign out -- every one asserted individually",
  async () => {
    const adminToken = await adminLogin();
    const tenantId = await resolveDefaultTenantId(adminToken);

    // Headroom check: this must never silently cap the batch below 100 real results.
    const limitBefore = await getJson(`${ADMIN_TENANTS}/${tenantId}/user-limit`, adminToken);
    assert.equal(limitBefore.status, 200, `setup: could not read the tenant's user limit (${JSON.stringify(limitBefore.json)})`);
    const remaining = Number(limitBefore.json?.remaining ?? 0);
    assert.ok(
      remaining >= USER_COUNT,
      `setup: tenant has only ${remaining} user slots free, need ${USER_COUNT} -- raise the limit or free slots before this case can provision its batch`
    );

    const tag = batchTag();
    const fixtures = Array.from({ length: USER_COUNT }, (_, index) => buildFixture(tag, index));
    // Every username really is distinct within the batch, by construction, before a single request is sent.
    assert.equal(new Set(fixtures.map((f) => f.username)).size, USER_COUNT, "fixture construction produced duplicate usernames");
    assert.equal(new Set(fixtures.map((f) => f.email)).size, USER_COUNT, "fixture construction produced duplicate emails");

    let outcomes: Outcome[] = [];
    try {
      outcomes = await mapWithConcurrency(fixtures, CONCURRENCY, (fixture) => runUserJourney(adminToken, tenantId, fixture));
    } finally {
      const teardownProblems = await teardown(adminToken, tenantId, outcomes);
      if (teardownProblems.length) {
        console.warn(`[IMP-LOAD001] teardown could not clean up ${teardownProblems.length}/${outcomes.length} users:\n  - ${teardownProblems.join("\n  - ")}`);
      }
    }

    assert.equal(outcomes.length, USER_COUNT, `expected ${USER_COUNT} recorded outcomes, got ${outcomes.length}`);
    const failed = outcomes.filter((o) => !o.ok);
    assert.equal(
      failed.length,
      0,
      `${failed.length}/${USER_COUNT} users failed their create/login/reset/login/logout journey (not just "most passed" -- every one of these is a real, named failure):\n` +
        failed.map((f) => `  - ${f.username} failed at step "${f.step}": ${f.error}`).join("\n")
    );
  }
);
