/** Small checks that keep a run on the right application and in the hands of one worker. */

/**
 * Why these applications may not run on this environment, or null. An environment that names its applications
 * (config.applications, or config.application_key from a target manifest) is for those only; one that names none is open.
 */
export function environmentRefusal(environment: { key: string; config?: any }, applications: string[]): string | null {
  const config = environment.config || {};
  const owners: string[] = Array.isArray(config.applications) && config.applications.length
    ? config.applications.map(String)
    : typeof config.application_key === 'string' && config.application_key ? [config.application_key] : [];
  if (!owners.length) return null;
  const foreign = applications.filter((a) => !owners.includes(a));
  return foreign.length ? `Environment ${environment.key} belongs to ${owners.join(', ')}; it cannot run cases of ${foreign.join(', ')}.` : null;
}

/**
 * True when the caller says which claim it holds (header x-execution-claim) and the execution has since been claimed again
 * or put back in the queue. A worker that was given up for lost can then neither report into nor close the next one's run.
 * A caller that sends no claim (an older worker) is treated as before.
 */
export function claimMismatch(headers: Record<string, unknown>, claimId: string | null | undefined): boolean {
  const mine = headers['x-execution-claim'];
  return typeof mine === 'string' && mine !== '' && mine !== claimId;
}

/**
 * Why a worker's result for this execution is refused (409), or null when it is taken: the execution must still be
 * running (or preparing) and, when the worker says which claim it holds, still be that claim. A run put back in the queue,
 * closed by the reaper or cancelled cannot be written into by the worker that lost it.
 */
export function notHeld(headers: Record<string, unknown>, execution: { status: string; claim_id?: string | null }): string | null {
  if (execution.status === 'cancelled') return 'Execution was cancelled';
  if (execution.status !== 'running' && execution.status !== 'preparing') return `Execution is ${execution.status}, not running`;
  return claimMismatch(headers, execution.claim_id) ? 'The run was handed to another worker' : null;
}
