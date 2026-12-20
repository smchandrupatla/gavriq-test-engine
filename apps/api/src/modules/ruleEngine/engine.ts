/**
 * Rule engine facade: the entry points the rest of the API uses to judge, describe and check
 * a rule. It wires conditionTree.ts's legacy leaf code into the Wave 1 evaluator, so a tree
 * may mix legacy leaves and Wave 1 kinds.
 *
 *  - evaluateRuleOnMessage()   one message (an aggregate sees a sequence of just that one);
 *  - evaluateRuleOnSequence()  an ordered set of messages with event times (sequence.ts);
 *  - ruleDsl()                 the read-only "{action} if {condition}" text;
 *  - fieldCatalogFrom*()       the fields a rule may read, from a message type or a definition;
 *  - ruleFieldProblems()       why a rule could never match (unresolved paths, wrong types).
 */
import { defined } from "../../kernel/assert.ts";
import { evaluateTree } from "../conditionTree.ts";
import {
  collectFieldRefs,
  evaluateNode,
  hasAggregate,
  nodeDsl,
  type CompareCondition,
  type Condition,
  type EvalContext,
  type LegacyCondition,
  type NullPolicy,
  type Outcome,
} from "./conditions.ts";
import { resolveFieldRef, type FieldCatalog, type FieldCatalogEntry, type RuleMessage } from "./fieldRef.ts";
import { NULL_POLICIES, ORDERING_OPERATORS } from "./kinds.ts";
import { evaluateSequence, type SequenceOutcome } from "./sequence.ts";
import { toEpochMs } from "./time.ts";

/** What the engine needs to know about a rule. */
export type RuleSpec = { condition: Condition; nullPolicy?: NullPolicy | string | null; catalog?: FieldCatalog };

/** The rule's null policy, defaulting to false for a rule saved before null policies existed. */
export function nullPolicyOf(value: unknown): NullPolicy {
  return (NULL_POLICIES as readonly string[]).includes(String(value)) ? (String(value) as NullPolicy) : "false";
}

function contextOf(rule: RuleSpec): Omit<EvalContext, "aggregateAt"> {
  return {
    catalog: rule.catalog || [],
    nullPolicy: nullPolicyOf(rule.nullPolicy),
    legacyLeaf: (condition, fields) => evaluateTree(condition, fields),
  };
}

/** Judges one message. A rule with an aggregate is judged as a sequence of that one message. */
export function evaluateRuleOnMessage(rule: RuleSpec, message: RuleMessage): Outcome {
  if (hasAggregate(rule.condition)) {
    const only = defined(evaluateSequence(rule.condition, [message], contextOf(rule))[0], "the single-message outcome");
    return { value: only.value, decidedBy: only.decidedBy };
  }
  return evaluateNode(rule.condition, message, contextOf(rule));
}

/** Judges an ordered set of messages; one outcome per message, in the order given. */
export function evaluateRuleOnSequence(rule: RuleSpec, messages: RuleMessage[]): SequenceOutcome[] {
  return evaluateSequence(rule.condition, messages, contextOf(rule));
}

function legacyDsl(node: Condition): string {
  const n = node as LegacyCondition;
  if (n.kind === "amount_gte") return `${n.field || "instdAmt"} >= ${Number(n.value)}`;
  if (n.kind === "country_in") return `${n.field || "cdtrCtry"} in [${(n.values || []).join(", ")}]`;
  if (n.kind === "country_not_in") return `${n.field || "cdtrCtry"} not in [${(n.values || []).join(", ")}]`;
  if (n.kind === "field_equals") return `${n.field || "?"} = ${JSON.stringify(String(n.value ?? ""))}`;
  return String(n.kind || "?");
}

/**
 * The read-only DSL preview: `ALERT <severity> <category> if <condition>`, then the null policy
 * when it is not the default. Meant to be read beside the production rule's own text.
 */
export function ruleDsl(rule: { name?: string; category?: string; severity?: string; condition: Condition; nullPolicy?: unknown }): string {
  const action = `ALERT ${String(rule.severity || "medium").toLowerCase()} ${String(rule.category || "rule").toLowerCase()}`;
  const policy = nullPolicyOf(rule.nullPolicy);
  const tail = policy === "false" ? "" : `\n(missing values: ${policy})`;
  return `${action} if ${nodeDsl(rule.condition, legacyDsl)}${tail}`;
}

/** True when an element may occur more than once ("[0..*]", "1..n", "unbounded", "[1..3]"). */
export function isRepeating(occurs: unknown): boolean {
  const text = String(occurs ?? "");
  const m = /\.\.\s*([0-9]+|\*|n|unbounded)/i.exec(text);
  if (!m) return false;
  const bound = m[1];
  return bound !== undefined && !/^[01]$/.test(bound);
}

