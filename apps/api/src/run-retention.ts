/**
 * Run retention: drop executions (and their results) older than the
 * configured window. Evidence is pruned first in the same tick so its files
 * never outlive the run they belong to, and never get orphaned on disk
 * (see evidence-store.ts's pruneEvidence).
 */
import { query } from './db/client.js';
import { pruneEvidence, pruneOrphanBlobs } from './evidence-store.js';
import { STABILITY_WINDOW } from './dashboard/stability.js';

export interface RunPruneResult {
  older_than_days: number;
  deleted_executions: number;
  per_type_deleted: number;
  evidence_empty_deleted: number;
}

/** A completed run with no evidence captured anywhere is proof of nothing — the
 *  user wants those pruned, so the retention sweep deletes them. Live/queued
 *  runs are left alone; a tiny grace window keeps us from deleting a run whose
 *  worker has just not uploaded yet. */
export async function pruneEvidencelessRuns(graceSeconds = 60): Promise<number> {
  const { rows } = await query(
    `DELETE FROM executions e
       WHERE e.status NOT IN ('queued','preparing','running')
         AND COALESCE(e.finished_at, e.created_at) < now() - make_interval(secs => $1)
         AND NOT EXISTS (
           SELECT 1 FROM evidence v
             JOIN execution_results r ON r.id = v.execution_result_id
            WHERE r.execution_id = e.id
         )
       RETURNING id`,
    [graceSeconds]
  );
  return rows.length;
}

export async function currentRunRetentionDays(): Promise<number> {
  const { rows } = await query('SELECT run_retention_days FROM settings WHERE id = true');
  return rows[0]?.run_retention_days ?? 5;
}

/**
 * Which executions the per-case rule removes (owner's instruction, 2026-12-15, replaces "keep the two most recent" of
 * 2026-11-15). A case is stable only once its last STABILITY_WINDOW results passed, so every case keeps the runs that
 * hold that many of its most recent pass or fail results, in each environment; keeping two meant no case could ever be
 * shown as stable. Skipped and blocked results take up none of those places. An execution is removed only when no case
 * in it needs it, and never while it (or its run group) is still queued, preparing or running. The day-based window
 * below still removes runs older than it.
 */
const PER_CASE_SURPLUS_SQL = `
  WITH per_case AS (
    SELECT r.execution_id AS exec_id,
           row_number() OVER (PARTITION BY r.test_case_id, e.environment_id ORDER BY r.created_at DESC, r.id) AS rn
    FROM execution_results r
    JOIN executions e ON e.id = r.execution_id
    WHERE r.status IN ('passed','failed','error','timed_out')
  ),
  needed AS (
    SELECT exec_id FROM per_case WHERE rn <= $1
  ),
  active_runs AS (
    SELECT COALESCE(metadata->>'run_group', id::text) AS run FROM executions WHERE status IN ('queued','preparing','running')
  )
  SELECT e.id FROM executions e
  WHERE e.status NOT IN ('queued','preparing','running')
    AND e.id IN (SELECT exec_id FROM per_case)
    AND e.id NOT IN (SELECT exec_id FROM needed)
    AND COALESCE(e.metadata->>'run_group', e.id::text) NOT IN (SELECT run FROM active_runs)`;

/** The executions per-case retention would remove now, without removing them. */
export async function perTypeRetentionSurplus(): Promise<string[]> {
  const { rows } = await query(PER_CASE_SURPLUS_SQL, [STABILITY_WINDOW]);
  return rows.map((r: any) => r.id as string);
}

/** Applies the per-case rule above (the name dates from the per-test-type rule it replaced). Returns the number of executions deleted. */
export async function prunePerTypeRetention(): Promise<number> {
  const { rows } = await query(`DELETE FROM executions WHERE id IN (${PER_CASE_SURPLUS_SQL}) RETURNING id`, [STABILITY_WINDOW]);
  return rows.length;
}

export async function pruneRuns(days: number): Promise<RunPruneResult> {
  const result: RunPruneResult = { older_than_days: days, deleted_executions: 0, per_type_deleted: 0, evidence_empty_deleted: 0 };

  // 1) Delete finished runs that captured no evidence — they prove nothing.
  result.evidence_empty_deleted = await pruneEvidencelessRuns();

  // 2) Per-case retention: keep what each case's stability is judged on.
  //    This runs even when the day-based sweep is disabled.
  result.per_type_deleted = await prunePerTypeRetention();

  if (!(days > 0)) {
    // Deleted runs leave their stored bytes behind (keyed by name, not by row).
    await pruneOrphanBlobs();
    return result;
  }

  await pruneEvidence(days);

  const { rows } = await query(
    `DELETE FROM executions
     WHERE created_at < now() - ($1::int * interval '1 day')
       AND status NOT IN ('queued','preparing','running')
     RETURNING id`,
    [Math.floor(days)]
  );
  result.deleted_executions = rows.length;
  await pruneOrphanBlobs();
  return result;
}
