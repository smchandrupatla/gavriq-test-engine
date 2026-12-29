#!/usr/bin/env tsx
/**
 * GAVRIQ Test Engine — Execution Worker
 * Dispatches to Selenium, Playwright, HTTP, Performance, or SIT file runners.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { runSelenium } from './runners/selenium.js';
import { runPlaywright, browserUnavailableReason } from './runners/playwright.js';
import { runHttp } from './runners/http.js';
import { missingRequiredVars, validateCaseShape } from './case-shape.js';
import { dedicatedVars, withIdentityLane } from './identity-lane.js';
import { createIdentityGate } from './identity-gate.js';
import { runPerformance } from './runners/performance.js';
import { runSit, runSitGroup, isSitScript, sitSourceRoot, sitTestOf, browsersOff } from './runners/sit.js';
import { runE2E } from './runners/e2e.js';
import { waitCredit } from './runners/rate-limit.js';
import { createCaseDeadline } from './case-deadline.js';
import { caseLimitMs } from './case-limit.js';
import { failedJobCompletion } from './job-failure.js';
import { closeBrowserPool, sweepStaleBrowserTemp } from './runners/playwright.js';
import { ensureEvidence, evidencePreflight, publishEvidence, redactText, secretValues } from './evidence.js';
import { gateFailure, readWakeUp, wakeAndCheck } from './env-gate.js';
import { runEndurance, type EndurancePassState } from './endurance.js';
import { hasGuidance, reviewBatch, type ReviewInput } from './qa-analysis.js';
import { prepareAssignment } from './gpw-roles.js';
import { verifyDispatch } from './gpw-dispatch.js';
import { runOutcome } from './run-outcome.js';
import { maybeSweepAfterCase } from './sandbench-user-sweep.js';
import { FORWARD, forwardPort, parseRoutes, reachableFrom } from './loopback.js';
import { TRY_TIMEOUT_MS, withRetry } from './retry.js';
import { ADMIN_POOL_SIZE, POOL_SIZE, hashSlot } from '../../api/src/catalog/user-pool.js';

const API = process.env.TEST_ENGINE_API || 'http://127.0.0.1:8787';
const pinnedHost = process.env.GPW_DEDICATED_LOCAL === '1' && process.env.HOSTNAME;
const WORKER_ID = process.env.WORKER_ID || `worker-${pinnedHost || randomUUID().slice(0, 8)}`;
const POLL_MS = Number(process.env.WORKER_POLL_MS || 4000);
const DEFAULT_BASE_URL = process.env.TARGET_BASE_URL || 'http://127.0.0.1:8001';
const WORKER_API_KEY = process.env.WORKER_API_KEY || '';
function viewerToken(): string | undefined {
  const file = '/run/secrets/sb-viewer/token';
  return process.env.SB_DBVIEWER_TOKEN || (existsSync(file) ? readFileSync(file, 'utf8').trim() : undefined);
}
/** How often a running job asks whether it has been cancelled. */
const CANCEL_POLL_MS = Number(process.env.WORKER_CANCEL_POLL_MS || 5000);
/**
 * How many runs this worker services in parallel. The poll loop keeps claiming
 * queued runs until this many are in flight; it stops claiming until one finishes.
 * The register call publishes this as `max_concurrency` so the console shows what
 * the worker will actually accept.
 */
const SIGN_OF_LIFE_MS = Number(process.env.WORKER_SIGN_OF_LIFE_MS || 30_000);
const MAX_CONCURRENCY = Number(process.env.WORKER_MAX_CONCURRENCY || 3);
/** WORKER_BROWSERS=off: this worker has no browser (the embedded worker on Render's 512 MB plan), so browser cases are skipped, not crashed. */
const BROWSERS_OFF = browsersOff();

/**
 * What this worker can run. WORKER_CAPABILITIES (comma separated) narrows it: a browser worker for the GUI
 * cases is started without "sit", so the engine does not hand it SIT executions (those need the SIT toolchain,
 * and a browser-driver mismatch would fail them for a reason that has nothing to do with the application).
 */
const CAPABILITIES: string[] = process.env.WORKER_CAPABILITIES
  ? process.env.WORKER_CAPABILITIES.split(',').map((c) => c.trim()).filter(Boolean)
  : BROWSERS_OFF
    ? ['http', 'rest', 'api', 'performance', 'load', 'sit', 'out_of_container', 'in_container', 'smoke']
    : [
        'selenium', 'playwright', 'http', 'rest', 'api', 'performance', 'load', 'sit', 'e2e',
        'out_of_container', 'in_container', 'ui', 'smoke',
      ];

/**
 * Inside a container "127.0.0.1"/"localhost" is the worker itself, not the
 * machine the deployment under test is published on. Environments written for
 * a host worker (local-dev, sand-bench-local, engine-local) would therefore
 * fail every case with "fetch failed" when a containerized worker claims the
 * job. Such targets are re-pointed at the host gateway so any environment
 * selected in the console runs on whichever worker is online.
 * WORKER_LOOPBACK_HOST overrides the gateway name; set it to "off" to disable. WORKER_LOOPBACK_ROUTES sends chosen host
 * ports straight to a container on a shared Docker network instead (loopback.ts).
 */
const IN_CONTAINER = process.env.WORKER_IN_CONTAINER
  ? process.env.WORKER_IN_CONTAINER === 'true'
  : existsSync('/.dockerenv');
const LOOPBACK_HOST = process.env.WORKER_LOOPBACK_HOST || (IN_CONTAINER ? 'host.docker.internal' : '');

const LOOPBACK_ROUTES = parseRoutes(process.env.WORKER_LOOPBACK_ROUTES);
if (LOOPBACK_HOST && LOOPBACK_HOST !== 'off') {
  for (const [port, target] of LOOPBACK_ROUTES) if (target === FORWARD) forwardPort(Number(port), LOOPBACK_HOST);
}

function reachable(value: string): string {
  return reachableFrom(value, LOOPBACK_HOST, LOOPBACK_ROUTES);
}

function headers(): Record<string, string> {
  const h: Record<string, string> = { 'content-type': 'application/json' };
  if (WORKER_API_KEY) h['x-worker-key'] = WORKER_API_KEY;
  return h;
}

/** The claim this worker holds on each execution it is running: sent with every call about it, so the engine can tell its answers from those of a worker the run was taken from. */
const claims = new Map<string, string>();
function claimHeader(path: string): Record<string, string> {
  const claim = claims.get(/^\/api\/v1\/executions\/([^/]+)\//.exec(path)?.[1] ?? '');
  return claim ? { 'x-execution-claim': claim } : {};
}

async function api(path: string, opts: RequestInit = {}) {
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: { ...headers(), ...claimHeader(path), ...(opts.headers || {}) },
  });
  if (res.status === 204) return null;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(typeof body === 'object' ? JSON.stringify(body) : String(body)) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return body;
}

