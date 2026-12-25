/**
 * Why a worker that asked for work was refused, counted so the console can say it
 * ("5 idle — 312 queued waiting for a free sign-in") instead of leaving workers idle with no explanation.
 */
export type Refusal = 'lane' | 'serial_group' | 'tenant_wide' | 'capability' | 'run_worker_cap' | 'capacity';

export const REFUSAL_TEXT: Record<Refusal, string> = {
  lane: 'waiting for a free sign-in on the environment',
  serial_group: 'another SIT file is running on the environment',
  tenant_wide: 'a case that changes a setting for the whole tenant runs alone on the environment',
  capability: 'no online worker has the capability',
  run_worker_cap: "the run's worker limit is reached",
  capacity: 'the machine is carrying all the work it can; heavier work waits for room (lighter work still starts)',
};

const WINDOW_MS = 60_000;

export interface RefusalCounter {
  record(reason: Refusal, at?: number): void;
  snapshot(at?: number): Record<Refusal, number>;
}

export function createRefusalCounter(): RefusalCounter {
  const events: { reason: Refusal; at: number }[] = [];
  const prune = (now: number) => { while (events.length && events[0]!.at < now - WINDOW_MS) events.shift(); };
  return {
    record(reason, at = Date.now()) { events.push({ reason, at }); prune(at); },
    snapshot(at = Date.now()) {
      prune(at);
      const out: Record<Refusal, number> = { lane: 0, serial_group: 0, tenant_wide: 0, capability: 0, run_worker_cap: 0, capacity: 0 };
      for (const e of events) out[e.reason]++;
      return out;
    },
  };
}

/** The one counter the claim route writes and the allocation endpoint reads. */
export const refusals = createRefusalCounter();

// Resolve this from the catalogue, never an assertion supplied by a caller.
// A single literal public read has no operator session to reserve.
export const PUBLIC_READ_SQL = `(
  q.trigger_source = 'gpw-stability' AND cardinality(q.test_case_ids) = 1
  AND q.environment_id = (SELECT id FROM environments WHERE key='sand-bench-local')
  AND EXISTS (
    SELECT 1 FROM test_cases c WHERE c.id = q.test_case_ids[1]
      AND c.application_id = (SELECT id FROM applications WHERE key='sand-bench')
      AND c.execution_method = 'http' AND coalesce(c.script, '') = ''
      AND jsonb_typeof(c.steps) = 'array' AND c.steps->1 IS NULL
      AND c.steps->0->>'action' = 'request' AND c.steps->0->>'method' = 'GET'
      AND c.steps->0->>'url' ~ '^[{][{](api|web)[}][}]/[a-zA-Z0-9._/-]+$'
      AND NOT (c.steps->0 ?| array['headers', 'body'])
      AND NOT (c.validation_rules ? 'cleanup_steps')
  )
)`;

/**
 * SQL for the claim's candidate query (alias `q` = the queued execution): true when every identity lane of the
 * execution's environment is in use, so it cannot start and must not occupy a slot among the first candidates.
 * An environment with no pool_user_N variables has no lanes and is never exhausted.
 */
export const LANES_EXHAUSTED_SQL = `(
  NOT EXISTS (SELECT 1 FROM environments env WHERE env.id=q.environment_id AND env.config ? 'worker_lanes')
  AND
  EXISTS (SELECT 1 FROM environments env WHERE env.id = q.environment_id AND jsonb_typeof(env.config->'vars') = 'object')
  AND (SELECT count(*) FROM environments env, jsonb_object_keys(env.config->'vars') k
        WHERE env.id = q.environment_id AND k ~ '^pool_user_[0-9]+$') > 0
  AND (SELECT count(*) FROM environments env, jsonb_object_keys(env.config->'vars') k
        WHERE env.id = q.environment_id AND k ~ '^pool_user_[0-9]+$')
      <= (SELECT count(*) FROM executions r
           WHERE r.environment_id = q.environment_id AND r.status IN ('running','preparing') AND r.metadata ? 'identity_lane')
)`;

/**
 * SQL that is true when SIT executions of the environment of `alias` may overlap: the operator turned GPW_SIT_PARALLEL on, the stack runs in
 * dedicated local mode and the environment has its worker list, so every worker signs in with its own administrator account. Otherwise it is
 * the literal false and SIT keeps running one at a time on the environment.
 */
export function sitMayOverlapSql(alias: string): string {
  if (process.env.GPW_DEDICATED_LOCAL !== '1' || process.env.GPW_SIT_PARALLEL !== '1') return 'false';
  return `EXISTS (SELECT 1 FROM environments ov WHERE ov.id = ${alias}.environment_id AND ov.key = 'sand-bench-local' AND ov.config ? 'worker_lanes')`;
}
