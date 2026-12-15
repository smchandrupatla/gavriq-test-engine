/**
 * Wave 1 conditions: parse, evaluate (three-valued), and describe.
 *
 *   Condition =
 *    | { op: all | any | not | atLeast, k?, children }
 *    | { kind: compare, path, operator, value? | values? | otherPath?, caseSensitive?, normalize? }
 *    | { kind: geography, paths, values, includeSpellingVariants?, variants? }
 *    | { kind: aggregate, function, measure?, distinctOn?, groupBy, filter?, window,
 *        includeCurrent, operator, threshold }
 *    | a legacy leaf (amount_gte, country_in, country_not_in, field_equals)
 *    | a legacy wrapper { kind: all | any | not, conditions }
 *
 * Six places where two real screening engines quietly disagree are decided here, in code,
 * and each one becomes a generated boundary case in scenarioPlanner.ts:
 *  1. inclusive or exclusive operator  -> COMPARE_OPERATOR_HELP (gte includes the value,
 *     gt does not; between includes both ends, notBetween excludes both);
 *  2. whether the triggering event counts in its own window -> aggregate.includeCurrent;
 *  3. the window type and where its edge falls -> sequence.ts, WINDOW_TYPE_HELP;
 *  4. what a missing value evaluates to -> the rule's nullPolicy (false | true | unknown);
 *     exists and notExists test presence itself, so the policy never applies to them;
 *  5. case and normalisation -> caseSensitive (default true) and normalize[], applied to
 *     both sides of every text comparison, always in the order trim, casefold,
 *     stripDiacritics, collapseWs;
 *  6. which repeating element is read -> FieldRef.quantifier (default any).
 *
 * Legacy leaves are evaluated by conditionTree.ts's own code, unchanged, through the
 * `legacyLeaf` callback in the context, so a rule saved before Phase 2 behaves exactly as it
 * always has (country_not_in on a missing field is still true there, for example).
 */
import { defined } from "../../kernel/assert.ts";
import {
  AGGREGATE_FUNCTIONS,
  AGGREGATE_OPERATORS,
  COMPARE_OPERATORS,
  COMPOSITE_OPS,
  LIST_OPERATORS,
  NORMALIZERS,
  NULL_POLICIES,
  ORDERING_OPERATORS,
  PRESENCE_OPERATORS,
  WINDOW_CALENDARS,
  WINDOW_TYPES,
  isLegacyLeafKind,
  isWave1LeafKind,
} from "./kinds.ts";
import { applyQuantifier, parseFieldRef, readValues, resolveFieldRef, normalizeXPath, type FieldCatalog, type FieldRef, type RuleMessage } from "./fieldRef.ts";
import { geographyMatch, isCountryCode } from "./geography.ts";
import { isValidTimeZone, parseDuration, toEpochMs } from "./time.ts";

/** A compare leaf. */
export type CompareCondition = {
  kind: "compare";
  path: FieldRef;
  operator: (typeof COMPARE_OPERATORS)[number];
  value?: string | number | boolean;
  values?: Array<string | number>;
  otherPath?: FieldRef;
  caseSensitive?: boolean;
  normalize?: Array<(typeof NORMALIZERS)[number]>;
};

/** A geography leaf. */
export type GeographyCondition = {
  kind: "geography";
  paths: FieldRef[];
  values: string[];
  includeSpellingVariants?: boolean;
  /** Extra spellings per code, supplied by the rule (a region, a city, a common misspelling). */
  variants?: Record<string, string[]>;
};

/** An aggregate window. */
type AggregateWindow = {
  type: (typeof WINDOW_TYPES)[number];
  length: string;
  calendar?: (typeof WINDOW_CALENDARS)[number];
  timezone: string;
};

/** An aggregate (velocity) leaf. */
export type AggregateCondition = {
  kind: "aggregate";
  function: (typeof AGGREGATE_FUNCTIONS)[number];
  measure?: FieldRef;
  distinctOn?: FieldRef;
  groupBy: FieldRef[];
  filter?: Condition;
  window: AggregateWindow;
  includeCurrent: boolean;
  operator: (typeof AGGREGATE_OPERATORS)[number];
  threshold: number;
};

/** A Wave 1 group. */
export type CompositeCondition = { op: (typeof COMPOSITE_OPS)[number]; k?: number; children: Condition[] };

/** A legacy leaf or wrapper, as saved before Phase 2. */
export type LegacyCondition = { kind: string; field?: string; value?: string | number; values?: string[]; conditions?: Condition[] };

/** Any node of a condition tree. */
export type Condition = CompareCondition | GeographyCondition | AggregateCondition | CompositeCondition | LegacyCondition;

/** A rule's missing-value policy. */
export type NullPolicy = (typeof NULL_POLICIES)[number];

/** Three-valued result: true, false, or null for unknown. */
export type Truth = boolean | null;

/** Limits on one leaf, so a stored condition stays small (OWASP API4). */
const LEAF_LIMITS = { maxValues: 500, maxValueLength: 1000, maxPaths: 20, maxGroupBy: 5, maxVariantsPerCode: 50, maxRegexLength: 200 } as const;

const fail = (message: string): never => {
  throw Object.assign(new Error(message), { code: "validation_failed" });
};

