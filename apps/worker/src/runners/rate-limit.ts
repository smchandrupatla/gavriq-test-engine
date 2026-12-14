/**
 * Shared request budget for the worker's HTTP steps (KAN-2399).
 *
 * Render's edge answers a burst from one address with a 429 "Just a moment..." challenge, and the limit is on requests
 * per second, not on how many jobs run. So every job in the process takes a turn from one limiter: parallel jobs overlap
 * their waiting but never exceed the budget. All onrender.com hosts share one bucket (they leave through the same edge);
 * any other host has a bucket of its own.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/** Set while a case runs: told how long the case waited for its turn, so the worker can keep that out of the case's time limit (KAN-2401). */
export const waitCredit = new AsyncLocalStorage<(ms: number) => void>();

export type Interval = number | (() => number);

export interface RateLimiter {
  /** Resolves when the caller may send its request to `url`. Callers on one bucket are released at least the interval apart. */
  take(url: string): Promise<void>;
}

export function limiterKey(url: string): string {
  let host: string;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return 'unknown'; }
  return host === 'onrender.com' || host.endsWith('.onrender.com') ? 'edge:onrender.com' : host;
}

/** True for a host behind Render's shared edge, the only kind of target that answers a burst with a challenge page. */
export function isEdgeHost(url: string): boolean {
  return limiterKey(url).startsWith('edge:');
}

export function createRateLimiter(opts: {
  minIntervalMs: Interval;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}): RateLimiter {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const interval = () => Math.max(0, typeof opts.minIntervalMs === 'function' ? opts.minIntervalMs() : opts.minIntervalMs);
  // The next moment each bucket may release a caller. Slots are handed out synchronously, so concurrent callers queue in order.
  const nextFree = new Map<string, number>();
  return {
    async take(url: string): Promise<void> {
      const gap = interval();
      if (gap <= 0) return;
      const key = limiterKey(url);
      const at = Math.max(now(), nextFree.get(key) ?? 0);
      nextFree.set(key, at + gap);
      const wait = at - now();
      if (wait > 0) {
        // Credit first: the wait must not be able to run the case's clock out while it is still queueing.
        waitCredit.getStore()?.(wait);
        await sleep(wait);
      }
    },
  };
}
