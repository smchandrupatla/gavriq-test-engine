/**
 * A short-lived shared answer for an expensive read that many callers ask at once (every open console tab polls the same list):
 * while it is fresh the cached answer is returned, and callers that arrive while it is being computed wait for that one computation.
 */
export type SharedCache = Map<string, { at: number; value?: unknown; pending?: Promise<unknown> }>;

/** The cached answer while it is fresh; else one computation shared by every caller that asks while it runs. A failure is not cached. */
export async function sharedRead<T>(cache: SharedCache, key: string, ttlMs: number, compute: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit?.pending) return hit.pending as Promise<T>;
  if (hit && 'value' in hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  const pending = compute();
  cache.set(key, { at: hit?.at ?? 0, value: hit?.value, pending });
  try {
    const value = await pending;
    cache.set(key, { at: Date.now(), value });
    if (cache.size > 200) for (const k of [...cache.keys()].slice(0, cache.size - 200)) cache.delete(k);
    return value;
  } catch (e) {
    if (hit && 'value' in hit) cache.set(key, hit); else cache.delete(key);
    throw e;
  }
}