/** True when the node is a Wave 1 group or leaf (as opposed to a legacy one). */
export function isWave1Node(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const n = node as Record<string, unknown>;
  return n.op !== undefined || isWave1LeafKind(n.kind);
}

/** The children of any group node, legacy or Wave 1; empty for a leaf. */
export function childrenOf(node: Condition): Condition[] {
  const n = node as Record<string, unknown>;
  if (Array.isArray(n.children)) return n.children as Condition[];
  if (Array.isArray(n.conditions)) return n.conditions as Condition[];
  return [];
}

/** The group operator of a node (all/any/not/atLeast), or null for a leaf. */
export function groupOp(node: Condition): (typeof COMPOSITE_OPS)[number] | null {
  const n = node as Record<string, unknown>;
  if (typeof n.op === "string") return n.op as (typeof COMPOSITE_OPS)[number];
  if (n.kind === "all" || n.kind === "any" || n.kind === "not") return n.kind;
  return null;
}

// ---- parse ------------------------------------------------------------------------------

type ParseChild = (raw: unknown, depth: number) => Condition;

/**
 * Validates one Wave 1 node and returns it in canonical form. Children are parsed through
 * `parseChild`, which is conditionTree.ts's own walker, so the depth and size limits it
 * enforces cover the whole tree, legacy and Wave 1 alike.
 */
export function parseWave1Node(raw: unknown, depth: number, parseChild: ParseChild): Condition {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (r.op !== undefined) return parseGroup(r, depth, parseChild);
  if (r.kind === "compare") return parseCompare(r);
  if (r.kind === "geography") return parseGeography(r);
  if (r.kind === "aggregate") return parseAggregate(r, depth, parseChild);
  return fail("condition.kind must be compare, geography or aggregate");
}

function parseGroup(r: Record<string, unknown>, depth: number, parseChild: ParseChild): CompositeCondition {
  const op = String(r.op);
  if (!(COMPOSITE_OPS as readonly string[]).includes(op)) fail(`condition.op must be ${COMPOSITE_OPS.join(", ")}`);
  if (r.kind !== undefined) fail("a group has op and children, not kind");
  const rawChildren = r.children;
  if (!Array.isArray(rawChildren)) fail(`${op} needs a children list`);
  const children = (rawChildren as unknown[]).map((c) => parseChild(c, depth + 1));
  if ((op === "all" || op === "any") && children.length < 2) fail(`${op} requires two or more conditions`);
  if (op === "not" && children.length !== 1) fail("not requires exactly one child condition");
  const out: CompositeCondition = { op: op as CompositeCondition["op"], children };
  if (op === "atLeast") {
    if (children.length < 2) fail("atLeast requires two or more conditions");
    const k = Number(r.k);
    if (!Number.isInteger(k) || k < 1 || k > children.length) fail(`atLeast needs k, a whole number from 1 to ${children.length}`);
    out.k = k;
  } else if (r.k !== undefined) fail("k is only used with atLeast");
  return out;
}

function scalarValue(v: unknown, where: string): string | number | boolean {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    if (v.length > LEAF_LIMITS.maxValueLength) fail(`${where} is longer than ${LEAF_LIMITS.maxValueLength} characters`);
    return v;
  }
  return fail(`${where} must be text, a number or true/false`);
}

/**
 * Refuses a pattern that could take exponential time (ReDoS): too long, back-references, or a
 * repeated group that holds a repetition or an alternation at any depth, such as (a+)+,
 * ((ab)+)+ or (a|aa)+. The pattern is scanned once, group by group, with escapes and character
 * classes skipped, so nesting cannot hide a repetition from the check.
 */
export function assertSafeRegex(pattern: string, where = "value"): void {
  if (pattern.length > LEAF_LIMITS.maxRegexLength) fail(`${where} pattern is longer than ${LEAF_LIMITS.maxRegexLength} characters`);
  if (/\\[1-9]|\\k</.test(pattern)) fail(`${where} pattern cannot use back-references`);
  if (repeatsRiskyGroup(pattern)) fail(`${where} pattern repeats a group that already repeats or has alternatives; simplify it`);
  try {
    new RegExp(pattern, "u");
  } catch (error) {
    fail(`${where} is not a valid pattern: ${(error as Error).message}`);
  }
}

/** True when a group that is repeated without a small fixed bound holds a repetition or an alternation, at any depth. */
function repeatsRiskyGroup(pattern: string): boolean {
  const stack: boolean[] = [];
  let closedRisky = false; // the group that just closed held a repetition or an alternation
  for (let i = 0; i < pattern.length; i++) {
    const ch = defined(pattern[i], "the pattern character");
    if (ch === "\\") {
      i++;
      closedRisky = false;
      continue;
    }
    if (ch === "[") {
      i++;
      while (i < pattern.length && pattern[i] !== "]") i += pattern[i] === "\\" ? 2 : 1;
      closedRisky = false;
      continue;
    }
    if (ch === "(") {
      stack.push(false);
      closedRisky = false;
      continue;
    }
    if (ch === ")") {
      closedRisky = stack.pop() ?? false;
      if (closedRisky && stack.length) stack[stack.length - 1] = true;
      continue;
    }
    const brace = ch === "{" ? /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(i)) : null;
    if (ch === "+" || ch === "*" || ch === "?" || brace) {
      const repeats = ch === "+" || ch === "*" || (brace !== null && (brace[2] !== undefined || Number(brace[1]) > 1));
      if (closedRisky && repeats) return true;
      if (repeats && stack.length) stack[stack.length - 1] = true;
      if (brace) i += brace[0].length - 1;
      closedRisky = false;
      continue;
    }
    if (ch === "|" && stack.length) stack[stack.length - 1] = true;
    closedRisky = false;
  }
  return false;
}

