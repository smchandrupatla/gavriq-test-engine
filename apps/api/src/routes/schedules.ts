/**
 * Schedules: fire a run on a cron expression (see cron.ts) or on a named event
 * (after_build, after_deploy, …). A schedule names either
 *   - an application + environment (+ optional scope): the whole application is
 *     planned through the same planner as POST /api/v1/runs — one execution per
 *     suite, safety policy honored, grouped as one run; or
 *   - a legacy target: test_plan_id / test_suite_id / test_case_ids, queued as
 *     one execution.
 */
import type { FastifyInstance } from 'fastify';
import { query } from '../db/client.js';
import { audit } from '../middleware/rbac.js';
import { defaultTimeZone, isValidExpression, nextFire, parseOneTime } from '../cron.js';
import { queueRun } from './trigger.js';
import { authorize, blocked } from '../gpw-context.js';
import { createDeployment } from '../infra.js';
import { startCycleRun } from '../cycle-run.js';
import { leftOutMessage, partitionRunnable } from '../suspension.js';

async function resolveId(table: 'applications' | 'environments', ref: unknown): Promise<string | null | undefined> {
  if (ref === null) return null;
  if (typeof ref !== 'string' || !ref) return undefined;
  const { rows } = await query(`SELECT id FROM ${table} WHERE id::text = $1 OR key = $1`, [ref]);
  return rows[0]?.id ?? undefined;
}

function withNextRun(s: any, tz: string) {
  const oneTime = s.cron_expression ? parseOneTime(s.cron_expression) : null;
  let next: string | null;
  if (oneTime) {
    // A one-time schedule's "next" is its timestamp until it fires, then nothing.
    next = s.enabled && !s.last_run_at ? oneTime.toISOString() : null;
  } else if (s.enabled && s.cron_expression && !/^every:/i.test(s.cron_expression)) {
    next = nextFire(s.cron_expression, new Date(), tz)?.toISOString() ?? null;
  } else {
    next = s.next_run_at ?? null;
  }
  return { ...s, next_run_at: next, time_zone: tz };
}

