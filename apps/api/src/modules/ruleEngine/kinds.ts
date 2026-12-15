/**
 * The one list of every condition kind, operator and option a Rule Bench rule may use.
 *
 * Before Rule Bench Phase 2, six files each kept their own copy of the condition kinds
 * (conditionTree.ts, detectionRules.ts, ruleCanvas.ts, consoleBind.ts, registerRuleCanvas.ts
 * and dmnExport.ts), and the copies had already drifted apart (some listed country_not_in,
 * some did not). Every one of them now reads from here.
 *
 * Two generations of kinds live side by side:
 *  - the four legacy leaves (amount_gte, country_in, country_not_in, field_equals) with their
 *    legacy all/any/not wrapper `{ kind, conditions }`. Saved rules use them, so they keep
 *    working exactly as before (see conditionTree.ts);
 *  - the Wave 1 model: `{ op: all|any|not|atLeast, k?, children }` composition over the leaves
 *    compare, geography and aggregate, each reading a FieldRef (a path into the message).
 *
 * Wave 2 kinds (fuzzy name match, identifier match, ownership graph, deviation from a
 * baseline, sequences) are deliberately absent; see docs/rules/RULE-BENCH-WAVE2-BACKLOG.md.
 */

/** The four leaves every rule saved before Phase 2 uses. */
export const LEGACY_LEAF_KINDS = ["amount_gte", "country_in", "country_not_in", "field_equals"] as const;
/** The legacy wrapper kinds: `{ kind: "all" | "any" | "not", conditions: [...] }`. */
const LEGACY_COMPOSITE_KINDS = ["all", "any", "not"] as const;
/** The Wave 1 leaves: `{ kind: "compare" | "geography" | "aggregate", ... }`. */
export const WAVE1_LEAF_KINDS = ["compare", "geography", "aggregate"] as const;
/** The Wave 1 composition operators: `{ op: "all" | "any" | "not" | "atLeast", k?, children }`. */
export const COMPOSITE_OPS = ["all", "any", "not", "atLeast"] as const;
/** Every leaf kind a condition may name. */
export const ALL_LEAF_KINDS = [...LEGACY_LEAF_KINDS, ...WAVE1_LEAF_KINDS] as const;
/** Every value `condition.kind` may hold, leaf or legacy wrapper. */
export const ALL_CONDITION_KINDS = [...LEGACY_LEAF_KINDS, ...WAVE1_LEAF_KINDS, ...LEGACY_COMPOSITE_KINDS] as const;
/** The leaves the drag-and-drop Rule Canvas can draw today (its palette has a chip for each). */
export const CANVAS_LEAF_KINDS = ["amount_gte", "country_in", "field_equals"] as const;

/** compare operators. Each one's boundary rule is spelled out in COMPARE_OPERATOR_HELP. */
export const COMPARE_OPERATORS = [
  "eq", "ne", "gt", "gte", "lt", "lte", "between", "notBetween",
  "in", "notIn", "contains", "startsWith", "regex", "exists", "notExists",
] as const;
/** Operators that order values, so the field must hold a number or a date. */
export const ORDERING_OPERATORS = ["gt", "gte", "lt", "lte", "between", "notBetween"] as const;
/** Operators that read a list of values (`values`). */
export const LIST_OPERATORS = ["in", "notIn", "between", "notBetween"] as const;
/** Operators that test presence; they take no value and ignore the rule's null policy. */
export const PRESENCE_OPERATORS = ["exists", "notExists"] as const;

/** Plain-sentence meaning of each compare operator, including where its boundary falls. */
export const COMPARE_OPERATOR_HELP: Record<(typeof COMPARE_OPERATORS)[number], string> = {
  eq: "Matches when the value is the same as the given value.",
  ne: "Matches when the value is not the same as the given value.",
  gt: "Matches when the value is greater than the given value. The given value itself does not match.",
  gte: "Matches when the value is greater than or equal to the given value. The given value itself matches.",
  lt: "Matches when the value is less than the given value. The given value itself does not match.",
  lte: "Matches when the value is less than or equal to the given value. The given value itself matches.",
  between: "Matches when the value is from the low value to the high value. Both ends match.",
  notBetween: "Matches when the value is below the low value or above the high value. Both ends do not match.",
  in: "Matches when the value is one of the given values.",
  notIn: "Matches when the value is none of the given values.",
  contains: "Matches when the value contains the given text.",
  startsWith: "Matches when the value starts with the given text.",
  regex: "Matches when the value matches the given pattern.",
  exists: "Matches when the field has a value. The null policy does not apply.",
  notExists: "Matches when the field has no value. The null policy does not apply.",
};

/** Text clean-ups applied to both sides of a text comparison, in this order. */
export const NORMALIZERS = ["trim", "casefold", "stripDiacritics", "collapseWs"] as const;

/** Which value of a repeating element a FieldRef reads. */
export const QUANTIFIERS = ["any", "all", "first"] as const;

/** What a condition on a missing field evaluates to. */
export const NULL_POLICIES = ["false", "true", "unknown"] as const;

/** aggregate functions. */
export const AGGREGATE_FUNCTIONS = ["count", "sum", "distinctCount"] as const;
/** aggregate comparison operators against the threshold. */
export const AGGREGATE_OPERATORS = ["gt", "gte", "lt", "lte", "eq"] as const;
/** aggregate window types. */
export const WINDOW_TYPES = ["sliding", "tumbling", "calendar"] as const;
/** Day kinds a calendar window counts in. */
export const WINDOW_CALENDARS = ["calendarDay", "businessDay"] as const;

/** True when `kind` is one of the four legacy leaves. */
export function isLegacyLeafKind(kind: unknown): kind is (typeof LEGACY_LEAF_KINDS)[number] {
  return (LEGACY_LEAF_KINDS as readonly string[]).includes(String(kind));
}

/** True when `kind` is one of the Wave 1 leaves. */
export function isWave1LeafKind(kind: unknown): kind is (typeof WAVE1_LEAF_KINDS)[number] {
  return (WAVE1_LEAF_KINDS as readonly string[]).includes(String(kind));
}

/**
 * The message a refused unknown kind gets; lists every accepted kind once, from this module.
 * The legacy sentence comes first, word for word, because saved screens and the SIT suite
 * (sit/cases/73 RB22) already show and match it.
 */
export function unknownKindMessage(): string {
  return `condition.kind must be ${LEGACY_LEAF_KINDS.join(", ")}, ${LEGACY_COMPOSITE_KINDS.slice(0, -1).join(", ")}, or ${LEGACY_COMPOSITE_KINDS.at(-1)}, or one of ${WAVE1_LEAF_KINDS.join(", ")}. A group can also use op: ${COMPOSITE_OPS.join(", ")}.`;
}