function parseCompare(r: Record<string, unknown>): CompareCondition {
  const operator = String(r.operator ?? "");
  if (!(COMPARE_OPERATORS as readonly string[]).includes(operator)) fail(`compare.operator must be ${COMPARE_OPERATORS.join(", ")}`);
  const out: CompareCondition = { kind: "compare", path: parseFieldRef(r.path, "compare.path"), operator: operator as CompareCondition["operator"] };
  const presence = (PRESENCE_OPERATORS as readonly string[]).includes(operator);
  const list = (LIST_OPERATORS as readonly string[]).includes(operator);
  if (r.otherPath !== undefined) {
    if (presence || list || operator === "regex") fail(`compare.otherPath cannot be used with ${operator}`);
    out.otherPath = parseFieldRef(r.otherPath, "compare.otherPath");
    if (r.value !== undefined || r.values !== undefined) fail("compare takes a value or an otherPath, not both");
  } else if (presence) {
    if (r.value !== undefined || r.values !== undefined) fail(`${operator} takes no value`);
  } else if (list) {
    if (!Array.isArray(r.values) || !r.values.length) fail(`${operator} requires a values list`);
    if ((r.values as unknown[]).length > LEAF_LIMITS.maxValues) fail(`values holds at most ${LEAF_LIMITS.maxValues} items`);
    out.values = (r.values as unknown[]).map((v, i) => {
      const s = scalarValue(v, `values[${i}]`);
      return typeof s === "boolean" ? String(s) : s;
    });
    if ((operator === "between" || operator === "notBetween") && out.values.length !== 2) fail(`${operator} requires exactly two values: the low and the high end`);
  } else {
    if (r.value === undefined || r.value === null || r.value === "") fail(`${operator} requires a value`);
    out.value = scalarValue(r.value, "value");
    if (r.values !== undefined) fail(`${operator} takes one value, not a values list`);
    if (operator === "regex") assertSafeRegex(String(out.value));
  }
  if ((ORDERING_OPERATORS as readonly string[]).includes(operator)) {
    const operands = out.otherPath ? [] : out.values ?? [out.value];
    for (const v of operands) if (!Number.isFinite(Number(v)) && !Number.isFinite(toEpochMs(String(v)))) fail(`${operator} needs a number or a date, not "${String(v)}"`);
    if ((operator === "between" || operator === "notBetween") && out.values && orderedValue(out.values[0]) > orderedValue(out.values[1])) fail(`${operator}: the low end must not be above the high end`);
  }
  if (r.caseSensitive !== undefined) {
    if (typeof r.caseSensitive !== "boolean") fail("caseSensitive must be true or false");
    out.caseSensitive = r.caseSensitive as boolean;
  }
  if (r.normalize !== undefined) {
    if (!Array.isArray(r.normalize) || r.normalize.some((n) => !(NORMALIZERS as readonly string[]).includes(String(n)))) fail(`normalize must be a list of ${NORMALIZERS.join(", ")}`);
    const set = new Set((r.normalize as string[]).map(String));
    out.normalize = NORMALIZERS.filter((n) => set.has(n));
  }
  return out;
}

function parseGeography(r: Record<string, unknown>): GeographyCondition {
  if (!Array.isArray(r.paths) || !r.paths.length) fail("geography requires a paths list");
  if ((r.paths as unknown[]).length > LEAF_LIMITS.maxPaths) fail(`geography.paths holds at most ${LEAF_LIMITS.maxPaths} paths`);
  const paths = (r.paths as unknown[]).map((p, i) => parseFieldRef(p, `geography.paths[${i}]`));
  if (!Array.isArray(r.values) || !r.values.length) fail("geography requires a values list of country codes");
  if ((r.values as unknown[]).length > LEAF_LIMITS.maxValues) fail(`geography.values holds at most ${LEAF_LIMITS.maxValues} codes`);
  const values = (r.values as unknown[]).map((v) => String(v ?? "").trim().toUpperCase());
  const bad = values.find((v) => !isCountryCode(v));
  if (bad !== undefined) fail(`geography.values must be two-letter country codes, not "${bad}"`);
  const out: GeographyCondition = { kind: "geography", paths, values: [...new Set(values)] };
  if (r.includeSpellingVariants !== undefined) {
    if (typeof r.includeSpellingVariants !== "boolean") fail("includeSpellingVariants must be true or false");
    out.includeSpellingVariants = r.includeSpellingVariants as boolean;
  }
  if (r.variants !== undefined) {
    if (!r.variants || typeof r.variants !== "object" || Array.isArray(r.variants)) fail("geography.variants must map a country code to a list of spellings");
    const variants: Record<string, string[]> = {};
    for (const [code, list] of Object.entries(r.variants as Record<string, unknown>)) {
      const upper = code.trim().toUpperCase();
      if (!out.values.includes(upper)) fail(`geography.variants names ${code}, which is not in values`);
      if (!Array.isArray(list) || list.length > LEAF_LIMITS.maxVariantsPerCode || list.some((s) => typeof s !== "string" || !s.trim() || s.length > 100)) {
        fail(`geography.variants.${code} must be a list of up to ${LEAF_LIMITS.maxVariantsPerCode} spellings`);
      }
      variants[upper] = (list as string[]).map((s) => s.trim());
    }
    out.variants = variants;
  }
  return out;
}

