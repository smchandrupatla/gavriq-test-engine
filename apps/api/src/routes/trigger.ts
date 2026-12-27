/**
 * Run trigger API — start the tests of one application against one environment
 * from outside the console (a deploy pipeline, the application itself, a cron).
 *
 *   POST /api/v1/runs                 queue a run            → 202 { run_id, status_url, … }
 *   GET  /api/v1/runs                 recent runs (filter by application / environment)
 *   GET  /api/v1/runs/:runId          state, verdict and exit criteria of a run
 *   GET  /api/v1/runs/:runId/evidence evidence manifest of a run
 *   POST /api/v1/runs/:runId/cancel   cancel the run's queued, preparing and running executions
 *
 * A run is a group of executions (one per suite) sharing metadata.run_group, the
 * same grouping /executions/run-all uses, so those groups resolve here as well;
 * a plain execution id/key is accepted too and reads as a one-execution run.
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { randomUUID } from 'node:crypto';
import { query } from '../db/client.js';
import { audit } from '../middleware/rbac.js';
import { gateMode } from '../evidence-gate.js';
import { evidenceUrl } from '../evidence-store.js';
import { humanDateTime } from '../lib/naming.js';
import { deployFirstIfDown, queueWorkerScale, environmentState, infraConfig } from '../infra.js';
import { authorize, blocked } from '../gpw-context.js';
import { dealCases, observeHistoricalSlotRate, parallelSlots, planRun, shardCountFor, type PlannerCase, type RunPlan } from '../run-planner.js';
import { clampAttempts, fixLoopDefaultMaxAttempts, startFixLoop } from '../run-fix-loop.js';
import { autoFixDefaultOn, resolveAutoFix } from '../auto-fix-default.js';
import { suspendedRemark } from '../suspension.js';
import { estimateRun } from '../run-estimate.js';
import { environmentRefusal, writesData } from '../run-guards.js';
import { isFanOutExecution, isUnclaimed, rollupState } from '../run-rollup.js';
import { DEFAULT_LANE_CAP, parseRunMode, validateRunMode } from '../run-modes.js';

const ACTIVE = ['queued', 'preparing', 'running'];
const VERDICT_STATUSES = new Set(['passed', 'failed']);

interface Scope {
  suites?: string[];
  tags?: string[];
  test_types?: string[];
  methods?: string[];
  case_keys?: string[];
  /**
   * Only cases whose latest result on this environment is one of these: "passed", "failed" (failed, error
   * or timed out), "skipped" or "never_run" (no result on this environment yet). Combines with the other
   * filters, so "the failed cases of one suite" is a suite plus last_result: ["failed"].
   */
  last_result?: Array<'passed' | 'failed' | 'skipped' | 'never_run'>;
}

const LAST_RESULT_VALUES = ['passed', 'failed', 'skipped', 'never_run'] as const;

/** The last-result bucket a stored result status falls into; null (no result yet) is "never_run". */
export function lastResultBucket(status: string | null | undefined): 'passed' | 'failed' | 'skipped' | 'never_run' {
  if (!status) return 'never_run';
  if (status === 'passed') return 'passed';
  if (status === 'failed' || status === 'error' || status === 'timed_out') return 'failed';
  return 'skipped';
}

function strings(value: unknown): string[] | undefined {
  if (typeof value === 'string' && value.trim()) return value.split(',').map((s) => s.trim()).filter(Boolean);
  if (Array.isArray(value)) {
    const out = value.map(String).map((s) => s.trim()).filter(Boolean);
    return out.length ? out : undefined;
  }
  return undefined;
}

/** Safety category a case falls under, matched against the environment's safety_policy. */
function safetyCategory(c: { execution_method?: string | null; test_type?: string | null; tags?: string[] | null }): string {
  const method = String(c.execution_method || '').toLowerCase();
  const tags = (c.tags || []).map((t) => t.toLowerCase());
  if (tags.includes('chaos') || c.test_type === 'resilience') return 'chaos';
  if (method === 'endurance' || method === 'soak' || tags.includes('endurance')) return 'soak';
  if (['performance', 'load', 'k6'].includes(method) || c.test_type === 'performance') return 'load';
  if (c.test_type === 'security') return 'security_scan';
  return 'functional_smoke';
}

export async function onlineWorkers(): Promise<number> {
  const { rows } = await query(
    `SELECT count(*)::int AS c FROM workers
     WHERE last_heartbeat > now() - interval '60 seconds' AND status <> 'draining'`
  );
  return rows[0]?.c ?? 0;
}

export async function loadRun(runId: string,storedEvidence=false) {
  let { rows: executions } = await query(
    `SELECT * FROM executions WHERE metadata->>'run_group' = $1 ORDER BY created_at`,
    [runId]
  );
  if (!executions.length) {
    ({ rows: executions } = await query(`SELECT * FROM executions WHERE id::text = $1 OR key = $1`, [runId]));
  }
  if (!executions.length) return null;

  const ids = executions.map((e: any) => e.id);
  const { rows: results } = await query(
    `SELECT DISTINCT ON (er.execution_id, er.test_case_id)
            er.id, er.execution_id, er.test_case_id, er.status, er.verdict, er.classification,
            er.message, er.duration_ms, er.finished_at,
            tc.key AS case_key, tc.name AS case_name, tc.execution_method,
            (SELECT a.key FROM applications a WHERE a.id=tc.application_id) AS application_key,
            (SELECT count(*)::int FROM ${storedEvidence?'gpw_stored_evidence':'evidence'} ev WHERE ev.execution_result_id = er.id) AS evidence_count
     FROM execution_results er
     JOIN test_cases tc ON tc.id = er.test_case_id
     WHERE er.execution_id = ANY($1::uuid[])
     ORDER BY er.execution_id, er.test_case_id, er.created_at DESC`,
    [ids]
  );
  return { executions, results };
}

