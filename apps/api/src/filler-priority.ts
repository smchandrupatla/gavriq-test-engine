/**
 * Demanded runs come before filler runs.
 *
 * A "filler" run is one started only to keep idle workers busy (requested_by or trigger source starting with keep-busy). A run somebody
 * demanded must never wait behind one. SIT executions run one at a time per environment (their sign-ins end each other's sessions), so a
 * filler SIT execution that is running holds every demanded SIT execution back while workers sit idle. When a demanded SIT execution
 * has waited this long for the SIT slot, the filler that holds it is cancelled; the workers take the demanded work on their next poll.
 */
export const FILLER_PATTERN = '^keep-busy';
/** How long a demanded SIT execution waits for the SIT slot before a filler holding it is cancelled. */
export const PREEMPT_AFTER_SECONDS = 20;
/** The preemption check runs at most this often, however many workers poll. */
export const PREEMPT_CHECK_EVERY_MS = 5_000;

/** True when a run was started only to keep workers busy. */
export function isFillerSource(source: string | null | undefined): boolean {
  return new RegExp(FILLER_PATTERN).test(String(source ?? '').trim());
}

/**
 * SQL that cancels running filler SIT executions on environments where a demanded (not filler) SIT execution has waited for the slot.
 * Returns the cancelled ids. Parameter $1 = seconds to wait. The source of a run is metadata.requested_by, else its trigger source.
 */
export const PREEMPT_FILLER_SQL = `
  UPDATE executions r
     SET status = 'cancelled', finished_at = now(),
         metadata = r.metadata || jsonb_build_object('preempted', true,
           'preempted_reason', 'a demanded run was waiting for the SIT slot, and this run only keeps workers busy')
   WHERE r.status IN ('running','preparing')
     AND r.metadata->>'serial_group' = 'sit'
     AND COALESCE(r.metadata->>'requested_by', r.trigger_source, '') ~ '${FILLER_PATTERN}'
     AND EXISTS (
       SELECT 1 FROM executions q
        WHERE q.status = 'queued' AND q.environment_id = r.environment_id
          AND q.created_at < now() - ($1::int * interval '1 second')
          AND COALESCE(q.metadata->>'requested_by', q.trigger_source, '') !~ '${FILLER_PATTERN}'
          AND EXISTS (SELECT 1 FROM test_cases tc WHERE tc.id = ANY(q.test_case_ids)
                       AND (tc.script LIKE 'sit/cases/%' OR tc.script LIKE '%.sit.ts%')))
   RETURNING r.id`;