/** The field catalogue of a catalogue message type (catalogue.ts getMessageType() output). */
export function fieldCatalogFromMessageType(type: { fields?: Array<Record<string, unknown>> }): FieldCatalog {
  return (type.fields || []).map((f) => {
    const constraints = (f.constraints && typeof f.constraints === "object" ? f.constraints : {}) as { enum?: unknown };
    const entry: FieldCatalogEntry = { fieldId: String(f.id ?? f.field_key ?? ""), xpath: String(f.xpath ?? ""), type: String(f.type ?? f.data_type ?? "text"), label: f.label ? String(f.label) : undefined, repeating: isRepeating(f.occurs) };
    if (Array.isArray(constraints.enum) && constraints.enum.length) entry.enumeration = constraints.enum.map(String);
    return entry;
  }).filter((e) => e.fieldId && e.xpath);
}

/** The field catalogue of a saved message definition (messageDefinitions.ts SavedDefinition). */
export function fieldCatalogFromDefinition(definition: { fields?: Array<Record<string, unknown>> }): FieldCatalog {
  return (definition.fields || []).map((f) => {
    const entry: FieldCatalogEntry = { fieldId: String(f.id ?? ""), xpath: String(f.path ?? f.xpath ?? ""), type: String(f.type ?? "text"), label: f.label ? String(f.label) : f.name ? String(f.name) : undefined, repeating: isRepeating(f.occurs) };
    if (Array.isArray(f.enumeration) && f.enumeration.length) entry.enumeration = (f.enumeration as unknown[]).map(String);
    return entry;
  }).filter((e) => e.fieldId && e.xpath);
}

const NUMERIC = new Set(["amount", "number", "decimal", "integer", "int", "long", "double", "float", "percent", "quantity"]);
const DATES = new Set(["date", "datetime", "date-time", "isodate", "isodatetime"]);
const kindOf = (entry: FieldCatalogEntry) => (NUMERIC.has(entry.type.toLowerCase()) ? "number" : DATES.has(entry.type.toLowerCase()) ? "date" : "text");

/**
 * Why the rule could never match against this catalogue, one sentence per problem (empty when
 * it is fine): a FieldRef that resolves to no field, an ordering operator on a text field, a
 * value of the wrong type, a sum over a non-number, or an eq / in whose values the field's own
 * list of allowed codes never holds.
 */
export function ruleFieldProblems(condition: Condition, catalog: FieldCatalog): string[] {
  const problems: string[] = [];
  for (const found of collectFieldRefs(condition)) {
    const entry = resolveFieldRef(found.ref, catalog);
    const where = `${found.at || "/"} ${found.role}`;
    if (!entry) {
      problems.push(`${where}: no field at ${found.ref.xpath || found.ref.fieldId} in this message type`);
      continue;
    }
    const node = found.node as Omit<CompareCondition, "kind"> & { kind: string; function?: string };
    const kind = kindOf(entry);
    if (node.kind === "compare" && found.role === "path") {
      if ((ORDERING_OPERATORS as readonly string[]).includes(node.operator) && kind === "text") {
        problems.push(`${where}: ${node.operator} needs a number or date field, but ${entry.label || entry.fieldId} holds text`);
      }
      const operands = node.values ?? (node.value !== undefined ? [node.value] : []);
      if (kind === "number" && (ORDERING_OPERATORS as readonly string[]).includes(node.operator) && operands.some((v) => !Number.isFinite(Number(v)))) {
        problems.push(`${where}: ${entry.label || entry.fieldId} holds a number, so the value must be a number`);
      }
      if (kind === "date" && (ORDERING_OPERATORS as readonly string[]).includes(node.operator) && operands.some((v) => typeof v !== "string" || !Number.isFinite(toEpochMs(v)))) {
        problems.push(`${where}: ${entry.label || entry.fieldId} holds a date, so the value must be a date`);
      }
      if (entry.enumeration && (node.operator === "eq" || node.operator === "in") && node.caseSensitive !== false && !(node.normalize || []).length) {
        const allowed = new Set(entry.enumeration);
        if (operands.length && !operands.some((v) => allowed.has(String(v)))) {
          problems.push(`${where}: ${entry.label || entry.fieldId} only holds ${entry.enumeration.slice(0, 12).join(", ")}${entry.enumeration.length > 12 ? ", ..." : ""}, so this can never match`);
        }
      }
    }
    if (node.kind === "aggregate" && found.role === "measure" && kind !== "number") {
      problems.push(`${where}: sum needs a number field, but ${entry.label || entry.fieldId} holds ${kind === "date" ? "a date" : "text"}`);
    }
  }
  return problems;
}
