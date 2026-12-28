/**
 * Reclaim executions stranded by a worker that is gone (KAN-2458).
 *
 * On Render's free plan the API and the embedded worker are one web service: after about 15 minutes with no inbound
 * request it is sent SIGTERM and later cold-started. Whatever the worker was running is lost with the process, but the
 * execution row stays 'running' (or 'preparing') for ever, and so does its run. The older reaper in the claim route only
 * closes an execution whose worker stopped heartbeating, and the embedded worker always comes back under the same id
 * (WORKER_ID=render-embedded), so its fresh heartbeat hid the loss.
 *
 * An execution is *stale* when its last sign of life is older than the lease: the later of when it started and when its
 * latest result was recorded, and its worker has not sent a heartbeat for a minute (a case can run longer than the
 * lease while its worker is alive). A stale execution goes back to 'queued' (same created_at, so the queue order is kept) with
 * `metadata.attempts` incremented; the third loss marks it 'failed' with a plain reason instead, so one execution that
 * keeps taking the service down cannot loop for ever. Results of the lost attempt are discarded because the whole
 * execution runs again.
 *
 * The reaper runs once at API boot, every 15 seconds with the claim's housekeeping (routes/executions.ts claimHousekeeping, started in
 * server.ts), and when a worker registers (a freshly started worker holds no jobs, so anything still assigned to its id is lost at once
 * and does not wait for the lease).
 */

export const DEFAULT_LEASE_SECONDS = 600;
export const MAX_ATTEMPTS = 3;
export const LOST_REASON = `worker lost: service restarted or hibernated, ${MAX_ATTEMPTS} attempts`;

/** The slice of a pg pool or client the reaper needs, so tests can pass a fake. */
export interface ReaperDb {
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

/** Lease length in seconds from EXECUTION_LEASE_SECONDS; anything that is not a positive number means the default. */
/** An endurance execution reports progress about every minute, so five silent minutes mean its worker is gone. */
export const ENDURANCE_LEASE_SECONDS = 300;

/** The lease that applies to one execution: the endurance lease for an endurance run, else the general one (null = no lease). */
export function leaseFor(metadata: Record<string, unknown> | null | undefined, lease: number | null): number | null {
  if (lease === null) return null;
  return metadata && typeof metadata === 'object' && 'endurance' in metadata ? Math.min(lease, ENDURANCE_LEASE_SECONDS) : lease;
}

export function leaseSeconds(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.EXECUTION_LEASE_SECONDS);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_LEASE_SECONDS;
}

export interface InFlightExecution {
  id: string;
  key: string;
  status: string;
  worker_id: string | null;
  /** started_at as the database prints it (microseconds kept), used to guard the update against a re-claim. */
  started_marker: string | null;
  metadata: Record<string, unknown> | null;
  /** Seconds since the later of started_at and the latest recorded result, measured by the database clock. */
  idle_seconds: number;
  /** Its worker has not reported for WORKER_GONE_SECONDS (or no longer exists). */
  worker_gone?: boolean;
  /** Its worker reported within WORKER_ALIVE_SECONDS, so it is still running the execution, however long the case takes. */
  worker_alive?: boolean;
}

/** Workers report every 15 seconds, also in the middle of a case, so three silent minutes mean the worker is gone. */
export const WORKER_GONE_SECONDS = 180;
/** A worker that reported within this many seconds is alive: its executions are never reclaimed on the lease. */
export const WORKER_ALIVE_SECONDS = 60;

export type ReclaimDecision = { action: 'keep' } | { action: 'requeue'; attempts: number } | { action: 'fail'; attempts: number };

