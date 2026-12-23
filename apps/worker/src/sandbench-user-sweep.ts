/**
 * Sand Bench user sweep: deactivates the throwaway users test cases leave behind.
 *
 * Many Sand Bench cases create a user (a self-signup, a pentest throwaway, a user-management
 * screen check). Some never remove it, and the ones that do cannot when the worker stops the case
 * on a timeout or a cancel, because the case's own clean-up never runs. The tenant allows 400
 * users, so the leftovers fill it in a few days and every case that creates a user then fails
 * with "User limit reached".
 *
 * After a case on the local Sand Bench finishes, the worker runs this sweep, at most once per
 * SWEEP_EVERY_MS per worker (the first one at a random point inside that window, so the workers
 * do not all sign in at once). It signs in as the worker's own administrator and deactivates
 * (soft delete: signed out, name freed, audit trail kept) only a user that
 *   - is active, has no role, and is not built in or an owner;
 *   - is not a kept account (sit.load*, te-*, gpw-admin-*, admin, app-assist, owner*);
 *   - was created at least MIN_AGE_MS ago, so a running case or soak keeps its users;
 *   - carries its own creation time in its name: an 8-character base-36 or a 13-digit
 *     millisecond timestamp within two days of when it was created. That is how the cases
 *     generate unique names (uniqueName, `${prefix}-${Date.now()}`, pentest tags); a person's
 *     or a seeded account's name does not contain the moment it was made.
 *
 * Set SANDBENCH_USER_SWEEP=off to turn it off. Only environments in SANDBENCH_USER_SWEEP_ENVS
 * (default sand-bench-local) are swept. It never throws into the case that triggered it and
 * prints counts, never credentials.
 */

export const SWEEP_EVERY_MS = 30 * 60_000;
export const MIN_AGE_MS = 6 * 60 * 60_000;
export const MAX_PER_SWEEP = 200;
const STAMP_WINDOW_MS = 2 * 24 * 60 * 60_000;

const KEEP = /^(sit\.load|te-|gpw-admin|admin$|app-assist|owner)/i;

export type SandBenchUser = {
  id: string;
  username: string;
  status?: string;
  roles?: unknown[];
  builtin?: boolean;
  owner?: boolean;
  createdAt?: string;
  etag?: string;
};

/** True when `name` contains a timestamp within STAMP_WINDOW_MS of `created` (ms). */
export function nameCarriesCreationTime(name: string, created: number): boolean {
  if (!Number.isFinite(created)) return false;
  const near = (t: number) => Number.isFinite(t) && Math.abs(t - created) <= STAMP_WINDOW_MS;
  for (const m of name.matchAll(/(?<!\d)\d{13}(?!\d)/g)) if (near(Number(m[0]))) return true;
  const lower = name.toLowerCase();
  for (let i = 0; i + 8 <= lower.length; i++) {
    const part = lower.slice(i, i + 8);
    if (/^[0-9a-z]{8}$/.test(part) && near(parseInt(part, 36))) return true;
  }
  return false;
}

/** The users this sweep would deactivate, at time `now` (ms). */
export function pickLeftovers(users: SandBenchUser[], now: number): SandBenchUser[] {
  return users.filter((u) => {
    if (!u || typeof u.username !== 'string' || !u.id) return false;
    if (u.status !== 'active' || u.builtin || u.owner || (Array.isArray(u.roles) && u.roles.length)) return false;
    if (KEEP.test(u.username)) return false;
    const created = Date.parse(u.createdAt || '');
    if (!Number.isFinite(created) || now - created < MIN_AGE_MS) return false;
    return nameCarriesCreationTime(u.username, created);
  });
}

type Fetch = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

export type SweepResult = { tenant: string; candidates: number; deactivated: number; failed: number; used?: number; max?: number };

