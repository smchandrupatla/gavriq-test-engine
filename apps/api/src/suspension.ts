/**
 * Suspended test cases — taken out of every execution until someone resumes them.
 *
 * A suspension is a flag on the case (test_cases.suspended_at / suspended_reason /
 * suspended_by), not a lifecycle value: the case stays what it is (active,
 * draft …), keeps its suites, and comes back exactly as it was on resume. A
 * catalogue reseed writes the lifecycle but never touches these columns.
 *
 * The rule, the same on every path that starts work:
 *
 *   1. Planners never queue a suspended case. Run everything (runAllCases),
 *      the trigger API (/api/v1/runs), schedules (resolveTarget and the legacy
 *      case/suite schedules), suite runs, batch runs and POST /api/v1/executions
 *      drop suspended cases from what they queue and say how many they left out.
 *      Asking to run only suspended cases is refused (409) rather than queueing
 *      an empty execution, and running one suspended case directly is refused.
 *   2. A case suspended after its execution was queued is not run either: when a
 *      worker claims the execution (/api/v1/executions/claim) the engine records
 *      the case as "skipped" with the remark "Skipped – suspended: <reason>" and
 *      hands the worker only the remaining cases. An execution whose every case
 *      is suspended is closed as skipped without a worker.
 *   3. The worker checks once more right before each case (a case suspended
 *      while its execution was already running) and reports the same skip.
 *
 * Removed (archived / deprecated) cases follow rule 1 too: a person who deletes a
 * case does not expect a suite run to pick it up again.
 *
 * Specified cases (automation_status 'to_be_automated': a case written for a
 * feature the application has not built yet, CaseDef.specifiedOnly in the
 * catalogue) follow rule 1 as well: they are documentation until the feature
 * lands, so no planner queues them and running one directly is refused. Without
 * this they would sit in the "skipped" bucket that the execution priority runs
 * first, and take worker time on every loop.
 */
import { query } from './db/client.js';

/** SQL predicate on a `tc` alias: the case may be queued. */
export const RUNNABLE_SQL = `tc.suspended_at IS NULL AND tc.lifecycle NOT IN ('deprecated','archived') AND tc.automation_status <> 'to_be_automated'`;
/** SQL predicate on a `tc` alias: the case is not suspended. */
export const NOT_SUSPENDED_SQL = `tc.suspended_at IS NULL`;

/** The plain-language remark recorded for a case that was skipped because it is suspended. */
export function suspendedRemark(reason: string | null | undefined): string {
  const r = String(reason || '').trim();
  return r ? `Skipped – suspended: ${r}` : 'Skipped – suspended (no reason given)';
}

export interface LeftOut {
  id: string;
  key: string;
  reason: 'suspended' | 'removed' | 'specified';
  detail: string;
}

type Db = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };

/**
 * Splits case ids into the ones that may be queued and the ones left out
 * (suspended or removed), keeping the caller's order. Ids that match no case are
 * kept: whoever resolves them decides what an unknown id means.
 */
export async function partitionRunnable(ids: string[], db: Db = { query }): Promise<{ runnable: string[]; leftOut: LeftOut[] }> {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return { runnable: [], leftOut: [] };
  const { rows } = await db.query(
    `SELECT id::text AS id, key, suspended_at, suspended_reason, lifecycle::text AS lifecycle,
            automation_status::text AS automation_status
     FROM test_cases WHERE id::text = ANY($1::text[])`,
    [unique]
  );
  const byId = new Map(rows.map((r: any) => [String(r.id), r]));
  const runnable: string[] = [];
  const leftOut: LeftOut[] = [];
  for (const id of unique) {
    const r = byId.get(id);
    if (r && r.suspended_at) leftOut.push({ id, key: r.key, reason: 'suspended', detail: suspendedRemark(r.suspended_reason) });
    else if (r && (r.lifecycle === 'archived' || r.lifecycle === 'deprecated')) leftOut.push({ id, key: r.key, reason: 'removed', detail: `Left out – the case was removed (${r.lifecycle})` });
    else if (r && r.automation_status === 'to_be_automated') leftOut.push({ id, key: r.key, reason: 'specified', detail: 'Left out – specified only: the feature it checks is not built yet' });
    else runnable.push(id);
  }
  return { runnable, leftOut };
}

/** A short plain sentence for an API answer: "2 cases were left out (1 suspended, 1 removed)." */
export function leftOutMessage(leftOut: LeftOut[]): string | null {
  if (!leftOut.length) return null;
  const s = leftOut.filter((l) => l.reason === 'suspended').length;
  const r = leftOut.filter((l) => l.reason === 'removed').length;
  const p = leftOut.filter((l) => l.reason === 'specified').length;
  const parts = [s ? `${s} suspended` : '', r ? `${r} removed` : '', p ? `${p} specified only, not built yet` : ''].filter(Boolean).join(', ');
  return `${leftOut.length} case${leftOut.length === 1 ? ' was' : 's were'} left out (${parts}).`;
}

/**
 * Claim-time guard (rule 2). For a just-claimed execution: records a "skipped"
 * result for each case that is suspended now, and returns the case ids the
 * worker should still run. Runs inside the claim transaction.
 */
export async function skipSuspendedAtClaim(db: Db, execution: { id: string; test_case_ids?: string[] | null }): Promise<string[]> {
  const ids = (execution.test_case_ids || []).map(String);
  if (!ids.length) return ids;
  const { rows } = await db.query(
    `SELECT id::text AS id, suspended_reason FROM test_cases
     WHERE id = ANY($1::uuid[]) AND suspended_at IS NOT NULL`,
    [ids]
  );
  if (!rows.length) return ids;
  const suspended = new Map(rows.map((r: any) => [String(r.id), r.suspended_reason as string | null]));
  for (const [caseId, reason] of suspended) {
    const remark = suspendedRemark(reason);
    await db.query(
      `INSERT INTO execution_results (execution_id, test_case_id, status, verdict, duration_ms, started_at, finished_at, message, metrics, remarks)
       SELECT $1, $2, 'skipped', NULL, 0, now(), now(), $3, '{"suspended":true}'::jsonb, $4::jsonb
       WHERE NOT EXISTS (SELECT 1 FROM execution_results WHERE execution_id = $1 AND test_case_id = $2)`,
      [execution.id, caseId, remark, JSON.stringify([remark])]
    );
  }
  return ids.filter((id) => !suspended.has(id));
}
