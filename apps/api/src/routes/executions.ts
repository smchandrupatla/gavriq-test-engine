import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { authorize, blocked, permits, runDecisions, workerContext } from '../gpw-context.js';
import { claimMismatch, claimWriteRefusal, environmentRefusal, notHeld, writeRefusal } from '../run-guards.js';
import { capabilitySql } from '../worker-capabilities.js';
import { query, withTransaction } from '../db/client.js';
import { audit } from '../middleware/rbac.js';
import { humanDateTime } from '../lib/naming.js';
import { deployFirstIfDown } from '../infra.js';
import { ingestExecution } from '../defects/service.js';
import { reclaimQuietly } from '../execution-reaper.js';
import { RUNNABLE_SQL, leftOutMessage, partitionRunnable, skipSuspendedAtClaim, suspendedRemark } from '../suspension.js';
import { normaliseClassification } from '../classification.js';
import { shouldStandAside } from '../claim-spread.js';
import { PREEMPT_AFTER_SECONDS, PREEMPT_FILLER_SQL } from '../filler-priority.js';
import { LANES_EXHAUSTED_SQL, PUBLIC_READ_SQL, claimTimedOut, refusals, sitMayOverlapSql } from '../allocation.js';
import { tenantWideAdmission, tenantWideCaseSql } from '../tenant-wide-cases.js';
import { dealCases, parallelSlots, shardCountFor } from '../run-planner.js';
import { AGED_AFTER_MS, AGED_OVERSHOOT, admits, capacityNow, executionWeightSql, weightClassOf } from '../capacity.js';
import { FIRST_IN_TIER_SQL, PRIORITY_TIER_SQL } from '../priority.js';

/** "<case name> — <timestamp>" for a single case, "<suite name> — <timestamp>" for many, else "Run — <timestamp>". */
function runName(caseNames: string[], suiteName: string | null, at: Date): string {
  const stamp = humanDateTime(at);
  if (caseNames.length === 1) return `${caseNames[0]} — ${stamp}`;
  if (suiteName) return `${suiteName} — ${stamp}`;
  return `Run — ${stamp}`;
}

/**
 * Identity lanes — one signed-in identity per running execution.
 *
 * An application that ends every session of a user on sign-out, or caps how many
 * sessions a user may hold, cannot have two cases running at the same time under
 * one user: the first to sign out (or the sixth to sign in) ends the other's
 * session mid-test. An environment that lists a pool of identities in its
 * config.vars (`pool_user_0` … `pool_user_N`) therefore gets a LANE per running
 * execution: the lowest pool index no other running execution on that environment
 * holds. It is stored as `metadata.identity_lane`; the worker resolves
 * {{username}} / {{password}} to that pool entry for every case of the execution
 * (apps/worker/src/worker.ts). The lane is free again when the execution ends.
 *
 * Returns the lane, null when the environment has no pool (nothing to lease), or
 * 'none-free' when every lane is taken — the execution then stays queued instead
 * of doubling up on an identity. The caller (admitExecution) holds the
 * environment's claim lock, so two workers claiming at once cannot be handed the
 * same lane.
 */
type ClaimClient = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };

async function leaseIdentityLane(client: ClaimClient, environmentId: string, workerId: string, publicRead: boolean): Promise<number | null | 'none-free'> {
  const { rows } = await client.query('SELECT key, config FROM environments WHERE id = $1', [environmentId]);
  if (rows[0]?.key==='sand-bench-local' && process.env.GPW_DEDICATED_LOCAL==='1') {
    const roster = rows[0].config?.worker_lanes || {};
    const lane = roster[workerId];
    if (!Number.isSafeInteger(lane) || lane < 0 || Object.values(roster).filter(n=>n===lane).length!==1) return 'none-free';
    const busy = await client.query(
      `SELECT 1 FROM executions WHERE environment_id=$1 AND status IN ('running','preparing')
       AND (worker_id=$2 OR metadata->>'identity_lane'=$3) LIMIT 1`,[environmentId,workerId,String(lane)]);
    return busy.rows.length ? 'none-free' : lane;
  }
  if (publicRead) return null;
  const vars = (rows[0]?.config?.vars || {}) as Record<string, unknown>;
  const lanes = Object.keys(vars)
    .map((name) => /^pool_user_(\d+)$/.exec(name)?.[1])
    .filter((n): n is string => n !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
  if (!lanes.length) return null;
  const { rows: busy } = await client.query(
    `SELECT metadata->>'identity_lane' AS lane FROM executions
     WHERE environment_id = $1 AND status IN ('running','preparing') AND metadata ? 'identity_lane'`,
    [environmentId]
  );
  const taken = new Set(busy.map((r) => Number(r.lane)));
  const free = lanes.find((l) => !taken.has(l));
  return free === undefined ? 'none-free' : free;
}

/**
 * Executions that must not overlap on one environment. The application team's
 * SIT suite signs in as the administrator, file by file, and opens its own
 * sessions as it goes; the application allows the administrator a handful of
 * sessions and ends all of them on a sign-out. Two SIT files running at the same
 * time therefore end each other's sessions mid-test — so an execution that holds
 * SIT cases runs only while no other one does ("sit"). Everything else keeps
 * running beside it on its own identity lane.
 */
async function serialGroupOf(client: ClaimClient, execution: { test_case_ids?: string[] | null }): Promise<string | null> {
  const ids = execution.test_case_ids || [];
  if (!ids.length) return null;
  const { rows } = await client.query(
    `SELECT 1 FROM test_cases WHERE id = ANY($1::uuid[]) AND (script LIKE 'sit/cases/%' OR script LIKE '%.sit.ts%') LIMIT 1`,
    [ids]
  );
  return rows.length ? 'sit' : null;
}

/** True when the execution holds a case from a file that switches a tenant-wide setting (tenant-wide-cases.ts). */
async function holdsTenantWideCase(client: ClaimClient, execution: { test_case_ids?: string[] | null }): Promise<boolean> {
  const ids = execution.test_case_ids || [];
  if (!ids.length) return false;
  const { rows } = await client.query(`SELECT 1 FROM test_cases tc WHERE tc.id = ANY($1::uuid[]) AND ${tenantWideCaseSql('tc')} LIMIT 1`, [ids]);
  return rows.length > 0;
}

/** True when this environment's workers each sign in as their own administrator and the operator allowed overlapping SIT (GPW_SIT_PARALLEL=1). */
async function ownAdministrators(client: ClaimClient, environmentId: string): Promise<boolean> {
  if (process.env.GPW_DEDICATED_LOCAL !== '1' || process.env.GPW_SIT_PARALLEL !== '1') return false;
  const { rows } = await client.query(`SELECT 1 FROM environments WHERE id = $1 AND key = 'sand-bench-local' AND config ? 'worker_lanes'`, [environmentId]);
  return rows.length > 0;
}

/**
 * May this queued execution start now? Answers with what it starts with (its
 * identity lane, its serial group), or null when it has to wait: its serial
 * group is busy on the environment, or no identity lane is free. Decided under
 * a per-environment lock held to the end of the claim transaction.
 */
async function admitExecution(
  client: ClaimClient,
  execution: { public_read?: boolean; environment_id?: string | null; test_case_ids?: string[] | null; metadata?: Record<string, unknown> | null },
  workerId: string,
  /** The capacity governor is on and bounds the total work, so a run's own worker limit does not hold a free worker back. */
  softRunCap = false,
): Promise<{ lane: number | null; serialGroup: string | null } | null> {
  const environmentId = execution.environment_id;
  const runGroup = String(execution.metadata?.run_group || '');
  // Same case(s) on all workers: a worker takes one execution of the run, never a second, so every worker gets its own.
  if (runGroup && execution.metadata?.fan_out) {
    const { rows: mine } = await client.query(
      `SELECT 1 FROM executions WHERE worker_id = $2 AND metadata->>'run_group' = $1 AND status <> 'queued' LIMIT 1`,
      [runGroup, workerId]
    );
    if (mine.length) { refusals.record('run_worker_cap'); return null; }
  }
  const plan = execution.metadata?.sla_plan as Record<string, unknown> | undefined;
  const workerCap = Math.floor(Number(plan?.target_workers));
  if (runGroup && !execution.metadata?.fan_out && !softRunCap && Number.isFinite(workerCap) && workerCap > 0) {
    // Serialize distinct-worker admission for this run so simultaneous polls
    // cannot both pass the last available worker slot.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`run:${runGroup}`]);
    const { rows } = await client.query(
      `SELECT count(DISTINCT worker_id)::int AS n,
              bool_or(worker_id = $2) AS already_on_run
       FROM executions
       WHERE metadata->>'run_group' = $1 AND status IN ('running','preparing')`,
      [runGroup, workerId]
    );
    const activeWorkers = Number(rows[0]?.n || 0);
    if (activeWorkers >= workerCap && !rows[0]?.already_on_run) { refusals.record('run_worker_cap'); return null; }
  }
  if (!environmentId) return { lane: null, serialGroup: null };
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`claim:${environmentId}`]);
  // A case file that switches a tenant-wide setting (tenant-wide-cases.ts) runs alone on the environment.
  const tenantWide = await holdsTenantWideCase(client, execution);
  const { rows: [onEnv] } = await client.query(
    `SELECT count(*)::int AS n, COALESCE(bool_or(metadata->>'serial_group' = 'tenant_wide'), false) AS tenant_wide_running
       FROM executions WHERE environment_id = $1 AND status IN ('running','preparing')`,
    [environmentId]
  );
  if (tenantWideAdmission({ tenantWide, runningOnEnvironment: Number(onEnv?.n || 0), tenantWideRunning: !!onEnv?.tenant_wide_running }) === 'wait') {
    refusals.record('tenant_wide');
    return null;
  }
  if (tenantWide) {
    const lane = await leaseIdentityLane(client, environmentId, workerId, false);
    if (lane === 'none-free') { refusals.record('lane'); return null; }
    return { lane, serialGroup: 'tenant_wide' };
  }
  const serialGroup = await serialGroupOf(client, execution);
  // SIT runs one at a time because its sign-ins as one shared administrator end each other's sessions. A dedicated local worker signs in
  // with its OWN administrator account (gpw-admin-N), so with GPW_SIT_PARALLEL=1 the SIT executions of that environment may overlap.
  if (serialGroup && !(await ownAdministrators(client, environmentId))) {
    const { rows } = await client.query(
      `SELECT 1 FROM executions
       WHERE environment_id = $1 AND status IN ('running','preparing') AND metadata->>'serial_group' = $2 LIMIT 1`,
      [environmentId, serialGroup]
    );
    if (rows.length) { refusals.record('serial_group'); return null; }
  }
  const lane = await leaseIdentityLane(client, environmentId, workerId, !serialGroup && execution.public_read === true);
  if (lane === 'none-free') { refusals.record('lane'); return null; }
  return { lane, serialGroup };
}

