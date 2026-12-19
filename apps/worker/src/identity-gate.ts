import { dedicatedVars, type WorkerAccount } from './identity-lane.js';

/**
 * A pinned (dedicated) worker takes no work until it has proved its own identity.
 *
 * Each local worker owns one operator and one administrator account (written to /run/gpw/identity.json by
 * scripts/gpw-accounts.mjs, in memory only). Before the worker asks the engine for anything it checks that the file is
 * present and shaped for this worker, then signs in with both accounts and signs out again. If any step fails the worker
 * claims nothing, says why in its log, and looks again shortly, so it picks work up as soon as the accounts are repaired
 * and never starts a case it cannot sign in for. Passwords are never written to the log.
 */
export type Gate = { ok: true; account: WorkerAccount } | { ok: false; reason: string };

/** Reads the identity text and checks it belongs to this worker and has the lane's own account names. */
export function parseIdentity(raw: string | null, workerId: string): Gate {
  if (raw === null) return { ok: false, reason: 'the worker identity file is missing' };
  let account: WorkerAccount;
  try { account = JSON.parse(raw) as WorkerAccount; } catch { return { ok: false, reason: 'the worker identity file is not valid' }; }
  try { dedicatedVars({}, workerId, account?.lane, account); } catch { return { ok: false, reason: 'the worker identity file does not belong to this worker and lane' }; }
  return { ok: true, account };
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; json: () => Promise<any> }>;

async function signInAndOut(fetchImpl: FetchLike, base: string, username: string, password: string, label: string): Promise<string | null> {
  const headers = { 'content-type': 'application/json' };
  let res;
  try {
    res = await fetchImpl(`${base}/api/v1/session/login`, { method: 'POST', headers, body: JSON.stringify({ username, password }), signal: AbortSignal.timeout(15000) });
  } catch { return `could not reach Sand Bench to sign in as the ${label}`; }
  const body = await res.json().catch(() => ({}));
  if (res.status !== 200 || !body?.token) return `the ${label} account could not sign in (HTTP ${res.status})`;
  if (body.mustChangePassword === true) return `the ${label} account must change its password first`;
  await fetchImpl(`${base}/api/v1/session/logout`, { method: 'POST', headers: { ...headers, authorization: `Bearer ${body.token}` }, body: '{}', signal: AbortSignal.timeout(15000) }).catch(() => undefined);
  return null;
}

/** Signs in with the worker's operator and administrator accounts. null when both work, otherwise the reason. */
export async function verifySignIn(fetchImpl: FetchLike, base: string, account: WorkerAccount): Promise<string | null> {
  return (await signInAndOut(fetchImpl, base, account.operator, account.password, 'operator'))
    ?? (await signInAndOut(fetchImpl, base, account.admin, account.adminPassword, 'administrator'));
}

export interface GateOptions {
  workerId: string;
  /** The identity file's text, or null when it is not there. */
  readIdentity: () => string | null;
  /** Where Sand Bench answers sign-ins; throws when it cannot be found. */
  signInBase: () => Promise<string>;
  fetchImpl: FetchLike;
  /** A verified identity is trusted about this long before it is checked again (default 10 minutes). */
  okForMs?: number;
  /** A failed check is repeated after about this long, doubling with each further failure that reached Sand Bench (default 30 seconds). */
  retryMs?: number;
  /** The longest pause between repeated failed checks (default 5 minutes). */
  maxRetryMs?: number;
  /** The first sign-in check waits a random time up to this long, so workers that start together do not all sign in at once (default none). */
  startJitterMs?: number;
  now?: () => number;
  /** 0 up to 1; replaced in tests so the spread of times is predictable. */
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Sand Bench signs people in slowly (a sign-in costs real processor time there), and forty workers checking at once, or
 * all failing and retrying every half minute, kept it too busy to answer: every check then timed out and the retries kept it
 * busy. So every wait here is spread by up to a fifth either way, a failed check backs off, and a worker that was verified
 * and then cannot reach Sand Bench keeps its verdict (the cases themselves report an unreachable Sand Bench), while a
 * rejected account still stops work.
 */
export function createIdentityGate(o: GateOptions) {
  const okForMs = o.okForMs ?? 10 * 60_000, retryMs = o.retryMs ?? 30_000, maxRetryMs = o.maxRetryMs ?? 5 * 60_000;
  const now = o.now ?? Date.now, random = o.random ?? Math.random, sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const spread = (ms: number) => Math.round(ms * (0.8 + 0.4 * random()));
  let last: { at: number; wait: number; result: Gate } | null = null;
  let failures = 0, firstCheck = true;
  return {
    /** The worker may claim work only when this says ok. A fresh result is reused, so polling does not sign in every few seconds. */
    async check(): Promise<Gate> {
      const t = now();
      if (last && t - last.at < last.wait) return last.result;
      let result: Gate = parseIdentity(o.readIdentity(), o.workerId);
      let wait = retryMs;
      if (result.ok) {
        if (firstCheck && o.startJitterMs) await sleep(Math.round(random() * o.startJitterMs));
        firstCheck = false;
        let reason: string | null;
        try { reason = await verifySignIn(o.fetchImpl, await o.signInBase(), result.account); }
        catch (e) { reason = `could not find where Sand Bench answers sign-ins (${(e as Error).message})`; }
        if (reason === null) { failures = 0; wait = spread(okForMs); }
        else {
          failures++;
          wait = spread(Math.min(retryMs * 2 ** (failures - 1), maxRetryMs));
          const unreachable = reason.startsWith('could not reach') || reason.startsWith('could not find where');
          // Not reaching Sand Bench says nothing about the accounts: a worker already verified keeps working until it is told otherwise.
          result = unreachable && last?.result.ok ? last.result : { ok: false, reason };
        }
      }
      last = { at: now(), wait, result };
      return result;
    },
  };
}