export function summarize(runId: string, executions: any[], results: any[], workers: number) {
  // An execution no worker took (same-case run, cancelled after 2 minutes) is not owed any results.
  const retained = executions.filter((e) => !isUnclaimed(e)).reduce((n, e) => n + (e.test_case_ids?.length || 0), 0);
  // A retention sweep may remove completed shards before the last one
  // finishes. Never certify the remaining subset as the original GPW scope.
  const expected=executions.reduce((n,e)=>{
    const planned=e.metadata?.gpw_expected_cases;
    return e.metadata?.gpw_revision && Number.isSafeInteger(planned)?Math.max(n,planned):n;
  },retained);
  const fanOut = executions.some(isFanOutExecution);
  const rollup = fanOut ? rollupState(executions) : null;
  const count = (pred: (r: any) => boolean) => results.filter(pred).length;
  const passed = count((r) => r.status === 'passed');
  const failed = count((r) => r.status === 'failed');
  const skipped = count((r) => r.status === 'skipped');
  const inconclusive = results.length - passed - failed - skipped;
  const withoutEvidence = count((r) => VERDICT_STATUSES.has(r.status) && !r.evidence_count);

  const active = executions.filter((e) => ACTIVE.includes(e.status));
  const cancelled = executions.length > 0 && executions.every((e) => e.status === 'cancelled');
  let state: string;
  if (active.length) {
    const started = active.some((e) => e.status !== 'queued') || results.length > 0;
    state = workers === 0 ? 'stalled' : started ? 'running' : 'queued';
  } else {
    state = cancelled ? 'cancelled' : 'completed';
  }

  const criteria = {
    all_cases_reported: results.length >= expected,
    evidence_complete: withoutEvidence === 0,
    all_passed: results.length > 0 && failed === 0 && inconclusive === 0,
  };
  const met = criteria.all_cases_reported && criteria.evidence_complete && criteria.all_passed;
  const verdict = state !== 'completed' ? null
    : rollup ? (rollup.state === 'passed' ? 'pass' : 'fail')
    : met ? 'pass' : failed > 0 ? 'fail' : 'inconclusive';

  const first = executions[0] || {};
  const byExecution = new Map<string, any[]>();
  for (const r of results) {
    const list = byExecution.get(r.execution_id) || [];
    list.push(r);
    byExecution.set(r.execution_id, list);
  }

  return {
    run_id: runId,
    application: first.metadata?.application_key ?? null,
    environment_id: first.environment_id ?? null,
    environment: first.metadata?.environment_key ?? null,
    trigger_source: first.trigger_source,
    requested_by: first.requested_by,
    reason: first.metadata?.trigger?.reason ?? null,
    state,
    verdict,
    ...(rollup ? { rollup, ran_on_text: `ran on ${rollup.ran_on} of ${rollup.requested} workers` } : {}),
    exit_criteria: { met: state === 'completed' && met, gate: gateMode(), ...criteria },
    totals: {
      cases: expected,
      reported: results.length,
      passed,
      failed,
      skipped,
      inconclusive,
      without_evidence: withoutEvidence,
      evidence_items: results.reduce((n, r) => n + (r.evidence_count || 0), 0),
    },
    workers_online: workers,
    created_at: first.created_at ?? null,
    started_at: executions.map((e) => e.started_at).filter(Boolean).sort()[0] ?? null,
    finished_at: active.length ? null : executions.map((e) => e.finished_at).filter(Boolean).sort().pop() ?? null,
    executions: executions.map((e) => {
      const rs = byExecution.get(e.id) || [];
      return {
        id: e.id,
        key: e.key,
        suite_key: e.metadata?.suite_key ?? null,
        status: e.status,
        worker_id: e.worker_id,
        cases: e.test_case_ids?.length || 0,
        reported: rs.length,
        passed: rs.filter((r) => r.status === 'passed').length,
        failed: rs.filter((r) => r.status !== 'passed' && r.status !== 'skipped').length,
        started_at: e.started_at,
        finished_at: e.finished_at,
        // Endurance: live counters (passes, failures, per-case durations) so the run view can show each worker's progress.
        progress: e.metadata?.endurance_progress ?? null,
      };
    }),
    links: {
      self: `/api/v1/runs/${encodeURIComponent(runId)}`,
      evidence: `/api/v1/runs/${encodeURIComponent(runId)}/evidence`,
    },
  };
}

