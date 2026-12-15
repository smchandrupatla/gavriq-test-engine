/**
 * Narrow a value the surrounding logic guarantees to be present (an indexed access inside a
 * bounded loop, a `Map.get` after `has`, a regex group after a successful match). It replaces
 * a non-null assertion so a broken invariant fails with a named error instead of a later
 * `undefined` access. `what` names the value in the message.
 */
export function defined<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`Expected ${what}`);
  return value;
}
