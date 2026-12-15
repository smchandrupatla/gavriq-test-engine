/**
 * When will a run finish? A window (endurance) run ends when its window ends. Any other run is its cases' past
 * durations spread over the slots that will run them; a case that has never run counts as 30 seconds and is
 * flagged. A long case (median over 5 minutes) occupies one slot for its whole length, so it is listed on its own
 * and the slots left over take the rest.
 */
export const UNKNOWN_CASE_MS = 30_000;
export const LONG_CASE_MS = 300_000;

export interface EstimateInput {
  cases: { key: string; medianMs: number | null }[];
  slots: number;
  window?: { until: string };
  now?: number;
}

export interface Estimate {
  finish_at: string;
  basis: string;
  unknown_cases: number;
  long_cases: { key: string; ms: number }[];
}

export function estimateRun(input: EstimateInput): Estimate {
  const now = input.now ?? Date.now();
  const long = input.cases.filter((c) => (c.medianMs ?? 0) > LONG_CASE_MS).map((c) => ({ key: c.key, ms: c.medianMs as number }));
  const unknown = input.cases.filter((c) => c.medianMs == null).length;
  if (input.window) {
    return { finish_at: input.window.until, basis: `window ends at ${input.window.until}`, unknown_cases: unknown, long_cases: long };
  }
  const slots = Math.max(1, Math.floor(input.slots));
  const longest = long.reduce((m, c) => Math.max(m, c.ms), 0);
  const rest = input.cases.filter((c) => !((c.medianMs ?? 0) > LONG_CASE_MS)).reduce((n, c) => n + (c.medianMs ?? UNKNOWN_CASE_MS), 0);
  // Long cases each hold a slot; the remaining work spreads over the slots that are left (at least one).
  const free = Math.max(1, slots - long.length);
  const ms = Math.max(longest, rest / free);
  const basis = `from past run times${unknown ? `; no history for ${unknown} case${unknown === 1 ? '' : 's'} (counted at 30 seconds each)` : ''}`;
  return { finish_at: new Date(now + ms).toISOString(), basis, unknown_cases: unknown, long_cases: long };
}
