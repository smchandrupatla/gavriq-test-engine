/**
 * The worker's retry for calls to the engine. Kept apart from worker.ts, which starts its polling loop as soon as it is
 * imported, so the rule can be tested.
 */

/** How long one try may take: a hung engine must not hold a try for minutes. */
export const TRY_TIMEOUT_MS = 20_000;

/**
 * Calls `call` until it answers, waiting longer after each failure (1, 2, 4, 8 ... seconds, at most 30, each spread at
 * random by half either way so a fleet of workers does not ask again at the same moment), for at most `budgetMs` of
 * waiting in all: about the time an engine restart takes. An answer that says no (a 4xx other than 408 or 429, such as
 * a 409 "not your execution any more") will say no again, so it is thrown at once.
 */
export async function withRetry<T>(
  call: () => Promise<T>,
  budgetMs: number,
  sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms)),
  random: () => number = Math.random,
): Promise<T> {
  let waited = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status !== undefined && status < 500 && status !== 408 && status !== 429) throw err;
      const pause = Math.min(Math.min(30_000, 1000 * 2 ** attempt) * (0.5 + random()), budgetMs - waited);
      if (pause <= 0) throw err;
      waited += pause;
      await sleep(pause);
    }
  }
}