/** How often the claim's housekeeping runs (server.ts): once per engine process, not on every poll of every worker. */
export const CLAIM_HOUSEKEEPING_MS = 15_000;

/** The claim's housekeeping. Each step stands alone: one that fails does not stop the others or the claims. */
export async function claimHousekeeping(): Promise<void> {
  // A worker that died mid-job leaves its execution "running". One that stopped reporting for 3 minutes is gone, and one
  // that came back under the same id shows no sign of life on it for the whole lease: both go back to the queue (KAN-2458).
  await reclaimQuietly({ query });

  // A demanded run never waits behind a filler run: a filler SIT execution holding the SIT slot is cancelled once a demanded one has waited for it.
  await query(PREEMPT_FILLER_SQL, [PREEMPT_AFTER_SECONDS]).catch(() => undefined);

  // A same-case or endurance execution nobody could take within 2 minutes is not left to wait for ever: the run goes
  // ahead on the workers it got, and the run reports "ran on N of M workers".
  await query(
    `UPDATE executions SET status = 'cancelled', finished_at = now(),
            metadata = metadata || jsonb_build_object('unclaimed_reason', 'no worker free to take it')
      WHERE status = 'queued' AND metadata ? 'fan_out' AND created_at < now() - interval '2 minutes'
        AND metadata->>'last_reclaimed_at' IS NULL`
  ).catch(() => undefined);

  // Case ownership (case-ownership.ts): an owner that stopped reporting, or whose fix loop is no longer running,
  // gives its case back, so no case waits for ever on a worker that is gone.
  await query(
    `UPDATE case_owners o SET state = 'released', updated_at = now(),
            reason = CASE WHEN l.state IS DISTINCT FROM 'running' THEN 'the fix loop is no longer running' ELSE 'the owner stopped reporting' END
       FROM case_owners c LEFT JOIN run_fix_loops l ON l.run_id = c.loop_run_id
      WHERE o.loop_run_id = c.loop_run_id AND o.case_key = c.case_key
        AND c.state IN ('fixing','proving')
        AND (l.state IS DISTINCT FROM 'running'
             OR NOT EXISTS (SELECT 1 FROM workers w WHERE w.id = c.worker_id AND w.last_heartbeat > now() - interval '3 minutes'))`
  ).catch(() => undefined);
}

export interface RunAllOutcome {
  status: number;
  body: Record<string, any>;
  /** Set only when executions were actually queued (not on dry_run or an empty plan): what to audit. */
  audit?: { application_id: string; details: Record<string, unknown> };
}

/**
 * Rolling fail-rate guard for a run_group. After each result lands, look at
 * the most-recent reported results across every execution in the group and,
 * if more than half of them are failures, cancel every still-queued execution
 * in the group so nobody waits on an obviously broken deploy.
 *
 * Tunable via the engine's `runtime_settings` row:
 *   rolling_fail_cancel_enabled  (default true)
 *   rolling_fail_cancel_window   (default 20 — minimum results before the guard fires)
 *   rolling_fail_cancel_threshold(default 0.5 — fraction, 0.5 = 50 %)
 *
 * Running executions are left alone (they finish or time out normally); only
 * queued ones are cancelled. A group never cancels itself twice: once at least
 * one execution carries `metadata.rolling_fail_cancelled`, the guard is quiet.
 */
async function cancelOnRollingFailure(runGroup: string): Promise<void> {
  // An endurance run records failures on purpose and has its own stop limit (stop_after_failures): the guard leaves it alone.
  const endurance = await query(`SELECT 1 FROM executions WHERE metadata->>'run_group' = $1 AND metadata ? 'endurance' LIMIT 1`, [runGroup]);
  if (endurance.rows.length) return;
  const settings = await query(
    `SELECT rolling_fail_cancel_enabled AS enabled,
            rolling_fail_cancel_window AS window,
            rolling_fail_cancel_threshold_pct AS threshold_pct
     FROM settings WHERE id = true`
  ).catch(() => ({ rows: [] as any[] }));
  const row = settings.rows[0] as { enabled?: boolean; window?: number; threshold_pct?: number } | undefined;
  if (!row || row.enabled === false) return;
  const window = Math.max(5, Number(row.window) || 20);
  const threshold = Math.min(1, Math.max(0.1, (Number(row.threshold_pct) || 50) / 100));

  const already = await query(
    `SELECT 1 FROM executions
     WHERE metadata->>'run_group' = $1 AND (metadata->>'rolling_fail_cancelled') = 'true' LIMIT 1`,
    [runGroup]
  );
  if (already.rows.length) return;

  const recent = await query(
    `SELECT er.status FROM execution_results er
     JOIN executions ex ON ex.id = er.execution_id
     WHERE ex.metadata->>'run_group' = $1
     ORDER BY er.created_at DESC
     LIMIT $2`,
    [runGroup, window]
  );
  if (recent.rows.length < window) return;
  const failed = recent.rows.filter((r: any) => r.status !== 'passed' && r.status !== 'skipped').length;
  if (failed / recent.rows.length <= threshold) return;

  const cancelled = await query(
    `UPDATE executions
       SET status = 'cancelled',
           finished_at = now(),
           metadata = metadata || jsonb_build_object(
             'rolling_fail_cancelled', 'true',
             'rolling_fail_cancel_reason', $2::text
           )
     WHERE metadata->>'run_group' = $1 AND status IN ('queued','preparing')
     RETURNING id`,
    [runGroup, `rolling fail rate ${failed}/${recent.rows.length} > ${Math.round(threshold * 100)}%`]
  );
  if (cancelled.rowCount) {
    console.warn(`[rolling-fail-cancel] run_group ${runGroup}: ${failed}/${recent.rows.length} failed; cancelled ${cancelled.rowCount} queued executions`);
    // Nudge the infra lifecycle so the stack can tear down as soon as any
    // still-running executions finish — teardown-after-run doesn't wait on
    // the cancelled queue, same as a normal run that completes.
    try {
      const { infraTick } = await import('../infra.js');
      await infraTick();
    } catch { /* best effort — the periodic tick will catch it within 60s */ }
  }
}

