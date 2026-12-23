/**
 * One catalogue reseed at a time.
 *
 * Every applied fix or quality proposal asks for a reseed (seed-realistic-catalog.ts: upsert of the whole catalogue). With
 * the fix loop applying about 30 fixes an hour, the reseeds overlapped each other and the workers' claims, and the database
 * answered with deadlocks and connection timeouts (2026-12-24). A request that arrives while a reseed runs now only marks
 * that another is needed: when the running one ends, one more runs and covers every request made in the meantime.
 */
export function createReseedQueue(run: () => Promise<void>, onError: (err: Error) => void = () => undefined) {
  let running = false;
  let again = false;
  let idle: Promise<void> = Promise.resolve();
  const loop = async () => {
    do {
      again = false;
      try { await run(); } catch (err) { onError(err as Error); }
    } while (again);
    running = false;
  };
  return {
    /** Ask for a reseed. Returns a promise that settles when no reseed is running or owed (for tests). */
    request(): Promise<void> {
      if (running) { again = true; return idle; }
      running = true;
      idle = loop();
      return idle;
    },
    get busy() { return running; },
  };
}
