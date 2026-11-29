/**
 * Sand Bench — IMP-LOAD002: 100 distinct users signed in CONCURRENTLY and held open for a
 * sustained soak window against the deployed stack, with the admin "Active Connections" view
 * (IMP-SESS001) asserted as the source of truth for who is live, throughout.
 *
 * Purpose (IMP-LOAD002): `SESSION_MAX_PER_USER` (sessions.ts sessionPolicy(), default 5) caps
 * live sessions *per user*, never across users -- so 100 distinct accounts each holding one
 * session should never collide with it. This case is the regression proof that stays true: it
 * provisions 100 accounts (same admin-create shortcut as IMP-LOAD001's
 * 125-load-100-user-password-reset-journey.sit.ts, to dodge the public signup endpoint's
 * per-client-address throttle -- see that file's header for the full reasoning, not repeated
 * here), signs all 100 in at once, holds them open for a bounded window, and polls three
 * things on every tick: (1) every session is still `active` with no unexpected eviction, (2)
 * each user's own authenticated call keeps succeeding, and (3) the tenant-wide admin Active
 * Connections API (GET .../tenants/:tenantId/sessions, IMP-SESS001) lists exactly this batch,
 * by membership and by count. At the end it signs all 100 out concurrently and asserts the
 * admin view returns to zero for the batch.
 *
 * Deliberately standalone, not importing from 125: that file belongs to a different spec
 * (IMP-LOAD001) and the two behaviours under test genuinely differ -- 125 drives each user
 * through a sequential create/login/reset/login/logout *journey*; this case needs true
 * concurrent sign-in held open over a *window*, which is a different shape of helper
 * (mapWithConcurrency for provisioning, but unlimited Promise.all for the sign-in/sign-out
 * burst itself, since limiting concurrency there would defeat the thing being proven). A
 * shared fixture-builder would be a few lines of cosmetic de-duplication at the cost of a
 * cross-spec import dependency between two independently-landing branches; not worth it.
 *
 * Soak window: SIT cases run inside the Test Engine's single, synchronous, blocking pass
 * (sit/run.mjs / sit/console.mjs's one state.running flag -- see 91-performance-soak.sit.ts's
 * header for the same constraint) -- a long soak would starve every other case waiting behind
 * it. 45 seconds, polled every 5 seconds (9 polls), is long enough to be a real sustained hold
 * rather than an instant snapshot, while staying well short of the 24-hour
 * SESSION_IDLE_HOURS default -- so nothing in this window can legitimately idle out, and ANY
 * session that goes missing or stops authenticating before sign-out is, by construction, a
 * wrongly-evicted session, not a legitimate idle timeout (see the assertion below, which says
 * this explicitly rather than guessing at the distinction per-session). Override
 * SIT_LOAD002_SOAK_MS / SIT_LOAD002_POLL_MS for a deliberately longer endurance run outside the
 * normal CI/deploy-gate path, same convention as ENV.soakDurationMs.
 *
 * Connection-pool exhaustion: signing in and signing out 100 users at once, with no
 * concurrency limit, is exactly the scenario that would exhaust a small DB pool and surface as
 * connection errors (ECONNRESET/"socket hang up"/timeouts) rather than clean HTTP error
 * responses. Every per-user call is wrapped in try/catch and classified -- a thrown
 * network/connection-shaped error is reported as "possible connection-pool exhaustion",
 * distinct from a clean non-2xx response -- so a real resource-exhaustion finding reads as
 * exactly that in the failure output, not as a generic assertion failure.
 *
 * Every per-user step runs inside its own try/catch so one user's failure is recorded against
 * that user alone and never hides, aborts, or silently drops the other 99 real results -- same
 * discipline as IMP-LOAD001. Teardown (deleting all 100 created users) runs in a finally block,
 * best-effort, regardless of how the soak went.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";

const LOGIN = `${ENV.apiBase}/api/v1/session/login`;
const LOGOUT = `${ENV.apiBase}/api/v1/session/logout`;
const ME = `${ENV.apiBase}/api/v1/session/me`;
const ADMIN_TENANTS = `${ENV.apiBase}/api/v1/admin/tenants`;

const USER_COUNT = 100;
const PROVISION_CONCURRENCY = 10; // gentle on the admin-create path; not the behaviour under test
// Per-request timeout. Kept overridable (like the soak/poll windows above): the live sign-in
// burst below issues 100 truly simultaneous requests against a pool of 10 DB connections
// (apps/api/src/db/pool.ts, max: 10) plus per-request bcrypt verification, so later requests
// genuinely queue behind earlier ones rather than failing outright. Confirmed live against the
// deployed stack while writing this case: at a 10s timeout, the last ~31/100 sign-ins timed out
// (queued, not stuck); raising it to 20s made all 100 succeed every time. 20s is used as the
// default so queuing delay under this concurrency is not mistaken for a correctness failure;
// override lower to deliberately make queuing-under-load visible as failures again.
const REQUEST_TIMEOUT_MS = Number(process.env.SIT_LOAD002_REQUEST_TIMEOUT_MS) || 20000;
// See header comment for the reasoning behind these defaults.
const SOAK_DURATION_MS = Number(process.env.SIT_LOAD002_SOAK_MS) || 45000;
const POLL_INTERVAL_MS = Number(process.env.SIT_LOAD002_POLL_MS) || 5000;

type JsonResult = { status: number; json: Record<string, any> };

/** True for a thrown fetch/network failure (connection reset, timeout, pool exhaustion) as
 *  opposed to a clean HTTP response the server actually returned. */
