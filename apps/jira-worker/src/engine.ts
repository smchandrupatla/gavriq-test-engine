/**
 * The engine's HTTP API as the Jira worker uses it: queue a run of named cases, wait for it, read what each case did, and clear
 * the "known defect" triage of a case whose Jira issue is closed.
 *
 * The shapes below are the ones the live engine sent (captured in tests/fixtures/jira-worker-run.json; the source of truth is
 * apps/api/src/routes/trigger.ts):
 * - `POST /api/v1/runs` answers 202 `{data: {run_id, ...}}`.
 * - `GET /api/v1/runs/:id` has `data.state` (queued | running | stalled | completed | cancelled), but only lists failed and
 *   inconclusive cases, so it is used for the state alone.
 * - `GET /api/v1/runs/:id/evidence` has `data.cases[{case_key, status, ...}]`: one entry per result, every status included.
 *   That is where each case's outcome is read from.
 *
 * Rules this client keeps:
 * - The worker never reads a missing or unclear answer as a pass. A timeout, a lost run, a case with no result and a status it
 *   does not know are all `inconclusive`; a case is `passed` only when it has at least one result and every result passed.
 * - `waitRun` never throws. A slow, failing or restarting engine is "busy": it keeps polling until its own deadline.
 * - The run is queued with `auto_fix` off. The worker must see the raw result, and the engine's own fixer must not rewrite a
 *   case the worker has just written; the loops' regular priority rules pick failing cases up later.
 *
 * `fetch`, the clock and the sleep are injected, so tests run without the network and without waiting.
 */

export type CaseStatus = 'passed' | 'failed' | 'skipped' | 'inconclusive';

export interface CaseResult {
  key: string;
  status: CaseStatus;
}

export interface EngineOptions {
  /** Time between looks at a run that has not finished. Default 6000. */
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Time limit of every single request. The engine answers slowly under load (a run list took 38 s). Default 90 000. */
  requestTimeoutMs?: number;
}

export interface Engine {
  /** Queues a run of these cases and returns its run id. Throws on an empty list, a refusal or an answer without a run id. */
  queueRun(caseKeys: string[], app?: string, env?: string): Promise<string>;
  /**
   * Waits up to `timeoutMin` minutes for the run to finish, then returns one result per requested case, in the requested order.
   * `caseKeys` is optional: without it the keys remembered by `queueRun` are used, and failing that the keys the evidence lists.
   */
  waitRun(runId: string, timeoutMin: number, caseKeys?: string[]): Promise<CaseResult[]>;
  /** Resets the triage of a case (status None, issue link cleared). A case that no longer exists is not an error. */
  clearTriage(caseKey: string): Promise<void>;
}

/** How bad a result is; the worst of a case's results is the case's result. */
const SEVERITY: Record<CaseStatus, number> = { passed: 0, skipped: 1, inconclusive: 2, failed: 3 };

/** Keys longer than this are refused by the engine as a route parameter, so they are patched by id (as scripts/link-known-defects.mjs does). */
const MAX_KEY_IN_PATH = 90;

const unique = (keys: string[]): string[] => [...new Set(keys)];

function normalise(status: unknown): CaseStatus {
  return status === 'passed' || status === 'failed' || status === 'skipped' ? status : 'inconclusive';
}

/** The `{case_key, status}` pairs of an evidence answer, or null when the answer is not an evidence list. */
function readCases(body: unknown): Array<{ key: string; status: CaseStatus }> | null {
  const cases = (body as { data?: { cases?: unknown } } | null | undefined)?.data?.cases;
  if (!Array.isArray(cases)) return null;
  const out: Array<{ key: string; status: CaseStatus }> = [];
  for (const c of cases as Array<{ case_key?: unknown; status?: unknown } | null>) {
    const key = c?.case_key;
    if (typeof key === 'string' && key) out.push({ key, status: normalise(c?.status) });
  }
  return out;
}

/** Worst-wins over all results of each requested case; a requested case with no result is inconclusive. */
function resultsFor(requested: string[], cases: Array<{ key: string; status: CaseStatus }>): CaseResult[] {
  const worst = new Map<string, CaseStatus>();
  for (const c of cases) {
    const seen = worst.get(c.key);
    if (seen === undefined || SEVERITY[c.status] > SEVERITY[seen]) worst.set(c.key, c.status);
  }
  const keys = requested.length ? requested : [...worst.keys()];
  return keys.map((key) => ({ key, status: worst.get(key) ?? 'inconclusive' }));
}

const allInconclusive = (keys: string[]): CaseResult[] => keys.map((key) => ({ key, status: 'inconclusive' }));

async function readText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '';
  }
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return JSON.parse(await res.text());
  } catch {
    return undefined;
  }
}

