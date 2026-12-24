/**
 * Tells a fixer answer that changes a case from one that only rewrites its notes.
 *
 * A fixer that cannot reach the real cause (for example a line in a shared file it may not edit) sometimes answers
 * with the case unchanged apart from a longer comment. Applying that answer changes nothing the case does, yet it was
 * counted as a fix applied and the case was run and sent back for another fix, round after round (one case took 46
 * such rounds on 2026-12-24). This compares the two texts with comments and spacing removed.
 */

/** The text with every comment removed and every run of whitespace cut to one space; strings are kept as they are. */
export function withoutNotes(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i++;
      out += ' ';
      continue;
    }
    if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
      out += ' ';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out.replace(/\s+/g, ' ').replace(/\s*([{}()[\],:;])\s*/g, '$1').trim();
}

/** True when the answer differs from the case only in comments or spacing. */
export function changesOnlyNotes(before: string, after: string): boolean {
  return withoutNotes(before) === withoutNotes(after);
}

/** After this many answers in one fix loop that change nothing, the loop stops asking about that case. */
export const EMPTY_ANSWERS_BEFORE_SET_ASIDE = 2;
