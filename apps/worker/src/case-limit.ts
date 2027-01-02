/**
 * How long one case may run before the worker records it as timed out. Kept apart from worker.ts, which starts its
 * polling loop as soon as it is imported, so the rules can be tested.
 */
import { isSitScript } from './runners/sit.js';

/** The engine's per-type time limits, as published by its settings API. */
export type CaseLimitSettings = {
  test_type_timeout_seconds?: Record<string, number>;
  test_type_timeout_minutes?: Record<string, number>;
};

// The engine's blanket default when the settings API has not published a per-type override.
export const DEFAULT_CASE_TIMEOUT_MS = 30_000;

/** The configured per-test-type timeout, in ms — 30 s (DEFAULT_CASE_TIMEOUT_MS) for any type without an override. */
function caseTimeoutMs(settings: CaseLimitSettings, testType: string | undefined): number {
  const key = String(testType || 'other');
  const seconds = settings.test_type_timeout_seconds?.[key];
  if (Number.isFinite(seconds) && (seconds as number) > 0) return (seconds as number) * 1000;
  const minutes = settings.test_type_timeout_minutes?.[key];
  if (Number.isFinite(minutes) && (minutes as number) > 0) return (minutes as number) * 60_000;
  return DEFAULT_CASE_TIMEOUT_MS;
}

/**
 * The time limit of one case. The per-type limits are set for catalogue cases —
 * a handful of requests, one screen. A case of the application team's SIT suite
 * carries its own budget (set at import from what kind of test it is: a whole
 * business journey takes many minutes), and that budget applies when it is the
 * longer one; otherwise every journey would be cut off at the limit of its type.
 */
export function caseLimitMs(settings: CaseLimitSettings, tc: any): number {
  const byType = caseTimeoutMs(settings, tc?.test_type || 'other');
  const own = Number(tc?.timeout_seconds) > 0 ? Number(tc.timeout_seconds) * 1000 : 0;
  // A load case that declares how long it must run (a 60-second soak, a 15-second spike) cannot finish inside a limit
  // shorter than that duration: it gets its duration plus 30 seconds to sign in and wind down, or its own budget if longer.
  const soakSeconds = tc?.test_type === 'performance' ? Number(tc?.validation_rules?.duration_seconds) : 0;
  const soakMs = Number.isFinite(soakSeconds) && soakSeconds > 0 ? soakSeconds * 1000 + 30_000 : 0;
  // A case whose steps declare longer waits than the limit (a poll that waits out a 15-minute sign-in window) gets
  // those waits plus 30 seconds, or its own budget if longer; waits count up to 30 minutes.
  const polls = Array.isArray(tc?.steps) ? tc.steps.reduce((n: number, s: any) => n + (Number(s?.poll?.timeout_ms) || 0), 0) : 0;
  const waitMs = polls > byType ? Math.min(polls, 30 * 60_000) + 30_000 : 0;
  return isSitScript(tc?.script) || soakMs || waitMs ? Math.max(byType, own, soakMs, waitMs) : byType;
}

