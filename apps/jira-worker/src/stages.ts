import { StageResultError, isEmptyFailure, parseStageResult, type Runner, type StageName } from './claude-run.js';
import { assess } from './completeness.js';
import { MAX_TAG_LENGTH, RECORD_HEADINGS, charCount, isTagNamePrefix, planProblem, recordName, stripTags, validateRecord } from './close-gate.js';
import { PICK_PAGE_SIZE, TIER_WORDS, buildPickJql, type Candidate, type PickTier } from './pick.js';
import {
  COMMENT_MAX,
  COMMENT_PREFIX,
  DESCRIPTION_START,
  KEY,
  WORKER_LABELS,
  buildRecordText,
  claimPrompt,
  closePrompt,
  diffReviewPrompt,
  implementCataloguePrompt,
  implementProductionPrompt,
  issueKey,
  multiLine,
  noMarkers,
  notePrompt,
  oneLine,
  pickPrompt,
  readBackPrompt,
  recordPlan,
  recordPrompt,
  reviewPrompt,
  type RecordFacts,
  type ReviewResult,
} from './prompts.js';
import type { RepoName, TestRecord } from './state.js';

export { DATA_NOTICE, RecordTooLargeError, buildPrText, buildRecordText, type RecordFacts, type ReviewResult } from './prompts.js';

/**
 * The Jira worker's stages: each one is one headless Claude run (two for the review), and the code here checks what the
 * run claims before anything else relies on it.
 *
 * A stage result is a model's word, so: shapes are validated and a bad one throws `StageResultError` (never retried here);
 * label changes are checked against the labels the issue had before (`checkLabels`); the review's description edit is
 * checked against a separate read-back (`appendOnly`), and whether the description is complete is computed by `assess`, not
 * taken from the model; test statuses a code run reports are dropped (the cycle runs the tests itself); the closing record
 * and the pull request text are built by the code from facts. Nothing here reads the clock except through `o.today`.
 */

export const STAGE_TIMEOUT_MS: Readonly<Record<StageName, number>> = {
  pick: 5 * 60_000,
  review: 20 * 60_000,
  claim: 5 * 60_000,
  implement: 45 * 60_000,
  'diff-review': 15 * 60_000,
  record: 5 * 60_000,
  close: 5 * 60_000,
  'read-back': 5 * 60_000,
  note: 5 * 60_000,
};

/** The run was refused (the hourly run ceiling): nothing happened, so the cycle can answer 'idle' and try later. */
export class StageNotRunError extends Error {
  constructor(readonly stage: StageName) {
    super(`The ${stage} stage was not run: the hourly limit on Claude runs is reached.`);
    this.name = 'StageNotRunError';
  }
}

/**
 * The run started and ended with an error without saying anything: Claude itself did not work (a stale path, a logged-out
 * connector, a usage limit, the spend cap). Not the issue's failed attempt: the cycle waits and tries the step again, and
 * three of these in a row stop the worker (the circuit breaker).
 */
export class StageOutageError extends Error {
  constructor(readonly stage: StageName, readonly exitCode: number, readonly stderr?: string) {
    super(`The ${stage} run failed with exit code ${exitCode} and said nothing${stderr ? `: ${stderr}` : ''}`);
    this.name = 'StageOutageError';
  }
}

/**
 * Jira refused the pick's search and the run said so (a key in the list of known keys that no longer exists, a type name
 * the project does not have), or the connector's answer was too large to show the run (it was saved to a file the run
 * cannot read; see `PICK_PAGE_SIZE`). Kept apart from an empty page, which would silently send the pick on to the next tier.
 */
export class PickSearchError extends Error {
  constructor(readonly tier: PickTier, said: string) {
    super(`Jira refused the search for ${TIER_WORDS[tier]}: ${oneLine(said, 300)}`);
    this.name = 'PickSearchError';
  }
}

/** The review run changed what the author wrote in the Jira description, instead of only adding below it. */
export class DescriptionChangedError extends Error {
  constructor(message: string, readonly before: string, readonly after: string) {
    super(message);
    this.name = 'DescriptionChangedError';
  }
}

/** What review returns: the review's findings, plus the issue's labels as verified after it (the next stage's before). */
export type ReviewOutcome = ReviewResult & { labels: string[] };

