/** Shared all/any/not wrappers over leaf DetectionCondition kinds. */
import { LEGACY_LEAF_KINDS as LEAF_KINDS, unknownKindMessage } from "./ruleEngine/kinds.ts";
import { evaluateNode, isWave1Node, parseWave1Node, type Condition, type LegacyCondition } from "./ruleEngine/conditions.ts";

// The kind lists live in ruleEngine/kinds.ts, the one source of truth for every condition kind
// (Rule Bench Phase 2). These names stay exported for the callers that already import them.

/**
 * Deepest all/any/not nesting a condition tree may have. parseCondition() refuses a deeper tree,
 * so the trees that evaluateTree() and the explainers later walk are bounded too. Shared by saved
 * detection rules (POST /api/v1/rules) and the Rule Canvas compiler (OWASP API4; pentest
 * 2026-10-19: a deeply nested tree overflowed the call stack).
 */
export const MAX_CONDITION_DEPTH = 100;

/** Most conditions (leaves plus all/any/not wrappers) one tree may hold; see MAX_CONDITION_DEPTH. */
export const MAX_CONDITION_NODES = 2000;

const isScalar = (v: unknown) => v === null || v === undefined || ["string", "number", "boolean"].includes(typeof v);

/**
 * Throws validation_failed unless every property of a leaf condition is text, a number or a
 * boolean, and `values` (when present) is a list of those. A stored leaf therefore stays flat, so
 * the tree limits above bound a whole condition's depth and size, not just its all/any/not shape.
 */
export function assertFlatLeaf(raw: unknown): void {
  for (const [key, v] of Object.entries((raw ?? {}) as Record<string, unknown>)) {
    const ok = key === "values" ? v === undefined || (Array.isArray(v) && v.every(isScalar)) : isScalar(v);
    if (!ok) {
      throw Object.assign(new Error(`condition ${key} must be ${key === "values" ? "a list of " : ""}text or numbers`), { code: "validation_failed" });
    }
  }
}

/**
 * Validates a raw condition tree and returns it in canonical form. Throws an error with code
 * "validation_failed" for an unknown kind, a wrong number of children, a tree nested deeper than
 * MAX_CONDITION_DEPTH, or one with more than MAX_CONDITION_NODES conditions.
 */
export function parseCondition(raw: unknown): Condition {
  return parseAt(raw, 1, { left: MAX_CONDITION_NODES });
}

function parseAt(raw: unknown, depth: number, budget: { left: number }): Condition {
  if (depth > MAX_CONDITION_DEPTH) {
    throw Object.assign(new Error(`condition is nested too deeply (limit ${MAX_CONDITION_DEPTH} levels)`), { code: "validation_failed" });
  }
  if (--budget.left < 0) {
    throw Object.assign(new Error(`condition has too many parts (limit ${MAX_CONDITION_NODES})`), { code: "validation_failed" });
  }
  // Wave 1 groups ({ op, children }) and leaves (compare, geography, aggregate) are validated by
  // ruleEngine/conditions.ts. Their children come back through parseAt, so the depth and size
  // limits above cover the whole tree.
  if (isWave1Node(raw)) return parseWave1Node(raw, depth, (child, childDepth) => parseAt(child, childDepth, budget));
  const leaf = (raw ?? {}) as Partial<LegacyCondition>;
  const kind = String(leaf.kind || "");
  const children = () => (Array.isArray(leaf.conditions) ? leaf.conditions.map((c) => parseAt(c, depth + 1, budget)) : []);
  if (kind === "all" || kind === "any") {
    const conditions = children();
    if (conditions.length < 2) throw Object.assign(new Error("all/any requires two or more conditions"), { code: "validation_failed" });
    return { kind, conditions };
  }
  if (kind === "not") {
    const conditions = children();
    if (conditions.length !== 1) throw Object.assign(new Error("not requires exactly one child condition"), { code: "validation_failed" });
    return { kind, conditions };
  }
  if (!LEAF_KINDS.includes(kind as (typeof LEAF_KINDS)[number])) {
    throw Object.assign(new Error(unknownKindMessage()), { code: "validation_failed" });
  }
  if ((kind === "country_in" || kind === "country_not_in") && !(Array.isArray(leaf.values) && leaf.values.length)) {
    throw Object.assign(new Error(`${kind} requires one or more values`), { code: "validation_failed" });
  }
  assertFlatLeaf(raw);
  return leaf as LegacyCondition;
}

/**
 * Judges one field-keyed message. Wave 1 nodes are judged by ruleEngine/conditions.ts with the
 * default null policy (a missing field never matches). An aggregate needs a sequence of
 * messages with event times, so on one message alone it never matches here: use
 * ruleEngine/engine.ts evaluateRuleOnSequence() for velocity rules.
 */
export function evaluateTree(raw: unknown, payload: Record<string, unknown>): boolean {
  const condition = raw as Partial<LegacyCondition> | null | undefined;
  if (isWave1Node(raw)) return evaluateNode(raw as Condition, { fields: payload }, { catalog: [], nullPolicy: "false", legacyLeaf: evaluateTree }).value === true;
  if (condition?.kind === "all") return (condition.conditions || []).every((c) => evaluateTree(c, payload));
  if (condition?.kind === "any") return (condition.conditions || []).some((c) => evaluateTree(c, payload));
  if (condition?.kind === "not") return !evaluateTree((condition.conditions || [])[0], payload);
  if (condition?.kind === "amount_gte") return Number(payload[condition.field || "instdAmt"]) >= Number(condition.value);
  const country = String(payload[condition?.field || "cdtrCtry"] ?? "");
  if (condition?.kind === "country_in") return (condition.values || []).map(String).includes(country);
  if (condition?.kind === "country_not_in") return !(condition.values || []).map(String).includes(country);
  return String(payload[condition?.field || ""] ?? "") === String(condition?.value ?? "");
}
