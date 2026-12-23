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
 * headings, and HTML tags are found with an indexOf scan that looks at each `>` once.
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

const AT_LEAST_ONE_PASSED = 'At least one unit or catalogue test must have passed';

// ---------------------------------------------------------------------------
// Reading the record: lines, headings, links, commits, tests
// ---------------------------------------------------------------------------

const LINE_BREAK = /\r\n|\r|\n/;
/** A heading line is short; anything longer is a paragraph and is never tested as a heading. */
const MAX_HEADING_LINE = 200;
const MAX_TAG_LENGTH = 500;
const MARKUP_CHARS: ReadonlySet<string> = new Set(['#', '*', '_', '`']);
const WIKI_PREFIX = /^h[1-6]\./i;
/** HTML tags that start a new line of text; every other tag (strong, a, span, ...) is simply dropped. */
const BLOCK_TAGS: ReadonlySet<string> = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'br', 'hr', 'li', 'ul', 'ol', 'table', 'tr', 'td', 'th', 'blockquote', 'pre', 'section',
]);

const isAlnum = (ch: string): boolean => ch !== '' && /[a-z0-9]/i.test(ch);
const isHex = (ch: string): boolean => ch !== '' && /[a-f0-9]/i.test(ch);
const isSpace = (ch: string): boolean => ch !== '' && /\s/.test(ch);

/** The lower-case tag name of the `<...>` between `lt` and `gt`, or null when it does not look like an HTML tag. */
function tagName(text: string, lt: number, gt: number): string | null {
  if (gt - lt > MAX_TAG_LENGTH) return null;
  let i = lt + 1;
  if (text.charAt(i) === '/') i++;
  let name = '';
  while (i < gt && name.length < 12 && isAlnum(text.charAt(i))) name += text.charAt(i++).toLowerCase();
  if (name === '' || !/^[a-z]/.test(name)) return null;
  const next = text.charAt(i);
  return i === gt || isSpace(next) || next === '/' ? name : null;
}

/**
 * Removes HTML tags from `text`. A block-level tag (heading, paragraph, list item, ...) becomes a line break so
 * `<h2>Tests</h2><p>text</p>` on one line still gives "Tests" its own line. A `<` that does not start a tag is kept.
 * Each `>` is looked up once, so a body full of `<` characters cannot make this slow.
 */
function stripTags(text: string): string {
  const out: string[] = [];
  let from = 0;
  let lt = text.indexOf('<');
  let gt = -1;
  while (lt !== -1) {
    if (gt <= lt) gt = text.indexOf('>', lt + 1);
    if (gt === -1) break;
    const name = tagName(text, lt, gt);
    if (name === null) {
      lt = text.indexOf('<', lt + 1);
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
 * Problems with a closing record (empty when it is fine): a required heading missing, a pull request link missing, a
 * merge commit missing, a test not named together with its result. It checks what the record says against the facts it is
 * given; it never decides whether the facts are good.
 */
export function validateRecord(body: string, facts: Pick<GateFacts, 'prs' | 'tests'>): string[] {
  if (typeof body !== 'string') return ['The closing record is missing or is not text.'];
  const problems: string[] = [];

  const headings = new Set<string>();
  for (const line of stripTags(body).split(LINE_BREAK)) {
    const key = headingKey(line);
    if (key !== null) headings.add(key);
  }
  for (const heading of RECORD_HEADINGS) {
    if (!headings.has(heading.toLowerCase())) problems.push(`The closing record is missing the heading "${heading}".`);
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
    const name = t.name.trim().toLowerCase();
    const status = t.status;
    if (lines.some((line) => line.includes(name) && (status === undefined || line.includes(status)))) continue;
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