export interface StageOptions {
  cloudId: string;
  budgets: Record<StageName, number>;
  timeouts?: Partial<Record<StageName, number>>;
  /** Today's date, YYYY-MM-DD, for the review heading. */
  today?: () => string;
  /**
   * The empty folder every Jira stage (pick, review, claim, note, record, read-back, close) is started in, so a run that
   * reads Jira text finds no file beside it. Required: without it a run would start in the worker's own folder, the
   * engine checkout, with its `.env` and logs.
   */
  scratchDir: string;
  /**
   * Code folders the review may read (its tools cannot edit files): the clean Sand Bench worktree and the engine
   * reference worktree, both at origin/main. Never a live checkout.
   */
  dirs?: { sandBench?: string; engine?: string };
}

/** The stages that talk to Jira: they start in the scratch folder, never in a checkout or a worktree. */
const JIRA_STAGES: ReadonlySet<StageName> = new Set<StageName>(['pick', 'review', 'claim', 'note', 'record', 'read-back', 'close']);

// ---------------------------------------------------------------- pure checks

const ENTITY = /&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|[a-z][a-z0-9]{1,31});/gi;
/** Everything that is not a letter, a mark or a digit in any script. */
const NOT_TEXT = /[^\p{L}\p{M}\p{N}]/gu;

/**
 * The words of a text with the markup taken out, as one stream: real HTML tags removed (close-gate's `stripTags`, so a
 * `<` that does not start a real tag stays text and cannot hide what follows it), numeric entities decoded and named ones
 * dropped, NFKC-normalised, lower case, and only letters, marks and digits kept, in any script (so Chinese text, accents
 * and digits count; spaces, punctuation and emoji do not). Linear in the length of the text.
 */
function textStream(text: string): string {
  return visibleText(text).normalize('NFKC').toLowerCase().replace(NOT_TEXT, '');
}

/** The text with real tags removed and entities decoded (named ones become a space): what a reader sees, unfiltered. */
function visibleText(text: string): string {
  return stripTags(text).replace(ENTITY, (_m, dec: string | undefined, hex: string | undefined) => {
    const code = dec !== undefined ? Number.parseInt(dec, 10) : hex !== undefined ? Number.parseInt(hex, 16) : NaN;
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
  });
}

const WORKER_HEADING = textStream('Added by Jira worker');

/** How many images or media the text holds, in either form (HTML tags or markdown images). */
function mediaCount(text: string): number {
  const lower = text.toLowerCase();
  let n = 0;
  for (const needle of ['<img', '<media', '<ac:image', '![']) {
    for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + needle.length)) n++;
  }
  return n;
}

/**
 * The end of a start cut part-way through a real tag: `<` or `</`, then a lower-case name of up to 12 characters, then
 * attributes that each have a value, then at most one unfinished attribute (`href`, `href=`, `href="https://x`), then maybe
 * the `/` of a self-closing tag (`<br/`, `<img src="a.png" /`). Prose such
 * as `<b the list is empty` does not fit: a bare word followed by more text is not the start of an attribute.
 */
