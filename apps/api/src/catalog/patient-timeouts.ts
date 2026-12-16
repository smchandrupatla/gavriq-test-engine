/**
 * Time budgets for browser cases (KAN-2770). A case checks what a screen does, not how fast it does it, yet on a
 * loaded host a page that opens in 5 seconds can take over 30 and the run then goes red at random. These floors only
 * change how long a step waits before giving up: what it waits for, and every assertion, stay exactly as authored.
 */
import type { CaseDef } from './types.js';

/** A sign-in loads the whole console twice over (load, then the gate closing). */
export const SIGN_IN_FLOOR_MS = 90_000;
/** Any other browser step that names its own limit. */
export const STEP_FLOOR_MS = 45_000;
/** The budget for steps that name none (the runner uses the case's own). */
export const CASE_FLOOR_SECONDS = 180;

type Step = { action?: string; timeout_ms?: number };

function patient(step: unknown): unknown {
  const s = step as Step;
  if (s.action === 'sign_in') return { ...s, timeout_ms: Math.max(s.timeout_ms ?? 0, SIGN_IN_FLOOR_MS) };
  if (typeof s.timeout_ms === 'number') return { ...s, timeout_ms: Math.max(s.timeout_ms, STEP_FLOOR_MS) };
  return step;
}

/** Every browser (playwright) case with the floors applied; other cases are returned untouched. */
export function withPatientTimeouts(cases: CaseDef[]): CaseDef[] {
  return cases.map((c) =>
    c.method !== 'playwright'
      ? c
      : {
          ...c,
          ...(c.steps ? { steps: c.steps.map(patient) as CaseDef['steps'] } : {}),
          ...(c.cleanupSteps ? { cleanupSteps: c.cleanupSteps.map(patient) } : {}),
          timeoutSeconds: Math.max(c.timeoutSeconds ?? 0, CASE_FLOOR_SECONDS),
        },
  );
}