export function makeEngine(base: string, fetchFn: typeof fetch = fetch, opts: EngineOptions = {}): Engine {
  const root = base.replace(/\/+$/, '');
  // A poll interval that is not a positive number (0 would spin, NaN or Infinity would never come back) is the default.
  const pollMs = typeof opts.pollMs === 'number' && Number.isFinite(opts.pollMs) && opts.pollMs > 0 ? opts.pollMs : 6000;
  const requestTimeoutMs = opts.requestTimeoutMs ?? 90_000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = opts.now ?? Date.now;
  /** The keys each queued run was asked for. A restarted worker has lost this; it passes the keys to waitRun instead. */
  const remembered = new Map<string, string[]>();

  const request = (path: string, init: RequestInit = {}): Promise<Response> =>
    fetchFn(`${root}${path}`, { ...init, signal: AbortSignal.timeout(requestTimeoutMs) });

  const writeHeaders = { 'content-type': 'application/json', 'x-actor-id': 'jira-worker' };

  async function queueRun(caseKeys: string[], app = 'sand-bench', env = 'sand-bench-local'): Promise<string> {
    if (!caseKeys.length) throw new Error('queueRun needs at least one case key');
    const keys = unique(caseKeys);
    const res = await request('/api/v1/runs', {
      method: 'POST',
      headers: writeHeaders,
      body: JSON.stringify({
        application: app,
        environment: env,
        scope: { case_keys: keys },
        trigger_source: 'jira-worker',
        requested_by: 'jira-worker',
        metadata: { priority_tier: 3, auto_fix: { enabled: false } },
      }),
    });
    const answer = await readText(res);
    if (!res.ok) throw new Error(`the engine did not queue the run: HTTP ${res.status} ${answer.slice(0, 200)}`);
    let runId: unknown;
    try {
      runId = (JSON.parse(answer) as { data?: { run_id?: unknown } } | null)?.data?.run_id;
    } catch {
      runId = undefined;
    }
    if (typeof runId !== 'string' || !runId) throw new Error(`the engine queued the run but sent no run id: ${answer.slice(0, 200)}`);
    remembered.set(runId, keys);
    return runId;
  }

  /** One look at the run: 'done' (completed or cancelled), 'missing' (404) or 'busy' (anything else, including every failure). */
  async function lookAt(runId: string): Promise<'done' | 'missing' | 'busy'> {
    let res: Response;
    try {
      res = await request(`/api/v1/runs/${encodeURIComponent(runId)}`);
    } catch {
      return 'busy';
    }
    if (res.status === 404) {
      await readText(res);
      return 'missing';
    }
    if (!res.ok) {
      await readText(res);
      return 'busy';
    }
    const state = ((await readJson(res)) as { data?: { state?: unknown } } | null | undefined)?.data?.state;
    return state === 'completed' || state === 'cancelled' ? 'done' : 'busy';
  }

  async function readEvidence(runId: string): Promise<Array<{ key: string; status: CaseStatus }> | null> {
    try {
      const res = await request(`/api/v1/runs/${encodeURIComponent(runId)}/evidence`);
      if (!res.ok) {
        await readText(res);
        return null;
      }
      return readCases(await readJson(res));
    } catch {
      return null;
    }
  }

  async function waitRun(runId: string, timeoutMin: number, caseKeys?: string[]): Promise<CaseResult[]> {
    const keys = unique(caseKeys ?? remembered.get(runId) ?? []);
    const limitMs = Number.isFinite(timeoutMin) ? Math.max(0, timeoutMin) * 60_000 : 0;
    const deadline = now() + limitMs;
    // Never sleep past the deadline: it is then overshot by at most the one request that is under way, not by a whole poll.
    const pause = (): Promise<void> => sleep(Math.min(pollMs, Math.max(0, deadline - now())));

    let notFound = 0;
    for (;;) {
      const seen = await lookAt(runId);
      notFound = seen === 'missing' ? notFound + 1 : 0;
      if (seen === 'done') break;
      if (notFound >= 3) return allInconclusive(keys);
      if (now() >= deadline) return allInconclusive(keys);
      await pause();
    }

    // The run is over. A finished run is read even if the deadline passed while it finished; only a failure to read it is bounded.
    for (;;) {
      const cases = await readEvidence(runId);
      if (cases) return resultsFor(keys, cases);
      if (now() >= deadline) return allInconclusive(keys);
      await pause();
    }
  }

  async function clearTriage(caseKey: string): Promise<void> {
    let ref = caseKey;
    if (caseKey.length > MAX_KEY_IN_PATH) {
      const res = await request(`/api/v1/test-cases?q=${encodeURIComponent(caseKey)}&limit=5`);
      const answer = await readText(res);
      if (!res.ok) throw new Error(`could not look up ${caseKey.slice(0, 60)}...: HTTP ${res.status} ${answer.slice(0, 200)}`);
      let found: unknown;
      try {
        found = (JSON.parse(answer) as { data?: unknown } | null)?.data;
      } catch {
        throw new Error(`could not look up ${caseKey.slice(0, 60)}...: the engine's answer was not JSON: ${answer.slice(0, 200)}`);
      }
      const match = Array.isArray(found) ? (found as Array<{ id?: unknown; key?: unknown } | null>).find((c) => c?.key === caseKey) : undefined;
      if (typeof match?.id === 'string' && match.id) ref = match.id;
    }
    const res = await request(`/api/v1/test-cases/${encodeURIComponent(ref)}/triage`, {
      method: 'PATCH',
      headers: writeHeaders,
      body: JSON.stringify({ triageStatus: 'None', linkedIssueUrl: '' }),
    });
    const answer = await readText(res);
    if (res.status === 404) return; // the case no longer exists: nothing is left to clear
    if (!res.ok) throw new Error(`could not clear the triage of ${caseKey.slice(0, 60)}: HTTP ${res.status} ${answer.slice(0, 200)}`);
  }

  return { queueRun, waitRun, clearTriage };
}
