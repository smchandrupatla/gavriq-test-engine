/**
 * What really happened to a past rewrite proposal is the only ground truth the fixer-quality eval has. Each case is
 * labelled from it (design 2026-12-24, "Scoring fixer-quality"):
 *   improve  a rewrite survived three real runs (applied)
 *   either   the model declined (no_change), any focus but stability
 *   hold     a rewrite was put back because a real run failed on it or it got slower, or a stability case that ended
 *            no_change (load-only flakiness, which the prompt says must get NO_CHANGE)
 * Rejections for reasons outside the rewrite (the loop stopped or restarted, no result, check unavailable, not queued,
 * diff-cap refusals) say nothing about the rewrite and get no label.
 */
export type Label = 'improve' | 'either' | 'hold';

const NOT_THE_REWRITE = /no result in|not queued|check unavailable/i;

export function labelFor(status: string, reason: string | null, focus: string | null): Label | null {
  if (status === 'applied') return 'improve';
  if (status === 'no_change') return focus === 'stability' ? 'hold' : 'either';
  if (status !== 'rejected' || !reason) return null;
  if (/run time went from/i.test(reason)) return 'hold';
  if (/did not pass/i.test(reason) && !NOT_THE_REWRITE.test(reason)) return 'hold';
  return null;
}
