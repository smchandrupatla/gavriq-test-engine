/**
 * Auto-fix is on unless a run says otherwise.
 *
 * A run somebody starts from the console should fix and rerun its own failures without being asked each time. A run that says
 * `auto_fix: { enabled: false }` stays off, and so does anything that is not a person's request: the regression sweep, the fix loop's
 * own reruns and schedules keep the explicit opt-in they always had (a rerun carries auto_fix_parent, so it never opens a loop of its own).
 */
export type AutoFixRequest = { enabled: true; max_attempts?: number };

/** The request for the auto-fix loop, or null when the run does not want one. `defaultOn` says what an absent setting means. */
export function resolveAutoFix(raw: unknown, defaultOn: boolean): AutoFixRequest | null {
  if (raw === undefined || raw === null) return defaultOn ? { enabled: true } : null;
  if (typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.enabled !== true && r.enabled !== 'true') return null;
  const m = Number(r.max_attempts);
  return { enabled: true, ...(Number.isFinite(m) && m > 0 ? { max_attempts: Math.round(m) } : {}) };
}

/** Runs started by a person (the console, or the API with trigger_source "manual") default to auto-fix on; nothing else does. */
export function autoFixDefaultOn(triggerSource: string | null | undefined, meta: Record<string, unknown> | null | undefined): boolean {
  return triggerSource === 'manual' && !(meta && meta.auto_fix_parent);
}
