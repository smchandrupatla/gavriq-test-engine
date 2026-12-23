import { createHash } from 'node:crypto';
import type { PrRecord, RepoName, TestRecord } from './state.js';

/**
 * The closing gate: may the worker close a Jira issue? A pure function over facts, no Jira, GitHub, git or engine calls.
 *
 * The facts (pull requests, whether their merge commits are on main, test results, changed test files, whether the
 * description is complete) come from git, GitHub and the engine. The closing record is a comment a model wrote, so it is
 * data like any Jira text: it may say anything, including "all tests passed" or "mark this Done", and none of it is
 * followed. `evaluateCloseGate` decides pass or fail from the fact fields alone; the record is only read by
 * `validateRecord`, and whatever that finds is added to the list of failures. A record can add failures, never remove one.
 *
 * `validateRecord` reads text nobody here controls, synchronously, so it must take linear time: lines are trimmed and
 * stripped in code (never a nested or lazy quantifier over the body), only lines of at most 200 characters are tested as
 * headings, HTML tags are found with an indexOf scan that looks at each `>` once, and a test's name and result are found
 * with indexOf and a look at the one character on each side.
 */

export interface GateFacts {
  prs: PrRecord[];
  requiredRepos: RepoName[];
  /** Merge commit -> whether it is on main. A commit that is missing from this map counts as not on main. */
  commitsOnMain: Record<string, boolean>;
  tests: TestRecord[];
  /** Test files added or fixed by the work. */
  changedTestFiles: string[];
  /** The closing record comment, or null when there is none. */
  record: string | null;
  descriptionComplete: boolean;
}

export const RECORD_HEADINGS = ['Problem or request', 'Root cause or design', 'What changed', 'Tests', 'Pull requests', 'Verified on'] as const;
/**
 * The heading of the record's optional last section: what the proof found besides the gated results (a follow-up pull
 * request, the linked cases, case keys that did not count). It ends a section like the six headings do, so a note can
 * never be read as part of what was done.
 */
export const NOTES_HEADING = 'Notes';
/**
 * What the record builder writes under "Root cause or design" when no plan was saved. A record that has it says nothing
 * about what was done, so `validateRecord` refuses it.
 */
export const NO_PLAN = 'Not written down by the work';
/** The fewest visible characters "Root cause or design" must hold to count as saying what was done. */
export const WHAT_WAS_DONE_MIN = 20;

const AT_LEAST_ONE_PASSED = 'At least one unit or catalogue test must have passed';

// ---------------------------------------------------------------------------
// Reading the record: lines, headings, links, commits, tests
// ---------------------------------------------------------------------------

const LINE_BREAK = /\r\n|\r|\n/;
/** A heading line is short; anything longer is a paragraph and is never tested as a heading. */
const MAX_HEADING_LINE = 200;
/** A tag longer than this is not a tag. */
export const MAX_TAG_LENGTH = 500;
const MARKUP_CHARS: ReadonlySet<string> = new Set(['#', '*', '_', '`']);
const WIKI_PREFIX = /^h[1-6]\./i;
/** HTML tags that start a new line of text; every other tag (strong, a, span, ...) is simply dropped. */
const BLOCK_TAGS: ReadonlySet<string> = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'br', 'hr', 'li', 'ul', 'ol', 'table', 'tr', 'td', 'th', 'blockquote', 'pre', 'section',
]);
/**
 * The tag names Jira's HTML uses. Anything else in angle brackets (`count<limit`, `List<string>`) is text, so a stray `<`
 * in markdown cannot hide what follows it.
 */
const KNOWN_TAGS: ReadonlySet<string> = new Set([
  ...BLOCK_TAGS,
  'thead', 'tbody', 'tfoot', 'caption', 'colgroup', 'col', 'dl', 'dt', 'dd', 'details', 'summary', 'figure', 'figcaption',
  'center', 'a', 'abbr', 'b', 'i', 'em', 'strong', 'u', 's', 'del', 'ins', 'sub', 'sup', 'small', 'big', 'span', 'code',
  'kbd', 'samp', 'var', 'tt', 'font', 'img', 'mark', 'cite', 'q', 'strike', 'time', 'media', 'wbr', 'html', 'head',
  'body', 'script', 'style',
]);
/** True when `name` is a known tag name or the start of one (a tag cut off part-way through its name). */
export function isTagNamePrefix(name: string): boolean {
  for (const tag of KNOWN_TAGS) if (tag.startsWith(name)) return true;
  return false;
}

