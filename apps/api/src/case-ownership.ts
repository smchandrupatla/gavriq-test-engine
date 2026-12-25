/**
 * A worker owns the case it saw fail (owner decision 2026-12-24, step 2 of the worker-force plan).
 *
 * The worker that ran a failing case owns it for the life of that case's fix loop: reruns of the case go only to it,
 * it claims nothing else meanwhile, and the case counts as passed only after PASSES_TO_PROVE passes in a row.
 * Ownership is held in case_owners (schema.sql), taken and released by run-fix-loop.ts, enforced by the claim route
 * (routes/executions.ts). Design: docs/superpowers/specs/2026-12-25-worker-owns-failing-case-design.md.
 */

/** Passes in a row a case that failed needs before it counts as passed. */
export const PASSES_TO_PROVE = 3;

/** Owner states that hold the worker. */
export const ACTIVE_OWNER_STATES = ['fixing', 'proving'] as const;

/**
 * How many more cases may be given an owner now. At most half the live workers own a case at once, so testing never
 * stops because owners pile up; a failing case beyond that is rerun without an owner, as before.
 */
export function ownerSlots(liveWorkers: number, activeOwners: number): number {
  return Math.max(0, Math.floor(liveWorkers / 2) - activeOwners);
}

/** The run of passes after one more attempt: one more when every tracked case passed, back to 0 on a failure. */
export function nextPassCount(prev: number, allPassed: boolean): number {
  return allPassed ? prev + 1 : 0;
}
