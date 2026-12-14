/**
 * Wake-up and health gate for an environment that sleeps when idle (Render's free instances).
 *
 * The test engine and its workers always run in the local Docker; only the environment under test changes. A
 * hosted environment can be asleep, so before any case of a run is tried the worker wakes the applications and
 * checks that they answer:
 *
 *     health check  →  wake up  →  health check      (an "attempt")
 *
 * An attempt that finds every application healthy ends the gate. Otherwise the worker waits `gap_seconds` and
 * tries again, up to `attempts` times (3 attempts, 30 seconds apart, by default). If the last attempt still finds
 * an application down, the run is stopped with a labelled reason that says what failed, the likely cause and how
 * to debug and fix it (`gateFailure`).
 *
 * The gate is configured on the environment (`environments.config.wake_up`), so choosing the environment in the
 * console is all it takes: an environment without `wake_up` has no gate.
 */

export interface WakeTarget {
  /** What a person calls it ("Sand Bench API"). */
  name: string;
  /** The address that is asked for. */
  url: string;
}

export interface WakeUpConfig {
  targets: WakeTarget[];
  /** Attempts before the run is stopped. Default 3. */
  attempts?: number;
  /** Seconds between attempts. Default 30. */
  gap_seconds?: number;
  /** Seconds one request may take; a sleeping instance needs far longer than a normal answer. Default 90. */
  request_timeout_seconds?: number;
}

export interface TargetProbe {
  name: string;
  url: string;
  healthy: boolean;
  /** HTTP status when the application answered. */
  status?: number;
  /** Render's routing header (e.g. "suspend-by-user") when present. */
  routing?: string;
  /** Plain-words problem when it did not answer well. */
  problem?: string;
  ms: number;
}

export interface GateAttempt {
  attempt: number;
  before: TargetProbe[];
  /** Empty when the first check already found everything healthy. */
  after: TargetProbe[];
  healthy: boolean;
}

export interface GateOutcome {
  ok: boolean;
  attempts: GateAttempt[];
  /** One line per step, in plain words — stored as the remarks of the case results. */
  remarks: string[];
}

export interface GateDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const DEFAULTS = { attempts: 3, gap_seconds: 30, request_timeout_seconds: 90 };