export interface RunRequest {
  application: string;
  environment: string;
  scope?: Record<string, unknown>;
  reason?: string;
  metadata?: Record<string, unknown>;
  requested_by?: string | null;
  trigger_source?: string;
  exclusive?: boolean;
  requested_workers?: number;
  approved_categories?: string[] | string;
  dry_run?: boolean;
  /** Run mode: normal (default), fan_out (same case(s) on N workers) or endurance (repeat for a window). See run-modes.ts. */
  mode?: unknown;
}

export interface RunOutcome {
  status: number;
  body: Record<string, any>;
  /** Set when executions were queued: what to audit. */
  queued?: { run_id: string; application_id: string; environment: string; executions: number; total_cases: number; excluded: number; trigger_source: string };
  /** Set when the environment was down: a deploy was queued and the run starts once it succeeds (infra.ts). */
  deferred?: { deployment_id: string; environment: string };
}

/**
 * Plan and queue a run of one application on one environment. Shared by the
 * trigger API and by schedules, so both honor the same scope filters, safety
 * policy and grouping. Never throws for a caller mistake: the outcome carries
 * the HTTP status and body to answer with.
 */
export async function queueRun(r: RunRequest, actorId?: string | null, mission?: {
  db: import('pg').PoolClient; revision:string; expected:number;
}): Promise<RunOutcome> {
  const appRef = typeof r.application === 'string' ? r.application : '';
  const envRef = typeof r.environment === 'string' ? r.environment : '';
  if (!appRef || !envRef) {
    return { status: 400, body: { error: 'application and environment are required (key or id)' } };
  }

  const appRow = await query(`SELECT id, key, name, status FROM applications WHERE id::text = $1 OR key = $1`, [appRef]);
  const application = appRow.rows[0];
  if (!application) return { status: 404, body: { error: 'Application not found', application: appRef } };

  const envRow = await query(
    `SELECT id, key, name, env_type, base_url, status, safety_policy, config FROM environments WHERE id::text = $1 OR key = $1`,
    [envRef]
  );
  const environment = envRow.rows[0];
  if (!environment) return { status: 404, body: { error: 'Environment not found', environment: envRef } };
  if (environment.status !== 'active') {
    return { status: 409, body: { error: `Environment is ${environment.status}`, environment: environment.key } };
  }
  const foreign = environmentRefusal(environment as any, [application.key]);
  if (foreign) return { status: 409, body: { error: foreign, code: 'environment_of_another_application' } };

  // Resolve keys from the database before checking the policy, including a
  // schedule firing or a request being replayed after a managed deployment.
  const governed = r.trigger_source==='gpw-task' || r.metadata?.gpw===true;
  let revision:string|undefined;
  if (governed) {
    const decision=await authorize(application.key,r.dry_run?'plan':'run');
    if (!decision.ok) return {status:403,body:decision};
    revision=decision.context.revision;
    if (mission && revision!==mission.revision) return {status:409,body:blocked('Application changed during planning.')};
    if (r.metadata?.gpw===true && !decision.context.actions.includes('schedule')) {
      return {status:403,body:blocked('GPW scheduling is disabled for this application.')};
    }
    if (!r.dry_run && infraConfig(environment) && ['down','failed','deploying'].includes(environmentState(environment))) {
      return {status:403,body:blocked('The environment needs a separate approved deployment before GPW checks can start.')};
    }
  }
  // A managed stack that is down is deployed first; this same request is replayed when the deploy succeeds.
  if (r.dry_run !== true) {
    const { dry_run: _dryRun, ...replay } = r;
    const deferred = await deployFirstIfDown(
      environment,
      { ...replay, planner: 'run', application: application.key, environment: environment.key, requested_by: r.requested_by ?? actorId ?? null },
      actorId
    );
    if (deferred) return deferred;
  }

  if (r.exclusive === true) {
    const busy = await query(
      `SELECT DISTINCT metadata->>'run_group' AS run_id FROM executions
       WHERE status = ANY($1::execution_status[]) AND environment_id = $2
         AND metadata->>'application_key' = $3 AND metadata->>'run_group' IS NOT NULL`,
      [ACTIVE, environment.id, application.key]
    );
    if (busy.rows[0]) {
      const active = busy.rows[0].run_id;
      return {
        status: 409,
        body: {
          error: 'A run for this application and environment is already in progress',
          run_id: active,
          status_url: `/api/v1/runs/${encodeURIComponent(active)}`,
        },
      };
    }
  }

  const raw = (r.scope && typeof r.scope === 'object' ? r.scope : {}) as Record<string, unknown>;
  const scope: Scope = {
    suites: strings(raw.suites),
    tags: strings(raw.tags),
    test_types: strings(raw.test_types),
    methods: strings(raw.methods)?.map((m) => m.toLowerCase()),
    case_keys: strings(raw.case_keys),
    last_result: strings(raw.last_result)?.map((v) => v.toLowerCase().replace(/[\s-]+/g, '_')) as Scope['last_result'],
  };
  if (scope.last_result) {
    const bad = scope.last_result.filter((v) => !(LAST_RESULT_VALUES as readonly string[]).includes(v));
    if (bad.length) {
      return { status: 400, body: { error: `scope.last_result must be one of ${LAST_RESULT_VALUES.join(', ')} (got ${bad.join(', ')})` } };
    }
  }

  const { rows: candidates } = await query(
    `SELECT tc.id, tc.key, tc.execution_method, tc.test_type::text AS test_type, tc.tags,
            tc.automation_status::text AS automation_status, tc.suspended_at, tc.suspended_reason,
            (tc.script LIKE 'sit/cases/%' OR tc.script LIKE '%.sit.ts%') IS TRUE AS is_sit,
            s.id AS suite_id, s.key AS suite_key, s.name AS suite_name
     FROM test_cases tc
     LEFT JOIN test_case_suites m ON m.test_case_id = tc.id
     LEFT JOIN test_suites s ON s.id = m.test_suite_id
     WHERE tc.application_id = $1 AND tc.lifecycle NOT IN ('deprecated','archived')
     ORDER BY s.key NULLS LAST, m.sort_order, tc.key`,
    [application.id]
  );

  // The latest result of every case on this environment, read only when the scope asks for it.
  let lastBucket: Map<string, string> | null = null;
  if (scope.last_result) {
    const { rows: latest } = await query(
      `SELECT DISTINCT ON (er.test_case_id) er.test_case_id, er.status
         FROM execution_results er JOIN executions ex ON ex.id = er.execution_id
        WHERE ex.environment_id = $1
        ORDER BY er.test_case_id, er.created_at DESC`,
      [environment.id]
    );
    lastBucket = new Map(latest.map((x: any) => [x.test_case_id as string, lastResultBucket(x.status)]));
  }

  const policy = (environment.safety_policy || {}) as Record<string, string>;
  // Read the steps only where writes are prohibited: the writers are refused there whatever their category.
  const writers = new Set<string>();
  if (policy.write_api === 'prohibited') {
    const { rows } = await query(`SELECT id, steps, validation_rules FROM test_cases WHERE application_id = $1 AND lifecycle NOT IN ('deprecated','archived')`, [application.id]);
    for (const w of rows) if (writesData(w)) writers.add(w.id);
  }
  const approved = new Set(strings(r.approved_categories) || []);
  const seen = new Set<string>();
  const excluded: Array<{ case_key: string; reason: string }> = [];
  type Group = { suite_id: string | null; suite_key: string; suite_name: string; case_ids: string[]; sit?: boolean };
  const plan = new Map<string, Group>();

  for (const c of candidates) {
    if (scope.suites && !scope.suites.includes(c.suite_key)) continue;
    if (scope.case_keys && !scope.case_keys.includes(c.key)) continue;
    if (scope.test_types && !scope.test_types.includes(c.test_type)) continue;
    if (scope.methods && !scope.methods.includes(String(c.execution_method || '').toLowerCase())) continue;
    if (scope.tags && !scope.tags.some((t) => (c.tags || []).includes(t))) continue;
    if (scope.last_result && lastBucket && !scope.last_result.includes((lastBucket.get(c.id) ?? 'never_run') as 'passed')) continue;
    if (seen.has(c.id)) continue;
    seen.add(c.id);

    // Suspended cases are never queued (suspension.ts); the plan says so in words.
    if (c.suspended_at) {
      excluded.push({ case_key: c.key, reason: suspendedRemark(c.suspended_reason) });
      continue;
    }
    if (!['automated', 'partially_automated'].includes(c.automation_status)) {
      excluded.push({ case_key: c.key, reason: `not automated (${c.automation_status})` });
      continue;
    }
    const category = safetyCategory(c);
    const decision = policy[category];
    if (decision === 'prohibited' || (decision === 'approval_required' && !approved.has(category))) {
      excluded.push({ case_key: c.key, reason: `${category} is ${decision} on ${environment.key}` });
      continue;
    }
    // Whatever its category: a case that writes never runs where the environment prohibits writes.
    if (writers.has(c.id)) {
      excluded.push({ case_key: c.key, reason: `it writes data, and write_api is prohibited on ${environment.key}` });
      continue;
    }

    const suiteKey = c.suite_key || 'unassigned';
    const group: Group = plan.get(suiteKey) || { suite_id: c.suite_id ?? null, suite_key: suiteKey, suite_name: c.suite_name || 'Unassigned cases', case_ids: [] };
    group.case_ids.push(c.id);
    if (c.is_sit) group.sit = true;
    plan.set(suiteKey, group);
  }

  const groups = [...plan.values()];
  const totalCases = groups.reduce((n, g) => n + g.case_ids.length, 0);
  const workers = await onlineWorkers();

  // Run mode: fan-out and endurance runs use one execution and one identity lane per worker, capped (run-modes.ts).
  const mode = parseRunMode(r.mode);
  const laneInfo = await query(
    `SELECT (SELECT count(*)::int FROM jsonb_object_keys(COALESCE($1::jsonb->'vars', '{}'::jsonb)) k WHERE k ~ '^pool_user_[0-9]+$') AS lanes,
            (SELECT count(*)::int FROM executions WHERE environment_id = $2 AND status IN ('running','preparing') AND metadata ? 'identity_lane') AS used,
            (SELECT count(*)::int FROM executions WHERE environment_id = $2 AND status IN ('queued','preparing','running') AND metadata ? 'fan_out') AS held`,
    [JSON.stringify(environment.config || {}), environment.id]
  );
  const lanes = Number(laneInfo.rows[0]?.lanes || 0);
  const modeResult = validateRunMode(mode, {
    onlineWorkers: workers,
    freeLanes: lanes ? Math.max(0, lanes - Number(laneInfo.rows[0]?.used || 0)) : workers,
    laneCap: Number((environment.config as any)?.endurance_lane_cap) > 0 ? Number((environment.config as any).endurance_lane_cap) : DEFAULT_LANE_CAP,
    caseCount: totalCases,
    heldByModes: Number(laneInfo.rows[0]?.held || 0),
  });
  if (!modeResult.ok) return { status: 400, body: { error: modeResult.message } };
  const fanOut = mode.kind !== 'normal';

  // --- Run-SLA planner --------------------------------------------------
  // Compute a projected finish for this run against the 30-minute SLA, so the
  // console (and the operator in CI) can see up-front whether the run will
  // land in budget — and if not, how many more workers it would take.
  const includedCaseIds = new Set(groups.flatMap((g) => g.case_ids));
  const plannerCases: PlannerCase[] = candidates
    .filter((c: any) => includedCaseIds.has(c.id))
    .map((c: any) => ({
      id: c.id,
      key: c.key,
      execution_method: c.execution_method || 'unknown',
      timeout_seconds: null,
      tags: Array.isArray(c.tags) ? c.tags.map(String) : [],
      sla_exempt: false,
    }));
  const workerMaxConcurrency = Number(process.env.WORKER_MAX_CONCURRENCY || 5);
  const historical = await observeHistoricalSlotRate().catch(() => null);
  const runPlan: RunPlan = await planRun(
    {
      cases: plannerCases,
      availableWorkers: workers,
      workerMaxConcurrency,
    },
    historical,
  );
  const requestedWorkers = Number.isFinite(Number(r.requested_workers))
    ? Math.max(1, Math.min(60, Math.floor(Number(r.requested_workers))))
    : null;
  if (requestedWorkers !== null) {
    runPlan.target_workers = requestedWorkers;
    runPlan.bottleneck = requestedWorkers > workers
      ? `requested ${requestedWorkers} workers; ${workers} online — scale up ${requestedWorkers - workers} more`
      : undefined;
  }

  const { rows: medianRows } = await query(
    `SELECT er.test_case_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY er.duration_ms) AS median_ms
       FROM execution_results er WHERE er.test_case_id = ANY($1::uuid[]) AND er.status IN ('passed','failed') AND er.duration_ms > 0
      GROUP BY er.test_case_id`,
    [[...includedCaseIds]]
  ).catch(() => ({ rows: [] as any[] }));
  const medianOf = new Map<string, number>(medianRows.map((m: any) => [m.test_case_id as string, Number(m.median_ms)]));
  const endurance = (modeResult.metadata as any).endurance as { until: string } | undefined;
  const estimate = estimateRun({
    cases: plannerCases.map((c) => ({ key: c.key, medianMs: medianOf.get(c.id) ?? null })),
    // Every worker runs every case in a same-case run, so the time is the sum of the cases, not divided by the workers.
    slots: fanOut ? 1 : parallelSlots(Math.min(workers, runPlan.target_workers), workerMaxConcurrency),
    window: endurance ? { until: endurance.until } : undefined,
  });

  const planView = {
    ...(revision ? {context_revision:revision} : {}),
    estimate,
    run_mode: mode.kind,
    ...(fanOut ? { mode_workers: modeResult.workers } : {}),
    application: application.key,
    environment: environment.key,
    base_url: environment.base_url,
    total_cases: totalCases,
    suites: groups.map((g) => ({ key: g.suite_key, name: g.suite_name, cases: g.case_ids.length })),
    excluded,
    workers_online: workers,
    evidence_gate: gateMode(),
    sla_plan: runPlan,
  };

  if (r.dry_run === true) return { status: 200, body: { data: planView } };
  if (mission && totalCases!==mission.expected) return {status:409,body:{error:'The selected case scope has changed.'}};
  // Commit the mission state and every associated shard atomically.
  const insert = mission ? mission.db.query.bind(mission.db) : query;
  if (!totalCases) {
    return { status: 422, body: { error: 'No runnable cases match this application, environment and scope', data: planView } };
  }

  const runId = `run-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
  const requestedBy = (typeof r.requested_by === 'string' && r.requested_by) || actorId || null;

  // Auto-scale workers to hit the SLA. When the planner wants more workers
  // than we have online, queue a scale_workers job the infra-agent executes
  // via `docker compose up -d --scale`. Caps on both sides (WORKER_SCALE_MAX),
  // one pending job at a time, no-op when the target already matches. Opt out
  // by setting AUTO_SCALE_WORKERS=0 on the engine process.
  if (process.env.AUTO_SCALE_WORKERS !== '0' && runPlan.target_workers > workers) {
    try {
      await queueWorkerScale(runPlan.target_workers, `SLA plan for ${runId} needs ${runPlan.target_workers} workers; ${workers} online.`, {
        current: workers,
        requested_by: requestedBy,
      });
    } catch (err) {
      // Scaling is best-effort — never block the run itself.
      console.warn(`[auto-scale] queueWorkerScale failed for ${runId}: ${(err as Error).message}`);
    }
  }
  const source = typeof r.trigger_source === 'string' && /^[\w-]{1,40}$/.test(r.trigger_source) ? r.trigger_source : 'api';
  const callerMeta = {...(r.metadata && typeof r.metadata === 'object' ? r.metadata : {}),
    ...(revision ? {gpw_revision:revision,gpw_expected_cases:fanOut?null:totalCases} : {})};
  const created: any[] = [];
  // Display name, same shape as console-queued runs: "<what> — <timestamp>".
  const stamp = humanDateTime(new Date());
  const scheduleName = typeof (callerMeta as any).schedule_name === 'string' ? String((callerMeta as any).schedule_name) : null;
  // Every execution of the run carries the SLA plan, but not its list of exempt
  // cases: for a 9,000-case catalogue that list is ~40 KB, copied onto each of
  // dozens of shards, and it made every read of the executions table (the run
  // list, the execution list) detoast megabytes. The run screen only shows how
  // many were exempt; the full list is in this request's response (planView).
  const { cases_excluded: exemptCases, ...planWithoutExempt } = runPlan;
  const storedPlan = { ...planWithoutExempt, cases_excluded_count: exemptCases.length };

  // A single execution can only ever be claimed by one worker, so a suite
  // large enough to outrun one worker's concurrency otherwise pins all of its
  // cases to that one worker no matter how many more are scaled up for this
  // exact plan (see queueWorkerScale below). Split such a suite's case ids
  // across several same-suite executions — claimed independently, aggregated
  // the same way multi-suite runs already are (summarize() sums across every
  // execution in the run_group; nothing keys by suite_key) — so the workers
  // the planner asked for actually run the suite in parallel.
  // requested_workers is a run-level cap. Use the same cap for shard count and
  // claim admission so a smaller requested value cannot silently fan out to
  // every worker that happens to be online.
  const slots = parallelSlots(Math.min(workers, runPlan.target_workers), workerMaxConcurrency);

  if (fanOut) {
    // One execution per worker, each holding every chosen case; a worker takes at most one of them.
    const allIds = groups.flatMap((g) => g.case_ids);
    for (let i = 0; i < modeResult.workers; i++) {
      const key = `exec-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
      const label = mode.kind === 'endurance' ? 'Endurance' : 'Same case on all workers';
      const { rows } = await insert(
        `INSERT INTO executions (key, name, requested_by, test_case_ids, environment_id, execution_location, status, trigger_source, metadata)
         VALUES ($1,$7,$2,$3,$4,'out_of_container','queued',$5,$6::jsonb) RETURNING id, key, name, status, created_at`,
        [
          key, requestedBy, allIds, environment.id, source,
          JSON.stringify({
            ...callerMeta, run_group: runId, suite_key: 'fan-out', application_key: application.key, environment_key: environment.key,
            trigger: { reason: typeof r.reason === 'string' ? r.reason.slice(0, 300) : null, scope },
            sla_plan: storedPlan, sla_run_started_at: new Date().toISOString(),
            ...modeResult.metadata, fan_out: { workers: modeResult.workers, index: i + 1 },
          }),
          `${label} (worker ${i + 1}/${modeResult.workers}) — ${stamp}`,
        ]
      );
      created.push({ ...rows[0], suite_key: 'fan-out', cases: allIds.length });
    }
  }

  for (const g of fanOut ? [] : groups) {
    // A SIT suite is never split: the worker runs each SIT file once for all of its
    // cases in the execution, and SIT executions do not overlap on an environment
    // anyway (executions.ts serialGroupOf), so parts would only repeat each file's
    // sign-in and browser start once per part.
    const shards = g.sit ? 1 : shardCountFor(g.case_ids.length, slots, runPlan.target_workers);
    const parts = dealCases(g.case_ids, shards);
    for (let i = 0; i < shards; i++) {
      const chunkIds = parts[i] || [];
      if (!chunkIds.length) continue;
      const key = `exec-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
      const shardSuffix = shards > 1 ? ` (part ${i + 1}/${shards})` : '';
      const what = scheduleName
        ? (groups.length > 1 ? `${scheduleName} · ${g.suite_name}${shardSuffix}` : `${scheduleName}${shardSuffix}`)
        : `${g.suite_name}${shardSuffix}`;
      const { rows } = await insert(
        `INSERT INTO executions (
           key, name, requested_by, test_suite_id, test_case_ids, environment_id,
           execution_location, status, trigger_source, metadata
         ) VALUES ($1,$8,$2,$3,$4,$5,'out_of_container','queued',$6,$7::jsonb)
         RETURNING id, key, name, status, created_at`,
        [
          key, requestedBy, g.suite_id, chunkIds, environment.id, source,
          JSON.stringify({
            ...callerMeta,
            run_group: runId,
            suite_key: g.suite_key,
            application_key: application.key,
            environment_key: environment.key,
            trigger: { reason: typeof r.reason === 'string' ? r.reason.slice(0, 300) : null, scope },
            sla_plan: storedPlan,
            sla_run_started_at: new Date().toISOString(),
            ...(shards > 1 ? { shard: { index: i + 1, of: shards } } : {}),
          }),
          `${what} — ${stamp}`,
        ]
      );
      created.push({ ...rows[0], suite_key: g.suite_key, cases: chunkIds.length });
    }
  }

  // Auto-fix loop opt-in: start a per-run loop that reruns failing cases up to a
  // configured cap. See apps/api/src/run-fix-loop.ts. A nested rerun carries
  // auto_fix_parent but not auto_fix.enabled, so a retry never spawns its own loop.
  // On by default for a run a person starts (trigger_source 'manual'); an explicit auto_fix setting always wins.
  const autoFixRaw = resolveAutoFix((callerMeta as any).auto_fix, autoFixDefaultOn(source, callerMeta as any));
  const autoFixOn = autoFixRaw !== null;
  let autoFixInfo: { enabled: true; max_attempts: number } | null = null;
  if (autoFixOn) {
    const defaultMax = await fixLoopDefaultMaxAttempts();
    const maxAttempts = clampAttempts(autoFixRaw?.max_attempts ?? defaultMax);
    const trackedCaseIds = new Set<string>(groups.flatMap((g) => g.case_ids));
    const caseKeys = candidates
      .filter((c: any) => trackedCaseIds.has(c.id))
      .map((c: any) => String(c.key))
      .filter(Boolean);
    try {
      await startFixLoop({
        run_id: runId,
        application_key: application.key,
        environment_key: environment.key,
        case_keys: caseKeys,
        max_attempts: maxAttempts,
        requested_by: requestedBy,
      });
      autoFixInfo = { enabled: true, max_attempts: maxAttempts };
    } catch (err) {
      // Loop creation is best-effort — never block the run itself.
      console.warn(`[auto-fix] failed to start loop for ${runId}: ${(err as Error).message}`);
    }
  }

  return {
    status: 202,
    body: {
      data: {
        run_id: runId,
        ...planView,
        executions: created,
        status_url: `/api/v1/runs/${runId}`,
        evidence_url: `/api/v1/runs/${runId}/evidence`,
        ...(autoFixInfo ? { auto_fix: autoFixInfo } : {}),
      },
      message: `Queued ${totalCases} cases in ${created.length} executions`,
      ...(workers === 0 ? { warning: 'No worker is online — the run stays queued until one registers' } : {}),
    },
    queued: {
      run_id: runId,
      application_id: application.id,
      environment: environment.key,
      executions: created.length,
      total_cases: totalCases,
      excluded: excluded.length,
      trigger_source: source,
    },
  };
}

export async function triggerRoutes(app: FastifyInstance) {
  app.post<{ Body: Record<string, unknown> }>('/api/v1/runs', async (req, reply) => {
    const b = req.body || {};
    const outcome = await queueRun(b as unknown as RunRequest, req.actor?.id);
    if (outcome.queued) {
      await audit(req, 'run.trigger', 'application', outcome.queued.application_id, outcome.queued);
    }
    return reply.status(outcome.status).send(outcome.body);
  });

  const listRuns = async (req: FastifyRequest, reply: FastifyReply) => {
    const q = req.query as Record<string, string>;
    const limit = Math.max(1, Math.min(Number(q.limit) || 20, 100));
    const params: unknown[] = [];
    const clauses = [`e.metadata->>'run_group' IS NOT NULL`];
    if (q.application) {
      params.push(q.application);
      clauses.push(`e.metadata->>'application_key' = $${params.length}`);
    }
    if (q.environment) {
      params.push(q.environment);
      clauses.push(`(env.key = $${params.length} OR env.id::text = $${params.length})`);
    }
    params.push(limit);
    const { rows } = await query(
      `SELECT e.metadata->>'run_group' AS run_id,
              max(e.metadata->>'application_key') AS application,
              max(env.key) AS environment,
              max(e.trigger_source) AS trigger_source,
              min(e.created_at) AS created_at,
              max(e.finished_at) AS finished_at,
              count(*)::int AS executions,
              sum(cardinality(e.test_case_ids))::int AS cases,
              count(*) FILTER (WHERE e.status = ANY('{queued,preparing,running}'::execution_status[]))::int AS active,
              count(*) FILTER (WHERE e.status = 'passed')::int AS passed,
              count(*) FILTER (WHERE e.status NOT IN ('passed','queued','preparing','running','cancelled'))::int AS failed
       FROM executions e
       LEFT JOIN environments env ON env.id = e.environment_id
       WHERE ${clauses.join(' AND ')}
       GROUP BY 1
       ORDER BY (count(*) FILTER (WHERE e.status = ANY('{queued,preparing,running}'::execution_status[])) > 0) DESC,
                min(e.created_at) DESC
       LIMIT $${params.length}`,
      params
    );
    return reply.send({
      data: rows.map((r: any) => ({
        ...r,
        state: r.active ? 'running' : 'completed',
        status_url: `/api/v1/runs/${encodeURIComponent(r.run_id)}`,
      })),
    });
  };
  app.get('/api/v1/runs', listRuns);
  app.get('/api/v1/runs/', listRuns);

  app.get<{ Params: { runId: string } }>('/api/v1/runs/:runId', async (req, reply) => {
    const run = await loadRun(req.params.runId);
    if (!run) return reply.status(404).send({ error: 'Run not found' });
    const summary = summarize(req.params.runId, run.executions, run.results, await onlineWorkers());
    const problems = run.results
      .filter((r: any) => r.status !== 'passed' && r.status !== 'skipped')
      .slice(0, 100)
      .map((r: any) => ({
        result_id: r.id,
        case_key: r.case_key,
        name: r.case_name,
        method: r.execution_method,
        status: r.status,
        classification: r.classification,
        message: r.message,
        evidence_count: r.evidence_count,
        evidence_url: `/api/v1/execution-results/${r.id}/evidence`,
      }));
    const missingEvidence = run.results
      .filter((r: any) => VERDICT_STATUSES.has(r.status) && !r.evidence_count)
      .slice(0, 100)
      .map((r: any) => ({ result_id: r.id, case_key: r.case_key, status: r.status }));
    // --- SLA plan + breach audit ---------------------------------------
    const firstMeta: any = run.executions[0]?.metadata || {};
    const slaPlan = firstMeta.sla_plan || null;
    const slaStartedAt = firstMeta.sla_run_started_at || summary.started_at || null;
    let slaStatus: any = null;
    if (slaPlan && slaStartedAt) {
      const start = Date.parse(slaStartedAt);
      const finish = summary.finished_at ? Date.parse(summary.finished_at) : null;
      const nowOrFinish = finish ?? Date.now();
      const elapsed = Math.max(0, Math.round((nowOrFinish - start) / 1000));
      const projectedFinish = start + Number(slaPlan.projected_wall_clock_s || 0) * 1000;
      const slaDeadline = start + Number(slaPlan.sla_target_s || 1800) * 1000;
      const breached = finish ? finish > slaDeadline : nowOrFinish > slaDeadline;
      let reason: string | null = null;
      if (breached) {
        if (summary.totals.reported < slaPlan.cases_in_sla) {
          reason = `only ${summary.totals.reported} of ${slaPlan.cases_in_sla} SLA cases reported — workers claimed slower than the planner projected`;
        } else if ((slaPlan.available_workers || 0) < (slaPlan.target_workers || 0)) {
          reason = `ran with ${slaPlan.available_workers} workers; the plan called for ${slaPlan.target_workers}`;
        } else {
          reason = 'cases finished slower than the historical rate; the planner input needs recalibration';
        }
      }
      slaStatus = {
        plan: slaPlan,
        started_at: new Date(start).toISOString(),
        elapsed_s: elapsed,
        projected_finish_at: new Date(projectedFinish).toISOString(),
        deadline_at: new Date(slaDeadline).toISOString(),
        on_track: finish ? finish <= slaDeadline : nowOrFinish <= slaDeadline,
        breached,
        breach_reason: reason,
        actual_finish_at: finish ? new Date(finish).toISOString() : null,
      };
    }
    return reply.send({ data: { ...summary, problems, missing_evidence: missingEvidence, sla: slaStatus } });
  });

  // Stops one run and nothing else (unlike /executions/cancel-all): only this run's
  // executions that have not finished. A run with nothing left to stop answers 200
  // with cancelled: 0, so a caller can call it again to clean up without branching.
  app.post<{ Params: { runId: string } }>('/api/v1/runs/:runId/cancel', async (req, reply) => {
    const run = await loadRun(req.params.runId);
    if (!run) return reply.status(404).send({ error: 'Run not found' });
    const ids = run.executions.filter((e: any) => ACTIVE.includes(e.status)).map((e: any) => e.id);
    let cancelled = 0;
    if (ids.length) {
      const { rows } = await query(
        `UPDATE executions SET status = 'cancelled', finished_at = now()
         WHERE id = ANY($1::uuid[]) AND status IN ('queued','preparing','running')
         RETURNING id`,
        [ids]
      );
      cancelled = rows.length;
    }
    await audit(req, 'run.cancel', 'run', undefined, { run_id: req.params.runId, cancelled });
    return reply.send({ data: { run_id: req.params.runId, executions: run.executions.length, cancelled } });
  });

  app.get<{ Params: { runId: string } }>('/api/v1/runs/:runId/evidence', async (req, reply) => {
    const run = await loadRun(req.params.runId);
    if (!run) return reply.status(404).send({ error: 'Run not found' });
    const resultIds = run.results.map((r: any) => r.id);
    const { rows } = resultIds.length
      ? await query(
          `SELECT id, execution_result_id, evidence_type, storage_key, content_type, size_bytes, redacted, metadata, created_at
           FROM evidence WHERE execution_result_id = ANY($1::uuid[]) ORDER BY created_at`,
          [resultIds]
        )
      : { rows: [] as any[] };
    const byResult = new Map<string, any[]>();
    for (const ev of rows) {
      const list = byResult.get(ev.execution_result_id) || [];
      list.push({
        id: ev.id,
        type: ev.evidence_type,
        content_type: ev.content_type,
        size_bytes: ev.size_bytes,
        sha256: ev.metadata?.sha256 ?? null,
        redacted: ev.redacted,
        created_at: ev.created_at,
        url: evidenceUrl(ev.storage_key),
      });
      byResult.set(ev.execution_result_id, list);
    }
    return reply.send({
      data: {
        run_id: req.params.runId,
        evidence_items: rows.length,
        cases: run.results.map((r: any) => ({
          case_key: r.case_key,
          name: r.case_name,
          method: r.execution_method,
          status: r.status,
          evidence: byResult.get(r.id) || [],
        })),
      },
    });
  });
}
