/**
 * Run modes beyond "normal": the same case(s) on several workers at once (fan-out), and an endurance window in which
 * each worker repeats the case(s) until a stop time. Both use one execution per worker and one identity lane each, so
 * they are capped (default 15 of an environment's 20 lanes) to leave ordinary work its share.
 */
export type RunMode =
  | { kind: 'normal' }
  | { kind: 'fan_out'; workers?: number }
  | { kind: 'endurance'; workers?: number; duration_seconds?: number; until?: string; max_passes?: number; stop_after_failures?: number; pause_seconds?: number };

export const DEFAULT_LANE_CAP = 15;
export const MIN_WINDOW_SECONDS = 60;
export const MAX_WINDOW_SECONDS = 7 * 86_400;
export const DEFAULT_WINDOW_SECONDS = 86_400;
export const DEFAULT_STOP_AFTER_FAILURES = 50;
export const MAX_FAN_OUT_WAIT_SECONDS = 120;

export interface ModeContext {
  onlineWorkers: number; freeLanes: number; laneCap: number; caseCount: number; now?: number;
  /** Same-case and endurance executions already queued or running on the environment, from any run: the cap is shared. */
  heldByModes?: number;
}

export type ModeResult =
  | { ok: true; workers: number; metadata: Record<string, unknown> }
  | { ok: false; message: string };

export function parseRunMode(raw: unknown): RunMode {
  const m = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
  if (m.kind === 'fan_out') return { kind: 'fan_out', workers: num(m.workers) };
  if (m.kind === 'endurance') {
    return {
      kind: 'endurance', workers: num(m.workers), duration_seconds: num(m.duration_seconds),
      until: typeof m.until === 'string' ? m.until : undefined, max_passes: num(m.max_passes),
      stop_after_failures: num(m.stop_after_failures), pause_seconds: num(m.pause_seconds),
    };
  }
  return { kind: 'normal' };
}

export function validateRunMode(mode: RunMode, ctx: ModeContext): ModeResult {
  if (mode.kind === 'normal') return { ok: true, workers: 0, metadata: {} };
  if (ctx.caseCount < 1) return { ok: false, message: 'Choose at least one case: this run mode repeats the cases you pick.' };
  const held = ctx.heldByModes ?? 0;
  const limit = Math.max(0, Math.min(ctx.onlineWorkers, ctx.freeLanes, ctx.laneCap - held));
  const numbers = `${ctx.onlineWorkers} workers online, ${ctx.freeLanes} sign-in identities free, at most ${ctx.laneCap} allowed for same-case and endurance runs together${held ? `, ${held} already held by other same-case or endurance runs` : ''}`;
  const workers = mode.workers ?? limit;
  if (!Number.isInteger(workers) || workers < 1) {
    return { ok: false, message: `No worker can take this run now (${numbers}).` };
  }
  if (workers > limit) return { ok: false, message: `Cannot use ${workers} workers: ${numbers}.` };
  const fan_out = { workers };
  if (mode.kind === 'fan_out') return { ok: true, workers, metadata: { fan_out } };

  const now = ctx.now ?? Date.now();
  let seconds = mode.duration_seconds;
  if (seconds === undefined && mode.until) seconds = Math.round((Date.parse(mode.until) - now) / 1000);
  if (seconds === undefined) seconds = DEFAULT_WINDOW_SECONDS; // pass-count-only runs still get an upper bound
  if (!Number.isFinite(seconds) || seconds < MIN_WINDOW_SECONDS || seconds > MAX_WINDOW_SECONDS) {
    return { ok: false, message: `The window must be between 1 minute and 7 days (got ${Number.isFinite(seconds) ? Math.round(seconds) + ' seconds' : 'an unreadable time'}).` };
  }
  const endurance = {
    until: new Date(now + seconds * 1000).toISOString(),
    max_passes: mode.max_passes && mode.max_passes > 0 ? Math.floor(mode.max_passes) : null,
    stop_after_failures: mode.stop_after_failures && mode.stop_after_failures > 0 ? Math.floor(mode.stop_after_failures) : DEFAULT_STOP_AFTER_FAILURES,
    pause_seconds: mode.pause_seconds && mode.pause_seconds > 0 ? Math.min(3600, mode.pause_seconds) : 0,
  };
  return { ok: true, workers, metadata: { fan_out, endurance } };
}
