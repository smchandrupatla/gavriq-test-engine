/**
 * Spread queued work across idle workers before stacking it on a busy one.
 *
 * A run is split into several executions, and a worker can hold several at
 * once (WORKER_MAX_CONCURRENCY). A worker that polls first would otherwise
 * take every part, leaving the rest of the pool idle while it works through
 * them. A worker that already has an execution therefore stands aside while
 * another worker with room is idle — unless no execution has started for
 * longer than `patienceMs` (the idle workers cannot take it: wrong
 * capability, or it is waiting on something they cannot give), in which case
 * nobody stands aside and nothing waits for a polite worker that never comes.
 */
export function shouldStandAside(input: {
  /** Executions this worker is already running. */
  ownRunning: number;
  /** Other workers that are online (fresh heartbeat) and running nothing. */
  idleOthers: number;
  /** How long since any execution last started or finished (a finish frees a lane and a slot). While claims keep landing the idle workers are taking them; a quiet gap means they cannot, so nobody stands aside. */
  sinceLastClaimMs: number;
  patienceMs?: number;
}): boolean {
  const patience = input.patienceMs ?? 8_000;
  if (input.ownRunning < 1) return false;
  if (input.idleOthers < 1) return false;
  return input.sinceLastClaimMs < patience;
}
