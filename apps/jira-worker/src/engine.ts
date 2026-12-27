/**
 * The engine's HTTP API as the Jira worker uses it: ask which application a case belongs to and which environment it
 * names for itself, read the environments the engine lists, queue a run of named cases on one application and one
 * environment, wait for it, read what each case did, and clear the "known defect" triage of a case whose Jira issue is
 * closed.
 *
 * The shapes below are the ones the live engine sent (captured in tests/fixtures/jira-worker-run.json; the source of truth is
 * apps/api/src/routes/trigger.ts):
 * - `POST /api/v1/runs` answers 202 `{data: {run_id, ...}}`. A run is for one application and one environment; with a pair
 *   none of the named cases belongs to it answers 422 "No runnable cases match this application, environment and scope".
 * - `GET /api/v1/test-cases/:id` takes a case key as `:id` and has `data.application` (`{id, key, name}`, or null) and
 *   `data.environment` (the name of the environment the case is written for, a text or null).
 * - `GET /api/v1/environments` has `data[]`, one entry per environment with its `key`, `status` and `base_url` among
 *   its settings (apps/api/src/routes/environments.ts). Those three are read, and of `config` one text only:
 *   `config.deployment.state`, where the engine has a stack it looks after itself (`up`, `down`, `deploying`,
 *   `tearing_down`, `failed` or `unknown`; apps/api/src/infra.ts). Nothing else of the answer is read, and an error
 *   about the list quotes none of it.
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
 * - No run is queued on an application or an environment the client picked itself: the caller names both (`LOCAL_STACKS`).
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

/**
 * One place the worker may run the cases of an application on: the application's key in the engine, an environment on
 * this machine its cases may be queued on, and what the record calls that place. `deploy` is how a person brings up and
 * registers an environment the worker does not look after itself; it is said when the engine does not list it or it
 * does not answer.
 */
export interface LocalStack {
  application: string;
  environment: string;
  name: string;
  deploy?: string;
}

/**
 * The one place that says where the worker may run the cases of an application: one row for each environment, and the
 * first row of an application is its default. The engine itself keeps no such link (an environment has no
 * application), so a run queued on the wrong pair is refused there or runs nothing. A case of an application that is
 * not listed here is not run at all, and no case is ever run on an environment that is not in a row of its own
 * application, whatever the case names for itself: the hosted Sand Bench (`sand-bench-render`) is in no row.
 */
export const LOCAL_STACKS: readonly LocalStack[] = [
  { application: 'sand-bench', environment: 'sand-bench-local', name: 'the local Sand Bench' },
  { application: 'gavriq-test-engine', environment: 'engine-local', name: 'the local Test Engine' },
  { application: 'gavriq-test-engine', environment: 'engine-staging', name: 'the staging copy of the Test Engine', deploy: 'node deploy/engine-staging/deploy.mjs deploy' },
];

/** The default stack of an application (its first row), by its exact key; undefined for any other text. */
export const localStackOf = (application: string): LocalStack | undefined => LOCAL_STACKS.find((s) => s.application === application);

/** The row of one application and one environment, both by their exact keys; undefined when the table has no such row. */
export const stackOf = (application: string, environment: string): LocalStack | undefined =>
  LOCAL_STACKS.find((s) => s.application === application && s.environment === environment);

/** Where a case belongs, as the engine has it: its application, and the environment the case names for itself (absent: none). */
export interface CaseHome {
  application: string;
  environment?: string;
}

/**
 * One environment of the engine's list. `baseUrl` is the address its own health check is asked at (`<baseUrl>/health`):
 * only a plain http or https address is kept (`httpAddress`), without the slashes at its end; absent when the list
 * gives none. `state` is where the engine has the stack of an environment it looks after itself (`deploymentState`):
 * `up` when it runs. The engine tears such a stack down when nothing has used it for a while, and the entry stays
 * `active` all the while, so the status alone does not say that a case can run there. Absent when the entry names no
 * state (an environment the engine does not look after).
 */
export interface ListedEnvironment {
  key: string;
  status: string;
  baseUrl?: string;
  state?: string;
}