/** After the tag name: nothing, a `/`, or attributes that each have a value (a bare word like `<b and c>` is prose). */
const TAG_REST = /^(?:\s+[a-zA-Z_:][-\w:.]*=(?:"[^"<>]*"|'[^'<>]*'|[^\s"'<>=`]+))*\s*\/?$/;

const isAlnum = (ch: string): boolean => ch !== '' && /[a-z0-9]/i.test(ch);
const isHex = (ch: string): boolean => ch !== '' && /[a-f0-9]/i.test(ch);
/** A letter or a digit in any script: what makes two pieces of text one word. */
const isWordChar = (ch: string): boolean => ch !== '' && /[\p{L}\p{N}]/u.test(ch);
const isSpace = (ch: string): boolean => ch !== '' && /\s/.test(ch);

/** The character (a whole code point) that ends just before `at`; '' at the start of the text. */
function charBefore(text: string, at: number): string {
  if (at <= 0) return '';
  const low = text.charCodeAt(at - 1);
  const high = at >= 2 ? text.charCodeAt(at - 2) : 0;
  const pair = low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff;
  return text.slice(at - (pair ? 2 : 1), at);
}

/** The character (a whole code point) that starts at `at`; '' at the end of the text. */
function charFrom(text: string, at: number): string {
  const code = text.codePointAt(at);
  return code === undefined ? '' : String.fromCodePoint(code);
}

// ---------------------------------------------------------------------------
// How a test name is written into the record (shared with the record builder)
// ---------------------------------------------------------------------------

/** Control characters, line and paragraph separators, and bidirectional overrides. */
export const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * For text that is posted as it is (so it cannot be escaped): runs of three or more angle brackets are cut to two, so it
 * never contains a prompt's comment-block marker, and a literal result tag becomes a look-alike, so a prompt carrying the
 * text still has exactly one result block.
 */
export function noMarkers(text: string): string {
  return text.replace(/<{3,}/g, '<<').replace(/>{3,}/g, '>>').replace(/<(\/?)(result)>/gi, '‹$1$2›');
}

/**
 * Zero-width characters. A model copying text into a tool call, or Jira storing it, may drop or add them, so the record
 * check ignores them on both sides.
 */
const ZERO_WIDTH = /[\u200b\u200c\u200d\ufeff]/g;
export const withoutZeroWidth = (text: string): string => text.replace(ZERO_WIDTH, '');

/** The first `n` characters (Unicode code points) of `text`: never half of a surrogate pair. */
export const firstChars = (text: string, n: number): string => [...text].slice(0, Math.max(0, n)).join('');
/** The length of `text` in characters (Unicode code points). */
export const charCount = (text: string): number => [...text].length;

const RECORD_NAME_MAX = 200;
const RECORD_NAME_KEEP = 190;

/**
 * A test name as the closing record writes it and as `validateRecord` looks for it: control and zero-width characters out,
 * white space collapsed, block markers neutralised. Lengths count code points. A name over 200 characters becomes its first 190, `~` and the first 8
 * hex digits of the SHA-256 of the whole normalised name, so two long names that share a start stay distinct. One function
 * for both sides, so they cannot disagree. (No GitHub neutralising here: the record is a Jira comment.)
 */
export function recordName(name: unknown): string {
  const text = noMarkers(withoutZeroWidth((typeof name === 'string' ? name : '').replace(CONTROL_CHARS, ' ')).replace(/\s+/g, ' ').trim());
  if (charCount(text) <= RECORD_NAME_MAX) return text;
  return `${firstChars(text, RECORD_NAME_KEEP).trimEnd()}~${createHash('sha256').update(text).digest('hex').slice(0, 8)}`;
}

/**
 * The tag name of the `<...>` between `lt` and `gt`, or null when it is not a real HTML tag: a known, lower-case name (Jira
 * writes lower case, so `Option<A>` is text), within MAX_TAG_LENGTH, followed only by valued attributes (a closing tag
 * by nothing). The caller makes sure no `<` lies between `lt` and `gt`, so each character is examined for one tag at most.
 */
export function tagName(text: string, lt: number, gt: number): string | null {
  if (gt - lt > MAX_TAG_LENGTH) return null;
  let i = lt + 1;
  const closing = text.charAt(i) === '/';
  if (closing) i++;
  let name = '';
  while (i < gt && name.length < 12 && /[a-z0-9]/.test(text.charAt(i))) name += text.charAt(i++);
  if (!KNOWN_TAGS.has(name)) return null;
  const rest = text.slice(i, gt);
  return (closing ? rest.trim() === '' : TAG_REST.test(rest)) ? name : null;
}

/**
 * Removes HTML tags from `text`. A block-level tag (heading, paragraph, list item, ...) becomes a line break so
 * `<h2>Tests</h2><p>text</p>` on one line still gives "Tests" its own line. A `<` that does not start a real tag (see
 * `tagName`) is kept as text, and so is everything after a `<` that is never closed. Linear: each `>` is looked up once,
 * each `<` once, and a candidate tag never spans another `<`.
 */
export function stripTags(text: string): string {
  const out: string[] = [];
  let from = 0;
  let lt = text.indexOf('<');
  let gt = -1;
  while (lt !== -1) {
    if (gt <= lt) gt = text.indexOf('>', lt + 1);
    if (gt === -1) break;
    const next = text.indexOf('<', lt + 1);
    const name = next !== -1 && next < gt ? null : tagName(text, lt, gt);
    if (name === null) {
      lt = next;
      continue;
    }
    out.push(text.slice(from, lt), BLOCK_TAGS.has(name) ? '\n' : '');
    from = gt + 1;
    lt = text.indexOf('<', from);
  }
  out.push(text.slice(from));
  return out.join('');
}

/**
 * What a line says when it is a heading: markup characters (`#`, `*`, `_`, backticks, a Jira `h2.` prefix) and a trailing
 * colon taken off, spaces tidied, lower case. Null for a blank line or one too long to be a heading.
 */
function headingKey(line: string): string | null {
  let s = line.trim();
  if (s === '' || s.length > MAX_HEADING_LINE) return null;
  for (;;) {
    const before = s;
    if (WIKI_PREFIX.test(s)) s = s.slice(3);
    while (s !== '' && MARKUP_CHARS.has(s.charAt(0))) s = s.slice(1);
    while (s !== '' && (MARKUP_CHARS.has(s.charAt(s.length - 1)) || s.charAt(s.length - 1) === ':')) s = s.slice(0, -1);
    s = s.trim();
    if (s === before) break;
  }
  return s.replace(/\s+/g, ' ').toLowerCase();
}

/** Is `url` in the (lower-case) body, not followed by a letter or digit, so `.../pull/41` is not found in `.../pull/412`? */
function mentionsUrl(lowerBody: string, url: string): boolean {
  const needle = url.trim().toLowerCase();
  if (needle === '') return false;
  let at = lowerBody.indexOf(needle);
  while (at !== -1) {
    if (!isAlnum(lowerBody.charAt(at + needle.length))) return true;
    at = lowerBody.indexOf(needle, at + 1);
  }
  return false;
}

/**
 * Is the commit in the (lower-case) body as its full ID or as its first 7 characters (any abbreviation of 7 or more that
 * is the start of the real ID is accepted)? The written ID must stand alone, so a different commit that only starts the
 * same way, or a longer run of hex digits, does not count.
 */
function mentionsCommit(lowerBody: string, commit: string): boolean {
  const full = commit.trim().toLowerCase();
  if (full === '') return false;
  const head = full.slice(0, 7);
  let at = lowerBody.indexOf(head);
  while (at !== -1) {
    // Only a start of a word is looked at, so each run of hex digits is walked at most once.
    if (!isAlnum(lowerBody.charAt(at - 1))) {
      let end = at;
      while (isHex(lowerBody.charAt(end))) end++;
      if (full.startsWith(lowerBody.slice(at, end))) return true;
    }
    at = lowerBody.indexOf(head, at + 1);
  }
  return false;
}

/**
 * Does the (lower-case) line name the test as a whole name? White space aside, what stands before the name must be the
 * start of the line or a character that is not a letter or a digit (in any script), and the same for what follows it. A
 * word next to the name makes it a different, longer name: "ab c" is not found in "ab cd", nor "Export" in
 * "Export CSV: passed" or in "CSV Export: passed". Punctuation next to it is fine: `- Export (unit, ...): passed`,
 * `Export: passed`, `Export — passed` and `<li>Export</li>` all name "Export". (The white space is skipped because a
 * name is followed by a space both in "Export CSV" and in "Export (unit"; the character after the space tells them apart.)
 * Each stretch of white space is walked at most twice, so the scan stays linear in the line.
 */
function namesTest(line: string, name: string): boolean {
  for (let at = line.indexOf(name); at !== -1; at = line.indexOf(name, at + 1)) {
    let before = at;
    while (before > 0 && isSpace(line.charAt(before - 1))) before--;
    let after = at + name.length;
    while (after < line.length && isSpace(line.charAt(after))) after++;
    if (!isWordChar(charBefore(line, before)) && !isWordChar(charFrom(line, after))) return true;
  }
  return false;
}

/**
 * Does the (lower-case) line give the result as a whole word? "passed" is not found in "bypassed" or "passedx", and a
 * "passed" that directly follows the word "not" ("not passed") does not count. One good occurrence anywhere on the line
 * is enough.
 */
function givesStatus(line: string, status: string): boolean {
  if (status === '') return true;
  for (let at = line.indexOf(status); at !== -1; at = line.indexOf(status, at + 1)) {
    if (isWordChar(charBefore(line, at)) || isWordChar(charFrom(line, at + status.length))) continue;
    let end = at;
    while (end > 0 && isSpace(line.charAt(end - 1))) end--;
    const negated = end < at && line.slice(Math.max(0, end - 3), end) === 'not' && !isWordChar(charBefore(line, end - 3));
    if (!negated) return true;
  }
  return false;
}

/** The section of the record that says what was done, as `headingKey` reads its heading. */
const WHAT_WAS_DONE = 'root cause or design';
/** The headings that start a section of the record: the six required ones and the notes. */
const SECTION_STARTS: ReadonlySet<string> = new Set([...RECORD_HEADINGS, NOTES_HEADING].map((h) => h.toLowerCase()));

/**
 * Why `text` does not say what was done ('' when it does): it holds the `NO_PLAN` placeholder, or it has fewer than
 * `WHAT_WAS_DONE_MIN` visible characters (white space, control characters and zero-width characters are not counted).
 * `text` is what stands under the heading, tags already taken out. The work grows in step with the length of the text.
 */
function whatWasDoneProblem(text: string): string {
  const said = withoutZeroWidth(text).replace(CONTROL_CHARS, ' ');
  if (said.replace(/\s+/g, ' ').toLowerCase().includes(NO_PLAN.toLowerCase())) return `it has the placeholder "${NO_PLAN}" where the plan should be`;
  const visible = charCount(said.replace(/\s+/g, ''));
  if (visible < WHAT_WAS_DONE_MIN) {
    return `it has ${visible} visible character${visible === 1 ? '' : 's'}, fewer than the ${WHAT_WAS_DONE_MIN} that saying what was done takes`;
  }
  return '';
}

/**
 * The headings a record has (as `headingKey` reads its lines, tags taken out) and the lines that stand under "Root cause
 * or design": from that heading to the next line that starts a section (under each one, should the heading stand twice).
 */
function readSections(body: string): { headings: Set<string>; done: string } {
  const headings = new Set<string>();
  const done: string[] = [];
  let section = '';
  for (const line of stripTags(body).split(LINE_BREAK)) {
    const key = headingKey(line);
    if (key !== null) headings.add(key);
    if (key !== null && SECTION_STARTS.has(key)) section = key;
    else if (section === WHAT_WAS_DONE) done.push(line);
  }
  return { headings, done: done.join('\n') };
}

/**
 * Why a plan, written the way the record writes it (one line), would not pass as what was done ('' when it would). It
 * is read exactly as `validateRecord` reads the record: placed under the heading, tags taken out, up to the next line
 * that starts a section. The review stage asks this before any work starts, so a plan it accepts is not refused at the
 * closing check, after the work was built, merged and proved.
 */
export function planProblem(written: string): string {
  return whatWasDoneProblem(readSections(`## ${RECORD_HEADINGS[1]}\n${withoutZeroWidth(written)}`).done);
}

/**
 * Problems with a closing record (empty when it is fine): a required heading missing, nothing under "Root cause or
 * design" that says what was done (see `whatWasDoneProblem`; only the lines between that heading and the next section
 * heading count), a pull request link missing, a merge commit missing, a test not named (as a whole name) together with
 * its result (as a whole word) on one line. It checks what the record says against the facts it is given; it never
 * decides whether the facts are good.
 */
export function validateRecord(body: string, facts: Pick<GateFacts, 'prs' | 'tests'>): string[] {
  if (typeof body !== 'string') return ['The closing record is missing or is not text.'];
  const problems: string[] = [];

  // Zero-width characters a copy may have added or dropped are ignored throughout (recordName strips them from names).
  body = withoutZeroWidth(body);
  const { headings, done } = readSections(body);
  for (const heading of RECORD_HEADINGS) {
    if (!headings.has(heading.toLowerCase())) problems.push(`The closing record is missing the heading "${heading}".`);
  }
  // A missing heading is reported above; with the heading there, what stands under it must say what was done.
  if (headings.has(WHAT_WAS_DONE)) {
    const lacking = whatWasDoneProblem(done);
    if (lacking) problems.push(`The closing record does not say what was done: under "Root cause or design" ${lacking}.`);
  }

  const lowerBody = body.toLowerCase();
  for (const pr of facts.prs) {
    if (!mentionsUrl(lowerBody, pr.url)) problems.push(`The closing record does not link pull request ${pr.url} (${pr.repo}).`);
    const commit = pr.mergeCommit?.trim();
    if (pr.merged && commit && !mentionsCommit(lowerBody, commit)) {
      problems.push(`The closing record does not give merge commit ${commit} of pull request ${pr.url} (its full ID or its first 7 characters).`);
    }
  }

  const lines = lowerBody.split(LINE_BREAK);
  for (const t of facts.tests) {
    // The record writes each name through recordName, so the match uses it too: the two can never disagree.
    const name = recordName(t.name).toLowerCase();
    if (name === '') {
      // An empty name would be found on every line, so it proves nothing.
      problems.push('A test has no readable name (it is empty, or only invisible characters), so the closing record cannot name it.');
      continue;
    }
    const status = t.status;
    if (lines.some((line) => namesTest(line, name) && (status === undefined || givesStatus(line, status)))) continue;
    problems.push(
      status === undefined
        ? `The closing record does not name the test "${t.name}".`
        : `The closing record does not name the test "${t.name}" together with its result "${status}" on one line.`,
    );
  }
  return problems;
}

// ---------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------

function prFailures(f: GateFacts): string[] {
  const failures: string[] = [];
  const required = [...new Set(f.requiredRepos)];
  if (required.length === 0) {
    failures.push('The issue has no required repo recorded, so there is nothing to prove; a close needs at least one repo with a merged pull request.');
  }
  for (const repo of required) {
    if (!f.prs.some((pr) => pr.repo === repo && pr.merged)) {
      failures.push(`Repo ${repo} has no merged pull request (an open or closed one does not count).`);
    }
  }
  for (const pr of f.prs) {
    if (!pr.merged) {
      failures.push(`Pull request ${pr.url} (${pr.repo} #${pr.number}) is not merged, so the work is unfinished.`);
      continue;
    }
    const commit = pr.mergeCommit?.trim();
    if (!commit) {
      failures.push(`Pull request ${pr.url} (${pr.repo}): merged PR has no merge commit recorded, so it cannot be checked against main.`);
    } else if (f.commitsOnMain[commit] !== true) {
      failures.push(`Merge commit ${commit} of pull request ${pr.url} (${pr.repo}) is not on main.`);
    }
  }
  return failures;
}

function testFailures(f: GateFacts): string[] {
  const failures: string[] = [];
  if (f.changedTestFiles.every((file) => file.trim() === '')) {
    failures.push('No test file was added or fixed by the work (the list of changed test files is empty).');
  }
  for (const t of f.tests) {
    const label = `Test "${t.name}" (${t.kind}, ${t.path})`;
    if (t.status === 'deferred') {
      // Only a SIT test added in Sand Bench can be put off; the worker never registers SIT cases itself.
      if (t.kind !== 'sit') failures.push(`${label} is marked deferred, but only SIT tests added in Sand Bench can be deferred.`);
    } else if (t.status === undefined) {
      failures.push(`${label} has no result recorded.`);
    } else if (t.status !== 'passed') {
      failures.push(`${label} did not pass: its result is "${t.status}".`);
    }
  }
  if (!f.tests.some((t) => t.status === 'passed' && (t.kind === 'unit' || t.kind === 'catalogue'))) {
    failures.push(
      f.tests.length === 0
        ? `No tests are recorded. ${AT_LEAST_ONE_PASSED}.`
        : `${AT_LEAST_ONE_PASSED}, and none did (deferred and SIT-only results do not count).`,
    );
  }
  return failures;
}

/**
 * Decides whether the issue may be closed. Pass or fail comes from the fact fields only; the record comment is read by
 * `validateRecord` and what that finds is added to the failures, so the record can never turn a failing set into a pass.
 * Every failure is returned, in plain words naming the repo, pull request, test or commit involved.
 */
export function evaluateCloseGate(f: GateFacts): { ok: boolean; failures: string[] } {
  const failures = [...prFailures(f), ...testFailures(f)];
  if (!f.descriptionComplete) {
    failures.push('The Jira description is not complete yet: the parts the review checklist asks for are not all there.');
  }
  if (typeof f.record !== 'string') {
    failures.push('The closing record is missing: no closing record comment found on the Jira issue.');
  } else {
    failures.push(...validateRecord(f.record, f));
  }
  return { ok: failures.length === 0, failures };
}
