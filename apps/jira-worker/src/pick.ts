/**
 * Which Jira issue the worker takes next, and which ones must wait.
 *
 * Pure rules, no Jira or engine calls. The caller searches tier by tier with `buildPickJql(tier, knownKeys)`: Bugs, then
 * Tasks, then every other type, each search ordered by Jira (High before Low, oldest first) and without the issues the
 * worker already holds (`knownKeys`). `rank` orders a page again in code, `isEligible` drops the ones the worker must not
 * touch, and `needsGoAhead` says whether the owner has to say yes first. Issue text is only ever matched against fixed
 * words here; it is never read as an instruction.
 */

export interface Candidate {
  key: string;
  type: string;
  priority: string;
  /** ISO timestamp, as Jira reports it. */
  created: string;
  labels: string[];
  summary: string;
  assignee?: string | null;
}

export type ImpStatus = 'new' | 'in-progress' | 'completed' | 'unknown';

export interface EligibilityContext {
  /** The engine's state of an `[IMP-…]` spec. */
  impStatus(ref: string): ImpStatus;
  /** Issue key to the reason the worker set it aside. */
  skipped: Record<string, string>;
  /** The owner's Jira account id. When it is not known, every assigned issue counts as held by another person. */
  me?: string;
}

export interface Eligibility {
  ok: boolean;
  reason?: string;
}

/** Labels that take an issue out of the worker's hands for good. */
const EXCLUDED_LABELS = ['worker-parked', 'needs-owner', 'worker-done'] as const;
const GO_AHEAD_LABEL = 'needs-go-ahead';
const GO_LABEL = 'worker-go';

const TYPE_ORDER = ['bug', 'task'];
const PRIORITY_ORDER = ['highest', 'high', 'medium', 'low', 'lowest'];

/**
 * Candidates come out of a Claude run, so a field can be missing or null at run time even though the types say it is there.
 * Every rule reads fields through these helpers so one malformed candidate cannot crash a whole pick cycle.
 */
function norm(s: string | null | undefined): string {
  return typeof s === 'string' ? s.trim().toLowerCase() : '';
}

function labelsOf(c: Candidate): string[] {
  return Array.isArray(c.labels) ? c.labels.filter((l): l is string => typeof l === 'string') : [];
}

function hasLabel(c: Candidate, label: string): boolean {
  return labelsOf(c).some((l) => norm(l) === label);
}

/** The three searches of a pick, in the order they are made: 1 Bugs, 2 Tasks, 3 every other type. */
export type PickTier = 1 | 2 | 3;
export const PICK_TIERS: readonly PickTier[] = [1, 2, 3];
/** What a tier holds, in words for the log and the dry run. */
export const TIER_WORDS: Readonly<Record<PickTier, string>> = { 1: 'Bugs', 2: 'Tasks', 3: 'issues of every other type' };
const TIER_CLAUSE: Readonly<Record<PickTier, string>> = {
  1: 'issuetype = "Bug"',
  2: 'issuetype = "Task"',
  3: 'issuetype not in ("Bug", "Task")',
};
/**
 * The most keys one search leaves out by name. The list is text inside the JQL and inside the prompt that carries it (a
 * model run copies it into the tool call), so it stays short: 100 keys are about 1,000 characters.
 */
export const MAX_EXCLUDED_KEYS = 100;
/**
 * How many issues one search of the pick asks for and keeps: the page. It is 20 because of what the Atlassian connector
 * does with a long answer: it shows an answer inline only up to about 20 to 25 KB and saves a longer one to a file, and the
 * pick run is headless with no tool that reads a file, so it never sees a saved answer. One issue with the pick's fields
 * comes to about 1 KB (the type, priority and assignee carry icon URLs). The first dry run against real Jira asked for 50:
 * the answer was 50.5 KB, went to a file, and the pick failed; 20 issues are about 20 KB and are shown. The prompt
 * (`pickPrompt`, twice) and the parser (`stages.pick`) read this one number.
 */
export const PICK_PAGE_SIZE = 20;
/** Exactly a KAN issue key: the only text of the known keys that may reach the search. */
const PICK_KEY = /^KAN-(\d{1,9})$/;
const keyNumber = (key: string): number => Number(PICK_KEY.exec(key)?.[1] ?? Number.MAX_SAFE_INTEGER);

/** The tier a type name belongs to: the same split `rank` and the searches use. */
export function tierOf(type: string | null | undefined): PickTier {
  return (typeRank(type) + 1) as PickTier;
}