function containsAggregate(node: Condition): boolean {
  if ((node as AggregateCondition).kind === "aggregate") return true;
  return childrenOf(node).some(containsAggregate);
}

function parseAggregate(r: Record<string, unknown>, depth: number, parseChild: ParseChild): AggregateCondition {
  const fn = String(r.function ?? "");
  if (!(AGGREGATE_FUNCTIONS as readonly string[]).includes(fn)) fail(`aggregate.function must be ${AGGREGATE_FUNCTIONS.join(", ")}`);
  if (!Array.isArray(r.groupBy) || !r.groupBy.length) fail("aggregate.groupBy needs at least one field (the key events are grouped by)");
  if ((r.groupBy as unknown[]).length > LEAF_LIMITS.maxGroupBy) fail(`aggregate.groupBy holds at most ${LEAF_LIMITS.maxGroupBy} fields`);
  const groupBy = (r.groupBy as unknown[]).map((g, i) => parseFieldRef(g, `aggregate.groupBy[${i}]`));
  const w = (r.window ?? {}) as Record<string, unknown>;
  if (!r.window || typeof r.window !== "object") fail("aggregate.window is required");
  const type = String(w.type ?? "");
  if (!(WINDOW_TYPES as readonly string[]).includes(type)) fail(`aggregate.window.type must be ${WINDOW_TYPES.join(", ")}`);
  const duration = parseDuration(w.length);
  const timezone = w.timezone === undefined ? "UTC" : String(w.timezone);
  if (!isValidTimeZone(timezone)) fail(`aggregate.window.timezone "${timezone}" is not a known time zone`);
  const window: AggregateWindow = { type: type as AggregateWindow["type"], length: duration.text, timezone };
  if (type === "calendar") {
    const calendar = w.calendar === undefined ? "calendarDay" : String(w.calendar);
    if (!(WINDOW_CALENDARS as readonly string[]).includes(calendar)) fail(`aggregate.window.calendar must be ${WINDOW_CALENDARS.join(" or ")}`);
    if (duration.days === null) fail("a calendar window is a whole number of days, such as P1D or P5D");
    window.calendar = calendar as AggregateWindow["calendar"];
  } else if (w.calendar !== undefined) fail("aggregate.window.calendar is only used with a calendar window");
  if (typeof r.includeCurrent !== "boolean") fail("aggregate.includeCurrent must be true or false (does the event being judged count in its own window?)");
  const operator = String(r.operator ?? "");
  if (!(AGGREGATE_OPERATORS as readonly string[]).includes(operator)) fail(`aggregate.operator must be ${AGGREGATE_OPERATORS.join(", ")}`);
  const threshold = Number(r.threshold);
  if (r.threshold === null || r.threshold === "" || !Number.isFinite(threshold) || threshold < 0) fail("aggregate.threshold must be a number, 0 or more");
  const out: AggregateCondition = {
    kind: "aggregate", function: fn as AggregateCondition["function"], groupBy, window,
    includeCurrent: r.includeCurrent as boolean, operator: operator as AggregateCondition["operator"], threshold,
  };
  if (fn === "sum") {
    if (r.measure === undefined) fail("aggregate sum needs a measure (the amount field to add up)");
    out.measure = parseFieldRef(r.measure, "aggregate.measure");
  } else if (r.measure !== undefined) fail("aggregate.measure is only used with sum");
  if (fn === "distinctCount") {
    if (r.distinctOn === undefined) fail("aggregate distinctCount needs distinctOn (the field whose different values are counted)");
    out.distinctOn = parseFieldRef(r.distinctOn, "aggregate.distinctOn");
  } else if (r.distinctOn !== undefined) fail("aggregate.distinctOn is only used with distinctCount");
  if (fn !== "sum" && !Number.isInteger(threshold)) fail(`aggregate ${fn} counts events, so the threshold must be a whole number`);
  if (r.filter !== undefined) {
    const filter = parseChild(r.filter, depth + 1);
    if (containsAggregate(filter)) fail("aggregate.filter is judged one message at a time, so it cannot hold another aggregate");
    out.filter = filter;
  }
  return out;
}

/** The node's own number or date as a sortable number (dates as epoch ms). */
export function orderedValue(v: unknown): number {
  const n = Number(v);
  if (typeof v === "number" || (typeof v === "string" && v.trim() !== "" && Number.isFinite(n))) return n;
  return toEpochMs(String(v));
}

// ---- walk -------------------------------------------------------------------------------

