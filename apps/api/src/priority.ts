/**
 * Execution priority: the order in which queued work is taken (owner decision, 2026-12-20; see docs/EXECUTION-PRIORITY.md).
 *
 *   tier 0  cases that have not run or are skipped. Clear this bucket first. A run somebody asked for by hand has no tier and counts here too.
 *   tier 1  cases that are failing now: find the cause and fix it.
 *   tier 2  cases that pass: run them again until they have 10 runs, and fix the flaky ones.
 *   tier 3  improving the cases that already pass (rewrites, fillers that only keep idle workers busy).
 *
 * The callers that run work on their own (the regression sweep, the fix loop, the quality loop) say which tier a run belongs to in
 * `metadata.priority_tier` when they queue it. A lower tier is always claimed first; inside a tier the claim order is unchanged. The capacity
 * governor (capacity.ts) still decides what fits: when the next execution of a higher tier is too heavy for the room left, a lighter one
 * of a lower tier may use the gap, so no worker idles while work waits, and a long-waiting execution is let through (capacity.ts AGED_AFTER_MS).
 */

export type PriorityTier = 0 | 1 | 2 | 3;

export const TIER_LABEL: Record<PriorityTier, string> = {
  0: 'not run or skipped',
  1: 'failing',
  2: 'passing, run again toward 10 runs',
  3: 'improving passing cases',
};

/** The tier named in an execution's metadata; work that names none (a run somebody asked for) is tier 0. */
export function tierOf(metadata: Record<string, unknown> | null | undefined): PriorityTier {
  const n = Number(metadata?.priority_tier);
  return n === 1 || n === 2 || n === 3 ? n : 0;
}

/**
 * Inside a tier, the fix loop's own runs go first (owner decision 2026-12-23): each is one failing case a fixer agent is waiting on, and
 * queued behind a batch of the sweep's failing-case reruns it ran out of its 45 minutes before it started. The fixer's check reruns
 * (auto-fix-loop) name no tier, so they are tier 0 already.
 */
export const FIRST_IN_TIER_SOURCES = ['fix-case-loop', 'auto-fix-loop'] as const;
export function FIRST_IN_TIER_SQL(alias: string): string {
  return `(CASE WHEN ${alias}.trigger_source IN (${FIRST_IN_TIER_SOURCES.map((s) => `'${s}'`).join(',')}) THEN 0 ELSE 1 END)`;
}

/** SQL for the tier of the execution row `alias`, the same answer as tierOf. */
export function PRIORITY_TIER_SQL(alias: string): string {
  return `(CASE WHEN ${alias}.metadata->>'priority_tier' IN ('1','2','3') THEN (${alias}.metadata->>'priority_tier')::int ELSE 0 END)`;
}