/**
 * The search sent to Jira for one tier: open KAN issues of the tier's type, without the labels that take an issue out of the
 * worker's hands, without the keys the worker already knows, High before Low and oldest first. Jira orders, so the page it
 * returns is the front of the tier and not an arbitrary `PICK_PAGE_SIZE`. `knownKeys`: anything that is not exactly a KAN key is
 * dropped, repeats are dropped, and at most `MAX_EXCLUDED_KEYS` are named: the first ones given (see `knownKeys`).
 */
export function buildPickJql(tier: PickTier, knownKeys: readonly string[] = []): string {
  if (!PICK_TIERS.includes(tier)) throw new Error(`not a pick tier: ${JSON.stringify(tier)} (1 Bugs, 2 Tasks, 3 every other type)`);
  const excluded = EXCLUDED_LABELS.map((l) => `"${l}"`).join(', ');
  const keys = [...new Set((Array.isArray(knownKeys) ? knownKeys : []).filter((k): k is string => typeof k === 'string' && PICK_KEY.test(k)))]
    .slice(0, MAX_EXCLUDED_KEYS)
    .sort((a, b) => keyNumber(a) - keyNumber(b));
  const where = [
    'project = KAN',
    'statusCategory != Done',
    TIER_CLAUSE[tier],
    `(labels is EMPTY OR labels not in (${excluded}))`,
    `(labels is EMPTY OR labels not in ("${GO_AHEAD_LABEL}") OR labels = "${GO_LABEL}")`,
    ...(keys.length ? [`key not in (${keys.join(', ')})`] : []),
  ].join(' AND ');
  return `${where} ORDER BY priority DESC, created ASC`;
}

/** Stages in which Jira's own labels or status already keep the issue out of the search in most cases. */
const PARKED_OR_CLOSED = ['parked', 'closed'];

/**
 * The keys a search for `tier` need not return, most useful first (the search names only the first `MAX_EXCLUDED_KEYS`):
 * the recorded issues of the tier's type that are in work, then every issue the worker set aside (their type is not
 * recorded, so they are left out of every tier), then the tier's parked and closed issues (Jira's labels and status keep
 * most of those out anyway). Never a planned issue: it comes back through a pick once the owner has added `worker-go`.
 */
export function knownKeys(
  state: { issues: Record<string, { stage: string; type: string }>; skipped: Record<string, string> },
  tier: PickTier,
): string[] {
  const byNumber = (keys: string[]): string[] => keys.filter((k) => PICK_KEY.test(k)).sort((a, b) => keyNumber(a) - keyNumber(b));
  const mine = Object.entries(state.issues).filter(([, r]) => r.stage !== 'planned' && tierOf(r.type) === tier);
  const inWork = mine.filter(([, r]) => !PARKED_OR_CLOSED.includes(r.stage)).map(([k]) => k);
  const parked = mine.filter(([, r]) => r.stage === 'parked').map(([k]) => k);
  const closed = mine.filter(([, r]) => r.stage === 'closed').map(([k]) => k);
  return [...new Set([...byNumber(inWork), ...byNumber(Object.keys(state.skipped)), ...byNumber(parked), ...byNumber(closed)])];
}

/** The `IMP-…` reference in a leading `[IMP-…]` of the title, or undefined. */
export function extractImpRef(summary: string): string | undefined {
  const m = /^\s*\[(IMP-[^\]]+)\]/.exec(typeof summary === 'string' ? summary : '');
  return m?.[1]?.trim();
}

function typeRank(type: string | null | undefined): number {
  const i = TYPE_ORDER.indexOf(norm(type));
  return i === -1 ? TYPE_ORDER.length : i;
}

function priorityRank(priority: string | null | undefined): number {
  const i = PRIORITY_ORDER.indexOf(norm(priority));
  return i === -1 ? PRIORITY_ORDER.length : i;
}