/** One FieldRef found in a tree, with where it sits (a JSON-pointer-like path). */
export type FoundRef = { at: string; role: string; ref: FieldRef; node: Condition };

/** Every FieldRef in the tree, in document order. Legacy leaves have none (they use `field`). */
export function collectFieldRefs(node: Condition, at = ""): FoundRef[] {
  const n = node as Record<string, unknown>;
  const out: FoundRef[] = [];
  if (n.kind === "compare") {
    const c = node as CompareCondition;
    out.push({ at, role: "path", ref: c.path, node });
    if (c.otherPath) out.push({ at, role: "otherPath", ref: c.otherPath, node });
  } else if (n.kind === "geography") {
    (node as GeographyCondition).paths.forEach((ref, i) => out.push({ at, role: `paths[${i}]`, ref, node }));
  } else if (n.kind === "aggregate") {
    const a = node as AggregateCondition;
    a.groupBy.forEach((ref, i) => out.push({ at, role: `groupBy[${i}]`, ref, node }));
    if (a.measure) out.push({ at, role: "measure", ref: a.measure, node });
    if (a.distinctOn) out.push({ at, role: "distinctOn", ref: a.distinctOn, node });
    if (a.filter) out.push(...collectFieldRefs(a.filter, `${at}/filter`));
  }
  const key = Array.isArray(n.children) ? "children" : "conditions";
  childrenOf(node).forEach((child, i) => out.push(...collectFieldRefs(child, `${at}/${key}/${i}`)));
  return out;
}

/** Every leaf (legacy or Wave 1) with its pointer, in document order; aggregate filters included. */
export function collectLeaves(node: Condition, at = ""): Array<{ at: string; node: Condition }> {
  if (groupOp(node)) {
    const key = Array.isArray((node as CompositeCondition).children) ? "children" : "conditions";
    return childrenOf(node).flatMap((child, i) => collectLeaves(child, `${at}/${key}/${i}`));
  }
  const out = [{ at, node }];
  const filter = (node as AggregateCondition).kind === "aggregate" ? (node as AggregateCondition).filter : undefined;
  if (filter) out.push(...collectLeaves(filter, `${at}/filter`));
  return out;
}

/** True when the tree holds an aggregate leaf (so it must be judged over a sequence). */
export function hasAggregate(node: Condition): boolean {
  return containsAggregate(node);
}

// ---- evaluate ---------------------------------------------------------------------------

/** What decided a result: the leaf, the boundary it was tested against, and what it saw. */
export type LeafTrace = { at: string; kind: string; operator?: string; boundary?: unknown; observed?: unknown; missing?: boolean };

/** One node's three-valued result and the leaf that decided it. */
export type Outcome = { value: Truth; decidedBy?: LeafTrace };

/** One aggregate's result for the message being judged (from sequence.ts). */
export type AggregateResult = { value: Truth; observed: number | null; missing: boolean };

/** Everything evaluation needs besides the message. */
export type EvalContext = {
  catalog: FieldCatalog;
  nullPolicy: NullPolicy;
  /** conditionTree.ts's legacy leaf evaluator, so legacy leaves keep their exact behaviour. */
  legacyLeaf: (condition: Condition, fields: Record<string, unknown>) => boolean;
  /** The aggregate results for the current message, by node pointer (sequence.ts fills it). */
  aggregateAt?: (at: string, node: AggregateCondition) => AggregateResult;
};

/** The truth a missing value turns into under the rule's null policy. */
export function missingTruth(policy: NullPolicy): Truth {
  return policy === "true" ? true : policy === "false" ? false : null;
}

/** A pattern only ever runs on the first this-many characters of a value. */
const REGEX_INPUT_LIMIT = 2000;

const NUMERIC_TYPES = new Set(["amount", "number", "decimal", "integer", "int", "long", "double", "float", "percent", "quantity"]);
const DATE_TYPES = new Set(["date", "datetime", "date-time", "isodate", "isodatetime"]);

function fieldKind(ref: FieldRef, ctx: EvalContext): "number" | "date" | "text" | null {
  const entry = resolveFieldRef(ref, ctx.catalog);
  if (!entry) return null;
  const t = String(entry.type || "").toLowerCase();
  if (NUMERIC_TYPES.has(t)) return "number";
  if (DATE_TYPES.has(t)) return "date";
  return "text";
}

/** Applies the text clean-ups in their fixed order. caseSensitive false adds casefold. */
export function normalizeText(value: unknown, normalize: CompareCondition["normalize"] = [], caseSensitive = true): string {
  let s = String(value ?? "");
  const steps = new Set(normalize);
  if (!caseSensitive) steps.add("casefold");
  if (steps.has("trim")) s = s.trim();
  if (steps.has("casefold")) s = s.toLowerCase();
  if (steps.has("stripDiacritics")) s = s.normalize("NFD").replace(/\p{M}+/gu, "");
  if (steps.has("collapseWs")) s = s.replace(/\s+/g, " ");
  return s;
}

function asNumber(v: unknown): number {
  if (typeof v === "number") return v;
  const s = String(v ?? "").trim();
  return s === "" ? NaN : Number(s);
}

function ordered(v: unknown, kind: "number" | "date"): number {
  return kind === "number" ? asNumber(v) : toEpochMs(String(v ?? ""));
}