/** How many times this execution has already been lost (metadata.attempts). */
export function attemptsOf(metadata: Record<string, unknown> | null | undefined): number {
  const n = Number(metadata?.attempts);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** What to do with one running or preparing execution. `leaseSecs` null means "lost for certain, ignore the lease". */
export function decideReclaim(row: InFlightExecution, leaseSecs: number | null): ReclaimDecision {
  if (row.status !== 'running' && row.status !== 'preparing') return { action: 'keep' };
  if (leaseSecs !== null && row.worker_alive) return { action: 'keep' };
  const lease = leaseSecs !== null && row.worker_gone ? Math.min(leaseSecs, WORKER_GONE_SECONDS) : leaseSecs;
  if (lease !== null && !(row.idle_seconds > lease)) return { action: 'keep' };
  const attempts = attemptsOf(row.metadata) + 1;
  return attempts >= MAX_ATTEMPTS ? { action: 'fail', attempts } : { action: 'requeue', attempts };
}

export interface ReclaimOutcome {
  id: string;
  key: string;
  action: 'requeued' | 'failed';
  attempts: number;
  workerId: string | null;
}

export interface ReclaimOptions {
  /** Lease in seconds; defaults to EXECUTION_LEASE_SECONDS. */
  leaseSeconds?: number;
  /** Only this worker's executions, with no lease: the worker has just started, so nothing it held is still running. */
  restartedWorkerId?: string;
  /** Where the reason of a reclaim is logged; defaults to console.warn. */
  log?: (line: string) => void;
}

/**
 * Reclaim every stale execution once. Never throws for a database problem a caller could not act on: the callers are a
 * boot step and the claim path, which must carry on without it.
 */
export async function reclaimStaleExecutions(db: ReaperDb, opts: ReclaimOptions = {}): Promise<ReclaimOutcome[]> {
  const log = opts.log ?? ((line: string) => console.warn(line));
  const lease = opts.restartedWorkerId ? null : (opts.leaseSeconds ?? leaseSeconds());
  const params: unknown[] = [];
  let scope = '';
  if (opts.restartedWorkerId) {
    params.push(opts.restartedWorkerId);
    scope = ' AND e.worker_id = $1';
  }
  const { rows } = await db.query(
    `SELECT e.id, e.key, e.status, e.worker_id, e.started_at::text AS started_marker, e.metadata,
            EXTRACT(EPOCH FROM (now() - GREATEST(
              COALESCE(e.started_at, e.created_at),
              (SELECT max(r.created_at) FROM execution_results r WHERE r.execution_id = e.id),
              (e.metadata->>'endurance_progress_at')::timestamptz
            )))::float8 AS idle_seconds,
            NOT EXISTS (SELECT 1 FROM workers w WHERE w.id = e.worker_id
                         AND w.last_heartbeat > now() - make_interval(secs => ${WORKER_GONE_SECONDS})) AS worker_gone,
            EXISTS (SELECT 1 FROM workers w WHERE w.id = e.worker_id
                     AND w.last_heartbeat > now() - make_interval(secs => ${WORKER_ALIVE_SECONDS})) AS worker_alive
       FROM executions e
      WHERE e.status IN ('running','preparing')${scope}`,
    params
  );

  const outcomes: ReclaimOutcome[] = [];
  for (const row of rows as InFlightExecution[]) {
    const decision = decideReclaim({ ...row, idle_seconds: Number(row.idle_seconds) }, leaseFor(row.metadata, lease));
    if (decision.action === 'keep') continue;

    // Guarded on the status and start time we read, so an execution that was claimed, completed or cancelled in the
    // meantime is left alone. The lost attempt's results go in the same statement, so none survive a requeue.
    const guard = [row.id, row.status, row.started_marker];
    const { rows: changed } = decision.action === 'requeue'
      ? await db.query(
          `WITH requeued AS (
             UPDATE executions
                SET status = 'queued', worker_id = NULL, started_at = NULL, finished_at = NULL,
                    metadata = (metadata - 'identity_lane' - 'serial_group' - 'claim_id')
                               || jsonb_build_object('attempts', $4::int, 'last_reclaimed_at', now(),
                                                     'last_reclaim_reason', $5::text)
              WHERE id = $1 AND status = $2::execution_status AND started_at IS NOT DISTINCT FROM $3::timestamptz
              RETURNING id
           ), dropped AS (
             DELETE FROM execution_results r USING requeued WHERE r.execution_id = requeued.id
           )
           SELECT id FROM requeued`,
          [...guard, decision.attempts, `worker ${row.worker_id ?? '(none)'} lost; attempt ${decision.attempts} of ${MAX_ATTEMPTS} failed`]
        )
      : await db.query(
          `UPDATE executions
              SET status = 'failed', finished_at = now(),
                  metadata = metadata || jsonb_build_object('attempts', $4::int, 'abandoned', true, 'abandoned_reason', $5::text)
            WHERE id = $1 AND status = $2::execution_status AND started_at IS NOT DISTINCT FROM $3::timestamptz
            RETURNING id`,
          [...guard, decision.attempts, LOST_REASON]
        );
    if (!changed[0]) continue;

    const outcome: ReclaimOutcome = {
      id: row.id, key: row.key, action: decision.action === 'requeue' ? 'requeued' : 'failed',
      attempts: decision.attempts, workerId: row.worker_id,
    };
    outcomes.push(outcome);
    log(`[reaper] ${outcome.action} execution ${row.key}: worker ${row.worker_id ?? '(none)'} lost (attempt ${outcome.attempts} of ${MAX_ATTEMPTS})`);
    try {
      await db.query(
        `INSERT INTO audit_events (actor_id, action, resource_type, resource_id, details)
         VALUES ('system:execution-reaper', $1, 'execution', $2, $3::jsonb)`,
        [
          `execution.${outcome.action}`, row.id,
          JSON.stringify({ key: row.key, worker_id: row.worker_id, attempts: outcome.attempts, lease_seconds: lease, restart: lease === null }),
        ]
      );
    } catch (err) {
      log(`[reaper] audit failed: ${(err as Error).message}`);
    }
  }
  return outcomes;
}

/** reclaimStaleExecutions for callers that must not fail because of it. */
export async function reclaimQuietly(db: ReaperDb, opts: ReclaimOptions = {}): Promise<ReclaimOutcome[]> {
  try {
    return await reclaimStaleExecutions(db, opts);
  } catch (err) {
    (opts.log ?? console.warn)(`[reaper] skipped: ${(err as Error).message}`);
    return [];
  }
}