/** Signs in, deactivates the leftovers of the tenant named `tenant` (slug or id), signs out. */
export async function sweepSandBenchUsers(opts: {
  api: string;
  username: string;
  password: string;
  tenant?: string;
  now?: number;
  fetchImpl?: Fetch;
}): Promise<SweepResult> {
  const f: Fetch = opts.fetchImpl || (globalThis.fetch as unknown as Fetch);
  const base = opts.api.replace(/\/+$/, '') + '/api/v1/';
  const call = async (route: string, token?: string, body?: unknown, method = body ? 'POST' : 'GET', extra: Record<string, string> = {}) => {
    const res = await f(base + route, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`${route.replace(/users\/[^/]+$/, 'users/:id')} answered HTTP ${res.status}`);
    return res.json().catch(() => ({}));
  };
  const session = await call('session/login', undefined, { username: opts.username, password: opts.password });
  const token = session?.token;
  if (!token) throw new Error('sign-in gave no session');
  try {
    const tenants: Array<{ id: string; slug?: string }> = (await call('admin/tenants', token))?.data || [];
    const want = opts.tenant || 'default';
    const tenant = tenants.find((t) => t.id === want || t.slug === want) || tenants.find((t) => t.id === 'tenant_default');
    if (!tenant) return { tenant: want, candidates: 0, deactivated: 0, failed: 0 };
    const path = `admin/tenants/${encodeURIComponent(tenant.id)}/`;
    const users: SandBenchUser[] = (await call(path + 'users', token))?.data || [];
    const targets = pickLeftovers(users, opts.now ?? Date.now()).slice(0, MAX_PER_SWEEP);
    let deactivated = 0, failed = 0, inARow = 0;
    for (const u of targets) {
      try {
        await call(path + 'users/' + encodeURIComponent(u.id), token, undefined, 'DELETE', u.etag ? { 'if-match': u.etag } : {});
        deactivated++;
        inARow = 0;
      } catch {
        failed++;
        if (++inARow >= 3) break;
      }
    }
    const limit = await call(path + 'user-limit', token).catch(() => ({}));
    return { tenant: tenant.id, candidates: targets.length, deactivated, failed, used: limit?.used, max: limit?.maxUsers };
  } finally {
    await call('session/logout', token, {}).catch(() => undefined);
  }
}

let nextSweepAt: number | null = null;
let running = false;

/** For tests: forget when the last sweep ran. */
export function resetSweepSchedule(at: number | null = null) {
  nextSweepAt = at;
  running = false;
}

/**
 * Called by the worker after every case. Starts a sweep in the background when this environment
 * is swept and the worker's window has come round; returns the promise (or null when skipped)
 * so tests can wait for it. Never rejects.
 */
export function maybeSweepAfterCase(
  envKey: string | undefined,
  vars: Record<string, string>,
  opts: { now?: number; random?: () => number; fetchImpl?: Fetch; log?: (line: string) => void } = {},
): Promise<SweepResult | null> | null {
  if (String(process.env.SANDBENCH_USER_SWEEP || '').toLowerCase() === 'off') return null;
  const envs = (process.env.SANDBENCH_USER_SWEEP_ENVS || 'sand-bench-local').split(',').map((s) => s.trim()).filter(Boolean);
  if (!envKey || !envs.includes(envKey)) return null;
  const api = vars.api, username = vars.admin_username, password = vars.admin_password;
  if (!api || !username || !password) return null;
  const now = opts.now ?? Date.now();
  if (nextSweepAt === null) nextSweepAt = now + Math.floor((opts.random || Math.random)() * SWEEP_EVERY_MS);
  if (running || now < nextSweepAt) return null;
  running = true;
  nextSweepAt = now + SWEEP_EVERY_MS;
  const log = opts.log || ((line: string) => console.log(line));
  return sweepSandBenchUsers({ api, username, password, tenant: vars.tenant, now, fetchImpl: opts.fetchImpl })
    .then((r) => {
      log(`[sandbench-user-sweep] ${envKey}: deactivated ${r.deactivated} of ${r.candidates} leftover test user(s)${r.failed ? `, ${r.failed} failed` : ''}${r.used !== undefined ? `; tenant ${r.tenant} now uses ${r.used} of ${r.max}` : ''}`);
      return r;
    })
    .catch((e) => {
      log(`[sandbench-user-sweep] ${envKey}: skipped (${(e as Error).message})`);
      return null;
    })
    .finally(() => { running = false; });
}