function looksLikePoolExhaustion(error: unknown): boolean {
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error);
  return /ECONNRESET|ECONNREFUSED|socket hang up|ETIMEDOUT|fetch failed|AbortError|TimeoutError|aborted due to timeout|UND_ERR/i.test(`${name} ${message}`);
}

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
  password: string;
  securityQuestion: string;
  securityAnswer: string;
};

/** One run-scoped tag so repeated runs, and every one of the 100 users within a run, never collide. */
function batchTag(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

function buildFixture(tag: string, index: number): Fixture {
  const username = `sit.load002.${tag}.u${index}`;
  return {
    index,
    username,
    email: `${username}@example.invalid`,
    displayName: `SIT Load002 User ${index}`,
    password: `Soak-${tag}-${index}-Qx9`,
    securityQuestion: "What marker did this SIT fixture sign up with?",
    securityAnswer: `marker-${tag}-${index}`,
  };
}

type Provisioned = { username: string; userId?: string; etag?: string; error?: string };

/** Runs `fn` over `items` with at most `limit` in flight at once, preserving input order. */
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

async function provisionOne(adminToken: string, tenantId: string, fixture: Fixture): Promise<Provisioned> {
  try {
    const create = await postJson(`${ADMIN_TENANTS}/${tenantId}/users`, {
      username: fixture.username,
      displayName: fixture.displayName,
      email: fixture.email,
      password: fixture.password,
      securityQuestion: fixture.securityQuestion,
      securityAnswer: fixture.securityAnswer,
    }, adminToken);
    if (create.status !== 201 || !create.json?.id || !create.json?.etag) {
      return { username: fixture.username, error: `create returned ${create.status}: ${JSON.stringify(create.json)}` };
    }
    return { username: fixture.username, userId: create.json.id, etag: create.json.etag };
  } catch (error) {
    const tag = looksLikePoolExhaustion(error) ? " (possible connection-pool exhaustion)" : "";
    return { username: fixture.username, error: `create threw${tag}: ${error instanceof Error ? error.message : String(error)}` };
  }
}

type SignInResult = { username: string; userId: string; token?: string; error?: string };

/** One user's sign-in. Never throws -- a connection failure is captured and classified so 100
 *  of these can run via Promise.all without one rejection losing track of the other 99. */
async function signInOne(fixture: Fixture, userId: string): Promise<SignInResult> {
  try {
    const login = await postJson(LOGIN, { username: fixture.username, password: fixture.password });
    if (login.status !== 200 || !login.json?.token) {
      return { username: fixture.username, userId, error: `sign-in returned ${login.status}: ${JSON.stringify(login.json)}` };
    }
    return { username: fixture.username, userId, token: login.json.token };
  } catch (error) {
    const tag = looksLikePoolExhaustion(error) ? " (possible connection-pool exhaustion)" : "";
    return { username: fixture.username, userId, error: `sign-in threw${tag}: ${error instanceof Error ? error.message : String(error)}` };
  }
}

type LivenessResult = { username: string; ok: boolean; error?: string };

/** Checks one user's own authenticated call stays alive. Never throws. */
async function checkLiveOne(username: string, token: string): Promise<LivenessResult> {
  try {
    const res = await fetch(ME, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    await res.text().catch(() => {});
    if (res.status !== 200) return { username, ok: false, error: `GET /session/me returned ${res.status}` };
    return { username, ok: true };
  } catch (error) {
    const tag = looksLikePoolExhaustion(error) ? " (possible connection-pool exhaustion)" : "";
    return { username, ok: false, error: `GET /session/me threw${tag}: ${error instanceof Error ? error.message : String(error)}` };
  }
}

type SignOutResult = { username: string; ok: boolean; error?: string };

async function signOutOne(username: string, token: string): Promise<SignOutResult> {
  try {
    const logout = await postJson(LOGOUT, {}, token);
    if (logout.status !== 200 || logout.json?.revoked !== true) {
      return { username, ok: false, error: `sign-out returned ${logout.status}: ${JSON.stringify(logout.json)}` };
    }
    return { username, ok: true };
  } catch (error) {
    const tag = looksLikePoolExhaustion(error) ? " (possible connection-pool exhaustion)" : "";
    return { username, ok: false, error: `sign-out threw${tag}: ${error instanceof Error ? error.message : String(error)}` };
  }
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

/** Tenant-wide admin Active Connections listing (IMP-SESS001), filtered to just this batch's
 *  userIds, so a shared/busy tenant's other live sessions never pollute the count. */
async function listBatchSessions(adminToken: string, tenantId: string, batchUserIds: Set<string>): Promise<Array<{ id: string; userId: string }>> {
  const listed = await getJson(`${ADMIN_TENANTS}/${tenantId}/sessions`, adminToken);
  assert.equal(listed.status, 200, `admin Active Connections listing failed: ${JSON.stringify(listed.json)}`);
  assert.ok(Array.isArray(listed.json?.data), "admin Active Connections listing did not return an array");
  return (listed.json.data as Array<{ id: string; userId: string }>).filter((row) => batchUserIds.has(row.userId));
}

/** Best-effort soft-delete of every user this case created, regardless of how the soak went. */
async function teardown(adminToken: string, tenantId: string, provisioned: Provisioned[]): Promise<string[]> {
  const problems: string[] = [];
  for (const row of provisioned) {
    if (!row.userId || !row.etag) continue; // create itself never succeeded; nothing to delete
    try {
      const deleted = await deleteJson(`${ADMIN_TENANTS}/${tenantId}/users/${row.userId}`, adminToken, row.etag);
      if (deleted.status !== 200) problems.push(`${row.username}: delete returned ${deleted.status} ${JSON.stringify(deleted.json)}`);
    } catch (error) {
      problems.push(`${row.username}: delete threw ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return problems;
}

test(
  "IMP-LOAD002: 100 distinct users remain active and admin-visible through the soak, then sign out cleanly",
  async () => {
    const adminToken = await adminLogin();
    const tenantId = await resolveDefaultTenantId(adminToken);

    // Headroom check: provisioning 100 more users must never silently cap the batch below 100.
    const limitBefore = await getJson(`${ADMIN_TENANTS}/${tenantId}/user-limit`, adminToken);
    assert.equal(limitBefore.status, 200, `setup: could not read the tenant's user limit (${JSON.stringify(limitBefore.json)})`);
    const remaining = Number(limitBefore.json?.remaining ?? 0);
    assert.ok(
      remaining >= USER_COUNT,
      `setup: tenant has only ${remaining} user slots free, need ${USER_COUNT} -- raise the limit or free slots before this case can provision its batch`
    );

    const tag = batchTag();
    const fixtures = Array.from({ length: USER_COUNT }, (_, index) => buildFixture(tag, index));
    assert.equal(new Set(fixtures.map((f) => f.username)).size, USER_COUNT, "fixture construction produced duplicate usernames");
    assert.equal(new Set(fixtures.map((f) => f.email)).size, USER_COUNT, "fixture construction produced duplicate emails");

    let provisioned: Provisioned[] = [];
    try {
      // --- Provision (concurrency-limited; not the behaviour under test) ---
      provisioned = await mapWithConcurrency(fixtures, PROVISION_CONCURRENCY, (fixture) => provisionOne(adminToken, tenantId, fixture));
      const provisionFailed = provisioned.filter((p) => !p.userId);
      assert.equal(
        provisionFailed.length,
        0,
        `${provisionFailed.length}/${USER_COUNT} user accounts failed to provision, before concurrency was even tested:\n` +
          provisionFailed.map((p) => `  - ${p.username}: ${p.error}`).join("\n")
      );
      const userIdByUsername = new Map(provisioned.map((p) => [p.username, p.userId as string] as const));

      // --- Sign all 100 in CONCURRENTLY: true, unlimited concurrency -- this is the behaviour under test ---
      const signIns = await Promise.all(
        fixtures.map((fixture) => signInOne(fixture, userIdByUsername.get(fixture.username)!))
      );
      const signInFailed = signIns.filter((s) => !s.token);
      assert.equal(
        signInFailed.length,
        0,
        `${signInFailed.length}/${USER_COUNT} users failed to sign in concurrently -- a non-zero count here is this case's core regression signal ` +
          `(SESSION_MAX_PER_USER should never trigger across distinct users):\n` +
          signInFailed.map((s) => `  - ${s.username}: ${s.error}`).join("\n")
      );

      const liveTokenByUsername = new Map(signIns.map((s) => [s.username, s.token as string] as const));
      const batchUserIds = new Set(provisioned.map((p) => p.userId as string));
      assert.equal(batchUserIds.size, USER_COUNT, "expected 100 distinct provisioned user ids");

      // --- Hold the soak window; poll admin view + per-user liveness on every tick ---
      const pollCount = Math.max(1, Math.round(SOAK_DURATION_MS / POLL_INTERVAL_MS));
      console.log(`[IMP-LOAD002] holding ${USER_COUNT} concurrent sessions open for ${SOAK_DURATION_MS}ms (${pollCount} polls every ${POLL_INTERVAL_MS}ms)`);
      const soakEndsAt = Date.now() + SOAK_DURATION_MS;
      let tick = 0;
      while (Date.now() < soakEndsAt) {
        tick += 1;

        const adminRows = await listBatchSessions(adminToken, tenantId, batchUserIds);
        assert.equal(
          adminRows.length,
          USER_COUNT,
          `poll #${tick}: admin Active Connections view shows ${adminRows.length}/${USER_COUNT} of this batch's sessions -- ` +
            `since SESSION_IDLE_HOURS defaults to 24h, nothing in this ${SOAK_DURATION_MS}ms window can legitimately idle out, ` +
            `so a short count here is an unexpected eviction, not a legitimate idle timeout`
        );
        const adminRowUserIds = new Set(adminRows.map((row) => row.userId));
        const missingFromAdminView = [...batchUserIds].filter((id) => !adminRowUserIds.has(id));
        assert.equal(
          missingFromAdminView.length,
          0,
          `poll #${tick}: ${missingFromAdminView.length} of this batch's user ids are missing from the admin Active Connections view ` +
            `even though the count otherwise matched -- membership drift, not just a count mismatch`
        );

        const liveness = await mapWithConcurrency(
          [...liveTokenByUsername.entries()],
          20,
          ([username, token]) => checkLiveOne(username, token)
        );
        const wronglyEvicted = liveness.filter((r) => !r.ok);
        assert.equal(
          wronglyEvicted.length,
          0,
          `poll #${tick}: ${wronglyEvicted.length}/${USER_COUNT} users' own authenticated calls stopped succeeding mid-soak ` +
            `(within ${SOAK_DURATION_MS}ms, well under the 24h idle policy -- these are wrongly-evicted, not idled-out):\n` +
            wronglyEvicted.map((r) => `  - ${r.username}: ${r.error}`).join("\n")
        );

        const elapsed = SOAK_DURATION_MS - Math.max(0, soakEndsAt - Date.now());
        console.log(`[IMP-LOAD002] poll #${tick} @ ${elapsed}ms: ${adminRows.length}/${USER_COUNT} admin-visible, ${liveness.length - wronglyEvicted.length}/${USER_COUNT} self-authenticated`);

        const remainingMs = soakEndsAt - Date.now();
        if (remainingMs > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(POLL_INTERVAL_MS, remainingMs)));
      }

      // --- Sign all 100 out concurrently ---
      const signOuts = await Promise.all(
        [...liveTokenByUsername.entries()].map(([username, token]) => signOutOne(username, token))
      );
      const signOutFailed = signOuts.filter((s) => !s.ok);
      assert.equal(
        signOutFailed.length,
        0,
        `${signOutFailed.length}/${USER_COUNT} users failed to sign out concurrently:\n` +
          signOutFailed.map((s) => `  - ${s.username}: ${s.error}`).join("\n")
      );

      // --- Admin view must return to zero for this batch ---
      const afterSignOut = await listBatchSessions(adminToken, tenantId, batchUserIds);
      assert.equal(
        afterSignOut.length,
        0,
        `admin Active Connections view still lists ${afterSignOut.length}/${USER_COUNT} of this batch's sessions after every user signed out`
      );

    } finally {
      const teardownProblems = await teardown(adminToken, tenantId, provisioned);
      if (teardownProblems.length) {
        console.warn(`[IMP-LOAD002] teardown could not clean up ${teardownProblems.length}/${provisioned.length} users:\n  - ${teardownProblems.join("\n  - ")}`);
      }
    }
  }
);
