// Puts the tenant's "Require authenticator" switch back to Off, and keeps trying until it is.
//
// The switch is tenant-wide: left On, every account without an authenticator (every engine worker's
// operator and administrator account included) signs in to "enrolment required" and no session, so
// the whole worker force stops (2026-12-25, 05:34 to 06:41). One PATCH in a finally was not enough:
// the administrator's session can be ended by another case's sign-out (401), Sand Bench can refuse
// with 429 under load, and with the switch On a fresh administrator sign-in needs the second step.
// Kept free of imports so tests/require-off.test.ts can drive it with fake answers.

export type Answer = { status: number; json?: unknown; retryAfterSeconds?: number };

export type RequireOffDeps = {
  /** PATCH /api/v1/settings/authenticator { require: "off" } with this token. */
  patchOff: (token: string) => Promise<Answer>;
  /** POST /api/v1/session/login as the administrator, with the standing backup code when given. */
  signInAdmin: (backupCode?: string) => Promise<Answer>;
  /** The administrator token the case already holds, if any. */
  cachedToken: () => Promise<string | null>;
  /** Forget the cached token (it was refused). */
  dropCachedToken: () => void;
  sleep: (ms: number) => Promise<void>;
};

/** The standing backup code a fresh test stack ships with (sit/cases/188, 191). Not a secret: it is the documented default. */
export const DEFAULT_STANDING_CODE = "123456";
export const ATTEMPTS = 6;

function tokenOf(answer: Answer): string | null {
  const token = (answer.json as { token?: unknown } | undefined)?.token;
  return answer.status === 200 && typeof token === "string" && token ? token : null;
}

async function freshAdminToken(deps: RequireOffDeps): Promise<{ token: string | null; why: string }> {
  const plain = await deps.signInAdmin();
  const token = tokenOf(plain);
  if (token) return { token, why: "" };
  if (plain.status !== 200) return { token: null, why: `administrator sign-in answered ${plain.status}` };
  // 200 without a token: the second step is asked for because the switch is On. The standing code answers it.
  const withCode = await deps.signInAdmin(DEFAULT_STANDING_CODE);
  const second = tokenOf(withCode);
  return second ? { token: second, why: "" } : { token: null, why: `administrator sign-in with the standing code answered ${withCode.status} without a session` };
}

/** Wait before attempt `n` (0-based): 1 s, 2 s, 4 s, 8 s, 16 s, or what a 429 asked for (at most 30 s). */
export function backoffMs(n: number, retryAfterSeconds?: number): number {
  if (retryAfterSeconds && retryAfterSeconds > 0) return Math.min(30, retryAfterSeconds) * 1000;
  return 1000 * 2 ** n;
}

/** Resolves once the switch is Off; throws, naming every refusal, when it could not be put back. */
export async function restoreRequireOff(deps: RequireOffDeps): Promise<void> {
  const refusals: string[] = [];
  let token = await deps.cachedToken().catch(() => null);
  let lastRetryAfter: number | undefined;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    if (attempt > 0) await deps.sleep(backoffMs(attempt - 1, lastRetryAfter));
    lastRetryAfter = undefined;
    if (!token) {
      const fresh = await freshAdminToken(deps).catch((e: unknown) => ({ token: null, why: String(e) }));
      token = fresh.token;
      if (!token) { refusals.push(fresh.why); continue; }
    }
    const answer = await deps.patchOff(token).catch((e: unknown): Answer => ({ status: 0, json: String(e) }));
    if (answer.status === 200) return;
    refusals.push(`switching it Off answered ${answer.status}`);
    if (answer.status === 401 || answer.status === 403) { deps.dropCachedToken(); token = null; }
    if (answer.status === 429) lastRetryAfter = answer.retryAfterSeconds;
  }
  throw new Error(
    `the "Require authenticator" switch could not be put back to Off after ${ATTEMPTS} tries (${refusals.join("; ")}). ` +
      "Every account without an authenticator, the engine's workers included, cannot sign in until it is Off again.",
  );
}
