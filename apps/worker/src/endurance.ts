/**
 * Endurance loop: one worker repeats an execution's cases, pass after pass, until a stop time — inside a single
 * execution, so nothing is re-queued and nothing is recycled. A failed pass is recorded and the loop carries on, up to
 * `stop_after_failures`. A pass that is running when the window ends is finished and counted.
 *
 * The loop knows nothing about HTTP or browsers: `runPass` runs the cases once, `saveProgress` persists the counters
 * (the worker writes them to the engine at least every minute), so a restart resumes from them.
 */
export interface PassResult { caseKey: string; status: 'passed' | 'failed' | 'skipped'; ms: number; message: string }

export interface EndurancePassState {
  passes: number;
  failures: number;
  /** Per-case pass durations in ms, thinned past MAX_SAMPLES so a 24 h run stays small. */
  durations: Record<string, number[]>;
  /** First message seen for each case that failed. */
  firstFailures: Record<string, string>;
  stopReason?: string;
}

export interface EnduranceConfig {
  /** Absolute stop time, epoch ms on the `deps.now` clock. */
  until: number;
  max_passes?: number | null;
  stop_after_failures: number;
  pause_seconds: number;
}

export interface EnduranceDeps {
  now(): number;
  sleep(ms: number): Promise<void>;
  runPass(): Promise<PassResult[]>;
  saveProgress(state: EndurancePassState): Promise<void>;
  cancelled(): boolean;
}

export const MAX_SAMPLES = 2000;
export const SAVE_EVERY_MS = 60_000;

export async function runEndurance(cfg: EnduranceConfig, resume: EndurancePassState | null, deps: EnduranceDeps): Promise<EndurancePassState> {
  const state: EndurancePassState = {
    passes: resume?.passes ?? 0,
    failures: resume?.failures ?? 0,
    durations: resume ? structuredClone(resume.durations) : {},
    firstFailures: resume ? { ...resume.firstFailures } : {},
  };
  let lastSave = deps.now();

  const stopReason = (): string | undefined => {
    if (deps.cancelled()) return 'cancelled';
    if (state.failures >= cfg.stop_after_failures) return `stopped after ${cfg.stop_after_failures} failures`;
    if (cfg.max_passes && state.passes >= cfg.max_passes) return 'pass limit reached';
    if (deps.now() >= cfg.until) return 'window ended';
    return undefined;
  };

  for (;;) {
    const before = stopReason();
    if (before) { state.stopReason = before; break; }

    const results = await deps.runPass();
    // Nothing ran (every case missing or suspended): stop, instead of counting empty passes until the window ends.
    if (results.length === 0 && !deps.cancelled()) { state.stopReason = 'no runnable cases'; break; }
    state.passes++;
    for (const r of results) {
      const list = (state.durations[r.caseKey] ||= []);
      list.push(r.ms);
      if (list.length > MAX_SAMPLES) state.durations[r.caseKey] = list.filter((_, i) => i % 2 === 0);
      if (r.status === 'failed') {
        state.failures++;
        state.firstFailures[r.caseKey] ??= r.message;
      }
    }
    if (deps.now() - lastSave >= SAVE_EVERY_MS) { await deps.saveProgress(state); lastSave = deps.now(); }

    const after = stopReason();
    if (after) { state.stopReason = after; break; }
    if (cfg.pause_seconds > 0) await deps.sleep(cfg.pause_seconds * 1000);
  }
  await deps.saveProgress(state);
  return state;
}