/** Queue whatever a schedule targets. Returns the HTTP status and body to answer with. */
async function fire(s: any, opts: { requested_by: string; trigger_source: string; environment_id?: string | null; event?: string; metadata?: Record<string, unknown> }) {
  const environment = opts.environment_id || s.environment_id;
  // The schedule form writes two user-facing choices into scope: run_type
  // (deploy mode, "run_only" by default) and application_version (branch/tag).
  // Pull them out of scope here and stamp them onto every execution the
  // schedule creates so they show in the App version column + filter and
  // so a future deploy orchestrator can read the run_type from metadata.
  const scope = s.scope && typeof s.scope === 'object' ? s.scope : {};
  const runType = typeof scope.run_type === 'string' ? scope.run_type.trim() : '';
  const appVersion = typeof scope.application_version === 'string' ? scope.application_version.trim() : '';
  // "Stop after N runs" (schedule form). Count prior fires by distinct run_group
  // on executions tagged with this schedule_id, falling back to execution key
  // for the legacy case-id path that writes one row per fire. When the cap is
  // reached, pause the schedule so the ticker stops picking it up.
  const maxFires = Number((scope as any).max_fires) || 0;
  if (maxFires > 0) {
    const { rows: countRows } = await query<{ n: string }>(
      `SELECT COUNT(DISTINCT COALESCE(metadata->>'run_group', key))::text AS n
         FROM executions
        WHERE metadata->>'schedule_id' = $1`,
      [s.id]
    );
    const fired = Number(countRows[0]?.n || 0);
    if (fired >= maxFires) {
      await query('UPDATE schedules SET enabled = false WHERE id = $1', [s.id]);
      return { status: 409, body: { error: `Schedule "${s.name}" has reached its ${maxFires}-run limit; paused.`, code: 'max_fires_reached' } };
    }
  }
  // Auto-fix opt-in on a schedule (scope.auto_fix on the form) flows through to
  // queueRun via metadata.auto_fix, which is what opens the per-run fix loop
  // (apps/api/src/run-fix-loop.ts). Each firing of the schedule opens its own
  // loop, so a nightly "retry twice on failure" schedule yields one fresh loop
  // per night rather than reusing yesterday's.
  const autoFix = (scope as any).auto_fix;
  const autoFixMeta =
    autoFix && typeof autoFix === 'object' && (autoFix.enabled === true || autoFix.enabled === 'true')
      ? { auto_fix: { enabled: true, max_attempts: Number(autoFix.max_attempts) || undefined } }
      : {};
  const scheduleMeta: Record<string, unknown> = {
    schedule_id: s.id,
    schedule_name: s.name,
    ...(opts.event ? { event: opts.event } : {}),
    ...(opts.metadata || {}),
    ...(appVersion ? { application_version: appVersion } : {}),
    ...(runType ? { run_type: runType } : {}),
    ...autoFixMeta,
  };
  const reason = opts.event ? `${s.name} (${opts.event})` : s.name;

  if (s.application_id) {
    if (!environment) return { status: 400, body: { error: `Schedule "${s.name}" has no environment` } };
    // Resolve the schedule's application_id to the key — deployments.application
    // and cycle_runs.application are text columns that downstream consumers
    // expect to hold the key (not the UUID).
    const appKey = s.application_key || (await query<{ key: string }>(`SELECT key FROM applications WHERE id = $1`, [s.application_id])).rows[0]?.key || s.application_id;
    if (scope.gpw===true) {
      const decision=await authorize(appKey,'schedule');
      if (!decision.ok) return {status:403,body:decision};
      if (runType || autoFixMeta.auto_fix) return {status:403,body:blocked('GPW schedules only support running tests.')};
      scheduleMeta.gpw=true;
    }
    // Dispatch on run_type. The three "deploy around a run" modes
    // (deploy_run_teardown, deploy_and_run, deploy_only) go through
    // createDeployment with the application_version as the git ref. The two
    // repeating modes (deploy_run_teardown_loop, clean_cycle) go through
    // startCycleRun. "run_only" and anything unknown fall through to the
    // plain queueRun() path.
    if (runType === 'deploy_only' || runType === 'deploy_and_run' || runType === 'deploy_run_teardown') {
      const runRequest = runType === 'deploy_only'
        ? null
        : {
            planner: 'run',
            application: appKey,
            environment,
            scope,
            reason,
            trigger_source: opts.trigger_source,
            requested_by: opts.requested_by,
            metadata: scheduleMeta,
          };
      const dep = await createDeployment(
        {
          application: appKey,
          environment,
          mode: runType === 'deploy_only' ? 'deploy_only' : 'deploy_and_run',
          ref: appVersion || null,
          teardown_after_run: runType === 'deploy_run_teardown' ? true : runType === 'deploy_and_run' ? false : null,
          requested_by: opts.requested_by,
          reason: `scheduled: ${reason}`,
          run_request: runRequest,
        },
        opts.requested_by
      );
      if (dep.status < 300) await query(`UPDATE schedules SET last_run_at = now() WHERE id = $1`, [s.id]);
      return { status: dep.status, body: dep.body };
    }
    if (runType === 'deploy_run_teardown_loop' || runType === 'clean_cycle') {
      const iterations = Math.max(1, Math.min(100, Number(scope.iterations) || 1));
      const outcome = await startCycleRun(
        {
          application: appKey,
          environment,
          iterations,
          clean_start: runType === 'clean_cycle',
          requestedBy: opts.requested_by,
        },
        opts.requested_by
      );
      if (outcome.status < 300) await query(`UPDATE schedules SET last_run_at = now() WHERE id = $1`, [s.id]);
      return { status: outcome.status, body: outcome.body };
    }
    // run_only (default) or an unknown run_type — plain queueRun path.
    const outcome = await queueRun(
      {
        application: s.application_id,
        environment,
        scope,
        reason,
        trigger_source: opts.trigger_source,
        requested_by: opts.requested_by,
        metadata: scheduleMeta,
      },
      opts.requested_by
    );
    // A deferred outcome (stack was down, deploy queued, run follows) counts as fired: the occurrence is consumed.
    if (outcome.queued || outcome.deferred) await query(`UPDATE schedules SET last_run_at = now() WHERE id = $1`, [s.id]);
    return { status: outcome.status, body: outcome.body, queued: outcome.queued };
  }

  let caseIds: string[] = s.test_case_ids || [];
  if (!caseIds.length && s.test_suite_id) {
    const suiteCases = await query('SELECT test_case_id FROM test_case_suites WHERE test_suite_id = $1', [s.test_suite_id]);
    caseIds = suiteCases.rows.map((r: any) => r.test_case_id);
  }
  if (!caseIds.length && !s.test_plan_id) {
    return { status: 400, body: { error: `Schedule "${s.name}" has no application, test cases or plan` } };
  }
  // Suspended and removed cases are never queued (suspension.ts).
  const { runnable, leftOut } = await partitionRunnable(caseIds);
  if (caseIds.length && !runnable.length && !s.test_plan_id) {
    return { status: 400, body: { error: `Schedule "${s.name}" has nothing to run: ${leftOutMessage(leftOut)}`, left_out: leftOut } };
  }
  caseIds = runnable;
  const key = `${opts.event ? `evt-${opts.event}` : 'sched'}-${Date.now().toString(36)}`;
  const exec = await query(
    `INSERT INTO executions (
       key, requested_by, test_plan_id, test_suite_id, test_case_ids,
       environment_id, status, trigger_source, metadata
     ) VALUES ($1,$2,$3,$4,$5,$6,'queued',$7,$8::jsonb)
     RETURNING *`,
    [key, opts.requested_by, s.test_plan_id, s.test_suite_id, caseIds, environment, opts.trigger_source, JSON.stringify(scheduleMeta)]
  );
  await query(`UPDATE schedules SET last_run_at = now() WHERE id = $1`, [s.id]);
  return { status: 202, body: { data: exec.rows[0], message: 'Execution queued from schedule' } };
}

