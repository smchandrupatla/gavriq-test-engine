/**
 * How a same-case or endurance run is summed up from its executions (one per worker).
 *
 *   failed                  a worker recorded a failed pass, or stopped on its failure limit, or an execution failed
 *   passed                  every pass of every execution passed
 *   cancelled               every execution was cancelled
 *   completed_with_failures some executions were cancelled by hand while the rest passed
 *   running                 an execution is still queued, preparing or running
 *
 * An execution no worker took within 2 minutes is cancelled with `unclaimed_reason`; it does not count as a worker
 * the run ran on, and the run reports "ran on N of M workers".
 */
export interface RollupExecution {
  status: string;
  metadata?: { fan_out?: unknown; unclaimed_reason?: unknown; endurance_progress?: { passes?: number; failures?: number } | null } | null;
}

export interface Rollup {
  state: 'running' | 'passed' | 'failed' | 'completed_with_failures' | 'cancelled';
  passes: number;
  failures: number;
  ran_on: number;
  requested: number;
}

export const isFanOutExecution = (e: RollupExecution): boolean => !!e.metadata?.fan_out;
export const isUnclaimed = (e: RollupExecution): boolean => e.status === 'cancelled' && !!e.metadata?.unclaimed_reason;

export function rollupState(executions: RollupExecution[]): Rollup {
  const requested = executions.length;
  const ran = executions.filter((e) => !isUnclaimed(e));
  let passes = 0;
  let failures = 0;
  for (const e of ran) {
    const p = e.metadata?.endurance_progress;
    if (p) { passes += Number(p.passes) || 0; failures += Number(p.failures) || 0; }
    else if (e.status === 'passed') passes += 1;
    else if (e.status === 'failed' || e.status === 'error' || e.status === 'timed_out') failures += 1;
  }
  const base = { passes, failures, ran_on: ran.length, requested };
  if (ran.some((e) => ['queued', 'preparing', 'running'].includes(e.status))) return { state: 'running', ...base };
  if (ran.length === 0 || ran.every((e) => e.status === 'cancelled')) return { state: 'cancelled', ...base };
  // Anything that is not a pass or a cancel (failed, error, timed out, blocked, skipped) means the run did not pass.
  if (failures > 0 || ran.some((e) => !['passed', 'cancelled'].includes(e.status))) return { state: 'failed', ...base };
  if (ran.some((e) => e.status === 'cancelled')) return { state: 'completed_with_failures', ...base };
  return { state: 'passed', ...base };
}
