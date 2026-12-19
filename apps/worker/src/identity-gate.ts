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
  /** A verified identity is trusted this long before it is checked again (default 10 minutes). */
  okForMs?: number;
  /** A failed check is not repeated sooner than this (default 30 seconds). */
  retryMs?: number;
  now?: () => number;
}

export function createIdentityGate(o: GateOptions) {
  const okForMs = o.okForMs ?? 10 * 60_000, retryMs = o.retryMs ?? 30_000, now = o.now ?? Date.now;
  let last: { at: number; result: Gate } | null = null;
  return {
    /** The worker may claim work only when this says ok. A fresh result is reused, so polling does not sign in every few seconds. */
    async check(): Promise<Gate> {
      const t = now();
      if (last && t - last.at < (last.result.ok ? okForMs : retryMs)) return last.result;
      let result: Gate = parseIdentity(o.readIdentity(), o.workerId);
      if (result.ok) {
        try {
          const reason = await verifySignIn(o.fetchImpl, await o.signInBase(), result.account);
          if (reason) result = { ok: false, reason };
        } catch (e) { result = { ok: false, reason: `could not find where Sand Bench answers sign-ins (${(e as Error).message})` }; }
      }
      last = { at: now(), result };
      return result;
    },
  };
}