export type FiringSummary = {
  outcome: 'queued' | 'skipped_empty' | 'error';
  case_count: number;
  execution_id: string | null;
  message: string | null;
};

/** What the Execution Plan shows about one firing, from whatever fire() answered with. */
export function summarizeFiring(o: { status: number; body?: any; queued?: any }): FiringSummary {
  const ok = o.status >= 200 && o.status < 300;
  if (!ok) {
    return {
      outcome: o.status === 400 ? 'skipped_empty' : 'error',
      case_count: 0,
      execution_id: null,
      message: String(o.body?.error ?? `HTTP ${o.status}`).slice(0, 500),
    };
  }
  if (o.queued) {
    const executions: any[] = Array.isArray(o.body?.data?.executions) ? o.body.data.executions : [];
    return {
      outcome: 'queued',
      case_count: Number(o.queued.total_cases) || 0,
      execution_id: executions[0]?.id ?? null,
      message: executions.length > 1 ? `${executions.length} executions in run ${o.queued.run_id}` : null,
    };
  }
  const exec = o.body?.data;
  if (exec?.id && Array.isArray(exec.test_case_ids)) {
    return { outcome: 'queued', case_count: exec.test_case_ids.length, execution_id: exec.id, message: null };
  }
  // A deployment or a cycle run was queued, or the environment is down and the run follows its deploy.
  return { outcome: 'queued', case_count: 0, execution_id: null, message: String(o.body?.message ?? 'Deployment queued; the run follows when it succeeds').slice(0, 500) };
}

