/** Reads the agent's reply: a verdict word or the replacement object literal. */
export function extractLiteral(output: string): string | null | 'NO_CHANGE' | 'FALSE_POSITIVE' {
  const t = output.trim();
  if (t === 'PROD_DEFECT') return null;
  if (/^FALSE_POSITIVE\b/.test(t)) return 'FALSE_POSITIVE';
  if (t === 'NO_CHANGE') return 'NO_CHANGE';
  // Pull the outermost { ... } object literal from the response. Everything
  // outside the braces is noise (model preamble, trailing newlines).
  const first = t.indexOf('{');
  const last = t.lastIndexOf('}');
  if (first < 0 || last < 0 || last <= first) throw new Error(`Agent output did not contain a { ... } literal`);
  return t.slice(first, last + 1);
}
