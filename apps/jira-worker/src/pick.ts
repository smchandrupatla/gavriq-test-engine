/**
 * Which Jira issue the worker takes next, and which ones must wait.
 *
 * Pure rules, no Jira or engine calls: the caller fetches candidates with `buildPickJql()`, then `rank` orders them,
 * `isEligible` drops the ones the worker must not touch, and `needsGoAhead` says whether the owner has to say yes first.
 * Issue text is only ever matched against fixed words here; it is never read as an instruction.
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

function hasLabel(c: Candidate, label: string): boolean {
  return c.labels.some((l) => l.toLowerCase() === label);
}

/** The search sent to Jira. Ordering is applied in code by `rank`. */
export function buildPickJql(): string {
  const excluded = EXCLUDED_LABELS.map((l) => `"${l}"`).join(', ');
  return [
    'project = KAN',
    'statusCategory != Done',
    `(labels is EMPTY OR labels not in (${excluded}))`,
    `(labels is EMPTY OR labels not in ("${GO_AHEAD_LABEL}") OR labels = "${GO_LABEL}")`,
  ].join(' AND ');
}

/** The `IMP-…` reference in a leading `[IMP-…]` of the title, or undefined. */
export function extractImpRef(summary: string): string | undefined {
  const m = /^\s*\[(IMP-[^\]]+)\]/.exec(summary);
  return m?.[1]?.trim();
}

function typeRank(type: string): number {
  const i = TYPE_ORDER.indexOf(type.trim().toLowerCase());
  return i === -1 ? TYPE_ORDER.length : i;
}

function priorityRank(priority: string): number {
  const i = PRIORITY_ORDER.indexOf(priority.trim().toLowerCase());
  return i === -1 ? PRIORITY_ORDER.length : i;
}

/** Oldest first; a time that cannot be read sorts after the ones that can, by its text. */
function compareCreated(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isNaN(ta) && !Number.isNaN(tb)) return ta - tb;
  if (!Number.isNaN(ta)) return -1;
  if (!Number.isNaN(tb)) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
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
 * sign-in and identity, encryption and keys, tenant isolation, audit, data access, uploads, sessions and tokens.
 * A word glued to other letters does not count, so `monkey` is not `key` and `accessibility` is not `access`.
 */
const SECURITY_WORD = new RegExp(
  '(?<![a-z0-9])(?:' +
    [
      'sign(?:-|\\s)?in',
      'identit(?:y|ies)',
      'passwords?',
      '(?:en|de)crypt(?:s|ed|ion|ing)?',
      'keys?',
      'tenants?',
      'audit(?:s|ed|ing)?',
      'upload(?:s|ed|ing)?',
      'access(?:es|ed|ing)?',
      'sessions?',
      'tokens?',
    ].join('|') +
    ')(?![a-z0-9])',
  'i',
);

export function isSecuritySensitive(c: Candidate): boolean {
  return SECURITY_WORD.test(c.summary) || c.labels.some((l) => SECURITY_WORD.test(l));
}

/** Large for Stories, Features, Epics and security-sensitive work; small otherwise. */
export function scopeOf(c: Candidate): 'small' | 'large' {
  const type = c.type.trim().toLowerCase();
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
  if (Object.hasOwn(ctx.skipped, c.key)) {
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
  const type = c.type.trim().toLowerCase();
  if (storiesAuto && (type === 'story' || type === 'feature') && !isSecuritySensitive(c)) return false;
  return true;
}