/** Log one firing for the Execution Plan and keep the schedule's "last run" columns current. Never throws. */
async function recordFiring(s: any, trigger: 'schedule' | 'manual' | 'event', requestedBy: string, o: { status: number; body?: any; queued?: any }) {
  try {
    const f = summarizeFiring(o);
    if (f.outcome !== 'queued' && trigger === 'schedule') {
      // A schedule that cannot fire is retried every tick: log the problem once, not every 30 seconds.
      const last = await query(`SELECT outcome, message FROM schedule_runs WHERE schedule_id = $1 ORDER BY fired_at DESC LIMIT 1`, [s.id]);
      if (last.rows[0]?.outcome === f.outcome && (last.rows[0]?.message ?? null) === f.message) return;
    }
    const { rows } = await query(
      `SELECT (SELECT key FROM applications WHERE id = $1) AS application_key, (SELECT key FROM environments WHERE id = $2) AS environment_key`,
      [s.application_id ?? null, s.environment_id ?? null]
    );
    const target = s.application_id
      ? { scope: 'application', application: rows[0]?.application_key ?? s.application_id, environment: rows[0]?.environment_key ?? s.environment_id ?? null }
      : s.test_suite_id && !(s.test_case_ids || []).length
        ? { scope: 'suites', suite_ids: [s.test_suite_id] }
        : { scope: 'cases', case_ids: s.test_case_ids || [] };
    await query(
      `INSERT INTO schedule_runs (schedule_id, trigger, target, case_count, execution_id, outcome, requested_by, message)
       VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8)`,
      [s.id, trigger, JSON.stringify(target), f.case_count, f.execution_id, f.outcome, requestedBy.slice(0, 120), f.message]
    );
    await query(
      `UPDATE schedules SET last_outcome = $2, last_execution_id = COALESCE($3::uuid, last_execution_id) WHERE id = $1`,
      [s.id, f.outcome, f.execution_id]
    );
  } catch (err) {
    console.warn(`[scheduler] could not record the firing of "${s.name}":`, (err as Error).message);
  }
}

/**
 * Fire one schedule, optionally claiming the occurrence first.
 *
 * `claiming` makes the claim a compare-and-set on last_run_at against
 * `expectedLastRunAt` (what the caller saw when it judged the schedule due), so
 * the in-process ticker (on every API replica) and a caller of POST
 * /schedules/:id/run that sends expected_last_run_at queue one run between them; the losers get `claimed: false` and nothing is queued. A
 * person pressing "Run now" does not claim and always fires.
 */
export async function claimAndFire(
  s: any,
  opts: { requested_by: string; environment_id?: string | null; claiming: boolean; expectedLastRunAt?: string | Date | null }
): Promise<{ claimed: boolean; status: number; body: any; queued?: any }> {
  const expected = opts.claiming ? opts.expectedLastRunAt ?? null : null;
  if (opts.claiming) {
    // JSON carries milliseconds; the column holds microseconds.
    const claimed = await query(
      `UPDATE schedules SET last_run_at = now()
       WHERE id = $1 AND date_trunc('milliseconds', last_run_at) IS NOT DISTINCT FROM date_trunc('milliseconds', $2::timestamptz)
       RETURNING id`,
      [s.id, expected]
    );
    if (!claimed.rows[0]) return { claimed: false, status: 409, body: { error: 'Schedule was already fired for this occurrence', code: 'already_fired' } };
  }
  const outcome = await fire(s, {
    requested_by: opts.requested_by,
    trigger_source: 'schedule',
    environment_id: opts.environment_id ?? null,
  });
  // Nothing was queued: give the claim back so the occurrence is not silently consumed.
  if (opts.claiming && outcome.status !== 202) {
    await query(`UPDATE schedules SET last_run_at = $2::timestamptz WHERE id = $1`, [s.id, expected]);
  }
  await recordFiring(s, opts.claiming ? 'schedule' : 'manual', opts.requested_by, outcome);
  return { claimed: true, ...outcome };
}

