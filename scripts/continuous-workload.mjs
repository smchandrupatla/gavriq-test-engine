#!/usr/bin/env node
/**
 * Bounded, observable workload against the Test Engine's selected environment.
 * Runs serially, so one monitor can never create unbounded concurrency. A stop
 * file or SIGINT/SIGTERM cancels the active run before the process exits.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_CASES = [
  'SB-SMOKE-SESSION-ROUNDTRIP',
  'SB-SMOKE-API-HEALTH',
  'SB-PERF-API-HEALTH',
];

export function parseWorkloadOptions(argv = process.argv.slice(2), env = process.env) {
  const option = (name, fallback) => {
    const index = argv.indexOf(`--${name}`);
    return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith('--')
      ? argv[index + 1]
      : fallback;
  };
  const repeated = (name) => argv.flatMap((value, index) => value === `--${name}` && argv[index + 1] ? [argv[index + 1]] : []);
  const cases = repeated('case').concat(String(env.WORKLOAD_CASES || '').split(',').map((v) => v.trim()).filter(Boolean));
  const maxRuns = Number(option('max-runs', env.WORKLOAD_MAX_RUNS || 12));
  const maxFailures = Number(option('max-failures', env.WORKLOAD_MAX_FAILURES || 3));
  const intervalMs = Number(option('interval-ms', env.WORKLOAD_INTERVAL_MS || 300_000));
  const timeoutMs = Number(option('run-timeout-ms', env.WORKLOAD_RUN_TIMEOUT_MS || 900_000));
  const selected = [...new Set(cases.length ? cases : DEFAULT_CASES)].slice(0, 20);
  if (!selected.length || selected.length > 20) throw new Error('workload requires 1-20 case keys');
  if (!Number.isInteger(maxRuns) || maxRuns < 1 || maxRuns > 10_000) throw new Error('max-runs must be 1-10000');
  if (!Number.isInteger(maxFailures) || maxFailures < 1 || maxFailures > 100) throw new Error('max-failures must be 1-100');
  if (!Number.isFinite(intervalMs) || intervalMs < 1_000 || intervalMs > 86_400_000) throw new Error('interval-ms must be 1000-86400000');
  if (!Number.isFinite(timeoutMs) || timeoutMs < 10_000 || timeoutMs > 3_600_000) throw new Error('run-timeout-ms must be 10000-3600000');
  return {
    baseUrl: String(option('engine', env.TEST_ENGINE_API || 'http://127.0.0.1:8797')).replace(/\/$/, ''),
    token: env.TEST_ENGINE_TOKEN || '',
    application: String(option('application', env.WORKLOAD_APPLICATION || 'sand-bench')),
    environment: String(option('environment', env.WORKLOAD_ENVIRONMENT || 'sand-bench-local')),
    cases: selected,
    maxRuns,
    maxFailures,
    intervalMs,
    timeoutMs,
    stopFile: path.resolve(option('stop-file', env.WORKLOAD_STOP_FILE || '.tmp/stop-workload')),
    stateFile: path.resolve(option('state-file', env.WORKLOAD_STATE_FILE || '.tmp/continuous-workload-state.json')),
  };
}

function headers(token) {
  return {
    'content-type': 'application/json',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

async function requestJson(opts, method, route, body) {
  const response = await fetch(`${opts.baseUrl}${route}`, {
    method,
    headers: headers(opts.token),
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${route} returned HTTP ${response.status}: ${JSON.stringify(json.error || json)}`);
  return json;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function writeState(file, state) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2)}\n`);
}

export async function startWorkloadRun(opts, request = requestJson) {
  return request(opts, 'POST', '/api/v1/runs', {
    application: opts.application,
    environment: opts.environment,
    scope: { case_keys: opts.cases },
    reason: 'Bounded continuous representative user workload',
    trigger_source: 'continuous',
    requested_by: 'continuous-workload',
    exclusive: true,
  });
}

export async function observeWorkloadRun(opts, runId, { request = requestJson, sleep = wait, stopped = () => false } = {}) {
  const deadline = Date.now() + opts.timeoutMs;
  while (!stopped() && Date.now() < deadline) {
    const response = await request(opts, 'GET', `/api/v1/runs/${encodeURIComponent(runId)}`);
    const run = response.data || response;
    if (['completed', 'failed', 'cancelled'].includes(String(run.state))) return run;
    await sleep(Math.min(2_000, Math.max(250, opts.intervalMs / 30)));
  }
  if (stopped()) {
    await cancelWorkloadRun(opts, runId, request);
    return null;
  }
  await cancelWorkloadRun(opts, runId, request);
  throw new Error(`run ${runId} exceeded ${opts.timeoutMs}ms and was cancelled`);
}

export async function cancelWorkloadRun(opts, runId, request = requestJson) {
  if (!runId) return;
  await request(opts, 'POST', `/api/v1/runs/${encodeURIComponent(runId)}/cancel`, {});
}

export async function runWorkloadMonitor(opts, hooks = {}) {
  const request = hooks.request || requestJson;
  const sleep = hooks.sleep || wait;
  let stopping = false;
  let activeRun = null;
  let failures = 0;
  const stop = () => { stopping = true; };
  if (hooks.installSignals !== false) {
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  }
  try {
    for (let iteration = 1; iteration <= opts.maxRuns; iteration++) {
      if (stopping || existsSync(opts.stopFile)) {
        if (activeRun) await cancelWorkloadRun(opts, activeRun, request);
        writeState(opts.stateFile, { status: 'stopped', iteration: iteration - 1, activeRun: null, stopFile: opts.stopFile });
        return { stopped: true, failures };
      }
      let queued;
      try {
        queued = await startWorkloadRun(opts, request);
      } catch (error) {
        if (/HTTP 409/.test(String(error))) {
          console.log(JSON.stringify({ monitor: 'workload', iteration, outcome: 'busy', message: String(error) }));
          await sleep(opts.intervalMs);
          continue;
        }
        throw error;
      }
      const body = queued.data || queued;
      activeRun = String(body.run_id || '');
      if (!activeRun) throw new Error('run request returned no run_id');
      writeState(opts.stateFile, { status: 'running', iteration, activeRun, cases: opts.cases });
      const run = await observeWorkloadRun(opts, activeRun, {
        request,
        sleep,
        stopped: () => stopping || existsSync(opts.stopFile),
      });
      if (!run) return { stopped: true, failures };
      activeRun = null;
      if (run.verdict !== 'pass') failures++;
      else failures = 0;
      console.log(JSON.stringify({
        monitor: 'workload',
        iteration,
        runId: run.run_id,
        verdict: run.verdict,
        totals: run.totals,
        problems: run.problems?.length || 0,
      }));
      writeState(opts.stateFile, {
        status: run.verdict === 'pass' ? 'passed' : 'failed',
        iteration,
        activeRun: null,
        runId: run.run_id,
        verdict: run.verdict,
        totals: run.totals,
      });
      if (failures >= opts.maxFailures) throw new Error(`${failures} consecutive workload runs failed`);
      if (iteration < opts.maxRuns) await sleep(opts.intervalMs);
    }
    writeState(opts.stateFile, { status: 'bounded-complete', iteration: opts.maxRuns, activeRun: null });
    return { stopped: false, failures };
  } finally {
    if (stopping && activeRun) await cancelWorkloadRun(opts, activeRun, request);
  }
}

async function main() {
  const opts = parseWorkloadOptions();
  writeState(opts.stateFile, { status: 'starting', stopFile: opts.stopFile, cases: opts.cases, maxRuns: opts.maxRuns });
  console.log(JSON.stringify({ monitor: 'workload', action: 'started', ...opts, token: opts.token ? 'configured' : '' }));
  const outcome = await runWorkloadMonitor(opts);
  process.exitCode = outcome.failures ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[continuous-workload] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