/** Total waiting between tries of one call: about the time an engine restart takes. */
const RETRY_BUDGET_MS = Number(process.env.WORKER_RETRY_BUDGET_MS || 120_000);

/**
 * For the calls that record a verdict or close a run, and the reads a run cannot
 * start without. A control plane that is busy or restarting (no answer, a
 * timeout, a 5xx / 408 / 429) is asked again (retry.ts), so a case that ran
 * does not lose its result and an execution is not left "running" for the
 * abandoned-run sweep to mark as an error. An answer that says no — a cancelled
 * run, a result the evidence gate refuses — is final and is not repeated.
 */
async function apiDurable(path: string, opts: RequestInit = {}) {
  if (path.endsWith('/results')) opts = { ...opts, headers:{ ...opts.headers, 'x-result-delivery':randomUUID() } };
  return withRetry(() => api(path, { ...opts, signal: AbortSignal.timeout(TRY_TIMEOUT_MS) }), RETRY_BUDGET_MS);
}

/** `resume`: this process is still running its jobs, the engine only lost its record of the worker. */
async function register(resume = false) {
  await api('/api/v1/workers/register', {
    method: 'POST',
    body: JSON.stringify({
      id: WORKER_ID,
      name: `GPW ${WORKER_ID}`,
      capabilities: [...new Set([...CAPABILITIES, 'gpw.context', ...reviewCapabilities])],
      labels: { kind: 'multi', runtime: 'node' },
      max_concurrency: MAX_CONCURRENCY,
      ...(resume ? { resume: true } : {}),
    }),
  });
  console.log(`[worker ${WORKER_ID}] registered at ${API}`);
}

async function heartbeat() {
  try {
    await api(`/api/v1/workers/${WORKER_ID}/heartbeat`, { method: 'POST', body: '{}' });
  } catch (err) {
    console.warn('[heartbeat]', (err as Error).message);
    // The engine does not know this worker (its database was reset or replaced): sign up again, or it would be invisible for ever.
    if ((err as { status?: number }).status === 404) await register(true).catch((e) => console.warn('[register]', (e as Error).message));
  }
}

async function fetchTestCase(id: string) {
  // Retried: an engine that is busy answers late or not at all, and a case that could not be
  // read must never be run as something else (see runJob: a missing case is an error).
  try {
    return (await apiDurable(`/api/v1/test-cases/${id}`))?.data ?? null;
  } catch {
    return null;
  }
}

/** null only when the run names no environment. One that cannot be read is an error: its cases must never run against the default address, which belongs to another application. */
async function fetchEnvironment(id: string | null | undefined) {
  if (!id) return null;
  let last = 'no answer';
  try {
    const res = await apiDurable(`/api/v1/environments/${id}`);
    if (res?.data) return res.data;
  } catch (err) {
    last = (err as Error).message;
  }
  throw new Error(`Could not read the environment of this run, so nothing was run: ${last.slice(0, 200)}`);
}

type EngineSettings = {
  // The /api/v1/settings endpoint publishes per-type timeouts as whole seconds
  // under this key (see apps/api/src/routes/settings.ts). The DB column is in
  // minutes, but what the worker SEES is seconds.
  test_type_timeout_seconds?: Record<string, number>;
  // Historical: an older worker build read minutes. Kept here so a stale
  // settings row still resolves on a rolling redeploy.
  test_type_timeout_minutes?: Record<string, number>;
  consecutive_failure_limit?: number;
};
const DEFAULT_FAILURE_LIMIT = 20;

async function fetchSettings(): Promise<EngineSettings> {
  try {
    const res = await apiDurable('/api/v1/settings');
    return res?.data || {};
  } catch (err) {
    console.warn('[worker] could not load settings, using defaults (24h timeout, 20 consecutive failures):', (err as Error).message);
    return {};
  }
}

/**
 * A time limit as a person reads it: "30 seconds", "1 minute", "1 minute 30 seconds".
 * Rounding a 30-second limit to minutes used to report it as "1 minute(s)".
 */