/** Reads `config.wake_up`; null when the environment has no gate (or it names no applications). */
export function readWakeUp(env: { config?: Record<string, unknown> } | null | undefined): Required<WakeUpConfig> | null {
  const raw = env?.config?.wake_up as WakeUpConfig | undefined;
  if (!raw || !Array.isArray(raw.targets)) return null;
  const targets = raw.targets.filter((t) => t && typeof t.url === 'string' && /^https?:\/\//.test(t.url));
  if (!targets.length) return null;
  const num = (v: unknown, d: number, lo: number, hi: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= lo ? Math.min(n, hi) : d;
  };
  return {
    targets: targets.map((t) => ({ name: String(t.name || t.url), url: t.url })),
    attempts: Math.floor(num(raw.attempts, DEFAULTS.attempts, 1, 10)),
    gap_seconds: num(raw.gap_seconds, DEFAULTS.gap_seconds, 0, 600),
    request_timeout_seconds: num(raw.request_timeout_seconds, DEFAULTS.request_timeout_seconds, 1, 300),
  };
}

/**
 * Asks one application for its page. Healthy means it answered with a status below 400 — a redirect to a sign-in
 * page counts, because the application is up. 4xx/5xx, a refused or unresolved address, or silence until the
 * timeout means it is not.
 */
export async function probe(target: WakeTarget, timeoutMs: number, deps: GateDeps = {}): Promise<TargetProbe> {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const started = now();
  try {
    const res = await doFetch(target.url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    await res.body?.cancel().catch(() => undefined);
    const routing = res.headers.get('x-render-routing') || undefined;
    const healthy = res.status < 400;
    return {
      name: target.name, url: target.url, healthy, status: res.status, routing, ms: now() - started,
      problem: healthy ? undefined : problemFor(res.status, routing),
    };
  } catch (err) {
    return { name: target.name, url: target.url, healthy: false, ms: now() - started, problem: networkProblem(err, timeoutMs) };
  }
}

function problemFor(status: number, routing?: string): string {
  if (routing === 'suspend-by-user') return `HTTP ${status}: the service is suspended in the Render dashboard (x-render-routing: suspend-by-user)`;
  if (routing === 'no-server') return `HTTP ${status}: Render has no service at this address (x-render-routing: no-server)`;
  if (status === 429) return 'HTTP 429: the hosting edge is rate-limiting this machine';
  if (status === 502 || status === 503 || status === 504) return `HTTP ${status}: the service is still starting, or it crashed (${routing ? 'x-render-routing: ' + routing : 'no routing header'})`;
  if (status >= 500) return `HTTP ${status}: the application answered with a server error`;
  return `HTTP ${status}: the application refused the request`;
}

function networkProblem(err: unknown, timeoutMs: number): string {
  const e = err as { name?: string; message?: string; cause?: { code?: string; hostname?: string } };
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return `no answer within ${Math.round(timeoutMs / 1000)} seconds (still waking up, or hung)`;
  const code = e?.cause?.code;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `the name ${e?.cause?.hostname ?? ''} does not resolve (${code}) — wrong address, or no internet from the Docker network`.replace('  ', ' ');
  if (code === 'ECONNREFUSED') return 'connection refused (ECONNREFUSED) — nothing is listening at that address';
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') return `the connection was dropped (${code})`;
  return `${e?.message || 'request failed'}${code ? ` (${code})` : ''}`;
}

const line = (p: TargetProbe) => `${p.name}: ${p.healthy ? `healthy (HTTP ${p.status}, ${(p.ms / 1000).toFixed(1)} s)` : `NOT healthy — ${p.problem}`}`;

/** Runs the gate. Never throws: a failure is an outcome. */
export async function wakeAndCheck(cfg: Required<WakeUpConfig>, deps: GateDeps = {}): Promise<GateOutcome> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeoutMs = cfg.request_timeout_seconds * 1000;
  const attempts: GateAttempt[] = [];
  const remarks: string[] = [];

  for (let n = 1; n <= cfg.attempts; n++) {
    remarks.push(`Attempt ${n} of ${cfg.attempts}: health check before waking up.`);
    const before = await Promise.all(cfg.targets.map((t) => probe(t, timeoutMs, deps)));
    before.forEach((p) => remarks.push(`  ${line(p)}`));
    if (before.every((p) => p.healthy)) {
      attempts.push({ attempt: n, before, after: [], healthy: true });
      remarks.push('All applications are healthy — no wake-up needed.');
      return { ok: true, attempts, remarks };
    }

    // The wake-up is a request to each application that was not healthy: a sleeping instance starts on the first
    // request and answers when it is up, which is why the request is allowed so long.
    remarks.push(`Wake-up: asking ${before.filter((p) => !p.healthy).map((p) => p.name).join(', ')} to start (waiting up to ${cfg.request_timeout_seconds} seconds each).`);
    const woken = await Promise.all(
      cfg.targets.map((t, i) => (before[i]!.healthy ? Promise.resolve(before[i]!) : probe(t, timeoutMs, deps))),
    );
    woken.forEach((p, i) => { if (!before[i]!.healthy) remarks.push(`  ${line(p)}`); });

    remarks.push(`Attempt ${n} of ${cfg.attempts}: health check after waking up.`);
    const after = await Promise.all(cfg.targets.map((t) => probe(t, timeoutMs, deps)));
    after.forEach((p) => remarks.push(`  ${line(p)}`));
    const healthy = after.every((p) => p.healthy);
    attempts.push({ attempt: n, before, after, healthy });
    if (healthy) {
      remarks.push(`All applications are healthy after the wake-up (attempt ${n}).`);
      return { ok: true, attempts, remarks };
    }
    if (n < cfg.attempts) {
      remarks.push(`Still not healthy — waiting ${cfg.gap_seconds} seconds before attempt ${n + 1}.`);
      await sleep(cfg.gap_seconds * 1000);
    }
  }
  return { ok: false, attempts, remarks };
}

/**
 * The labelled reason a stopped run carries: what failed, the likely cause for each application, and how to
 * debug and fix it. `message` is the one line shown in lists; `remarks` is the full text.
 */
export function gateFailure(environmentName: string, cfg: Required<WakeUpConfig>, outcome: GateOutcome): { message: string; remarks: string[] } {
  const last = outcome.attempts[outcome.attempts.length - 1];
  const down = (last?.after.length ? last.after : last?.before ?? []).filter((p) => !p.healthy);
  const names = down.map((p) => p.name).join(', ') || 'an application';
  const message = `Run stopped before any test ran. Reason: ${names} did not become healthy in ${environmentName} after ${outcome.attempts.length} attempt(s) of wake-up and health check, ${cfg.gap_seconds} seconds apart.`;

  const cause = (p: TargetProbe): string => {
    if (p.routing === 'suspend-by-user') return 'The service is suspended. Open the Render dashboard, select the service and choose Resume.';
    if (p.routing === 'no-server') return 'There is no service at this address any more. Check the address in the environment, or redeploy the service.';
    if (p.status === 429) return 'Render is rate-limiting this machine. Wait a few minutes and run again, or raise WORKER_HTTP_MIN_INTERVAL_MS.';
    if (p.status && p.status >= 500) return 'The application started badly or crashed. Open the service logs in the Render dashboard and look for the first error after the last deploy.';
    if (p.status) return 'The application answered but refused the check. Open the address in a browser and compare with a known-good deploy.';
    if (/does not resolve/.test(p.problem || '')) return 'The address is wrong or this machine has no internet. Check the address in the environment, then run `docker compose exec test-engine-worker node -e "fetch(\'https://example.com\')"` to test the Docker network.';
    if (/no answer within/.test(p.problem || '')) return 'The free instance took longer than the wait to start. Open the address once in a browser to warm it, check the service logs on Render for a long boot, then run again.';
    return 'The address could not be reached. Check the service is deployed on Render and that this machine can reach it.';
  };

  const remarks = [
    'Reason for failure: the environment under test is not healthy, so no test was run.',
    `Environment: ${environmentName}.`,
    ...down.flatMap((p) => [
      `Application: ${p.name} (${p.url}).`,
      `What happened: ${p.problem}.`,
      `Likely cause and fix: ${cause(p)}`,
    ]),
    'How to debug: open each address above in a browser; in the Render dashboard check the service status, its Events and its Logs; run the run again once the service shows Live.',
    `What was tried: ${outcome.attempts.length} attempt(s), each a health check, a wake-up and a second health check, ${cfg.gap_seconds} seconds apart.`,
    '--- Detail of every step ---',
    ...outcome.remarks,
  ];
  return { message, remarks };
}