/** Oldest first; a time that cannot be read sorts after the ones that can, by its text. */
function compareCreated(a: string | null | undefined, b: string | null | undefined): number {
  const sa = typeof a === 'string' ? a : '';
  const sb = typeof b === 'string' ? b : '';
  const ta = Date.parse(sa);
  const tb = Date.parse(sb);
  if (!Number.isNaN(ta) && !Number.isNaN(tb)) return ta - tb;
  if (!Number.isNaN(ta)) return -1;
  if (!Number.isNaN(tb)) return 1;
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/** Bug, then Task, then everything else; then High before Low; then oldest first. Returns a new list. */
export function rank(candidates: Candidate[]): Candidate[] {
  return [...candidates].sort(
    (a, b) =>
      typeRank(a.type) - typeRank(b.type) ||
      priorityRank(a.priority) - priorityRank(b.priority) ||
      compareCreated(a.created, b.created),
  );
}

/**
 * Whole words (or the same word inside a hyphenated or underscored name) of the areas that always need the owner's say-so:
 * signing in and out, identity and authentication, passwords, secrets and credentials, permissions, encryption and keys,
 * tenant isolation, audit, data access, uploads, sessions and tokens.
 * A word glued to other letters does not count, so `monkey` is not `key`, `accessibility` is not `access` and `author` is
 * not `auth`. A miss lets an issue skip the owner's go-ahead, so the list leans towards matching.
 */
const SECURITY_WORD = new RegExp(
  '(?<![a-z0-9])(?:' +
    [
      'sign(?:ing|ed)?[-\\s]{0,3}(?:in|out)s?', // sign-in, signin, sign in, signing in, signed in, sign-out
      'log(?:ging|ged)?[-\\s]{0,3}(?:in|out)s?', // login, log in, log-in, logging in, logout, log out
      'identit(?:y|ies)',
      'auth(?:n|z|entication|enticat(?:e|ed|es|ing|or)|oriz(?:e|ed|es|ing|ation)|oris(?:e|ed|es|ing|ation))?s?',
      'sso|mfa|2fa|oauth2?',
      'passwords?',
      'credentials?',
      'secrets?',
      'permissions?',
      '(?:un|re)?(?:en|de)?crypt(?:s|ed|ion|ing|o|ography|ographic)?', // encrypt, unencrypted, re-encrypt, decryption
      'keys?|keystores?|keypairs?',
      '(?:multi-?)?tenan(?:ts?|cy)', // tenant, multitenant, multi-tenancy
      'audit(?:s|ed|ing|or|ors)?',
      'upload(?:s|ed|ing)?',
      'access(?:es|ed|ing)?',
      'sessions?',
      'tokens?',
    ].join('|') +
    ')(?![a-z0-9])',
  'i',
);

export function isSecuritySensitive(c: Candidate): boolean {
  const summary = typeof c.summary === 'string' ? c.summary : '';
  return SECURITY_WORD.test(summary) || labelsOf(c).some((l) => SECURITY_WORD.test(l));
}

/** Large for Stories, Features, Epics and security-sensitive work; small otherwise. */
export function scopeOf(c: Candidate): 'small' | 'large' {
  const type = norm(c.type);
  if (type === 'story' || type === 'feature' || type === 'epic') return 'large';
  return isSecuritySensitive(c) ? 'large' : 'small';
}

export function isEligible(c: Candidate, ctx: EligibilityContext): Eligibility {
  for (const label of EXCLUDED_LABELS) {
    if (hasLabel(c, label)) return { ok: false, reason: `labelled ${label}` };
  }
  if (hasLabel(c, GO_AHEAD_LABEL) && !hasLabel(c, GO_LABEL)) {
    return { ok: false, reason: 'waiting for go-ahead' };
  }
  if (typeof c.key === 'string' && Object.hasOwn(ctx.skipped, c.key)) {
    const why = ctx.skipped[c.key];
    return { ok: false, reason: why ? `skipped: ${why}` : 'skipped' };
  }
  if (c.assignee && c.assignee !== ctx.me) {
    return { ok: false, reason: 'held by another person' };
  }
  const ref = extractImpRef(c.summary);
  if (ref) {
    const status = ctx.impStatus(ref);
    if (status === 'in-progress') return { ok: false, reason: 'spec in progress' };
    if (status === 'completed') return { ok: false, reason: 'spec completed' };
  }
  return { ok: true };
}

/**
 * True when the owner has to add `worker-go` before the worker starts building.
 *
 * Large issues wait (large by type, by security-sensitive words, or because the review sized it large). `storiesAuto` lifts
 * the wait only for Stories and Features that are not security-sensitive: Epics, security-sensitive work, and a Bug or Task
 * the review found large still wait.
 */
export function needsGoAhead(c: Candidate, storiesAuto: boolean, reviewScope?: 'small' | 'large'): boolean {
  const large = scopeOf(c) === 'large' || reviewScope === 'large';
  if (!large) return false;
  if (hasLabel(c, GO_LABEL)) return false;
  const type = norm(c.type);
  if (storiesAuto && (type === 'story' || type === 'feature') && !isSecuritySensitive(c)) return false;
  return true;
}