/** Which ordering a compare uses: the field's type when known, else what the operands look like. */
function orderingKind(c: CompareCondition, ctx: EvalContext, observed: unknown): "number" | "date" {
  const kind = fieldKind(c.path, ctx);
  if (kind === "number" || kind === "date") return kind;
  const operand = c.values?.[0] ?? c.value;
  if (operand !== undefined && Number.isFinite(asNumber(operand))) return "number";
  if (operand === undefined && Number.isFinite(asNumber(observed))) return "number";
  return "date";
}

/** The two bounds of a between / notBetween condition. */
function betweenBounds(c: CompareCondition): [unknown, unknown] {
  const values = defined(c.values, "the between bounds");
  return [values[0], values[1]];
}

function compareOne(c: CompareCondition, observed: unknown, other: unknown, ctx: EvalContext): Truth {
  const op = c.operator;
  if ((ORDERING_OPERATORS as readonly string[]).includes(op)) {
    const kind = orderingKind(c, ctx, observed);
    const x = ordered(observed, kind);
    if (!Number.isFinite(x)) return null; // an unreadable number or date counts as missing
    if (op === "between" || op === "notBetween") {
      const [boundLow, boundHigh] = betweenBounds(c);
      const lo = ordered(boundLow, kind);
      const hi = ordered(boundHigh, kind);
      const inside = x >= lo && x <= hi;
      return op === "between" ? inside : !inside;
    }
    const y = ordered(c.otherPath ? other : c.value, kind);
    if (!Number.isFinite(y)) return null;
    if (op === "gt") return x > y;
    if (op === "gte") return x >= y;
    if (op === "lt") return x < y;
    return x <= y;
  }
  const numeric = fieldKind(c.path, ctx) === "number";
  const same = (a: unknown, b: unknown) => {
    if (numeric && Number.isFinite(asNumber(a)) && Number.isFinite(asNumber(b))) return asNumber(a) === asNumber(b);
    return normalizeText(a, c.normalize, c.caseSensitive !== false) === normalizeText(b, c.normalize, c.caseSensitive !== false);
  };
  if (op === "eq") return same(observed, c.otherPath ? other : c.value);
  if (op === "ne") return !same(observed, c.otherPath ? other : c.value);
  if (op === "in") return (c.values || []).some((v) => same(observed, v));
  if (op === "notIn") return !(c.values || []).some((v) => same(observed, v));
  const text = normalizeText(observed, c.normalize, c.caseSensitive !== false);
  const wanted = normalizeText(c.otherPath ? other : c.value, c.normalize, c.caseSensitive !== false);
  if (op === "contains") return text.includes(wanted);
  if (op === "startsWith") return text.startsWith(wanted);
  // regex: the value is cleaned (trim, stripDiacritics, collapseWs) and matched. Case-folding
  // (casefold, or caseSensitive false) becomes the pattern's i flag instead of lower-casing the
  // value, so an upper-case pattern such as ^GB still matches. Only the first
  // REGEX_INPUT_LIMIT characters are tested, which bounds the time one value can take.
  const fold = c.caseSensitive === false || (c.normalize || []).includes("casefold");
  const steps = (c.normalize || []).filter((n) => n !== "casefold");
  return new RegExp(String(c.value), fold ? "iu" : "u").test(normalizeText(observed, steps, true).slice(0, REGEX_INPUT_LIMIT));
}

function evaluateCompare(c: CompareCondition, message: RuleMessage, ctx: EvalContext, at: string): Outcome {
  const values = readValues(c.path, message, ctx.catalog);
  const trace: LeafTrace = { at, kind: "compare", operator: c.operator, boundary: c.values ?? c.value ?? (c.otherPath ? { otherPath: c.otherPath.xpath } : undefined), observed: values.length <= 1 ? values[0] : values };
  if (c.operator === "exists" || c.operator === "notExists") {
    const present = values.length > 0;
    return { value: c.operator === "exists" ? present : !present, decidedBy: { ...trace, missing: !present } };
  }
  let other: unknown;
  if (c.otherPath) {
    const others = readValues(c.otherPath, message, ctx.catalog);
    if (!others.length) return { value: missingTruth(ctx.nullPolicy), decidedBy: { ...trace, missing: true } };
    other = others[0];
  }
  // null here means nothing to judge (no value) or a value that cannot be read as the
  // operator needs (text where a number is expected): both are treated as missing.
  const result = applyQuantifier(values, c.path.quantifier, (v) => compareOne(c, v, other, ctx));
  if (result === null) return { value: missingTruth(ctx.nullPolicy), decidedBy: { ...trace, missing: true } };
  return { value: result, decidedBy: trace };
}

/**
 * geography is true when any listed path points at a listed code (each path's own quantifier
 * decides over its repeating values), false when values were read and none points there, and
 * the null policy when none of the paths holds a value.
 */