const CUT_TAG =
  /^<\/?(?:[a-z][a-z0-9]{0,11}(?:\s+[a-zA-Z_:][-\w:.]*=(?:"[^"<>]*"|'[^'<>]*'|[^\s"'<>=`]+))*(?:\s+(?:[a-zA-Z_:][-\w:.]*(?:=(?:"[^"<>]*|'[^'<>]*|[^\s"'<>=`]*))?)?)?(?:\s*\/)?)?$/;

/**
 * A start cut at the cap may end inside a real tag (`…<stro`, `…<a href="x`) or an entity; only that broken end is
 * dropped before comparing. The tail goes only when it can be the start of a real tag: the shape above, a known tag name
 * or the start of one, within MAX_TAG_LENGTH. Any other `<` (`count<limit`, `a<b`, `Option<A>`) stays text.
 */
function withoutCutEnd(start: string): string {
  let s = start;
  const lt = s.lastIndexOf('<');
  if (lt !== -1 && s.length - lt <= MAX_TAG_LENGTH && s.indexOf('>', lt) === -1) {
    const tail = s.slice(lt);
    const name = /^<\/?([a-z0-9]*)/.exec(tail)?.[1] ?? '';
    if (CUT_TAG.test(tail) && isTagNamePrefix(name)) s = s.slice(0, lt);
  }
  return s.replace(/&[#a-z0-9]{0,32}$/i, '');
}

/**
 * True when `after` keeps `before` (the review run's `descriptionStart`) as its start and only adds below it.
 *
 * Compared on the text streams (see `textStream`): tags, entities, spacing, punctuation and case do not matter, so the
 * same paragraphs in HTML and in markdown match. Not every construct matches across the two forms (an ordered list's
 * numbers, a link's address, a leading image): those fail safe, as a change. No image or media of `before` may be missing.
 *
 * A `before` of the full `DESCRIPTION_START` length is a cut start: `after` need only begin with it. A shorter `before` is
 * the whole description as it was (an empty one means there was none), so everything in `after` past it must be the
 * worker's own "Added by Jira worker" section: an in-place rewrite or extension of a short description fails.
 */
export function appendOnly(before: string, after: string): boolean {
  if (typeof before !== 'string' || typeof after !== 'string') return false;
  if (mediaCount(after) < mediaCount(before)) return false;
  // Characters as the prompt counts them: Unicode code points, not UTF-16 units.
  const whole = [...before].length < DESCRIPTION_START;
  const b = textStream(whole ? before : withoutCutEnd(before));
  // An original whose visible text has no words (only emoji or punctuation) has an empty stream, so it is compared as raw
  // text. One that is only markup or images (`<p></p>`, a screenshot) has no visible text and relies on the media count.
  if (b === '' && visibleText(before).trim() !== '' && !after.startsWith(before.trimEnd())) return false;
  const a = textStream(after);
  if (!a.startsWith(b)) return false;
  if (!whole) return true;
  const rest = a.slice(b.length);
  return rest === '' || rest.startsWith(WORKER_HEADING);
}

/**
 * Checks a label change: every label asked for is on the issue, every label asked to be removed is gone, and every label the
 * issue had before that was not asked to be removed is still there (editJiraIssue replaces the whole list, so a run that
 * sent only the new label wipes the others), and no worker label appeared that nobody asked for. Returns the verified
 * list (trimmed), which the caller passes on as the next stage's before; throws `StageResultError` ("label list lost: ...")
 * otherwise.
 */
export function checkLabels(before: readonly string[], add: readonly string[], remove: readonly string[], after: unknown): string[] {
  if (!Array.isArray(after) || after.some((l) => typeof l !== 'string')) {
    throw new StageResultError('label list lost: what the run returned as the issue\'s labels is not a list of words, so the change cannot be checked.');
  }
  const have = new Set((after as string[]).map((l) => l.trim()));
  const removing = new Set(remove);
  const problems: string[] = [];
  const missing = add.filter((l) => !have.has(l));
  if (missing.length) problems.push(`the label${missing.length > 1 ? 's' : ''} ${missing.join(', ')} should have been added but ${missing.length > 1 ? 'are' : 'is'} not on the issue`);
  const kept = remove.filter((l) => have.has(l));
  if (kept.length) problems.push(`the label${kept.length > 1 ? 's' : ''} ${kept.join(', ')} should have been removed but ${kept.length > 1 ? 'are' : 'is'} still on the issue`);
  const lost = (Array.isArray(before) ? before : []).filter((l): l is string => typeof l === 'string' && !removing.has(l) && !have.has(l.trim()));
  if (lost.length) problems.push(`the label${lost.length > 1 ? 's' : ''} ${lost.join(', ')} ${lost.length > 1 ? 'were' : 'was'} on the issue before and ${lost.length > 1 ? 'are' : 'is'} gone (the full list must be sent back when labels change)`);
  // A worker label nobody asked for is never accepted: worker-go above all is the owner's go-ahead, not the worker's.
  // Worker labels are compared without case or padding, so a `Worker-Go` the run made up counts as worker-go.
  const fold = (l: string): string => l.trim().toLowerCase();
  const had = new Set((Array.isArray(before) ? before : []).filter((l): l is string => typeof l === 'string').map(fold));
  const asked = new Set(add.map(fold));
  const haveFolded = new Set((after as string[]).map(fold));
  const extra = WORKER_LABELS.filter((l) => haveFolded.has(l) && !had.has(l) && !asked.has(l));
  if (extra.length) problems.push(`the worker label${extra.length > 1 ? 's' : ''} ${extra.join(', ')} ${extra.length > 1 ? 'were' : 'was'} added although this step did not ask for ${extra.length > 1 ? 'them' : 'it'} (if the issue already had ${extra.length > 1 ? 'them' : 'it'}, the stage was given an old label list: pass on the labels the previous stage returned)`);
  if (problems.length) throw new StageResultError(`label list lost: ${problems.join('; ')}.`);
  return (after as string[]).map((l) => l.trim());
}

// ---------------------------------------------------------------- result validation

type Obj = Record<string, unknown>;

function asObject(v: unknown, stage: string): Obj {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new StageResultError(`the ${stage} result is not a JSON object`);
  return v as Obj;
}

function bad(stage: string, field: string, why: string): StageResultError {
  return new StageResultError(`the ${stage} result has a bad "${field}": ${why}`);
}

function stringList(r: Obj, stage: string, field: string): string[] {
  const v = r[field];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw bad(stage, field, 'it must be a list of strings');
  return v as string[];
}

function optionalText(r: Obj, stage: string, field: string): string | undefined {
  const v = r[field];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw bad(stage, field, 'it must be a string');
  const t = v.trim();
  return t === '' ? undefined : t;
}

const unique = <T>(xs: T[]): T[] => [...new Set(xs)];

const KINDS: ReadonlySet<string> = new Set(['change', 'test-only', 'test-fix', 'no-action']);
const REPOS: ReadonlySet<string> = new Set(['sand-bench', 'engine']);

function validateReview(r: Obj): ReviewResult & { descriptionStart: string; labels: string[] } {
  const S = 'review';
  const kind = r.kind;
  if (typeof kind !== 'string' || !KINDS.has(kind)) throw bad(S, 'kind', 'it must be one of change, test-only, test-fix, no-action');
  const reposRaw = stringList(r, S, 'repos');
  if (reposRaw.some((x) => !REPOS.has(x))) throw bad(S, 'repos', 'only "sand-bench" and "engine" are repositories');
  const repos = unique(reposRaw) as RepoName[];
  if (kind === 'no-action' && repos.length) throw bad(S, 'repos', 'a no-action issue needs no repository');
  if (kind !== 'no-action' && !repos.length) throw bad(S, 'repos', 'at least one repository is needed for this kind of work');
  const scope = r.scope;
  if (scope !== 'small' && scope !== 'large') throw bad(S, 'scope', 'it must be small or large');
  const plan = optionalText(r, S, 'plan');
  if (scope === 'large' && !plan) throw bad(S, 'plan', 'a large issue needs a written plan');
  const question = optionalText(r, S, 'question');
  // The plan is what the closing record gives as what was done, and the closing check refuses a record without it. So a
  // review that will lead to work must have written one, or the work would be built, merged and proved and then never
  // closed. It is asked of the plan as the record will write it, read as the closing check will read it. No code work,
  // and a question only the owner can settle, start nothing and need none.
  if (kind !== 'no-action' && question === undefined) {
    const lacking = planProblem(recordPlan(plan));
    if (lacking) throw bad(S, 'plan', `it must say what will be done: written into the closing record ${lacking}`);
  }
  const addedRaw = r.added;
  if (addedRaw === null || typeof addedRaw !== 'object' || Array.isArray(addedRaw)) throw bad(S, 'added', 'it must be an object of label to text');
  const added: Record<string, string> = {};
  for (const [k, v] of Object.entries(addedRaw as Obj)) {
    const label = oneLine(k, 100);
    if (label === '__proto__' || label === 'constructor' || label === 'prototype') continue;
    if (typeof v === 'string' && v.trim() !== '' && label !== '') added[label] = v.trim();
  }
  const linkedCases = unique(stringList(r, S, 'linkedCases').map((k) => oneLine(k, 200)).filter(Boolean));
  if (typeof r.descriptionStart !== 'string') throw bad(S, 'descriptionStart', 'it must be the start of the description as it was, as a string');
  const labels = stringList(r, S, 'labels');
  return {
    kind: kind as ReviewResult['kind'],
    repos,
    complete: false,
    added,
    ...(question !== undefined ? { question } : {}),
    scope,
    ...(plan !== undefined ? { plan } : {}),
    linkedCases,
    descriptionStart: r.descriptionStart,
    labels,
  };
}

interface ReadBack {
  description: string;
  comments: string[];
  labels: unknown;
  /** The status name and its category as the run reported them, one line each; '' when it gave none. */
  status: string;
  statusCategory: string;
}

function validateReadBack(r: Obj): ReadBack {
  if (typeof r.description !== 'string') throw bad('read-back', 'description', 'it must be the description as a string');
  if (!Array.isArray(r.comments)) throw bad('read-back', 'comments', 'it must be a list of comment bodies');
  return {
    description: r.description,
    comments: r.comments.filter((x): x is string => typeof x === 'string'),
    labels: r.labels,
    status: typeof r.status === 'string' ? oneLine(r.status, 60) : '',
    statusCategory: typeof r.statusCategory === 'string' ? oneLine(r.statusCategory, 40) : '',
  };
}

/** Done by its name, or by the category Jira files the status under (Closed, Resolved and the like count as done). */
function isDone(status: string, category: string): boolean {
  return status.trim().toLowerCase() === 'done' || category.trim().toLowerCase() === 'done';
}

/** Control characters, and the backtick (no real path in either repository has one; it could break out of a code span). */
const UNSAFE_PATH_CHAR = /[\u0000-\u001f\u007f`]/;

/** A path a code run reports: relative to its worktree, forward slashes, no `..`, not absolute, not starting with `-`. */
function safePath(v: unknown, field: string): string {
  if (typeof v !== 'string') throw bad('implement', field, 'a path must be a string');
  let p = v.trim().replace(/\\/g, '/');
  while (p.startsWith('./')) p = p.slice(2);
  if (p === '' || p.length > 300 || UNSAFE_PATH_CHAR.test(p)) throw bad('implement', field, `"${oneLine(p, 80)}" is not a usable path`);
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p) || p.startsWith('~')) throw bad('implement', field, `"${oneLine(p, 80)}" is absolute; paths must be relative to the worktree`);
  if (p.startsWith('-')) throw bad('implement', field, `"${oneLine(p, 80)}" starts with "-"`);
  if (p.split('/').some((seg) => seg === '..')) throw bad('implement', field, `"${oneLine(p, 80)}" leaves the worktree`);
  return p;
}

/** Tests a code run reports, as claims: the name, kind, path and how it is run are kept; any status is dropped. */
function claimedTests(r: Obj, kinds: readonly TestRecord['kind'][]): TestRecord[] {
  const v = r.tests;
  if (!Array.isArray(v)) throw bad('implement', 'tests', 'it must be a list');
  return v.map((t) => {
    if (t === null || typeof t !== 'object' || Array.isArray(t)) throw bad('implement', 'tests', 'each test must be an object');
    const o = t as Obj;
    const name = typeof o.name === 'string' ? oneLine(o.name, 1000) : '';
    if (name === '' || charCount(name) > 200) throw bad('implement', 'tests', 'each test needs a name of 1 to 200 characters');
    if (recordName(name) === '') throw bad('implement', 'tests', 'a test name made only of invisible characters cannot be named in the record');
    if (typeof o.kind !== 'string' || !(kinds as readonly string[]).includes(o.kind)) {
      throw bad('implement', 'tests', `the test "${name}" has kind ${JSON.stringify(oneLine(o.kind, 20))}; this stage reports ${kinds.join(' or ')} tests`);
    }
    const how = typeof o.how === 'string' ? oneLine(o.how, 300) : '';
    return { name, kind: o.kind as TestRecord['kind'], path: safePath(o.path, 'tests'), ...(how ? { how } : {}) };
  });
}

// ---------------------------------------------------------------- the stages

const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;

export function makeStages(run: Runner, o: StageOptions) {
  const today = o.today ?? ((): string => new Date().toISOString().slice(0, 10));
  const cloudId = o.cloudId;
  if (typeof o.scratchDir !== 'string' || o.scratchDir.trim() === '') {
    throw new Error('the stages need a scratch folder: every Jira stage starts in it, so that it can read no file of a checkout');
  }
  const scratchDir = o.scratchDir;

  /**
   * One run of a stage, and its parsed result. No retries: a refused run, a failed run and a bad result all throw. A Jira
   * stage always starts in the scratch folder, whatever folder it is handed; a code stage starts in its worktree.
   */
  async function call(stage: StageName, prompt: string, where: { cwd?: string; addDirs?: string[] } = {}): Promise<unknown> {
    const cwd = JIRA_STAGES.has(stage) ? scratchDir : where.cwd;
    const r = await run({
      stage,
      prompt,
      ...(cwd ? { cwd } : {}),
      ...(where.addDirs && where.addDirs.length ? { addDirs: where.addDirs } : {}),
      budgetUsd: o.budgets[stage],
      timeoutMs: o.timeouts?.[stage] ?? STAGE_TIMEOUT_MS[stage],
    });
    if (r.notRun) throw new StageNotRunError(stage);
    if (isEmptyFailure(r)) throw new StageOutageError(stage, r.exitCode, r.stderr);
    if (!r.ok) {
      const e = new Error(`The ${stage} run failed with exit code ${r.exitCode}${r.stderr ? `: ${r.stderr}` : ''}`);
      throw Object.assign(e, { exitCode: r.exitCode, ...(r.stderr ? { stderr: r.stderr } : {}) });
    }
    return parseStageResult<unknown>(r.text);
  }

  const mustBeDone = (r: Obj, stage: string): void => {
    if (r.done !== true) throw new StageResultError(`the ${stage} run did not report "done": true, so the change cannot be taken as made`);
  };

  async function readDescription(c: Candidate): Promise<ReadBack> {
    return validateReadBack(asObject(await call('read-back', readBackPrompt(c, { cloudId })), 'read-back'));
  }

  return {
    /**
     * One page (at most `PICK_PAGE_SIZE` issues) of the open KAN issues of one tier (1 Bugs, 2 Tasks, 3 every other type)
     * that the worker may take, as Jira orders them, without `knownKeys` (see `buildPickJql`). Malformed entries are
     * dropped, duplicates removed, and what comes after the page size is cut. A search Jira refused, or an answer too
     * large for the connector to show, throws `PickSearchError`.
     */
    async pick(tier: PickTier, knownKeys: readonly string[] = []): Promise<Candidate[]> {
      const r = asObject(await call('pick', pickPrompt({ cloudId, jql: buildPickJql(tier, knownKeys) })), 'pick');
      if (typeof r.error === 'string' && r.error.trim() !== '') throw new PickSearchError(tier, r.error);
      if (!Array.isArray(r.issues)) throw bad('pick', 'issues', 'it must be a list');
      const seen = new Set<string>();
      const out: Candidate[] = [];
      for (const raw of r.issues) {
        if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const i = raw as Obj;
        if (typeof i.key !== 'string' || !KEY.test(i.key) || seen.has(i.key)) continue;
        if (typeof i.type !== 'string' || typeof i.summary !== 'string') continue;
        if (!Array.isArray(i.labels) || i.labels.some((l) => typeof l !== 'string')) continue;
        seen.add(i.key);
        out.push({
          key: i.key,
          type: i.type,
          priority: typeof i.priority === 'string' ? i.priority : '',
          created: typeof i.created === 'string' ? i.created : '',
          labels: [...(i.labels as string[])],
          summary: i.summary,
          ...(typeof i.assignee === 'string' || i.assignee === null ? { assignee: i.assignee } : {}),
        });
        if (out.length === PICK_PAGE_SIZE) break;
      }
      return out;
    },

    /**
     * Reviews the issue: the run may add missing parts below the description and adds `worker-reviewed`; a second run reads
     * the description back. Throws `DescriptionChangedError` when the author's text was not kept as the start. `complete`
     * and `missing` are `assess` on the description now, and a claimed addition the description does not hold is dropped.
     * `again` makes it the second round: the run is told the code still found the description incomplete, and which
     * checklist labels it found missing.
     */
    async review(c: Candidate, again?: { missing?: readonly string[] }): Promise<ReviewOutcome> {
      const prompt = reviewPrompt(c, {
        cloudId,
        today: today(),
        ...(o.dirs ? { dirs: o.dirs } : {}),
        ...(again ? { secondRound: true, missing: (again.missing ?? []).filter((l): l is string => typeof l === 'string') } : {}),
      });
      const addDirs = [o.dirs?.sandBench, o.dirs?.engine].filter((d): d is string => typeof d === 'string' && d !== '');
      const r = validateReview(asObject(await call('review', prompt, { addDirs }), 'review'));
      const back = await readDescription(c);
      if (!appendOnly(r.descriptionStart, back.description)) {
        throw new DescriptionChangedError(
          `After the review of ${c.key} the Jira description no longer begins as it did before, or the start the review reported could not be matched (it may have miscounted). Check the issue's history before working on it.`,
          r.descriptionStart,
          back.description,
        );
      }
      checkLabels(c.labels, ['worker-reviewed'], [], r.labels);
      const labels = checkLabels(c.labels, ['worker-reviewed'], [], back.labels);
      const now = textStream(back.description);
      const added: Record<string, string> = {};
      for (const [label, text] of Object.entries(r.added)) {
        const start = textStream(text).slice(0, 30);
        if (start !== '' && now.includes(start)) added[label] = text;
      }
      const assessed = assess(back.description, c.type);
      return {
        kind: r.kind,
        repos: r.repos,
        complete: assessed.complete,
        missing: assessed.missing,
        added,
        ...(r.question !== undefined ? { question: r.question } : {}),
        scope: r.scope,
        ...(r.plan !== undefined ? { plan: r.plan } : {}),
        linkedCases: r.linkedCases,
        labels,
      };
    },

    /**
     * In Progress, label `jira-worker`, and a comment naming the branch. The run is asked for the status the transition
     * tool answered with: a status that is given and is not In Progress fails the claim; a result without one is taken
     * as before, on `done` and the label list.
     */
    async claim(c: Candidate, branch: string): Promise<{ labels: string[] }> {
      issueKey(c);
      if (typeof branch !== 'string' || !BRANCH.test(branch) || branch.includes('..')) throw new Error(`not a branch name the worker makes: ${JSON.stringify(oneLine(branch, 80))}`);
      const r = asObject(await call('claim', claimPrompt(c, branch, { cloudId })), 'claim');
      mustBeDone(r, 'claim');
      if (r.status !== undefined && r.status !== null && (typeof r.status !== 'string' || r.status.trim().replace(/\s+/g, ' ').toLowerCase() !== 'in progress')) {
        throw new StageResultError(`the claim run reports the status ${JSON.stringify(oneLine(r.status, 40))}, not In Progress`);
      }
      return { labels: checkLabels(c.labels, ['jira-worker'], [], r.labels) };
    },

    async implementProduction(c: Candidate, wt: { sandBench: string }, plan: ReviewResult): Promise<{ changedFiles: string[]; tests: TestRecord[] }> {
      const r = asObject(await call('implement', implementProductionPrompt(c, wt, plan, { cloudId }), { cwd: wt.sandBench }), 'implement');
      if (!Array.isArray(r.changedFiles)) throw bad('implement', 'changedFiles', 'it must be a list of paths');
      return { changedFiles: unique(r.changedFiles.map((f) => safePath(f, 'changedFiles'))), tests: claimedTests(r, ['unit', 'sit']) };
    },

    async implementCatalogue(c: Candidate, wt: { engine: string }, plan: ReviewResult): Promise<{ caseKeys: string[]; tests: TestRecord[] }> {
      const r = asObject(await call('implement', implementCataloguePrompt(c, wt, plan, { cloudId }), { cwd: wt.engine }), 'implement');
      const caseKeys = unique(stringList(r, 'implement', 'caseKeys').map((k) => oneLine(k, 200)));
      if (caseKeys.some((k) => k === '')) throw bad('implement', 'caseKeys', 'a case key cannot be empty');
      return { caseKeys, tests: claimedTests(r, ['catalogue']) };
    },

    /**
     * A read-only review of each worktree's change, one run per worktree (each run can diff only its own directory).
     * Fails closed: approved only when every run returned the boolean `true`.
     */
    async reviewDiff(c: Candidate, wt: { sandBench?: string; engine?: string }, plan?: ReviewResult): Promise<{ approve: boolean; notes: string }> {
      issueKey(c);
      const trees: Array<[RepoName, string, string | undefined]> = [];
      if (wt.sandBench) trees.push(['sand-bench', wt.sandBench, wt.engine]);
      if (wt.engine) trees.push(['engine', wt.engine, wt.sandBench]);
      if (!trees.length) throw new Error(`reviewDiff for ${c.key} was given no worktree to review`);
      let approve = true;
      const notes: string[] = [];
      for (const [repo, here, other] of trees) {
        const prompt = diffReviewPrompt(c, { cloudId, repo, here, ...(other ? { other } : {}), ...(plan ? { plan } : {}) });
        const r = asObject(await call('diff-review', prompt, { cwd: here, ...(other ? { addDirs: [other] } : {}) }), 'diff-review');
        const yes = r.approve === true;
        approve &&= yes;
        const said = typeof r.notes === 'string' ? multiLine(r.notes, 4000) : '';
        const note = said || (yes ? 'approved, no notes given' : 'no notes given');
        const why = typeof r.approve === 'boolean' ? '' : ' (the reviewer gave no yes or no, so this counts as not approved)';
        notes.push(trees.length > 1 ? `${repo}: ${note}${why}` : `${note}${why}`);
      }
      return { approve, notes: notes.join('\n') };
    },

    /**
     * Posts a worker comment and changes labels (only the worker's own; `worker-go` can be taken off but never added: it is
     * the owner's). Everything is checked before the run.
     */
    async note(c: Candidate, n: { comment: string; addLabels: string[]; removeLabels?: string[] }): Promise<{ labels: string[] }> {
      issueKey(c);
      const add = unique(n.addLabels ?? []);
      const remove = unique(n.removeLabels ?? []);
      for (const label of [...add, ...remove]) {
        if (!(WORKER_LABELS as readonly string[]).includes(label)) throw new Error(`note: "${oneLine(label, 60)}" is not one of the worker's labels (${WORKER_LABELS.join(', ')})`);
      }
      // The owner's go-ahead for a planned issue. It is in the list above only so that it is known as a worker label
      // when a run's label list is checked: no code path of the worker may ever ask for it.
      if (add.includes('worker-go')) throw new Error("note: worker-go is the owner's label, the worker never adds it");
      const both = add.filter((l) => remove.includes(l));
      if (both.length) throw new Error(`note: the label ${both.join(', ')} cannot be both added and removed`);
      let text = noMarkers(multiLine(n.comment, COMMENT_MAX + 1000));
      if (text.startsWith(COMMENT_PREFIX.trim())) text = text.slice(COMMENT_PREFIX.trim().length).trim();
      if (text === '') throw new Error('note: the comment is empty');
      text = COMMENT_PREFIX + text;
      if (text.length > COMMENT_MAX) throw new Error(`note: the comment is ${text.length} characters, more than the 30,000 allowed`);
      const r = asObject(await call('note', notePrompt(c, { cloudId, comment: text, add, remove })), 'note');
      mustBeDone(r, 'note');
      return { labels: checkLabels(c.labels, add, remove, r.labels) };
    },

    /** Posts the closing record, built by the code from facts; the run only posts it. */
    async postRecord(c: Candidate, facts: RecordFacts): Promise<void> {
      const r = asObject(await call('record', recordPrompt(c, buildRecordText(c, facts), { cloudId })), 'record');
      if (r.posted !== true) throw new StageResultError('the record run did not report "posted": true');
    },

    /**
     * The newest worker comment that is a closing record (or null), whether the description is complete now, and the
     * issue's status: its name, and `done` when the name is Done or Jira files it under the done category. A read-back
     * that gives no status throws, so the cycle's "already Done before the close" check can never be skipped.
     */
    async readBack(c: Candidate): Promise<{ record: string | null; descriptionComplete: boolean; status: string; done: boolean }> {
      const back = await readDescription(c);
      if (back.status === '') throw bad('read-back', 'status', 'it must be the name of the issue\'s status, so the worker can tell whether the issue is already Done');
      const heading = `"${RECORD_HEADINGS[0]}"`;
      let record: string | null = null;
      for (let i = back.comments.length - 1; i >= 0 && record === null; i--) {
        const body = back.comments[i]!;
        if (!textStream(body.slice(0, 300)).startsWith('jiraworker')) continue;
        if (!validateRecord(body, { prs: [], tests: [] }).some((p) => p.includes(heading))) record = body;
      }
      return {
        record,
        descriptionComplete: assess(back.description, c.type).complete,
        status: back.status,
        done: isDone(back.status, back.statusCategory),
      };
    },

    /** Label `worker-done` and Done; the run must report the status Done and the full label list. */
    async close(c: Candidate): Promise<{ labels: string[] }> {
      const r = asObject(await call('close', closePrompt(c, { cloudId })), 'close');
      mustBeDone(r, 'close');
      if (typeof r.status !== 'string' || r.status.trim().toLowerCase() !== 'done') {
        throw new StageResultError(`the close run reports the status ${JSON.stringify(oneLine(r.status, 40))}, not Done`);
      }
      return { labels: checkLabels(c.labels, ['worker-done'], [], r.labels) };
    },
  };
}
