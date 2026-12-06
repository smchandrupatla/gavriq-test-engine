// KAN-2483: strict narrowing for SIT cases without the non-null assertion operator.
// `x[0]!.id` becomes `must(x[0], "first row").id`: the case still fails when the value is missing,
// but with an Error that names what was missing instead of a TypeError on a later property read.

/**
 * Returns `value` narrowed to non-null and non-undefined, or throws an Error naming `what`.
 * Same failure mode as the `!` it replaces (a throw at the point of use), with a readable message.
 */
export function must<T>(value: T | null | undefined, what = "value"): T {
  if (value === null || value === undefined) {
    throw new Error(`SIT expected ${what} to be present, got ${value === null ? "null" : "undefined"}`);
  }
  return value;
}
