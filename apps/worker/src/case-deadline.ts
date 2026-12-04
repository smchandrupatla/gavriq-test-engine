/**
 * A case's time limit that does not tick while the case waits for its turn on the shared request budget (KAN-2401).
 * `extend(ms)` pushes the deadline back; the total pushed back is capped so a stuck queue cannot hold a case open for ever.
 */
export interface CaseDeadline {
  signal: AbortSignal;
  /** Credit `ms` of queueing time: the deadline moves back by that much (up to the cap). */
  extend(ms: number): void;
  dispose(): void;
}

export function createCaseDeadline(limitMs: number, opts: { parent?: AbortSignal; maxCreditMs?: number } = {}): CaseDeadline {
  const controller = new AbortController();
  const maxCredit = opts.maxCreditMs ?? 10 * 60_000;
  let credited = 0;
  let due = Date.now() + limitMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error('case time limit reached')), Math.max(0, due - Date.now()));
  };
  const onParent = () => { dispose(); controller.abort(opts.parent?.reason); };
  function dispose() {
    if (timer) clearTimeout(timer);
    timer = undefined;
    opts.parent?.removeEventListener('abort', onParent);
  }
  if (opts.parent?.aborted) controller.abort(opts.parent.reason);
  else {
    opts.parent?.addEventListener('abort', onParent, { once: true });
    arm();
  }
  return {
    signal: controller.signal,
    extend(ms: number) {
      if (controller.signal.aborted || !(ms > 0)) return;
      const add = Math.min(ms, maxCredit - credited);
      if (add <= 0) return;
      credited += add;
      due += add;
      arm();
    },
    dispose,
  };
}