export interface Engine {
  /**
   * The key of the application a case belongs to and the environment it names for itself, as the engine has them, from
   * one request. An environment that is absent, null, empty or not a text means the case names none. Throws, naming the
   * case, when the engine does not know the case, when its answer names no application, and when it could not be asked.
   */
  homeOf(caseKey: string): Promise<CaseHome>;
  /** The environments the engine lists, from one request. Throws when the list could not be read. */
  environments(): Promise<ListedEnvironment[]>;
  /**
   * Queues a run of these cases on that application and environment and returns its run id. Throws on an empty list, a
   * missing application or environment (nothing is sent then), a refusal or an answer without a run id.
   */
  queueRun(caseKeys: string[], app: string, env: string): Promise<string>;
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

/** A key the engine could have given or could take: a text with something in it. */
const isName = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/**
 * An address the worker may ask and may keep: a text that reads as an http or https address, without the slashes at its
 * end. One that carries a user name, a password, a query or a fragment is not kept: the address is saved with the run,
 * and written as it is to the log and to the comment about an attempt that failed because it did not answer, and those
 * parts are where a secret would be.
 */
function httpAddress(value: unknown): string | undefined {
  if (!isName(value)) return undefined;
  const address = value.trim().replace(/\/+$/, '');
  try {
    const url = new URL(address);
    const plain = url.username === '' && url.password === '' && url.search === '' && url.hash === '';
    return (url.protocol === 'http:' || url.protocol === 'https:') && plain ? address : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Where the engine has the stack of an environment it looks after itself, from that environment's settings: the text
 * at `config.deployment.state`, without the spaces around it. Nothing else of the settings is read (they hold the
 * environment's variables), and anything but a text with something in it means the entry names no state.
 */
function deploymentState(config: unknown): string | undefined {
  const deployment = typeof config === 'object' && config !== null ? (config as { deployment?: unknown }).deployment : undefined;
  const state = typeof deployment === 'object' && deployment !== null ? (deployment as { state?: unknown }).state : undefined;
  return isName(state) ? state.trim() : undefined;
}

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

/** The body of an answer as text; null when it could not be read (the connection was cut, the read ran out of time). */
async function readBody(res: Response): Promise<string | null> {
  try {
    return await res.text();
  } catch {
    return null;
  }
}

async function readText(res: Response): Promise<string> {
  return (await readBody(res)) ?? '';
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

  async function queueRun(caseKeys: string[], app: string, env: string): Promise<string> {
    if (!caseKeys.length) throw new Error('queueRun needs at least one case key');
    // No place of its own to fall back on: a run on another application's environment runs none of the cases.
    if (!isName(app) || !isName(env)) throw new Error('queueRun needs the application and the environment the cases run on');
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

  /** The id of a case whose key is too long for a route parameter, found by search; null when the search does not list it. */
  async function idOfLongKey(caseKey: string): Promise<string | null> {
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
    return typeof match?.id === 'string' && match.id ? match.id : null;
  }

  async function homeOf(caseKey: string): Promise<CaseHome> {
    const unknown = `the engine does not know the case ${caseKey}, so the application it belongs to is not known`;
    const notRead = (e: unknown): Error => new Error(`the application of the case ${caseKey} could not be read from the engine: ${e instanceof Error ? e.message : String(e)}`);
    let ref = caseKey;
    if (caseKey.length > MAX_KEY_IN_PATH) {
      let id: string | null;
      try {
        id = await idOfLongKey(caseKey);
      } catch (e) {
        throw notRead(e);
      }
      if (id === null) throw new Error(unknown);
      ref = id;
    }
    let res: Response;
    try {
      res = await request(`/api/v1/test-cases/${encodeURIComponent(ref)}`);
    } catch (e) {
      throw notRead(e);
    }
    const body = await readBody(res);
    const answer = body ?? '';
    if (res.status === 404) throw new Error(unknown);
    if (!res.ok) throw notRead(`HTTP ${res.status} ${answer.slice(0, 200)}`);
    // An answer that could not be read is not an answer without an application.
    if (body === null) throw notRead(`HTTP ${res.status}, and the body of the answer could not be read`);
    let data: { application?: { key?: unknown } | null; environment?: unknown } | null | undefined;
    try {
      data = (JSON.parse(answer) as { data?: typeof data } | null)?.data;
    } catch {
      data = undefined;
    }
    const app = data?.application?.key;
    if (!isName(app)) throw new Error(`the engine's answer for the case ${caseKey} names no application`);
    // The same answer holds the environment the case names for itself; anything but a text with something in it is none.
    const env = data?.environment;
    return isName(env) ? { application: app, environment: env.trim() } : { application: app };
  }

  async function environments(): Promise<ListedEnvironment[]> {
    const notRead = (why: string): Error => new Error(`the engine's list of environments could not be read: ${why}`);
    let res: Response;
    try {
      res = await request('/api/v1/environments');
    } catch (e) {
      throw notRead(e instanceof Error ? e.message : String(e));
    }
    const body = await readBody(res);
    if (!res.ok) throw notRead(`HTTP ${res.status} ${(body ?? '').slice(0, 200)}`);
    if (body === null) throw notRead(`HTTP ${res.status}, and the body of the answer could not be read`);
    let rows: unknown;
    try {
      rows = (JSON.parse(body) as { data?: unknown } | null)?.data;
    } catch {
      rows = undefined;
    }
    // The answer holds every environment with its settings, so nothing of it is repeated in the error.
    if (!Array.isArray(rows)) throw notRead(`HTTP ${res.status}, and the answer holds no list of environments`);
    const out: ListedEnvironment[] = [];
    for (const row of rows as Array<{ key?: unknown; status?: unknown; base_url?: unknown; config?: unknown } | null>) {
      const key = typeof row === 'object' ? row?.key : undefined;
      if (!isName(key)) continue;
      const baseUrl = httpAddress(row?.base_url);
      const state = deploymentState(row?.config);
      out.push({
        key,
        status: typeof row?.status === 'string' ? row.status : '',
        ...(baseUrl === undefined ? {} : { baseUrl }),
        ...(state === undefined ? {} : { state }),
      });
    }
    return out;
  }

  async function clearTriage(caseKey: string): Promise<void> {
    let ref = caseKey;
    if (caseKey.length > MAX_KEY_IN_PATH) ref = (await idOfLongKey(caseKey)) ?? caseKey;
    const res = await request(`/api/v1/test-cases/${encodeURIComponent(ref)}/triage`, {
      method: 'PATCH',
      headers: writeHeaders,
      body: JSON.stringify({ triageStatus: 'None', linkedIssueUrl: '' }),
    });
    const answer = await readText(res);
    if (res.status === 404) return; // the case no longer exists: nothing is left to clear
    if (!res.ok) throw new Error(`could not clear the triage of ${caseKey.slice(0, 60)}: HTTP ${res.status} ${answer.slice(0, 200)}`);
  }

  return { homeOf, environments, queueRun, waitRun, clearTriage };
}

/**
 * Whether the engine has room for the worker to take a new issue, from `GET /api/v1/workers/allocation` (`data.idle`:
 * workers alive and not running anything; `data.queued`: executions waiting). Null when idle >= `minIdle` and
 * queued <= `maxQueued`; otherwise why not, in words. Never throws: an engine that cannot be asked has no room.
 */
export async function engineBusy(base: string, fetchFn: typeof fetch, minIdle: number, maxQueued: number): Promise<string | null> {
  let data: { idle?: unknown; queued?: unknown } | undefined;
  try {
    const res = await fetchFn(`${base.replace(/\/+$/, '')}/api/v1/workers/allocation`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) return `the engine's worker allocation answered HTTP ${res.status}`;
    data = ((await readJson(res)) as { data?: typeof data } | undefined)?.data;
  } catch (e) {
    return `the engine's worker allocation could not be read: ${e instanceof Error ? e.message : String(e)}`;
  }
  const { idle, queued } = data ?? {};
  if (typeof idle !== 'number' || typeof queued !== 'number') return "the engine's worker allocation holds no idle and queued counts";
  if (idle < minIdle) return `the engine has ${idle} idle worker${idle === 1 ? '' : 's'}, fewer than ${minIdle}`;
  if (queued > maxQueued) return `the engine has ${queued} runs queued, more than ${maxQueued}`;
  return null;
}