function evaluateGeography(g: GeographyCondition, message: RuleMessage, ctx: EvalContext, at: string): Outcome {
  const observed: unknown[] = [];
  for (const ref of g.paths) {
    const values = readValues(ref, message, ctx.catalog);
    if (!values.length) continue;
    observed.push(...values);
    const field = { type: resolveFieldRef(ref, ctx.catalog)?.type, element: normalizeXPath(ref.xpath).split("/").pop()?.replace(/\[.*$/, "") };
    const options = { ...g, field };
    const matchOf = (v: unknown) => geographyMatch(v, g.values, options);
    if (applyQuantifier(values, ref.quantifier, (v) => matchOf(v) !== null) === true) {
      const hit = defined(values.map(matchOf).find(Boolean), "a matching geography value");
      return { value: true, decidedBy: { at, kind: "geography", operator: hit.how, boundary: g.values, observed: hit.matched } };
    }
  }
  if (!observed.length) return { value: missingTruth(ctx.nullPolicy), decidedBy: { at, kind: "geography", boundary: g.values, missing: true } };
  return { value: false, decidedBy: { at, kind: "geography", boundary: g.values, observed } };
}

/**
 * Evaluates any node against one message, three-valued. A group uses Kleene logic:
 * all is false when a child is false, unknown when a child is unknown, else true; any is
 * true when a child is true, unknown when a child is unknown, else false; not(unknown) is
 * unknown; atLeast(k) is true at k true children, false when even the unknown ones could not
 * reach k, else unknown.
 */
export function evaluateNode(node: Condition, message: RuleMessage, ctx: EvalContext, at = ""): Outcome {
  const op = groupOp(node);
  if (op) {
    const key = Array.isArray((node as CompositeCondition).children) ? "children" : "conditions";
    const results = childrenOf(node).map((child, i) => evaluateNode(child, message, ctx, `${at}/${key}/${i}`));
    const pick = (value: Truth) => results.find((r) => r.value === value)?.decidedBy;
    if (op === "not") {
      const r = results[0] ?? { value: null };
      return { value: r.value === null ? null : !r.value, decidedBy: r.decidedBy };
    }
    if (op === "all") {
      if (results.some((r) => r.value === false)) return { value: false, decidedBy: pick(false) };
      if (results.some((r) => r.value === null)) return { value: null, decidedBy: pick(null) };
      return { value: true, decidedBy: results.at(-1)?.decidedBy };
    }
    if (op === "any") {
      if (results.some((r) => r.value === true)) return { value: true, decidedBy: pick(true) };
      if (results.some((r) => r.value === null)) return { value: null, decidedBy: pick(null) };
      return { value: false, decidedBy: results.at(-1)?.decidedBy };
    }
    const k = (node as CompositeCondition).k ?? 1;
    const yes = results.filter((r) => r.value === true).length;
    const maybe = results.filter((r) => r.value === null).length;
    if (yes >= k) return { value: true, decidedBy: pick(true) };
    if (yes + maybe < k) return { value: false, decidedBy: pick(false) };
    return { value: null, decidedBy: pick(null) };
  }
  const kind = String((node as LegacyCondition).kind || "");
  if (kind === "compare") return evaluateCompare(node as CompareCondition, message, ctx, at);
  if (kind === "geography") return evaluateGeography(node as GeographyCondition, message, ctx, at);
  if (kind === "aggregate") {
    const a = node as AggregateCondition;
    const result = ctx.aggregateAt ? ctx.aggregateAt(at, a) : { value: null as Truth, observed: null, missing: true };
    return { value: result.value, decidedBy: { at, kind: "aggregate", operator: a.operator, boundary: a.threshold, observed: result.observed, missing: result.missing || undefined } };
  }
  if (isLegacyLeafKind(kind)) {
    const leaf = node as LegacyCondition;
    return { value: ctx.legacyLeaf(node, message.fields || {}), decidedBy: { at, kind, operator: kind, boundary: leaf.values ?? leaf.value, observed: (message.fields || {})[leaf.field || (kind === "amount_gte" ? "instdAmt" : "cdtrCtry")] } };
  }
  return { value: false, decidedBy: { at, kind } };
}

// ---- describe -----------------------------------------------------------------------------

/** A short, readable form of a path for the DSL and the explanation. */
export function shortPath(ref: FieldRef | undefined): string {
  if (!ref) return "?";
  const path = normalizeXPath(ref.xpath) || ref.fieldId || "?";
  const q = ref.quantifier && ref.quantifier !== "any" ? `${ref.quantifier} of ` : "";
  return q + path;
}

const OP_SYMBOL: Record<string, string> = { eq: "=", ne: "!=", gt: ">", gte: ">=", lt: "<", lte: "<=" };
const quote = (v: unknown) => (typeof v === "number" ? String(v) : JSON.stringify(String(v)));

function compareDsl(c: CompareCondition): string {
  let subject = shortPath(c.path);
  const steps = [...(c.normalize || [])];
  if (c.caseSensitive === false && !steps.includes("casefold")) steps.push("casefold");
  for (const step of steps) subject = `${step}(${subject})`;
  const rhs = c.otherPath ? shortPath(c.otherPath) : quote(c.value);
  switch (c.operator) {
    case "exists": return `${subject} exists`;
    case "notExists": return `${subject} does not exist`;
    case "in": return `${subject} in [${(c.values || []).map(quote).join(", ")}]`;
    case "notIn": return `${subject} not in [${(c.values || []).map(quote).join(", ")}]`;
    case "between": { const [from, to] = betweenBounds(c); return `${subject} between ${quote(from)} and ${quote(to)} (both ends included)`; }
    case "notBetween": { const [from, to] = betweenBounds(c); return `${subject} not between ${quote(from)} and ${quote(to)} (both ends excluded)`; }
    case "contains": return `${subject} contains ${rhs}`;
    case "startsWith": return `${subject} starts with ${rhs}`;
    case "regex": return `${subject} matches /${String(c.value)}/${c.caseSensitive === false ? "i" : ""}`;
    default: return `${subject} ${OP_SYMBOL[c.operator]} ${rhs}`;
  }
}

function aggregateDsl(a: AggregateCondition, legacyDsl: (n: Condition) => string): string {
  const what = a.function === "count" ? "count(events)" : a.function === "sum" ? `sum(${shortPath(a.measure)})` : `distinct count(${shortPath(a.distinctOn)})`;
  const where = a.filter ? ` where ${nodeDsl(a.filter, legacyDsl)}` : "";
  const by = a.groupBy.map(shortPath).join(", ");
  const w = a.window;
  const span = w.type === "calendar" ? `calendar ${w.length} in ${w.calendar === "businessDay" ? "business days" : "calendar days"}` : `${w.type} ${w.length}`;
  return `${what}${where} per ${by} over ${span} (${w.timezone}, ${a.includeCurrent ? "including" : "excluding"} this event) ${OP_SYMBOL[a.operator] || a.operator} ${a.threshold}`;
}

/** The read-only DSL form of a condition, for lining up against a production rule's text. */
export function nodeDsl(node: Condition, legacyDsl: (n: Condition) => string, indent = ""): string {
  const op = groupOp(node);
  if (op) {
    const inner = indent + "  ";
    const kids = childrenOf(node).map((c) => inner + nodeDsl(c, legacyDsl, inner)).join(",\n");
    const head = op === "atLeast" ? `AT LEAST ${(node as CompositeCondition).k} OF` : op.toUpperCase();
    return `${head}(\n${kids}\n${indent})`;
  }
  const kind = (node as LegacyCondition).kind;
  if (kind === "compare") return compareDsl(node as CompareCondition);
  if (kind === "geography") {
    const g = node as GeographyCondition;
    return `country of (${g.paths.map(shortPath).join(", ")}) in [${g.values.join(", ")}]${g.includeSpellingVariants ? " including spelling variants" : ""}`;
  }
  if (kind === "aggregate") return aggregateDsl(node as AggregateCondition, legacyDsl);
  return legacyDsl(node);
}

/** A plain-English sentence for a Wave 1 leaf (ruleCanvas.ts explainCondition() delegates here). */
export function explainWave1Leaf(node: Condition, explainChild: (n: Condition) => string): string {
  const kind = (node as LegacyCondition).kind;
  if (kind === "compare") return `Fire when ${compareDsl(node as CompareCondition)}.`;
  if (kind === "geography") {
    const g = node as GeographyCondition;
    return `Fire when any of ${g.paths.map(shortPath).join(", ")} points at ${g.values.join(", ")}${g.includeSpellingVariants ? ", including spelling variants of those names" : ""}.`;
  }
  const a = node as AggregateCondition;
  const filter = a.filter ? ` (counting only events where ${explainChild(a.filter).replace(/^Fire when /, "").replace(/\.$/, "")})` : "";
  return `Fire when ${aggregateDsl({ ...a, filter: undefined }, () => "")}${filter}.`;
}

/** A plain-English group sentence for a Wave 1 group. */
export function explainWave1Group(node: CompositeCondition, explainChild: (n: Condition) => string): string {
  const parts = node.children.map(explainChild);
  if (node.op === "not") return `NOT (${parts[0]})`;
  if (node.op === "atLeast") return `AT LEAST ${node.k} OF (${parts.join("; ")})`;
  return "(" + parts.join(node.op === "all" ? " AND " : " OR ") + ")";
}

/**
 * The Wave 1 reading of a legacy leaf, for the planner and the report. Evaluation never uses
 * it (legacy leaves keep their own code); it only lets new code reason about old rules:
 * amount_gte -> compare gte, country_in / country_not_in -> compare in / notIn,
 * field_equals -> compare eq. Note the one difference: a legacy country_not_in on a missing
 * field is true, where compare notIn applies the rule's null policy.
 */
export function legacyToCanonical(node: LegacyCondition): CompareCondition | null {
  const kind = node.kind;
  if (kind === "amount_gte") return { kind: "compare", path: { xpath: "", fieldId: node.field || "instdAmt", quantifier: "any" }, operator: "gte", value: Number(node.value) };
  if (kind === "country_in" || kind === "country_not_in") return { kind: "compare", path: { xpath: "", fieldId: node.field || "cdtrCtry", quantifier: "any" }, operator: kind === "country_in" ? "in" : "notIn", values: (node.values || []).map(String) };
  if (kind === "field_equals") return { kind: "compare", path: { xpath: "", fieldId: node.field || "", quantifier: "any" }, operator: "eq", value: node.value === undefined ? "" : node.value };
  return null;
}

/** Folded text, re-exported for callers that compare names the way geography does. */
export {};