export async function scheduleRoutes(app: FastifyInstance) {
  const tz = defaultTimeZone();

  app.get('/api/v1/schedules', async (_req, reply) => {
    const { rows } = await query(
      `SELECT s.*, a.key AS application_key, e.key AS environment_key
       FROM schedules s
       LEFT JOIN applications a ON a.id = s.application_id
       LEFT JOIN environments e ON e.id = s.environment_id
       ORDER BY s.name`
    );
    return reply.send({ data: rows.map((s) => withNextRun(s, tz)) });
  });

  app.post<{ Body: Record<string, unknown> }>('/api/v1/schedules', async (req, reply) => {
    const b = req.body || {};
    if (!b.name) return reply.status(400).send({ error: 'name required' });
    if (!b.cron_expression && !b.event_trigger) {
      return reply.status(400).send({ error: 'cron_expression or event_trigger required' });
    }
    if (b.cron_expression && !isValidExpression(String(b.cron_expression))) {
      return reply.status(400).send({ error: 'cron_expression must be five cron fields ("0 2 * * *"), @hourly/@daily/@weekly, every:N, or at:<ISO date-time> for a one-time run' });
    }

    const applicationId = await resolveId('applications', b.application ?? b.application_key ?? b.application_id);
    if (applicationId === undefined && (b.application || b.application_key || b.application_id)) {
      return reply.status(404).send({ error: 'Application not found' });
    }
    const environmentId = await resolveId('environments', b.environment ?? b.environment_key ?? b.environment_id);
    if (environmentId === undefined && (b.environment || b.environment_key || b.environment_id)) {
      return reply.status(404).send({ error: 'Environment not found' });
    }
    if (!applicationId && !b.test_plan_id && !b.test_suite_id && !(Array.isArray(b.test_case_ids) && b.test_case_ids.length)) {
      return reply.status(400).send({ error: 'Provide application (with environment), or test_plan_id / test_suite_id / test_case_ids' });
    }
    if ((b.scope as any)?.gpw===true) {
      const key=(await query('SELECT key FROM applications WHERE id=$1',[applicationId])).rows[0]?.key;
      const decision=await authorize(key,'schedule');
      if (!decision.ok) return reply.status(403).send(decision);
      if (!decision.context.actions.includes('run') || (b.scope as any).run_type || (b.scope as any).auto_fix) {
        return reply.status(403).send(blocked('GPW schedules require run access and cannot request deployment or auto-fix.'));
      }
    }
    if (applicationId && !environmentId) {
      return reply.status(400).send({ error: 'An application schedule needs an environment' });
    }

    const { rows } = await query(
      `INSERT INTO schedules (
         name, cron_expression, event_trigger, application_id, scope, test_plan_id, test_suite_id,
         test_case_ids, environment_id, enabled, created_by
       ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,COALESCE($10,true),$11)
       RETURNING *`,
      [
        b.name,
        b.cron_expression ?? null,
        b.event_trigger ?? null,
        applicationId ?? null,
        JSON.stringify(b.scope && typeof b.scope === 'object' ? b.scope : {}),
        b.test_plan_id ?? null,
        b.test_suite_id ?? null,
        b.test_case_ids ?? [],
        environmentId ?? null,
        b.enabled ?? true,
        b.created_by ?? req.actor?.id ?? null,
      ]
    );
    await audit(req, 'schedule.create', 'schedule', rows[0]!.id, { name: b.name, cron_expression: b.cron_expression ?? null, event_trigger: b.event_trigger ?? null });
    return reply.status(201).send({ data: withNextRun(rows[0], tz) });
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/v1/schedules/:id',
    async (req, reply) => {
      const b = req.body || {};
      if (b.cron_expression && !isValidExpression(String(b.cron_expression))) {
        return reply.status(400).send({ error: 'cron_expression must be five cron fields ("0 2 * * *"), @hourly/@daily/@weekly, or every:N' });
      }
      const applicationId = await resolveId('applications', b.application ?? b.application_key ?? b.application_id);
      if (applicationId === undefined && (b.application || b.application_key || b.application_id)) {
        return reply.status(404).send({ error: 'Application not found' });
      }
      const environmentId = await resolveId('environments', b.environment ?? b.environment_key ?? b.environment_id);
      if (environmentId === undefined && (b.environment || b.environment_key || b.environment_id)) {
        return reply.status(404).send({ error: 'Environment not found' });
      }
      const { rows } = await query(
        `UPDATE schedules SET
           name = COALESCE($2, name),
           cron_expression = COALESCE($3, cron_expression),
           event_trigger = COALESCE($4, event_trigger),
           enabled = COALESCE($5, enabled),
           environment_id = COALESCE($6, environment_id),
           application_id = COALESCE($7, application_id),
           scope = COALESCE($8::jsonb, scope),
           test_case_ids = COALESCE($9, test_case_ids),
           updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [
          req.params.id,
          b.name ?? null,
          b.cron_expression ?? null,
          b.event_trigger ?? null,
          b.enabled ?? null,
          environmentId ?? null,
          applicationId ?? null,
          b.scope && typeof b.scope === 'object' ? JSON.stringify(b.scope) : null,
          b.test_case_ids ?? null,
        ]
      );
      if (!rows[0]) return reply.status(404).send({ error: 'Schedule not found' });
      await audit(req, 'schedule.update', 'schedule', rows[0].id, { changed_fields: Object.keys(b) });
      return reply.send({ data: withNextRun(rows[0], tz) });
    }
  );

  app.delete<{ Params: { id: string } }>('/api/v1/schedules/:id', async (req, reply) => {
    const { rows } = await query('DELETE FROM schedules WHERE id = $1 RETURNING id, name', [req.params.id]);
    if (!rows[0]) return reply.status(404).send({ error: 'Schedule not found' });
    await audit(req, 'schedule.delete', 'schedule', rows[0].id, { name: rows[0].name });
    return reply.status(204).send();
  });

  /**
   * Fire a schedule now (a person, a deploy hook, or an external scheduler).
   *
   * A caller driving its own schedule sends `expected_last_run_at` — the last_run_at it saw
   * when it judged the schedule due. The run is then claimed with a compare-and-set, so
   * two overlapping callers that both saw "due" queue one run,
   * not two; the loser gets 409. A person pressing "Run now" sends no such field
   * and always fires.
   */
  app.post<{ Params: { id: string }; Body?: { requested_by?: string; environment?: string; expected_last_run_at?: string | null } }>(
    '/api/v1/schedules/:id/run',
    async (req, reply) => {
      const { rows } = await query('SELECT * FROM schedules WHERE id = $1', [req.params.id]);
      if (!rows[0]) return reply.status(404).send({ error: 'Schedule not found' });
      const environmentId = await resolveId('environments', req.body?.environment);
      if (environmentId === undefined && req.body?.environment) return reply.status(404).send({ error: 'Environment not found' });

      const claiming = !!req.body && 'expected_last_run_at' in req.body;
      const outcome = await claimAndFire(rows[0], {
        requested_by: req.body?.requested_by || req.actor?.id || 'scheduler',
        environment_id: environmentId ?? null,
        claiming,
        expectedLastRunAt: claiming ? req.body!.expected_last_run_at ?? null : null,
      });
      if (outcome.status === 202) await audit(req, 'schedule.run', 'schedule', rows[0].id, outcome.queued || {});
      return reply.status(outcome.status).send(outcome.body);
    }
  );

  /** Event-based trigger (after_build, after_deploy, ...) fires every enabled schedule bound to the event. */
  app.post<{ Body: { event: string; environment?: string; environment_id?: string; metadata?: Record<string, unknown> } }>(
    '/api/v1/schedules/trigger',
    async (req, reply) => {
      const event = req.body?.event;
      if (!event) return reply.status(400).send({ error: 'event required' });
      const environmentId = await resolveId('environments', req.body?.environment ?? req.body?.environment_id);
      if (environmentId === undefined && (req.body?.environment || req.body?.environment_id)) {
        return reply.status(404).send({ error: 'Environment not found' });
      }

      const { rows } = await query(`SELECT * FROM schedules WHERE enabled = true AND event_trigger = $1`, [event]);
      const started: any[] = [];
      const skipped: any[] = [];
      for (const s of rows) {
        const outcome = await fire(s, {
          requested_by: req.actor?.id || 'event',
          trigger_source: 'ci',
          environment_id: environmentId ?? null,
          event,
          metadata: req.body?.metadata && typeof req.body.metadata === 'object' ? req.body.metadata : {},
        });
        await recordFiring(s, 'event', req.actor?.id || 'event', outcome);
        if (outcome.status === 202 && 'data' in outcome.body) started.push({ schedule: s.name, ...(outcome.body.data || {}) });
        else skipped.push({ schedule: s.name, ...outcome.body });
      }
      await audit(req, 'schedule.event', 'event', event, { started: started.length, skipped: skipped.length });
      return reply.status(202).send({ data: { event, executions_started: started.length, executions: started, skipped } });
    }
  );
}