/**
 * Plan and queue "everything" for one application: one execution per
 * non-empty suite, grouped under a shared metadata.run_group id. Shared by
 * the console's "Run everything" button (`/api/v1/executions/run-all`) and
 * the post-deploy "deploy and run" flow (`routes/deployments.ts`), so both
 * mean exactly the same thing by "everything". Never throws for a caller
 * mistake: the outcome carries the HTTP status and body to answer with.
 */
export async function runAllCases(b: Record<string, unknown>, actorId?: string | null): Promise<RunAllOutcome> {
  const appKey = typeof b.application_key === 'string' ? b.application_key : null;
  const appId = typeof b.application_id === 'string' ? b.application_id : null;
  if (!appKey && !appId) {
    return { status: 400, body: { error: 'Provide application_key or application_id' } };
  }

  const appRow = await query(
    `SELECT id, key, name FROM applications WHERE ${appId ? 'id::text = $1' : 'key = $1'}`,
    [appId || appKey]
  );
  if (!appRow.rows[0]) return { status: 404, body: { error: 'Application not found' } };
  const application = appRow.rows[0];

  let environmentId: string | null = null;
  if (typeof b.environment_id === 'string' && b.environment_id) {
    const env = await query(
      `SELECT id, key, config FROM environments WHERE id::text = $1 OR key = $1`,
      [b.environment_id]
    );
    if (!env.rows[0]) return { status: 404, body: { error: 'Environment not found' } };
    environmentId = env.rows[0].id;
    // A managed stack that is down is deployed first; "everything" is queued when the deploy succeeds.
    if (b.dry_run !== true) {
      const deferred = await deployFirstIfDown(
        env.rows[0],
        { planner: 'run_all', application: application.key, trigger_source: (b.trigger_source as string) || 'run-all', requested_by: (b.requested_by as string) ?? actorId ?? null },
        actorId
      );
      if (deferred) return { status: deferred.status, body: deferred.body };
    }
  }

  const suites = await query(
    `SELECT s.id, s.key, s.name, s.suite_type,
            COALESCE(array_agg(m.test_case_id ORDER BY m.sort_order) FILTER (WHERE m.test_case_id IS NOT NULL), '{}') AS case_ids
     FROM test_suites s
     LEFT JOIN test_case_suites m ON m.test_suite_id = s.id
     LEFT JOIN test_cases tc ON tc.id = m.test_case_id AND ${RUNNABLE_SQL}
     WHERE s.application_id = $1 AND tc.id IS NOT NULL
     GROUP BY s.id
     ORDER BY s.key`,
    [application.id]
  );
  // Suspended cases are left out of "everything" (suspension.ts); say which, so nobody wonders.
  const suspended = await query(
    `SELECT DISTINCT tc.key, tc.suspended_reason FROM test_cases tc
     JOIN test_case_suites m ON m.test_case_id = tc.id JOIN test_suites s ON s.id = m.test_suite_id
     WHERE s.application_id = $1 AND tc.suspended_at IS NOT NULL AND tc.lifecycle NOT IN ('deprecated','archived')
     ORDER BY tc.key`,
    [application.id]
  );
  const leftOutSuspended = suspended.rows.map((r: any) => ({ case_key: r.key, reason: suspendedRemark(r.suspended_reason) }));

  const seen = new Set<string>();
  const plan: Array<{ suite_id: string; suite_key: string; suite_name: string; case_ids: string[] }> = [];
  for (const s of suites.rows) {
    const ids = (s.case_ids as string[]).filter((id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    if (ids.length) plan.push({ suite_id: s.id, suite_key: s.key, suite_name: s.name, case_ids: ids });
  }

  const totalCases = plan.reduce((n, p) => n + p.case_ids.length, 0);
  if (b.dry_run === true) {
    return {
      status: 200,
      body: {
        data: {
          application: application.key,
          environment_id: environmentId,
          total_cases: totalCases,
          suites: plan.map((p) => ({ key: p.suite_key, name: p.suite_name, cases: p.case_ids.length })),
          left_out_suspended: leftOutSuspended,
        },
      },
    };
  }
  if (!totalCases) return { status: 400, body: { error: 'Application has no runnable cases' } };

  // Stamp application_version on every execution the "Run everything" planner creates,
  // so the Test runs table can show + filter by it.
  const applicationVersion = typeof b.application_version === 'string' && b.application_version.trim()
    ? b.application_version.trim()
    : null;
  const runGroup = `all-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
  const batchAt = new Date();
  const created: any[] = [];
  // A suite is queued as one execution, and one execution is run by one worker: a big suite would keep a single
  // worker busy while the rest of the pool sat idle. Split it into parts (dealt, so each part has the same mix of
  // quick and slow cases) that the whole pool takes at once. SIT suites stay whole: their files share sessions.
  const online = await query(`SELECT count(*)::int AS c FROM workers WHERE last_heartbeat > now() - interval '60 seconds' AND status <> 'draining'`).catch(() => ({ rows: [{ c: 1 }] as any[] }));
  const workersOnline = Math.max(1, Number(online.rows[0]?.c || 1));
  const slots = parallelSlots(workersOnline, Number(process.env.WORKER_MAX_CONCURRENCY || 5));
  const parts: Array<{ suite_id: string; suite_key: string; suite_name: string; case_ids: string[]; part?: string }> = [];
  for (const p of plan) {
    const sit = await query(`SELECT 1 FROM test_cases WHERE id = ANY($1::uuid[]) AND (script LIKE 'sit/cases/%' OR script LIKE '%.sit.ts%') LIMIT 1`, [p.case_ids]);
    const n = sit.rows.length ? 1 : shardCountFor(p.case_ids.length, slots, workersOnline);
    if (n <= 1) { parts.push(p); continue; }
    dealCases(p.case_ids, n).forEach((ids, i) => { if (ids.length) parts.push({ ...p, case_ids: ids, part: ` (part ${i + 1}/${n})` }); });
  }
  for (const p of parts) {
    const key = `exec-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
    const name = runName([], p.suite_name + (p.part || ''), batchAt);
    const { rows } = await query(
      `INSERT INTO executions (
         key, name, requested_by, test_suite_id, test_case_ids, environment_id,
         execution_location, status, trigger_source, metadata
       ) VALUES ($1,$2,$3,$4,$5,$6,'out_of_container','queued',$7,$8::jsonb)
       RETURNING id, key, name, test_suite_id, test_case_ids, status, created_at`,
      [
        key, name, (b.requested_by as string) ?? actorId ?? null, p.suite_id, p.case_ids, environmentId,
        (b.trigger_source as string) || 'run-all',
        JSON.stringify({
          run_group: runGroup, suite_key: p.suite_key, application_key: application.key,
          ...(applicationVersion ? { application_version: applicationVersion } : {}),
        }),
      ]
    );
    created.push({ ...rows[0], suite_key: p.suite_key, suite_name: p.suite_name });
  }

  return {
    status: 202,
    body: {
      data: {
        run_group: runGroup,
        application: application.key,
        environment_id: environmentId,
        total_cases: totalCases,
        executions: created,
        left_out_suspended: leftOutSuspended,
      },
      message: `Queued ${created.length} suite executions (${totalCases} cases)${leftOutSuspended.length ? `; ${leftOutSuspended.length} suspended case${leftOutSuspended.length === 1 ? '' : 's'} left out` : ''}`,
    },
    audit: {
      application_id: application.id,
      details: { run_group: runGroup, executions: created.length, total_cases: totalCases, environment_id: environmentId },
    },
  };
}

export async function executionRoutes(app: FastifyInstance) {
  app.get('/api/v1/executions', async (req, reply) => {
    const q = req.query as Record<string, string>;
    const clauses: string[] = [];
    const params: unknown[] = [];
    let i = 1;
    if (q.status) { clauses.push(`e.status = $${i++}::execution_status`); params.push(q.status); }
    if (q.environment_id) { clauses.push(`e.environment_id = $${i++}`); params.push(q.environment_id); }
    if (q.test_suite_id) { clauses.push(`e.test_suite_id = $${i++}`); params.push(q.test_suite_id); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const { rows } = await query(
      `SELECT e.*, s.name AS suite_name FROM executions e LEFT JOIN test_suites s ON s.id = e.test_suite_id ${where} ORDER BY e.created_at DESC LIMIT 50`,
      params
    );
    return reply.send({ data: rows });
  });

  app.get<{ Params: { id: string } }>('/api/v1/executions/:id', async (req, reply) => {
    const { rows } = await query(
      `SELECT e.*, s.name AS suite_name, s.key AS suite_key, env.name AS environment_name, env.base_url AS environment_base_url
       FROM executions e
       LEFT JOIN test_suites s ON s.id = e.test_suite_id
       LEFT JOIN environments env ON env.id = e.environment_id
       WHERE e.id::text = $1 OR e.key = $1`,
      [req.params.id]
    );
    if (!rows[0]) return reply.status(404).send({ error: 'Execution not found' });
    const results = await query(
      `SELECT er.*, c.key AS test_case_key, c.name AS test_case_name, c.test_type, c.execution_method
       FROM execution_results er
       LEFT JOIN test_cases c ON c.id = er.test_case_id
       WHERE er.execution_id = $1 ORDER BY er.created_at`,
      [rows[0].id]
    );

    const enriched = [];
    for (const r of results.rows) {
      const ev = await query(
        `SELECT * FROM evidence WHERE execution_result_id = $1 ORDER BY created_at`,
        [r.id]
      );
      enriched.push({
        ...r,
        evidence: ev.rows.map((e: any) => ({
          ...e,
          url: e.storage_key
            ? `/api/v1/evidence/file?key=${encodeURIComponent(e.storage_key)}`
            : null,
        })),
      });
    }

    return reply.send({ data: { ...rows[0], results: enriched } });
  });

  app.post<{ Body: Record<string, unknown> }>('/api/v1/executions', async (req, reply) => {
    const b = req.body || {};
    const testCaseIds: string[] = Array.isArray(b.test_case_ids) ? b.test_case_ids : [];
    if (!testCaseIds.length && !b.test_suite_id && !b.test_plan_id) {
      return reply.status(400).send({ error: 'Provide test_case_ids, test_suite_id, or test_plan_id' });
    }

    let resolvedIds = [...testCaseIds];
    if (b.test_suite_id && !resolvedIds.length) {
      const suiteCases = await query(
        'SELECT test_case_id FROM test_case_suites WHERE test_suite_id = $1',
        [b.test_suite_id]
      );
      resolvedIds = suiteCases.rows.map((r: any) => r.test_case_id);
    }

    // Suspended and removed cases are never queued (suspension.ts).
    const requested = resolvedIds.length;
    const { runnable, leftOut } = await partitionRunnable(resolvedIds);
    resolvedIds = runnable;
    // An empty suite too: queued with no case, it was reported as passed although nothing was tested.
    if (!resolvedIds.length && !b.test_plan_id) {
      return reply.status(409).send({ error: `Nothing to run: ${requested ? leftOutMessage(leftOut) : 'the suite has no test cases'}`, code: 'nothing_runnable', left_out: leftOut });
    }

    if (b.environment_id && b.safety_category) {
      const env = await query(
        'SELECT safety_policy FROM environments WHERE id::text = $1 OR key = $1',
        [b.environment_id]
      );
      if (env.rows[0]) {
        const decision = (env.rows[0].safety_policy || {})[b.safety_category as string] || 'prohibited';
        if (decision === 'prohibited') {
          return reply.status(403).send({
            error: 'Safety policy prohibits this test category on the selected environment',
            category: b.safety_category,
            decision,
          });
        }
      }
    }

    // An unknown environment used to be queued with none, and ran against whatever address the worker had by default.
    let environmentId: string | null = null;
    if (b.environment_id) {
      const envRow = await query('SELECT id, key, config, safety_policy FROM environments WHERE id::text = $1 OR key = $1', [String(b.environment_id)]);
      if (!envRow.rows[0]) return reply.status(400).send({ error: `Unknown environment ${String(b.environment_id)}`, code: 'unknown_environment' });
      const apps = await query('SELECT DISTINCT a.key FROM test_cases tc JOIN applications a ON a.id = tc.application_id WHERE tc.id = ANY($1::uuid[])', [resolvedIds]);
      const refusal = environmentRefusal(envRow.rows[0] as any, apps.rows.map((a: any) => String(a.key)));
      if (refusal) return reply.status(409).send({ error: refusal, code: 'environment_of_another_application' });
      const written = await query('SELECT key, steps, validation_rules FROM test_cases WHERE id = ANY($1::uuid[])', [resolvedIds]);
      const writes = writeRefusal(envRow.rows[0] as any, written.rows as any[]);
      if (writes) return reply.status(403).send({ error: writes, code: 'write_prohibited' });
      environmentId = envRow.rows[0].id;
    }

    const [caseRows, suiteRow] = await Promise.all([
      resolvedIds.length
        ? query(
            `SELECT tc.name, a.key AS app_key FROM test_cases tc
             JOIN applications a ON a.id = tc.application_id
             WHERE tc.id = ANY($1::uuid[])`,
            [resolvedIds]
          )
        : Promise.resolve({ rows: [] as any[] }),
      b.test_suite_id
        ? query(
            `SELECT s.name, a.key AS app_key FROM test_suites s
             JOIN applications a ON a.id = s.application_id
             WHERE s.id = $1`,
            [b.test_suite_id]
          )
        : Promise.resolve({ rows: [] as any[] }),
    ]);
    const caseNames = caseRows.rows.map((r: any) => r.name);
    const suiteName = suiteRow.rows[0]?.name ?? null;
    // application_key drives the console's env/app-scoped run filtering (routes/ui.ts /ui/live) —
    // derived from the actual case/suite rather than trusted from the caller.
    const applicationKey = caseRows.rows[0]?.app_key ?? suiteRow.rows[0]?.app_key ?? null;
    const name = runName(caseNames, suiteName, new Date());
    // application_version lets callers tag a run with a branch/tag/version so
    // the Test runs table can show + filter by it. Accept it either on the top
    // level or inside metadata; the top-level wins to make callers simpler.
    const applicationVersion = typeof b.application_version === 'string' && b.application_version.trim()
      ? b.application_version.trim()
      : (b.metadata && typeof b.metadata === 'object' && typeof (b.metadata as any).application_version === 'string'
          ? ((b.metadata as any).application_version as string).trim()
          : null);
    const metadata = {
      ...(b.metadata && typeof b.metadata === 'object' ? b.metadata : {}),
      ...(applicationKey ? { application_key: applicationKey } : {}),
      ...(applicationVersion ? { application_version: applicationVersion } : {}),
    };

    const key = `exec-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
    const { rows } = await query(
      `INSERT INTO executions (
         key, name, requested_by, test_plan_id, test_suite_id, test_case_ids,
         environment_id, execution_location, status, trigger_source, metadata
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8::execution_location,'out_of_container'),'queued',COALESCE($9,'manual'),$10::jsonb)
       RETURNING *`,
      [
        key, name, b.requested_by ?? req.actor?.id ?? null, b.test_plan_id ?? null, b.test_suite_id ?? null,
        resolvedIds, environmentId, b.execution_location ?? null,
        b.trigger_source ?? null, JSON.stringify(metadata),
      ]
    );

    await audit(req, 'execution.queue', 'execution', rows[0]!.id, {
      key,
      case_count: resolvedIds.length,
      environment_id: environmentId,
      trigger_source: b.trigger_source || 'manual',
    });

    return reply.status(202).send({ data: rows[0], message: leftOut.length ? `Execution queued; ${leftOutMessage(leftOut)}` : 'Execution queued', ...(leftOut.length ? { left_out: leftOut } : {}) });
  });

  /**
   * On-demand "run everything" for one application: queues one execution per
   * non-empty suite (cases deduped across suites so nothing runs twice),
   * grouped under a shared metadata.run_group id. With dry_run=true it only
   * returns the plan.
   */
  app.post<{ Body: Record<string, unknown> }>('/api/v1/executions/run-all', async (req, reply) => {
    const outcome = await runAllCases(req.body || {}, req.actor?.id);
    if (outcome.audit) await audit(req, 'execution.run_all', 'application', outcome.audit.application_id, outcome.audit.details);
    return reply.status(outcome.status).send(outcome.body);
  });

  // Status only — what a worker polls while it runs a job, to learn it was cancelled.
  app.get<{ Params: { id: string } }>('/api/v1/executions/:id/status', async (req, reply) => {
    // By id when it is a uuid, else by key, so an index is used (id::text = $1 OR key = $1 read the whole table): every running worker polls this.
    const byId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id);
    const { rows } = await query(`SELECT id,status,metadata->>'application_key' AS app,metadata->>'gpw_revision' AS revision,metadata->>'claim_id' AS claim_id
      FROM executions WHERE ${byId ? 'id = $1::uuid' : 'key = $1'}`, [req.params.id]);
    const row=rows[0];
    if (!row) return reply.status(404).send({ error: 'Execution not found' });
    // Handed to another worker since: the one asking reads "cancelled" and stops.
    if (claimMismatch(req.headers, row.claim_id)) return {data:{id:row.id,status:'cancelled',reason:'The run was handed to another worker.'}};
    if (row.revision && row.status==='running') {
      const decision=await authorize(row.app,'run',row.revision);
      if (!decision.ok) return {data:{id:row.id,status:'blocked',reason:decision.error}};
    }
    return {data:{id:row.id,status:row.status,revision:row.revision}};
  });

  // An endurance worker reports its counters about every minute: they are kept on the execution so a restart resumes
  // from them, and the time is the execution's sign of life for the reaper (execution-reaper.ts).
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/v1/executions/:id/progress', async (req, reply) => {
    const b = req.body || {};
    const { rows: held } = await query(`SELECT metadata->>'claim_id' AS claim_id FROM executions WHERE id = $1`, [req.params.id]);
    if (claimMismatch(req.headers, held[0]?.claim_id)) return reply.status(409).send({ error: 'Execution is not running for this worker' });
    // A touch only says the worker is alive (sent every 30 seconds while a long pass runs); counters come with the saves.
    if (b.touch === true) {
      const t = await query(`UPDATE executions SET metadata = metadata || jsonb_build_object('endurance_progress_at', now()) WHERE id = $1 AND status IN ('running','preparing') RETURNING id, status`, [req.params.id]);
      if (!t.rows[0]) return reply.status(409).send({ error: 'Execution is not running' });
      return reply.send({ data: t.rows[0] });
    }
    const { rows } = await query(
      `UPDATE executions SET metadata = metadata || jsonb_build_object('endurance_progress', $2::jsonb, 'endurance_progress_at', now())
        WHERE id = $1 AND status IN ('running','preparing') RETURNING id, status`,
      [req.params.id, JSON.stringify({ passes: Number(b.passes) || 0, failures: Number(b.failures) || 0, durations: b.durations ?? {}, firstFailures: b.firstFailures ?? {}, stopReason: b.stopReason ?? null })]
    );
    if (!rows[0]) return reply.status(409).send({ error: 'Execution is not running' });
    return reply.send({ data: rows[0] });
  });

  app.post<{ Params: { id: string } }>('/api/v1/executions/:id/cancel', async (req, reply) => {
    const { rows } = await query(
      `UPDATE executions SET status = 'cancelled', finished_at = now()
       WHERE (id::text = $1 OR key = $1) AND status IN ('queued','preparing','running')
       RETURNING *`,
      [req.params.id]
    );
    if (!rows[0]) return reply.status(404).send({ error: 'Execution not found or not cancellable' });
    await audit(req, 'execution.cancel', 'execution', rows[0].id, {});
    return reply.send({ data: rows[0] });
  });

  // Bulk stop: every queued/preparing/running execution, optionally narrowed to
  // one application/environment. Unscoped (no body) cancels everything in flight —
  // the "Cancel all" action behind the console's Running Now tab.
  app.post<{ Body: { application_key?: string; environment_id?: string } }>(
    '/api/v1/executions/cancel-all',
    async (req, reply) => {
      const b = req.body || {};
      const clauses = [`status IN ('queued','preparing','running')`];
      const params: unknown[] = [];
      if (b.application_key) { params.push(b.application_key); clauses.push(`metadata->>'application_key' = $${params.length}`); }
      if (b.environment_id) { params.push(b.environment_id); clauses.push(`environment_id::text = $${params.length}`); }
      const { rows } = await query(
        `UPDATE executions SET status = 'cancelled', finished_at = now()
         WHERE ${clauses.join(' AND ')}
         RETURNING id`,
        params
      );
      await audit(req, 'execution.cancel_all', 'application', undefined, { cancelled: rows.length, ...b });
      return reply.send({ data: { cancelled: rows.length } });
    }
  );

  app.post<{ Body: { worker_id: string; capabilities?: string[]; hold?: { environments?: unknown; reason?: unknown } } }>(
    '/api/v1/executions/claim',
    async (req, reply) => {
      const workerId = req.body?.worker_id;
      if (!workerId) return reply.status(400).send({ error: 'worker_id required' });

      // A worker that declares its capabilities without "sit" (a browser worker for the GUI cases) is not
      // given SIT executions: they run only on a worker that has the SIT toolchain. A worker that declares
      // nothing keeps taking everything, as before.
      const declared = req.body?.capabilities;
      const workerTakesSit = !Array.isArray(declared) || declared.length === 0 || declared.includes('sit');

      // Environments this worker cannot sign in to right now (worker.ts, the identity gate). It takes everything else; the
      // reason is kept on the worker so the console can say why that environment's work waits.
      const hold = req.body?.hold;
      const heldEnvironments = Array.isArray(hold?.environments) ? hold!.environments.map(String).slice(0, 50) : [];
      await query(
        `UPDATE workers SET metadata = CASE WHEN $2::jsonb IS NULL THEN metadata - 'hold' ELSE metadata || jsonb_build_object('hold', $2::jsonb) END
          WHERE id = $1 AND metadata->'hold' IS DISTINCT FROM $2::jsonb`,
        [workerId, heldEnvironments.length ? JSON.stringify({ environments: heldEnvironments, reason: String(hold?.reason || '').slice(0, 300) }) : null]
      );

      // The reaper, the filler preemption, the fan-out timeout and the case-owner release run on a timer (claimHousekeeping).

      // Work-spreading: a worker that is already busy lets an idle one take the next part of the queue first,
      // so a run split into parts lands on every worker instead of piling onto whichever polled first.
      const { rows: spread } = await query(
        `SELECT
           EXISTS(SELECT 1 FROM workers WHERE id=$1 AND (capabilities ? 'gpw.context' OR capabilities ? 'qa.review')) AS registered_gpw,
           (SELECT count(*)::int FROM executions WHERE worker_id = $1 AND status IN ('running','preparing')) AS own_running,
           (SELECT count(*)::int FROM workers w
             WHERE w.id <> $1 AND w.status <> 'draining' AND w.last_heartbeat > now() - interval '45 seconds'
               AND NOT EXISTS (SELECT 1 FROM executions e WHERE e.worker_id = w.id AND e.status IN ('running','preparing'))) AS idle_others,
           -- Two index lookups (idx_executions_started, idx_executions_finished_started) instead of one aggregate over every execution.
           COALESCE(extract(epoch FROM now() - GREATEST(
             (SELECT max(started_at) FROM executions WHERE started_at IS NOT NULL),
             (SELECT max(finished_at) FROM executions WHERE started_at IS NOT NULL AND finished_at IS NOT NULL))) * 1000, 1e9) AS since_last_claim_ms`,
        [workerId]
      );
      if (spread[0]?.registered_gpw && !declared?.includes('gpw.context')) return reply.status(204).send();
      if (shouldStandAside({
        ownRunning: Number(spread[0]?.own_running || 0),
        idleOthers: Number(spread[0]?.idle_others || 0),
        sinceLastClaimMs: Number(spread[0]?.since_last_claim_ms || 0),
      })) return reply.status(204).send();

      const { rows: owned } = await query(
        `SELECT 1 FROM case_owners WHERE worker_id = $1 AND state IN ('fixing','proving') LIMIT 1`, [workerId]
      ).catch(() => ({ rows: [] as any[] }));
      const ownsCase = owned.length > 0;
      // Application guidance is read from disk here, before the claim transaction: no file is read while it holds the claim lock.
      const gpwDecisions = declared?.includes('gpw.context') ? await runDecisions() : null;

      const row = await withTransaction(async (client) => {
        // A claim stuck behind another one's lock gives up after 5 s (claimTimedOut answers "no work") instead of piling up.
        await client.query("SET LOCAL lock_timeout = '5s'");
        // Serialize with /drain. A claim already issued may finish, but a
        // subsequent poll cannot put the worker back into service.
        const worker = await client.query('SELECT status FROM workers WHERE id=$1 FOR NO KEY UPDATE', [workerId]);
        if (worker.rows[0]?.status === 'draining') return null;
        // Capacity governor (capacity.ts): one claim at a time decides against the weight already running, so two workers cannot both take the last room.
        const cap = capacityNow();
        let capUsed = 0;
        // One claim decides at a time, with the capacity governor on or off. Claims that waited here queued up (18 at a time, for half a
        // minute) and each held its own worker's row, so that worker could not even send its heartbeat: a claim that finds another one
        // deciding steps aside and the worker asks again on its next poll. Taken first, it also fixes the lock order: below, a claim takes
        // run:<group> and claim:<environment> locks candidate after candidate, and two claims doing that at once could deadlock.
        const { rows: got } = await client.query("SELECT pg_try_advisory_xact_lock(hashtext('capacity')) AS ok");
        if (!got[0]?.ok) return null;
        if (cap.enabled) {
          const { rows: u } = await client.query(`SELECT COALESCE(sum(${executionWeightSql('e')}), 0)::int AS used FROM executions e WHERE e.status IN ('running','preparing')`);
          capUsed = Number(u[0]?.used || 0);
          // Even an execution that has waited long is not let through past the overshoot: nothing can start, so skip the shortlist.
          if (capUsed >= cap.budget * AGED_OVERSHOOT) { refusals.record('capacity'); return null; }
          // Full: only an execution that has waited long may still start (within the overshoot), so without one the shortlist is not worth building.
          if (capUsed >= cap.budget) {
            const { rows: aged } = await client.query(`SELECT 1 FROM executions WHERE status = 'queued' AND created_at < now() - make_interval(secs => $1::double precision) LIMIT 1`, [AGED_AFTER_MS / 1000]);
            if (!aged.length) { refusals.record('capacity'); return null; }
          }
        }
        let pickedWeight: number | null = null;
        let capacityBlocked = false; // counted once per claim, not once per candidate passed over
        // Spread available workers across suites before piling more shards onto
        // one suite. When every suite has active work, fall back to FIFO within
        // the least-loaded suite. An execution that has to wait — no identity lane free on its
        // environment, or its serial group busy there — is passed over and stays
        // queued, so the next one that can start does.
        // SIT executions that cannot start (another one is running on their
        // environment) are left out here already, so a long line of them at the
        // head of the queue does not hide the executions behind it that can.
        // Only the head of each line (same tier, environment and suite, in queue order) is looked at, not every queued row:
        // the filters below cost a few lookups per row, and the queue can hold thousands. Running work is counted once.
        const { rows: candidates } = await client.query(
          `WITH active AS (
             SELECT environment_id, test_suite_id, count(*) AS n FROM executions
              WHERE status IN ('preparing','running') GROUP BY environment_id, test_suite_id
           ), head AS (
             SELECT id FROM (
               SELECT h.id, row_number() OVER (
                        PARTITION BY ${PRIORITY_TIER_SQL('h')}, ${FIRST_IN_TIER_SQL('h')}, h.environment_id, h.test_suite_id
                        ORDER BY h.created_at) AS rn
                 FROM executions h WHERE h.status = 'queued') ranked
              WHERE rn <= 300
           )
           SELECT q.id FROM executions q
             JOIN head ON head.id = q.id
             LEFT JOIN active a ON a.environment_id IS NOT DISTINCT FROM q.environment_id AND a.test_suite_id IS NOT DISTINCT FROM q.test_suite_id
           WHERE q.status = 'queued'
             AND NOT (
               EXISTS (SELECT 1 FROM executions r
                       WHERE r.environment_id = q.environment_id AND r.status IN ('running','preparing')
                         AND r.metadata->>'serial_group' = 'sit')
               AND EXISTS (SELECT 1 FROM test_cases tc
                           WHERE tc.id = ANY(q.test_case_ids) AND (tc.script LIKE 'sit/cases/%' OR tc.script LIKE '%.sit.ts%'))
               AND NOT ${sitMayOverlapSql('q')}
             )
             AND (NOT ${LANES_EXHAUSTED_SQL} OR ${PUBLIC_READ_SQL})
             AND ($1::boolean OR NOT EXISTS (
               SELECT 1 FROM test_cases tc
                WHERE tc.id = ANY(q.test_case_ids) AND (tc.script LIKE 'sit/cases/%' OR tc.script LIKE '%.sit.ts%')))
             AND ${capabilitySql('q', '$8', '$6')}
             AND (cardinality($9::text[]) = 0
                  OR EXISTS (SELECT 1 FROM environments he WHERE he.id = q.environment_id AND he.key <> ALL($9::text[])))
             -- Under the capacity governor only executions that fit what is left of the budget (or that have waited long enough to go a little over)
             -- are worth looking at; the rest used to be fetched and refused one by one, for every poll of every idle worker.
             AND (NOT $2::boolean
                  OR COALESCE((q.metadata->>'weight')::int, 1) <= $3::int
                  OR (q.created_at < now() - make_interval(secs => $5::double precision) AND COALESCE((q.metadata->>'weight')::int, 1) <= $4::int))
             -- A rerun of a case another worker owns (case-ownership.ts) goes only to its owner. A bigger run that happens to
             -- hold such a case does not wait for it: with two owners in it nobody could ever take it.
             AND (NOT EXISTS (SELECT 1 FROM case_owners o JOIN test_cases tc ON tc.key = o.case_key
                               WHERE o.state IN ('fixing','proving') AND o.worker_id <> $6 AND tc.id = ANY(q.test_case_ids))
                  OR (cardinality(q.test_case_ids) > 1 AND q.trigger_source <> 'auto-fix-loop')
                  OR EXISTS (SELECT 1 FROM case_owners o JOIN test_cases tc ON tc.key = o.case_key
                              WHERE o.state IN ('fixing','proving') AND o.worker_id = $6 AND tc.id = ANY(q.test_case_ids)))
             -- A worker that owns a case takes nothing but that case until it is proved, set aside or released.
             AND (NOT $7::boolean
                  OR EXISTS (SELECT 1 FROM case_owners o JOIN test_cases tc ON tc.key = o.case_key
                              WHERE o.state IN ('fixing','proving') AND o.worker_id = $6 AND tc.id = ANY(q.test_case_ids)))
           ORDER BY ${PRIORITY_TIER_SQL('q')}, ${FIRST_IN_TIER_SQL('q')}, COALESCE(a.n, 0), q.created_at
           LIMIT 60`,
          [workerTakesSit, cap.enabled && capUsed > 0, Math.max(0, cap.budget - capUsed), Math.max(0, Math.floor(cap.budget * AGED_OVERSHOOT - capUsed)), AGED_AFTER_MS / 1000, workerId, ownsCase, Array.isArray(declared) ? declared : [], heldEnvironments]
        );
        let picked: any = null;
        let lane: number | null = null;
        let serialGroup: string | null = null;
        let runnable: string[] = [];
        let context:ReturnType<typeof workerContext>|{application:string;unguided:true}|undefined;
        // Lock only the next available row, so concurrent workers can take
        // different jobs from the same shortlist while admission is checked.
        const pending = candidates.map((r: { id: string }) => r.id);
        while (pending.length) {
          const { rows: [candidate] } = await client.query(
            `SELECT q.*, ${PUBLIC_READ_SQL} AS public_read FROM executions q
             WHERE q.id = ANY($1::uuid[]) AND q.status = 'queued'
             ORDER BY array_position($1::uuid[], q.id)
             LIMIT 1 FOR UPDATE OF q SKIP LOCKED`, [pending]
          );
          if (!candidate) break;
          pending.splice(0, pending.indexOf(candidate.id) + 1);
          // A delegated run needs a worker that also checks for rule changes
          // between cases. Keep standalone third-party runners independent.
          const gpw=declared?.includes('gpw.context');
          if (!gpw && (candidate.metadata?.gpw_revision || candidate.trigger_source==='gpw-task')) continue;
          let weight: number | null = null;
          if (cap.enabled) {
            weight = Number(candidate.metadata?.weight) || null;
            if (weight === null) { const { rows: w } = await client.query(`SELECT ${executionWeightSql('x')} AS w FROM executions x WHERE x.id = $1`, [candidate.id]); weight = Number(w[0]?.w || 1); }
            if (!admits({ enabled: true, budget: cap.budget, used: capUsed, weight, waitedMs: Date.now() - new Date(candidate.created_at).getTime() })) { capacityBlocked = true; continue; }
          }
          const admitted = await admitExecution(client, candidate, workerId, cap.enabled && cap.softRunCap);
          if (!admitted) continue;
          // A case suspended after this execution was queued is not run: it is
          // recorded as "Skipped – suspended" and the worker gets the rest
          // (suspension.ts). Nothing left to run: the execution closes as skipped.
          const remaining = await skipSuspendedAtClaim(client, candidate);
          if (!remaining.length && (candidate.test_case_ids || []).length) {
            await client.query(
              `UPDATE executions SET status = 'skipped', started_at = COALESCE(started_at, now()), finished_at = now(),
                      metadata = metadata || '{"all_cases_suspended": true}'::jsonb
               WHERE id = $1`,
              [candidate.id]
            );
            continue;
          }
          // Whatever route queued it: a case that writes never runs where the environment prohibits writes. The whole
          // execution is held back, so nothing of it reaches the environment (the routes that queue runs refuse earlier).
          const writes = await claimWriteRefusal(client, candidate.environment_id, remaining);
          if (writes) {
            await client.query(`UPDATE executions SET status='blocked',finished_at=now(),
              metadata=metadata || jsonb_build_object('write_prohibited',$2::text) WHERE id=$1`,[candidate.id,writes]);
            continue;
          }
          if (gpw) {
            const {rows:apps}=await client.query(
              `SELECT DISTINCT a.key FROM unnest($1::uuid[]) ids(id)
               LEFT JOIN test_cases tc ON tc.id=ids.id LEFT JOIN applications a ON a.id=tc.application_id`,[remaining]);
            const appKey=apps[0]?.key;
            const oneApplication=apps.length===1 && appKey && (!candidate.metadata?.application_key || candidate.metadata.application_key===appKey);
            // No rules were ever agreed for this application, so an ordinary run of it has none to follow and none to check.
            // Delegated work (a GPW task, a delivery) is different: it was promised under the rules, so it still needs them.
            if (oneApplication && !candidate.metadata?.gpw_revision && candidate.trigger_source!=='gpw-task' && gpwDecisions?.has(appKey)===false) {
              context={application:appKey,unguided:true};
            } else {
            // gpwDecisions null: the profile file could not be read, so every application is refused as authorize() would.
            const decision=oneApplication
              ? permits(gpwDecisions?.get(appKey) ?? blocked((gpwDecisions ? 'No GPW repository profile for ' : 'Cannot read the GPW repository profile for ')+appKey+'.'),appKey,'run',candidate.metadata?.gpw_revision)
              : blocked('GPW execution must belong to one known application.');
            if (!decision.ok) {
              await client.query(`UPDATE executions SET status='blocked',finished_at=now(),
                metadata=metadata || jsonb_build_object('gpw_blocked',$2::text) WHERE id=$1`,[candidate.id,decision.error]);
              continue;
            }
            // An ordinary run is held to the rules only (rules_revision): a fix to the application's code must not stop its tests.
            context=workerContext(candidate.metadata?.gpw_revision ? decision.context : {...decision.context,revision:decision.context.rules_revision});
            }
          }
          picked = candidate;
          pickedWeight = weight;
          runnable = remaining;
          lane = admitted.lane;
          serialGroup = admitted.serialGroup;
          break;
        }
        if (!picked) {
          if (capacityBlocked) refusals.record('capacity');
          // Executions held back by the SIT slot are left out of the candidates above, so say so here: the console shows why workers stay idle.
          const { rows: heldBySit } = await client.query(
            `SELECT 1 FROM executions q WHERE q.status = 'queued' AND EXISTS (SELECT 1 FROM executions r WHERE r.environment_id = q.environment_id AND r.status IN ('running','preparing') AND r.metadata->>'serial_group' = 'sit') AND EXISTS (SELECT 1 FROM test_cases tc WHERE tc.id = ANY(q.test_case_ids) AND (tc.script LIKE 'sit/cases/%' OR tc.script LIKE '%.sit.ts%')) AND NOT ${sitMayOverlapSql('q')} LIMIT 1`
          );
          if (heldBySit.length) refusals.record('serial_group');
          return null;
        }
        // The run records the build it is about to test: the commit registered on the
        // environment (config.deployment) at the moment a worker starts. A build the
        // caller passed in metadata.build (a deploy pipeline knows best) is kept.
        const claimId = randomUUID();
        const { rows: updated } = await client.query(
          `UPDATE executions e SET status = 'running', worker_id = $2, started_at = now(),
                  metadata = COALESCE((
                    SELECT jsonb_build_object('build', env.config->'deployment')
                    FROM environments env
                    WHERE env.id = e.environment_id AND jsonb_typeof(env.config->'deployment') = 'object'
                  ), '{}'::jsonb) || e.metadata
                  || CASE WHEN $3::int IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('identity_lane', $3::int) END
                  || CASE WHEN $4::text IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('serial_group', $4::text) END
                  || $5::jsonb
                  || CASE WHEN $6::int IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('weight', $6::int, 'weight_class', $7::text) END
           WHERE e.id = $1 RETURNING *`,
          [picked.id, workerId, lane, serialGroup, JSON.stringify({claim_id:claimId,...(context?{application_key:context.application}:{}),...(context && 'revision' in context?{gpw_revision:context.revision}:{})}), pickedWeight, pickedWeight === null ? null : weightClassOf(pickedWeight)]
        );
        await client.query(
          `UPDATE workers SET last_heartbeat = now(), status = 'busy', current_load = current_load + 1
           WHERE id = $1`,
          [workerId]
        );
        // The stored test_case_ids keep every case the run was asked for (the run
        // screen shows the skipped ones); the worker is handed only the runnable ones.
        const all: string[] = (updated[0].test_case_ids || []).map(String);
        if (context) updated[0].gpw_context=context;
        updated[0].claim_id = claimId;
        if (runnable.length === all.length) return updated[0];
        return { ...updated[0], test_case_ids: runnable, skipped_suspended_case_ids: all.filter((id) => !runnable.includes(id)) };
      }).catch((err) => claimTimedOut(err));

      if (!row) return reply.status(204).send();
      return reply.send({ data: row });
    }
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/v1/executions/:id/results',
    async (req, reply) => {
      const b = req.body || {};
      const exec = await query(
        'SELECT id, status, metadata FROM executions WHERE id::text = $1 OR key = $1',
        [req.params.id]
      );
      if (!exec.rows[0]) return reply.status(404).send({ error: 'Execution not found' });

      // Remarks: what happened in plain words, one line per step then the outcome
      // (the worker sends them; an older worker's message is split into lines).
      const remarks = Array.isArray(b.remarks)
        ? b.remarks.map((r: unknown) => String(r ?? '').trim()).filter(Boolean).slice(0, 200)
        : String(b.message || '').split(/;\s+(?=[A-Za-z0-9])/).map((s) => s.trim()).filter(Boolean);
      const delivery = req.headers['x-result-delivery'];
      if (delivery !== undefined && (typeof delivery !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(delivery))) {
        return reply.code(400).send({error:'Invalid result delivery ID'});
      }
      const saved = await withTransaction(async (db) => {
        // Only the worker running the execution may write into it, checked under a share lock so the run cannot be
        // requeued or closed between this check and the insert. The worker reads the 409 as "stop" (code execution_cancelled).
        const { rows: [held] } = await db.query(
          `SELECT status, metadata->>'claim_id' AS claim_id FROM executions WHERE id = $1 FOR SHARE`, [exec.rows[0]!.id]);
        const refusal = held ? notHeld(req.headers, held) : 'Execution not found';
        if (refusal) return { refusal };
        const { rows } = await db.query(
          `INSERT INTO execution_results (
             execution_id, test_case_id, status, verdict, duration_ms,
             started_at, finished_at, message, classification, metrics, remarks, delivery_id
           ) VALUES ($1,$2,$3::execution_status,$4,$5,$6,$7,$8,$9::failure_classification,COALESCE($10,'{}'::jsonb),$11::jsonb,$12)
           ON CONFLICT (execution_id,delivery_id) WHERE delivery_id IS NOT NULL DO NOTHING
           RETURNING *`,
          [
            exec.rows[0]!.id, b.test_case_id, b.status, b.verdict ?? null,
            b.duration_ms ?? null, b.started_at ?? null, b.finished_at ?? new Date().toISOString(),
            b.message ?? null, normaliseClassification(b.classification), JSON.stringify(b.metrics ?? {}), JSON.stringify(remarks), delivery ?? null,
          ]
        );

        if (!rows.length) {
          const previous = await db.query('SELECT * FROM execution_results WHERE execution_id=$1 AND delivery_id=$2',
            [exec.rows[0]!.id,delivery]);
          return {row:previous.rows[0],duplicate:true};
        }
        if (Array.isArray(b.evidence)) {
          for (const ev of b.evidence) {
            await db.query(
              `INSERT INTO evidence (execution_result_id, evidence_type, storage_key, content_type, size_bytes, redacted, metadata)
               VALUES ($1,$2,$3,$4,$5,COALESCE($6,false),COALESCE($7,'{}'::jsonb))`,
              [
                rows[0]!.id, ev.type, ev.storage_key, ev.content_type ?? null,
                ev.size_bytes ?? null, ev.redacted ?? false, JSON.stringify(ev.metadata ?? {}),
              ]
            );
          }
        }

        await db.query('INSERT INTO gpw_reviews (result_id) VALUES ($1)', [rows[0]!.id]);
        return {row:rows[0]!,duplicate:false};
      });
      if ('refusal' in saved) return reply.status(409).send({ error: saved.refusal, code: 'execution_cancelled' });
      if (saved.duplicate) return reply.send({data:saved.row});

      // Rolling fail-rate guard: if the group's recent window is more than
      // half failing, cancel the rest of the run so nobody waits on obvious
      // junk. See cancelOnRollingFailure() for the exact threshold + window.
      const runGroup = (exec.rows[0].metadata && typeof exec.rows[0].metadata === 'object')
        ? (exec.rows[0].metadata as Record<string, unknown>).run_group
        : null;
      if (typeof runGroup === 'string' && runGroup) {
        try { await cancelOnRollingFailure(runGroup); } catch (err) { req.log.warn({ err }, 'rolling fail-rate cancel failed'); }
      }

      return reply.status(201).send({ data: saved.row });
    }
  );

  app.post<{ Params: { id: string }; Body: { status?: string; metadata?: Record<string, unknown> } }>(
    '/api/v1/executions/:id/complete',
    async (req, reply) => {
      const status = req.body?.status || 'passed';
      const metadataPatch =
        req.body?.metadata && typeof req.body.metadata === 'object' && !Array.isArray(req.body.metadata)
          ? req.body.metadata
          : null;
      const claim = req.headers['x-execution-claim'];
      // Only the worker running the execution closes it, in the same statement as the check (notHeld() says why not).
      let { rows } = await query(
        `UPDATE executions SET status = $2::execution_status, finished_at = now(),
                metadata = metadata || COALESCE($3::jsonb, '{}'::jsonb)
          WHERE (id::text = $1 OR key = $1) AND status IN ('running','preparing')
            AND ($4::text IS NULL OR metadata->>'claim_id' IS NOT DISTINCT FROM $4)
          RETURNING *`,
        [req.params.id, status, metadataPatch ? JSON.stringify(metadataPatch) : null, typeof claim === 'string' && claim !== '' ? claim : null]
      );
      if (!rows[0]) {
        ({ rows } = await query(`SELECT * FROM executions WHERE id::text = $1 OR key = $1`, [req.params.id]));
        if (!rows[0]) return reply.status(404).send({ error: 'Execution not found' });
        // A finished run stays as it is: a retried completion (or one after a cancel, which is final) answers 200 with it.
        // A run that went back to the queue or on to another worker refuses the worker that lost it.
        if (rows[0].status === 'queued' || claimMismatch(req.headers, rows[0].metadata?.claim_id)) {
          return reply.status(409).send({ error: notHeld(req.headers, { status: rows[0].status, claim_id: rows[0].metadata?.claim_id }), code: 'execution_cancelled' });
        }
      }
      if (rows[0].worker_id) {
        await query(
          `UPDATE workers SET current_load = GREATEST(current_load - 1, 0),
             status = CASE WHEN status = 'draining' THEN status WHEN current_load <= 1 THEN 'online' ELSE status END
           WHERE id = $1`,
          [rows[0].worker_id]
        );
      }
      // Defect Manager: file failures as a defect report, or settle a PM rerun.
      // Never let the register fail a completion the worker already reported.
      let defects: unknown = null;
      try {
        defects = await ingestExecution(rows[0].id);
      } catch (err) {
        req.log.warn({ err }, 'defect ingest failed');
      }
      return reply.send({ data: rows[0], defects });
    }
  );
}
