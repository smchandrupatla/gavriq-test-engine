/**
 * Test-case stability — how steadily each case passes over its last ten results.
 *
 * This is the rule behind the "Stable test cases" and "Flaky test cases" dashboard tiles
 * (owner decision, 2026-12-15): a case is STABLE when each of its last 10 results passed,
 * and FLAKY when it passed at least once and failed at least once in those 10. Only the
 * counts are needed, so the rule is pure and unit-tested; dashboard/load.ts reads the
 * counts from SQL and scripts/stabilize-suite.mjs applies the same rule when it decides
 * what to re-run (tests/stability-tiles.test.ts keeps the two in step).
 */

/** How many of a case's most recent results the stability rule looks at. */
export const STABILITY_WINDOW = 10;

/** Consecutive passes after which a still-young case counts as confirmed (owner decision, 2026-12-15). */
export const CONFIRM_PASSES = 5;

export type StabilityClass = 'stable' | 'stabilising' | 'flaky' | 'failing' | 'not_run';

/** What SQL returns for one case: its results in the window, how many passed, and the pass streak from the newest result. */
export interface StabilityCounts { n: number; passed: number; streak: number }

/**
 * Names a case's stability from its window counts.
 *   not_run      no verdict yet
 *   failing      none of its results passed
 *   flaky        some passed and some failed (at least one failure in the window)
 *   stable       all `window` results passed
 *   stabilising  every result passed but there are fewer than `window` of them so far
 */
export function classifyStability(c: Pick<StabilityCounts, 'n' | 'passed'>, window = STABILITY_WINDOW): StabilityClass {
  if (c.n <= 0) return 'not_run';
  if (c.passed <= 0) return 'failing';
  if (c.passed < c.n) return 'flaky';
  return c.n >= window ? 'stable' : 'stabilising';
}

export interface StabilityCase extends StabilityCounts { id: string; key: string; name: string }

export interface StabilitySummary {
  window: number;
  /** Cases whose last `window` results all passed. */
  stable: number;
  /** Cases with at least one failure and at least one pass in their last `window` results. */
  flaky: number;
  /** Cases whose recent results all failed. */
  failing: number;
  /** All-pass cases that have fewer than `window` results so far. */
  stabilising: number;
  /** Of the stabilising ones, those with at least CONFIRM_PASSES passes in a row. */
  confirmed: number;
  /** Live cases with no result yet. */
  not_run: number;
  /** Live cases counted (stable + flaky + failing + stabilising + not_run). */
  tracked: number;
  /** The flakiest cases first (most failures in the window), for the tile's drill-down. */
  flaky_cases: Array<{ id: string; key: string; name: string; runs: number; passed: number; failed: number }>;
}

/** Folds per-case counts into the dashboard's stability block; `notRun` is the number of live cases without a result. */
export function summariseStability(cases: StabilityCase[], notRun: number, window = STABILITY_WINDOW): StabilitySummary {
  const out: StabilitySummary = { window, stable: 0, flaky: 0, failing: 0, stabilising: 0, confirmed: 0, not_run: Math.max(0, notRun), tracked: 0, flaky_cases: [] };
  const flaky: StabilitySummary['flaky_cases'] = [];
  for (const c of cases) {
    const k = classifyStability(c, window);
    if (k === 'not_run') continue; // a case with no result is counted once, through `notRun`
    out[k]++;
    if (k === 'stabilising' && c.streak >= CONFIRM_PASSES) out.confirmed++;
    if (k === 'flaky') flaky.push({ id: c.id, key: c.key, name: c.name, runs: c.n, passed: c.passed, failed: c.n - c.passed });
  }
  out.tracked = out.stable + out.flaky + out.failing + out.stabilising + out.not_run;
  out.flaky_cases = flaky.sort((a, b) => b.failed - a.failed || a.key.localeCompare(b.key)).slice(0, 10);
  return out;
}
