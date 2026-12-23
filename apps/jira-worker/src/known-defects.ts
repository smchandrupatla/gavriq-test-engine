/**
 * Reads and edits the known-defect lists in `scripts/link-known-defects.mjs`: which cases wait on which Jira issue, and the
 * removal of an issue's lists once the issue is closed.
 *
 * This is plain text work. The script is never imported: it runs a network loop the moment it loads. The file looks like
 *
 *   // why these cases are red
 *   'KAN-1833': [
 *     'CASE-KEY-ONE',
 *     'CASE-KEY-TWO',
 *   ],
 *   'KAN-1833b': ['CASE-KEY-THREE'], // a second list for the same issue
 *
 * so a list starts on a line whose first text is `'KAN-<digits>[a-z]': [` and ends at the matching `]`. The end is found by a
 * small character scanner that honours quoted strings and `//` comments (a `]` in either does not close the list); there is no
 * pattern over the whole file. The text is cut into lines that keep their own line endings, so a removal leaves everything else
 * byte for byte, CRLF included.
 *
 * A list must start its line (`'KAN-n': [` first on the line, after blanks). A list that shares its line with an earlier entry
 * (`'KAN-1': ['A'], 'KAN-2': ['B'],`) is not seen by casesWaitingOn or removeIssue, so its cases simply stay linked: the safe
 * direction. The file keeps one entry per line, and a removal works on whole lines.
 */

const ISSUE_KEY = /^[A-Z][A-Z0-9]*-\d+$/;
/** The first text of a list's first line. The optional lowercase letter marks a further list of the same issue. */
const LIST_START = /^(['"])([A-Z][A-Z0-9]*-\d+)[a-z]?\1\s*:\s*\[/;

interface Block {
  /** Line indexes of the line holding the list's name and the line holding its closing `]`. */
  first: number;
  last: number;
  keys: string[];
  /** Everything on the closing line after the `]`. */
  after: string;
}

/** The lines of the text, each with its own line ending (the last may have none). */
function splitLines(text: string): string[] {
  const lines: string[] = [];
  let from = 0;
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', from)) {
    lines.push(text.slice(from, at + 1));
    from = at + 1;
  }
  if (from < text.length) lines.push(text.slice(from));
  return lines;
}

/** From the `[` at `open`: the quoted keys at its top level and the offset of its matching `]`; null if it never closes. */
function scanList(text: string, open: number): { keys: string[]; close: number } | null {
  const keys: string[] = [];
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i]!;
    if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === "'" || c === '"') {
      let value = '';
      for (i++; i < text.length && text[i] !== c && text[i] !== '\n'; i++) {
        if (text[i] === '\\' && i + 1 < text.length && text[i + 1] !== '\n') i++;
        value += text[i];
      }
      if (depth === 1) keys.push(value);
    } else if (c === '[') {
      depth++;
    } else if (c === ']' && --depth === 0) {
      return { keys, close: i };
    }
  }
  return null;
}

/** Every list of exactly this issue (its `b`, `c` ... lists too), in file order. */
function findBlocks(text: string, issueKey: string): Block[] {
  if (!ISSUE_KEY.test(issueKey)) return [];
  const lines = splitLines(text);
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length;
  }
  const blocks: Block[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const indent = line.length - line.trimStart().length;
    const head = LIST_START.exec(line.slice(indent));
    if (!head || head[2] !== issueKey) continue;
    const scanned = scanList(text, starts[i]! + indent + head[0].length - 1);
    if (!scanned) throw new Error(`known-defects: the list for ${issueKey} on line ${i + 1} is never closed`);
    let last = i;
    while (last + 1 < lines.length && starts[last + 1]! <= scanned.close) last++;
    blocks.push({ first: i, last, keys: scanned.keys, after: text.slice(scanned.close + 1, starts[last]! + lines[last]!.length) });
    i = last;
  }
  return blocks;
}

/** True when nothing but commas, blanks and one `//` comment follows: the line can be cut out whole. */
function onlyTrailer(rest: string): boolean {
  let i = 0;
  while (i < rest.length && (rest[i] === ' ' || rest[i] === '\t' || rest[i] === ',' || rest[i] === '\r' || rest[i] === '\n')) i++;
  return i === rest.length || (rest[i] === '/' && rest[i + 1] === '/');
}

/** The case keys listed against this issue, in file order, from every list that names it (`KAN-1833` includes `KAN-1833b`). */
export function casesWaitingOn(fileText: string, issueKey: string): string[] {
  return findBlocks(fileText, issueKey).flatMap((b) => b.keys);
}

/**
 * The file text without this issue's lists: each from its first line through the line holding its closing `]` (a trailing `,`
 * and `// comment` go with it), and the `//` comment lines directly above it. Everything else is unchanged. An issue that is
 * not listed leaves the text as it was. A list that shares its last line with other code, or that is never closed, throws:
 * it cannot be cut out whole lines at a time, and guessing would damage the file.
 */
export function removeIssue(fileText: string, issueKey: string): string {
  const blocks = findBlocks(fileText, issueKey);
  if (!blocks.length) return fileText;
  const lines = splitLines(fileText);
  const drop = new Set<number>();
  for (const b of blocks) {
    if (!onlyTrailer(b.after)) throw new Error(`known-defects: the list for ${issueKey} on line ${b.first + 1} shares its last line with other code; edit it by hand`);
    for (let l = b.first; l <= b.last; l++) drop.add(l);
    for (let l = b.first - 1; l >= 0 && lines[l]!.trimStart().startsWith('//'); l--) drop.add(l);
  }
  return lines.filter((_, l) => !drop.has(l)).join('');
}