export function spanText(ms: number): string {
  const total = Math.max(1, Math.round(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  return [h ? part(h, 'hour') : '', m ? part(m, 'minute') : '', s ? part(s, 'second') : ''].filter(Boolean).join(' ');
}

function failureLimitOf(settings: EngineSettings): number {
  const n = settings.consecutive_failure_limit;
  return Number.isInteger(n) && (n as number) > 0 ? (n as number) : DEFAULT_FAILURE_LIMIT;
}

type RunnerResult = {
  status: string;
  verdict?: string;
  duration_ms: number;
  message: string;
  classification?: string | null;
  metrics?: Record<string, unknown>;
  evidence?: any[];
  /** Raw runner output (SIT TAP), turned into log evidence when the runner wrote no file of its own. */
  output?: string;
  /** What happened, in plain words — one line per step, then the outcome; stored on the result as its remarks. */
  remarks?: string[];
};

/**
 * Variables shared with runners: environment config.vars verbatim, plus any
 * config.secret_env entries resolved from this worker's process environment
 * (the DB stores which env var holds a secret, never the secret itself).
 *
 * Per-worker user pool: when the environment carries the pool credentials
 * (`pool_user_<slot>` / `pool_pass_<slot>` on cfg.vars or cfg.secret_env),
 * each worker is pinned deterministically to one slot (hash of WORKER_ID
 * modulo POOL_SIZE). The pin surfaces as four vars every case can reference:
 *   worker_slot       the 0..POOL_SIZE-1 slot index for this worker
 *   worker_user       the username at that slot
 *   worker_pass       the password at that slot
 *   worker_token_var  the token key where a login step should save its token
 *                     (so later steps can send `{{ {{worker_token_var}} }}`
 *                     — or more usually, the catalog uses a login helper
 *                     that reads this and writes to vars[token_var] after).
 * Scaling `--scale test-engine-worker=N` with N <= POOL_SIZE therefore gives
 * N distinct identities, so Sand Bench's one-session-per-user rule does not
 * invalidate another worker's login mid-run.
 */
function buildVars(env: any): Record<string, string> {
  const vars: Record<string, string> = {};
  const cfg = env?.config || {};
  for (const [k, v] of Object.entries(cfg.vars || {})) vars[k] = reachable(String(v));
  for (const [k, envName] of Object.entries(cfg.secret_env || {})) {
    const resolved = process.env[String(envName)];
    if (resolved !== undefined) vars[k] = resolved;
  }
  // Pin this worker to a pool slot and expose it to cases. If the matching
  // pool_user_<slot> / pool_pass_<slot> vars are present on this env, mirror
  // them under the generic worker_user / worker_pass keys.
  const uSlot = hashSlot(WORKER_ID, POOL_SIZE);
  const aSlot = hashSlot(`${WORKER_ID}:admin`, ADMIN_POOL_SIZE);
  vars.worker_id = WORKER_ID;
  vars.worker_slot = String(uSlot);
  vars.worker_admin_slot = String(aSlot);
  vars.worker_token_var = `token_u${uSlot}`;
  vars.worker_admin_token_var = `token_a${aSlot}`;
  const uu = vars[`pool_user_${uSlot}`];
  const up = vars[`pool_pass_${uSlot}`];
  if (uu !== undefined) vars.worker_user = uu;
  if (up !== undefined) vars.worker_pass = up;
  const au = vars[`pool_admin_${aSlot}`];
  const ap = vars[`pool_adminpass_${aSlot}`];
  if (au !== undefined) vars.worker_admin = au;
  if (ap !== undefined) vars.worker_adminpass = ap;
  return vars;
}

function executionVars(env: any, lane: unknown) {
  const vars = buildVars(env);
  if (!pinnedHost || env?.key !== 'sand-bench-local') return withIdentityLane(vars,lane);
  const account = JSON.parse(readFileSync('/run/gpw/identity.json','utf8'));
  return dedicatedVars(vars,WORKER_ID,lane,account);
}

/**
 * The user sweep the last case started. It signs the shared administrator out at its end, which ends that account's
 * every session, so the next case waits for it (`await sweep`) instead of being signed out partway through.
 */
let sweep: Promise<unknown> | null = null;

async function executeCase(tc: any, baseUrl: string, env: any, headlessOverride?: boolean, signal?: AbortSignal, lane?: unknown): Promise<RunnerResult> {
  try {
    return await executeCaseOnce(tc, baseUrl, env, headlessOverride, signal, lane);
  } finally {
    // Deactivates the throwaway users cases leave behind (timed-out ones included), at most
    // once per half hour per worker, while this case's result is recorded: see sandbench-user-sweep.ts.
    try { sweep = maybeSweepAfterCase(env?.key, executionVars(env, lane)) ?? sweep; } catch { /* no account: nothing to sweep with */ }
  }
}

async function executeCaseOnce(tc: any, baseUrl: string, env: any, headlessOverride?: boolean, signal?: AbortSignal, lane?: unknown): Promise<RunnerResult> {
  const method = (tc?.execution_method || 'selenium').toLowerCase();
  const script = tc?.script || '';
  const rules = tc?.validation_rules || {};
  const vars = executionVars(env,lane);

  const needs = missingRequiredVars(tc, vars);
  if (needs.length) {
    const remark = `Skipped before anything was sent: this case needs an environment that sets ${needs.join(', ')}, and ${env?.key || 'this environment'} does not.`;
    return { status: 'skipped', verdict: undefined, duration_ms: 0, message: remark, classification: 'environment_problem', metrics: {}, evidence: [], remarks: [remark] };
  }

  // Atomic-contract pre-flight: refuse to run a case that references a var
  // it cannot resolve. Keeps the worker from executing a half-defined case
  // against a shared environment.
  const shapeProblem = validateCaseShape(tc, vars);
  if (shapeProblem) {
    return {
      status: 'failed',
      verdict: 'fail',
      duration_ms: 0,
      message: shapeProblem.slice(0, 500),
      classification: 'atomic_contract_violation',
      metrics: {},
      evidence: [],
      remarks: [`Pre-flight: ${shapeProblem}.`],
    };
  }

  const viewport =
    rules.viewport && Number(rules.viewport.width) > 0
      ? { width: Number(rules.viewport.width), height: Number(rules.viewport.height) || 800 }
      : undefined;
  // Priority: an explicit per-run request (execution.metadata.headless) beats
  // the case's own validation_rules.headless, which beats each runner's default.
  const headless =
    typeof headlessOverride === 'boolean' ? headlessOverride : typeof rules.headless === 'boolean' ? rules.headless : undefined;

  const cleanupSteps = Array.isArray(rules.cleanup_steps) ? rules.cleanup_steps : [];
  const withCleanup = async (result: RunnerResult): Promise<RunnerResult> => {
    if (!cleanupSteps.length) return result;
    const cleanup = await runHttp({
      baseUrl,
      vars,
      cleanupSteps,
      cleanupTimeoutSeconds: Number(rules.cleanup_timeout_seconds) > 0 ? Number(rules.cleanup_timeout_seconds) : 30,
    });
    if (cleanup.status === 'passed') return { ...result, evidence: [...(result.evidence || []), ...(cleanup.evidence || [])] };
    const status = result.status === 'passed' || result.status === 'skipped' ? 'failed' : result.status;
    return {
      ...result,
      status,
      verdict: status === 'skipped' ? undefined : 'fail',
      classification: cleanup.classification || 'cleanup_failure',
      message: `${result.message}; cleanup failed: ${cleanup.message}`.slice(0, 900),
      remarks: [...(result.remarks || [result.message]), `Cleanup failed: ${cleanup.message}.`],
      evidence: [...(result.evidence || []), ...(cleanup.evidence || [])],
    };
  };

  // Every runner branch below funnels through runCase() so cleanup is always
  // attempted — even if the runner (or anything between the call and the
  // wrap) throws. The atomic contract requires it (see
  // .github/skills/test-case-lifecycle/SKILL.md, authoring step 4).
  const runCase = async (body: () => Promise<RunnerResult>): Promise<RunnerResult> => {
    let result: RunnerResult;
    try {
      result = await body();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      result = {
        status: 'failed',
        verdict: 'fail',
        duration_ms: 0,
        message: msg.slice(0, 500),
        classification: 'infrastructure_failure',
        metrics: {},
        evidence: [],
      };
    }
    return withCleanup(result);
  };

  // Imported SIT catalog entries
  if (isSitScript(script) || method === 'sit') {
    return runCase(async () => {
      const r = await runSit({
        script,
        baseUrl,
        vars,
        timeoutSeconds: tc?.timeout_seconds || 120,
        signal,
        // The suite of the commit deployed on this environment, when the worker has it.
        sourceRoot: sitSourceRoot(env?.config?.deployment?.commit),
      });
      return {
        status: r.status === 'skipped' ? 'skipped' : r.status,
        verdict: r.status === 'passed' ? 'pass' : 'fail',
        duration_ms: r.duration_ms,
        message: r.message,
        remarks: r.remarks,
        classification: r.classification || null,
        metrics: r.metrics || {},
        // Screenshots and notes the SIT file saved (sit/lib saveShot); the TAP log is added to them.
        evidence: r.evidence || [],
        output: r.output,
      };
    });
  }

  const common = {
    script: script || undefined,
    baseUrl,
    timeoutSeconds: tc?.timeout_seconds || 30,
    steps: Array.isArray(tc?.steps) && tc.steps.length ? tc.steps : undefined,
    vars,
  };

  if (BROWSERS_OFF && (method === 'playwright' || method === 'e2e' || method === 'selenium' || method === 'ui')) {
    return runCase(async () => ({
      status: 'skipped',
      verdict: undefined,
      duration_ms: 0,
      message: `Needs a browser (${method}); this worker runs without one (WORKER_BROWSERS=off)`,
      classification: 'environment_problem',
      metrics: {},
      evidence: [],
    }));
  }

  // A browser or an agent model this worker does not have is an environment gap: report the case as skipped,
  // with the reason, so it is not counted as an application failure and no defect is logged for it.
  const missing =
    method === 'playwright' || method === 'selenium' || method === 'ui'
      ? browserUnavailableReason(rules.browser)
      : method === 'e2e' && !process.env.E2E_MODEL_BASE_URL
        ? 'No agent model is configured on this worker (E2E_MODEL_BASE_URL is not set)'
        : null;
  if (missing) {
    return runCase(async () => ({
      status: 'skipped',
      verdict: undefined,
      duration_ms: 0,
      message: `Skipped: ${missing}`,
      classification: 'environment_problem',
      metrics: {},
      evidence: [],
    }));
  }

  if (method === 'playwright') {
    return runCase(async () => {
      const r = await runPlaywright({
        ...common,
        browser: rules.browser || 'chromium',
        viewport,
        headless,
        signal,
        extraHttpHeaders: rules.extra_http_headers && typeof rules.extra_http_headers === 'object' ? rules.extra_http_headers : undefined,
      });
      return {
        status: r.status,
        verdict: r.status === 'passed' ? 'pass' : 'fail',
        duration_ms: r.duration_ms,
        message: r.message,
        remarks: r.remarks,
        classification: r.classification || null,
        metrics: r.metrics || {},
        evidence: r.evidence || [],
      };
    });
  }

  if (method === 'e2e') {
    return runCase(async () => {
      const r = await runE2E({
        baseUrl,
        steps: Array.isArray(tc?.steps) && tc.steps.length ? tc.steps : undefined,
        vars,
        timeoutSeconds: tc?.timeout_seconds || 180,
        signal,
        // Pin the e2e runDir to the case key so the agent's plan cache survives
        // across runs — the first-run plan is paid once, then replays are fast.
        caseKey: tc?.key,
      });
      return {
        status: r.status,
        verdict: r.status === 'passed' ? 'pass' : 'fail',
        duration_ms: r.duration_ms,
        message: r.message,
        remarks: r.remarks,
        classification: r.classification || null,
        metrics: r.metrics || {},
        evidence: r.evidence || [],
      };
    });
  }

  if (method === 'http' || method === 'rest' || method === 'api') {
    // runHttp already runs cleanupSteps itself, so skip the wrapper here —
    // double-firing would try to delete already-deleted resources.
    try {
      const r = await runHttp({
        ...common,
        signal,
        cleanupSteps: Array.isArray(rules.cleanup_steps) ? rules.cleanup_steps : undefined,
        cleanupTimeoutSeconds: Number(rules.cleanup_timeout_seconds) > 0 ? Number(rules.cleanup_timeout_seconds) : 30,
      });
      return {
        status: r.status,
        verdict: r.status === 'passed' ? 'pass' : 'fail',
        duration_ms: r.duration_ms,
        message: r.message,
        remarks: r.remarks,
        classification: r.classification || null,
        metrics: r.metrics || {},
        evidence: (r as { evidence?: any[] }).evidence || [],
      };
    } catch (err) {
      // Crash before runHttp's own cleanup could run: attempt it from here.
      const msg = err instanceof Error ? err.message : String(err);
      return withCleanup({
        status: 'failed',
        verdict: 'fail',
        duration_ms: 0,
        message: msg.slice(0, 500),
        classification: 'infrastructure_failure',
        metrics: {},
        evidence: [],
      });
    }
  }

  if (method === 'performance' || method === 'load' || method === 'k6' || method === 'endurance' || method === 'soak') {
    return runCase(async () => {
      const r = await runPerformance({
        baseUrl,
        vars,
        script: tc?.script,
        url: rules.url,
        path: rules.path || '/health',
        method: rules.method || 'GET',
        concurrency: rules.concurrency || 5,
        requests: rules.requests || 20,
        durationSeconds: Number(rules.duration_seconds) > 0 ? Number(rules.duration_seconds) : undefined,
        // Pacing: at most this many requests started per second across all senders; unset = no pause.
        requestsPerSecond: Number(rules.requests_per_second) > 0 ? Number(rules.requests_per_second) : undefined,
        timeoutSeconds: tc?.timeout_seconds || 15,
        // Catalog may pass explicit headers (e.g. content-type) + a JSON body
        // for POST benchmarks (session/login, events/emit, ...). Both pass
        // through to runPerformance verbatim; the runner templates {{var}}s
        // in the url already — body + headers are value-objects so callers
        // can set them literally.
        headers: rules.headers || undefined,
        signIn: rules.sign_in === 'admin' ? 'admin' : rules.sign_in === true,
        viewerCatalogue: rules.viewer_catalogue === true ? {
          origin: process.env.SB_DBVIEWER_ORIGIN || (IN_CONTAINER ? 'http://host.docker.internal:8090' : 'http://127.0.0.1:8090'),
          token: viewerToken(),
        } : undefined,
        body: rules.body !== undefined ? rules.body : undefined,
        // Status that counts as "the responder answered correctly" — perf
        // engineer's hook for benchmarking the 401/404 responders where
        // a non-2xx is the expected shape.
        expectStatus: rules.expect_status,
        sla: rules.sla || { p95_ms: 2000, error_rate_pct: 5 },
        signal,
      });
      return {
        status: r.status,
        verdict: r.status === 'passed' ? 'pass' : 'fail',
        duration_ms: r.duration_ms,
        message: r.message,
        remarks: r.remarks,
        classification: r.classification || null,
        metrics: { ...r.metrics, timeseries: r.timeseries },
        evidence: [],
      };
    });
  }

  return runCase(async () => {
    const r = await runSelenium({ ...common, viewport, headless, signal });
    return {
      status: r.status,
      verdict: r.status === 'passed' ? 'pass' : 'fail',
      duration_ms: r.duration_ms,
      message: r.message,
      // One plain line per step: the run view and the Remarks read these.
      remarks: r.remarks,
      classification: r.classification || null,
      evidence: r.evidence || [],
    };
  });
}

async function runJob(execution: any) {
  console.log(`[worker] claimed ${execution.key}`);
  const caseIds: string[] = execution.test_case_ids || [];
  const context=execution.gpw_context;
  // An application with no rules on file runs unguided: there is nothing to follow, but it must still be the application of the run.
  if (!(context?.unguided===true || hasGuidance(context)) || context.application!==execution.metadata?.application_key) {
    await apiDurable('/api/v1/executions/'+execution.id+'/complete',{
      method:'POST',body:JSON.stringify({status:'blocked',metadata:{gpw_blocked:'Missing GPW application context.'}}),
    });
    return;
  }
  const env = await fetchEnvironment(execution.environment_id);
  const baseUrl = reachable(env?.base_url || DEFAULT_BASE_URL);
  const headlessOverride = typeof execution?.metadata?.headless === 'boolean' ? execution.metadata.headless : undefined;
  let anyFailed = false;
  const caseStatuses: string[] = [];
  const settings = await fetchSettings();
  const failureLimit = failureLimitOf(settings);
  let consecutiveFailures = 0;
  let circuitBroken = false;

  // No evidence, no run: a case whose proof cannot be stored is not executed.
  const store = await evidencePreflight(API, headers());
  if (!store.ok) {
    console.error(`[worker] ${execution.key} blocked — ${store.reason}`);
    for (const caseId of caseIds) {
      await api(`/api/v1/executions/${execution.id}/results`, {
        method: 'POST',
        body: JSON.stringify({
          test_case_id: caseId,
          status: 'blocked',
          duration_ms: 0,
          message: `Not run: ${store.reason}`,
          remarks: [`Not run: ${store.reason}.`],
          classification: 'infrastructure_failure',
        }),
      });
    }
    await api(`/api/v1/executions/${execution.id}/complete`, {
      method: 'POST',
      body: JSON.stringify({ status: 'blocked' }),
    });
    return;
  }
  const lane = execution?.metadata?.identity_lane;
  if (pinnedHost && (!env?.key || (execution.metadata?.environment_key==='sand-bench-local' && env.key!=='sand-bench-local'))) {
    throw new Error('Cannot verify worker environment');
  }
  const secrets = secretValues(executionVars(env,lane));

  // Cancelling a run in the console must stop the work, not just relabel it:
  // the execution's status is watched while the job runs, and a cancel aborts
  // the case in hand (its browser is closed) and skips the rest.
  const cancel = new AbortController();
  let policyBlock:string|undefined;
  // Check again before each dispatch, including grouped SIT and endurance
  // passes. A polling hiccup can wait, but never start a new case on it.
  async function checkContext(required=true) {
    if (cancel.signal.aborted) return false;
    const outcome=await verifyDispatch(async()=>(
      await api('/api/v1/executions/'+execution.id+'/status',{signal:AbortSignal.timeout(15000)})
    )?.data,context.revision ?? null,cancel.signal,required);
    if (!cancel.signal.aborted && outcome!=='ready') {
      if (outcome!=='cancelled') policyBlock=outcome.blocked;
      cancel.abort();
    }
    return !cancel.signal.aborted;
  }
  let polling=false;
  const watch = setInterval(()=>{
    if (polling||cancel.signal.aborted) return;
    polling=true;
    void checkContext(false).finally(()=>{polling=false});
  }, CANCEL_POLL_MS);
  // Sign of life every 30 seconds for as long as the job runs: a case or a whole test file can take longer than the engine
  // waits for a result, and it would hand the run to a second worker while this one is still on it.
  const alive = setInterval(() => { api(`/api/v1/executions/${execution.id}/progress`, { method: 'PATCH', body: JSON.stringify({ touch: true }) }).catch(() => undefined); }, SIGN_OF_LIFE_MS);
  const stopped = async () => {
    if (policyBlock) {
      await apiDurable('/api/v1/executions/'+execution.id+'/complete',{
        method:'POST',body:JSON.stringify({status:'blocked',metadata:{gpw_blocked:policyBlock}}),
      });
      return;
    }
    console.log(`[worker] ${execution.key} was cancelled — stopped`);
    // Frees this worker's slot; the API keeps the status "cancelled".
    await api(`/api/v1/executions/${execution.id}/complete`, { method: 'POST', body: JSON.stringify({ status: 'cancelled' }) }).catch(() => undefined);
  };

  /**
   * Record one case's verdict: evidence first, then the result. Answers what the
   * run should do next — carry on, stop because it was cancelled, or stop because
   * too many cases in a row failed.
   */
  const report = async (caseId: string, tc: any, started: string, result: RunnerResult, endurance = false): Promise<'next' | 'cancelled' | 'circuit'> => {
    if (result.status !== 'passed' && result.status !== 'skipped') anyFailed = true;
    caseStatuses.push(String(result.status));
    // An endurance run has its own stop limit (stop_after_failures); the consecutive-failure breaker does not apply.
    if (!endurance) {
      if (result.status === 'passed') consecutiveFailures = 0;
      else if (result.status !== 'skipped') consecutiveFailures++;
    }

    const evidence = await publishEvidence(
      ensureEvidence(result, {
        method: isSitScript(tc?.script) ? 'sit' : String(tc?.execution_method || 'selenium').toLowerCase(),
        caseKey: tc?.key,
        caseName: tc?.name,
        target: baseUrl,
        rules: tc?.validation_rules,
        secrets,
      }),
      { api: API, headers: headers(), executionId: execution.id, caseKey: tc?.key }
    );

    try {
      await apiDurable(`/api/v1/executions/${execution.id}/results`, {
        method: 'POST',
        body: JSON.stringify({
          test_case_id: caseId,
          status: result.status,
          verdict: result.verdict,
          duration_ms: result.duration_ms,
          started_at: started,
          finished_at: new Date().toISOString(),
          // Masked like the evidence: a failing step can quote a response with a token in it, or a filled-in password.
          message: redactText(result.message, secrets),
          remarks: [...gateRemarks.splice(0), ...(result.remarks && result.remarks.length ? result.remarks : [result.message])].map((r) => redactText(String(r), secrets)),
          classification: result.classification,
          metrics: result.metrics || {},
          evidence,
        }),
      });
    } catch (err) {
      // The API refuses results for a cancelled run (409): same outcome as the watcher noticing.
      if (String((err as Error).message).includes('execution_cancelled')) return 'cancelled';
      throw err;
    }

    // N test cases in a row failed — whether at the start of the run or partway through it —
    // so the rest of this execution is stopped rather than burning through a broken build.
    if (!endurance && consecutiveFailures >= failureLimit) {
      circuitBroken = true;
      console.log(`[worker] ${execution.key} circuit breaker: ${consecutiveFailures} consecutive failures (limit ${failureLimit}) — stopping`);
      return 'circuit';
    }
    return 'next';
  };

  // An environment that sleeps when idle (Render) has a wake-up and health gate: health check, wake up, health
  // check again, up to 3 attempts 30 seconds apart. If an application is still down the run is stopped here,
  // before any case, with a labelled reason (env-gate.ts). The remarks of a passing gate ride on the first result.
  let gateRemarks: string[] = [];
  const wake = readWakeUp(env);
  if (wake) {
    if (!await checkContext()) { clearInterval(watch); clearInterval(alive); return stopped(); }
    console.log(`[worker] ${execution.key} wake-up gate: ${wake.targets.map((t) => t.name).join(', ')}`);
    const outcome = await wakeAndCheck(wake, {
      // Sleep in slices so a cancel in the console ends the wait.
      sleep: async (ms) => { for (let left = ms; left > 0 && !cancel.signal.aborted; left -= 1000) await new Promise((r) => setTimeout(r, Math.min(1000, left))); },
    });
    if (cancel.signal.aborted) { clearInterval(watch); clearInterval(alive); return stopped(); }
    if (!outcome.ok) {
      clearInterval(watch);
      clearInterval(alive);
      const failure = gateFailure(env?.name || env?.key || baseUrl, wake, outcome);
      console.error(`[worker] ${execution.key} stopped — ${failure.message}`);
      for (const caseId of caseIds) {
        try {
          await apiDurable(`/api/v1/executions/${execution.id}/results`, {
            method: 'POST',
            body: JSON.stringify({
              test_case_id: caseId,
              status: 'blocked',
              duration_ms: 0,
              message: failure.message,
              remarks: failure.remarks,
              classification: 'environment_problem',
              metrics: { wake_up_gate: { attempts: outcome.attempts.length, applications: wake.targets.map((t) => t.name) } },
            }),
          });
        } catch (err) {
          if (String((err as Error).message).includes('execution_cancelled')) break;
          throw err;
        }
      }
      await api(`/api/v1/executions/${execution.id}/complete`, { method: 'POST', body: JSON.stringify({ status: 'blocked' }) }).catch(() => undefined);
      return;
    }
    gateRemarks = [`Environment check: ${outcome.remarks.filter((r) => !r.startsWith('  ')).slice(-1)[0]}`];
  }

  const fetched = new Map<string, any>();
  const caseOf = async (id: string) => {
    if (!fetched.has(id)) fetched.set(id, await fetchTestCase(id));
    return fetched.get(id);
  };
  const done = new Set<string>();
  let lastPassNo = ((execution?.metadata?.endurance_progress as EndurancePassState | undefined)?.passes) ?? 0;
  const seenFailures = new Set<string>(Object.entries(((execution?.metadata?.endurance_progress as EndurancePassState | undefined)?.firstFailures) ?? {}).map(([k, v]) => `${k}|${v}`));
  const sitSource = sitSourceRoot(env?.config?.deployment?.commit);

  try {
  // Endurance: this execution repeats its cases until the window ends (endurance.ts). Same-case-on-all-workers
  // needs nothing special: every worker simply runs its own execution of the same cases.
  if (execution?.metadata?.endurance) {
    const e = execution.metadata.endurance as { until: string; max_passes: number | null; stop_after_failures: number; pause_seconds: number };
    const saved = (execution.metadata.endurance_progress ?? null) as EndurancePassState | null;
    const tcs: any[] = [];
    for (const id of caseIds) tcs.push(await caseOf(id));
    const runnable = tcs.filter((t) => t && !t.suspended_at);
    if (saved) { console.log(`[worker] ${execution.key} resuming endurance at pass ${saved.passes + 1}`); gateRemarks.push(`Resumed after a restart at pass ${saved.passes + 1}.`); }
    const state = await runEndurance(
      { until: Date.parse(e.until), max_passes: e.max_passes, stop_after_failures: e.stop_after_failures, pause_seconds: e.pause_seconds },
      saved,
      {
        now: Date.now,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        cancelled: () => cancel.signal.aborted,
        saveProgress: async (st) => { await api(`/api/v1/executions/${execution.id}/progress`, { method: 'PATCH', body: JSON.stringify(st) }).catch(() => undefined); },
        runPass: async () => {
          const passNo = (lastPassNo += 1);
          const out: { caseKey: string; status: 'passed' | 'failed' | 'skipped'; ms: number; message: string }[] = [];
          for (const tc of runnable) {
            await sweep;
            if (!await checkContext()) break;
            const started = new Date().toISOString();
            const deadline = createCaseDeadline(caseLimitMs(settings, tc), { parent: cancel.signal });
            let result: RunnerResult;
            try {
              result = await waitCredit.run(deadline.extend, () => executeCase(tc, baseUrl, env, headlessOverride, deadline.signal, lane));
            } finally { deadline.dispose(); }
            if (cancel.signal.aborted) break;
            const ok = result.status === 'passed' || result.status === 'skipped';
            out.push({ caseKey: tc.key, status: result.status === 'passed' ? 'passed' : result.status === 'skipped' ? 'skipped' : 'failed', ms: result.duration_ms, message: result.message });
            // Stored per pass: the first pass and the first occurrence of each distinct failure message.
            const firstOfKind = !ok && !seenFailures.has(`${tc.key}|${result.message}`);
            if (!ok) seenFailures.add(`${tc.key}|${result.message}`);
            if (passNo === 1 || firstOfKind) {
              await report(tc.id, tc, started, { ...result, remarks: [`Pass ${passNo}: ${result.message}`, ...(result.remarks || [])] }, true);
            }
          }
          return out;
        },
      },
    );
    if (cancel.signal.aborted) return stopped();
    // One closing result per case: the totals of the whole window.
    for (const tc of runnable) {
      const d = (state.durations[tc.key] || []).slice().sort((a, b) => a - b);
      const fails = state.firstFailures[tc.key] !== undefined;
      const med = d.length ? d[Math.floor(d.length / 2)]! : 0;
      const summary = `${state.passes} passes of this case${fails ? `, failures seen (first: ${state.firstFailures[tc.key]})` : ', none failed'}; time per pass min ${d[0] ?? 0} ms, median ${med} ms, max ${d[d.length - 1] ?? 0} ms. Stopped: ${state.stopReason}.`;
      await report(tc.id, tc, new Date().toISOString(), { status: fails ? 'failed' : 'passed', verdict: fails ? 'fail' : 'pass', duration_ms: med, message: summary, remarks: [`Endurance totals — ${summary}`], metrics: { endurance: { total_ms: d.reduce((n, x) => n + x, 0), passes: state.passes, failures: state.failures, min_ms: d[0] ?? 0, median_ms: med, max_ms: d[d.length - 1] ?? 0, stop_reason: state.stopReason } } }, true);
    }
    await apiDurable(`/api/v1/executions/${execution.id}/complete`, {
      method: 'POST',
      body: JSON.stringify({ status: state.failures > 0 ? 'failed' : 'passed', metadata: { endurance_progress: state } }),
    });
    console.log(`[worker] completed ${execution.key} endurance → ${state.stopReason} (${state.passes} passes, ${state.failures} failures)`);
    return;
  }
  run: for (const caseId of caseIds) {
    if (done.has(caseId)) continue;
    if (cancel.signal.aborted) return stopped();
    const tc = await caseOf(caseId);

    // Suspended while this execution was already running (the engine leaves suspended
    // cases out when the run is claimed; this catches a suspension since): not run,
    // recorded as "Skipped – suspended" (apps/api/src/suspension.ts).
    if (tc?.suspended_at) {
      done.add(caseId);
      const remark = tc.suspended_reason ? `Skipped – suspended: ${tc.suspended_reason}` : 'Skipped – suspended (no reason given)';
      try {
        await apiDurable(`/api/v1/executions/${execution.id}/results`, {
          method: 'POST',
          body: JSON.stringify({ test_case_id: caseId, status: 'skipped', duration_ms: 0, message: remark, remarks: [remark], metrics: { suspended: true } }),
        });
      } catch (err) {
        if (String((err as Error).message).includes('execution_cancelled')) return stopped();
        throw err;
      }
      continue;
    }

    // A SIT file is run ONCE for every case of this execution that is one of its
    // tests: the file's tests share a signed-in session and a browser, and the
    // application caps sessions per user, so a sign-in per case would end the
    // sessions of the cases before it (and take far longer).
    const sit = sitTestOf(tc?.script);
    if (sit) {
      const group: Array<{ id: string; tc: any; name?: string }> = [];
      for (const otherId of caseIds) {
        if (done.has(otherId)) continue;
        const other = otherId === caseId ? tc : await caseOf(otherId);
        if (other?.suspended_at) continue; // skipped on its own turn of the loop
        const o = sitTestOf(other?.script);
        if (o && o.file === sit.file) group.push({ id: otherId, tc: other, name: o.name });
      }
      if (group.length > 1) {
        await sweep;
        const started = new Date().toISOString();
        // Each case keeps its own time limit; together they are the file's.
        const limitMs = Math.min(4 * 3_600_000, group.reduce((n, g) => n + caseLimitMs(settings, g.tc), 0));
        const groupSignal = AbortSignal.any([cancel.signal, AbortSignal.timeout(limitMs)]);
        const perTest = Math.max(...group.map((g) => Number(g.tc?.timeout_seconds) || 120));
        if (!await checkContext()) return stopped();
        const outcomes = await runSitGroup({
          file: sit.file,
          tests: group.map((g) => ({ id: g.id, name: g.name })),
          baseUrl,
          vars: executionVars(env,lane),
          timeoutSeconds: perTest,
          signal: groupSignal,
          sourceRoot: sitSource,
        });
        // The result of a file that was cut short by a run cancel is not a verdict: nothing is reported.
        if (cancel.signal.aborted) return stopped();
        for (const g of group) {
          done.add(g.id);
          const r = outcomes.get(g.id)!;
          const timedOut = groupSignal.aborted && r.status !== 'passed' && r.status !== 'skipped';
          const next = await report(g.id, g.tc, started, {
            status: timedOut ? 'timed_out' : r.status === 'skipped' ? 'skipped' : r.status,
            verdict: r.status === 'passed' ? 'pass' : 'fail',
            duration_ms: r.duration_ms,
            message: timedOut ? `Timed out: the SIT file ${sit.file} was stopped after ${spanText(limitMs)} before this test finished` : r.message,
            remarks: [
              `Ran ${sit.file} once for the ${group.length} cases of this run that are tests of it.`,
              ...(r.remarks || []),
              r.status === 'passed' ? `Result: passed — ${r.message}.` : `Result: ${timedOut ? 'timed out' : r.status} — ${r.message}.`,
            ],
            classification: timedOut ? 'timeout' : r.classification || null,
            metrics: r.metrics || {},
            evidence: r.evidence || [],
            output: r.output,
          });
          if (next === 'cancelled') return stopped();
          if (next === 'circuit') break run;
        }
        continue;
      }
    }

    done.add(caseId);
    await sweep;
    if (!await checkContext()) return stopped();
    const started = new Date().toISOString();
    const testType = tc?.test_type || 'other';
    const limitMs = caseLimitMs(settings, tc);
    // The case's own clock does not tick while it waits for its turn on the shared request budget (KAN-2401).
    const deadline = createCaseDeadline(limitMs, { parent: cancel.signal });
    const caseSignal = deadline.signal;
    // A case the engine could not give us is an error, never a default browser visit that "passes".
    let result: RunnerResult;
    try {
      result = tc
        ? await waitCredit.run(deadline.extend, () => executeCase(tc, baseUrl, env, headlessOverride, caseSignal, lane))
        : { status: 'error', verdict: 'fail', message: `Could not read test case ${caseId} from the engine; it was not run`, classification: 'infrastructure_failure', duration_ms: 0 } as RunnerResult;
    } finally {
      deadline.dispose();
    }
    // The result of a case that was cut short by a run cancel is not a verdict: it is not reported.
    if (cancel.signal.aborted) return stopped();
    // The per-test-type timeout fired instead: the case is killed and recorded as timed out,
    // regardless of what status the runner itself returned on abort, and the run continues.
    if (caseSignal.aborted && result.status !== 'passed' && result.status !== 'skipped') {
      result = {
        ...result,
        status: 'timed_out',
        verdict: 'fail',
        classification: 'timeout',
        message: `Timed out after ${spanText(limitMs)} — limit for test type "${testType}"`,
        remarks: [...(result.remarks || []), `Stopped: timed out after ${spanText(limitMs)}, the limit for ${testType} tests.`],
      };
    }
    const next = await report(caseId, tc, started, result);
    if (next === 'cancelled') return stopped();
    if (next === 'circuit') break;
  }
  } finally {
    clearInterval(watch);
    clearInterval(alive);
  }

  await apiDurable(`/api/v1/executions/${execution.id}/complete`, {
    method: 'POST',
    body: JSON.stringify({
      status: anyFailed ? 'failed' : runOutcome(caseStatuses),
      ...(circuitBroken
        ? { metadata: { circuit_breaker: { triggered: true, consecutive_failures: consecutiveFailures, limit: failureLimit } } }
        : {}),
    }),
  });
  console.log(`[worker] completed ${execution.key} → ${anyFailed ? 'failed' : runOutcome(caseStatuses)}${circuitBroken ? ' (circuit breaker stopped the run early)' : ''}`);
}

let inFlight = 0;

// One bounded analysis batch per process, independent of browser slots. Long
// endurance runs still get reviews. Lost work is reclaimed after the lease.
const reviewCapabilities = process.env.GPW_REVIEWS === 'off' ? [] : ['qa.review','sdlc.brief'];

/** One role at a time, with no mutable application or role state shared
 * between assignments or concurrent test executions. */
async function pollAssignments() {
  let delay = 4000;
  try {
    const job = (await api('/api/v1/gpw/assignments/claim', {
      method:'POST',body:JSON.stringify({worker_id:WORKER_ID}),signal:AbortSignal.timeout(20000),
    }))?.data;
    if (job) {
      const brief=prepareAssignment(job);
      await api('/api/v1/gpw/assignments/'+job.id+'/complete',{
        method:'POST',body:JSON.stringify({worker_id:WORKER_ID,lease:job.lease,revision:job.revision,brief}),
        signal:AbortSignal.timeout(20000),
      });
      delay=100;
    }
  } catch (err) {
    console.warn('[GPW] assignment deferred', (err as Error).message.slice(0,120));
    delay=15000;
  } finally { setTimeout(pollAssignments,delay).unref(); }
}
async function pollReviews() {
  let delay = 3000;
  try {
    const batch = await api('/api/v1/gpw/claim', {
      method: 'POST', body: JSON.stringify({ worker_id: WORKER_ID }), signal: AbortSignal.timeout(20_000),
    });
    if (batch?.data?.length) {
      const reviews = reviewBatch(batch.data as ReviewInput[]);
      await api('/api/v1/gpw/complete', {
        method: 'POST', body: JSON.stringify({ worker_id: WORKER_ID, reviews }), signal: AbortSignal.timeout(20_000),
      });
      delay = 100;
    }
  } catch (err) {
    console.warn('[GPW] review deferred', (err as Error).message.slice(0, 120));
    delay = 15000;
  } finally {
    setTimeout(pollReviews, delay).unref();
  }
}

/**
 * A pinned worker (GPW_DEDICATED_LOCAL=1) takes no work for the environment its own accounts belong to until both sign in
 * (see identity-gate.ts). It takes the work of every other environment meanwhile: those accounts say nothing about them.
 */
const PINNED_ENVIRONMENT = 'sand-bench-local';
const identityGate = pinnedHost ? createIdentityGate({
  workerId: WORKER_ID,
  readIdentity: () => { try { return readFileSync('/run/gpw/identity.json', 'utf8'); } catch { return null; } },
  signInBase: async () => {
    const list = await api('/api/v1/environments');
    const env = (list?.data || list || []).find((e: any) => e?.key === PINNED_ENVIRONMENT);
    const base = env?.config?.vars?.api;
    if (!base) throw new Error('the sand-bench-local environment has no api address');
    return reachable(String(base)).replace(/\/$/, '');
  },
  fetchImpl: (url, init) => fetch(url, init) as any,
  startJitterMs: 20_000,
}) : null;
let lastGateReason = '';

async function pollLoop() {
  // The engine may still be starting: keep asking instead of giving up, so a worker started by hand is not lost.
  for (let attempt = 1; ; attempt++) {
    try { await register(); break; }
    catch (err) {
      const pause = Math.min(30_000, POLL_MS * attempt);
      console.warn(`[register] the engine at ${API} did not take the registration (${(err as Error).message.slice(0, 120)}); trying again in ${Math.round(pause / 1000)} s`);
      await new Promise((r) => setTimeout(r, pause));
    }
  }
  let wake: (() => void) | undefined;
  setInterval(heartbeat, Number(process.env.WORKER_HEARTBEAT_MS || 15_000));
  if (reviewCapabilities.length) { void pollReviews(); void pollAssignments(); }
  for (;;) {
    // When a claim lands, poll again immediately so the worker rapidly fills
    // its concurrency slots instead of waiting POLL_MS between back-to-back
    // claims. Only an empty queue (or an error) backs off for POLL_MS.
    let claimedSomething = false;
    try {
      if (inFlight < MAX_CONCURRENCY) {
        const gate = identityGate ? await identityGate.check() : null;
        // No valid identity: hold back from the one environment it is for. Say why once per change; the gate looks again after its retry pause.
        if (gate && !gate.ok && gate.reason !== lastGateReason) console.warn(`[identity] not taking ${PINNED_ENVIRONMENT} work: ${gate.reason}`);
        if (gate?.ok && lastGateReason) console.log(`[identity] accounts verified; taking ${PINNED_ENVIRONMENT} work`);
        lastGateReason = gate && !gate.ok ? gate.reason : '';
        const claimed = await api('/api/v1/executions/claim', {
          method: 'POST',
          body: JSON.stringify({ worker_id: WORKER_ID, capabilities: [...CAPABILITIES,'gpw.context'],
            ...(gate && !gate.ok ? { hold: { environments: [PINNED_ENVIRONMENT], reason: gate.reason } } : {}) }),
        });
        if (claimed?.data) {
          claimedSomething = true;
          inFlight++;
          if (claimed.data.claim_id) claims.set(claimed.data.id, claimed.data.claim_id);
          runJob(claimed.data)
            .catch(async (err) => {
              console.warn(`[runJob] ${claimed.data?.key || '?'}`, (err as Error).message);
              // Close the execution so it does not stay "running" and block the serial SIT queue.
              await apiDurable(`/api/v1/executions/${claimed.data.id}/complete`, {
                method: 'POST',
                body: JSON.stringify(failedJobCompletion(err)),
              }).catch(() => undefined);
            })
            .finally(() => { inFlight--; claims.delete(claimed.data.id); wake?.(); });
        }
      }
    } catch (err) {
      console.warn('[poll]', (err as Error).message);
    }
    if (!claimedSomething) await new Promise<void>((resolve) => {
      // A completed job frees a slot immediately, even during a polling delay.
      const timer = setTimeout(() => { wake = undefined; resolve(); }, POLL_MS);
      wake = () => { clearTimeout(timer); wake = undefined; resolve(); };
    });
  }
}

// Close the pooled browsers before the worker exits so Chromium/Firefox/WebKit
// shut down cleanly instead of leaving zombie processes in the container.
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, () => {
    closeBrowserPool().finally(() => process.exit(0));
  });
}

// Browser profile folders of crashed browsers and killed workers are cleared at start and every 5 minutes; a live browser's folder is never touched.
const sweepTemp = () => { try { const n = sweepStaleBrowserTemp(); if (n) console.log(`[temp] removed ${n} stale browser folder(s)`); } catch { /* best effort */ } };
sweepTemp();
setInterval(sweepTemp, 5 * 60_000).unref();

pollLoop().catch((err) => {
  console.error(err);
  closeBrowserPool().finally(() => process.exit(1));
});
