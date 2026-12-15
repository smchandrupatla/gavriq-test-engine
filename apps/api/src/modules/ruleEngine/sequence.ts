/**
 * The sequence evaluator: judges a rule over an ordered set of messages, each with its own
 * business time, and returns one outcome per message.
 *
 * An aggregate (velocity) condition cannot be judged one message at a time: "more than 10
 * payments to the same counterparty in 24 hours" needs the other payments. For every message
 * m, each aggregate in the rule is computed over the window that ends at m:
 *
 *  - order: messages are ordered by event time, ties kept in the order given. The events
 *    "before" m are the ones earlier in that order; later events never count toward m.
 *  - group: only events whose groupBy key equals m's key count. A message whose key is
 *    missing gets the rule's null policy for that aggregate.
 *  - window (kinds.ts WINDOW_TYPE_HELP):
 *      sliding   events with time t where t_m - length < t <= t_m. An event exactly one
 *                window length before m is outside: the lower edge is exclusive.
 *      tumbling  events in the same fixed block as m (blocks aligned to local midnight).
 *      calendar  events on m's day or the (n - 1) days before it, in calendar days or in
 *                business days (a weekend event counts toward the next Monday).
 *  - includeCurrent: whether m itself is in its own window.
 *  - filter: only events the filter judges true count (an unknown filter result does not
 *    count). The filter selects contributing events; it does not stop m from being judged.
 *  - value: count of events, sum of the measure (a missing or unreadable measure adds 0 and
 *    is not counted), or the number of different distinctOn values.
 *
 * A message with no readable event time cannot be placed in any window: its own aggregates
 * get the null policy and it never counts toward another message's window.
 */
import { defined } from "../../kernel/assert.ts";
import { collectLeaves, evaluateNode, missingTruth, type AggregateCondition, type AggregateResult, type Condition, type EvalContext, type LeafTrace, type Truth } from "./conditions.ts";
import { readValues, type RuleMessage } from "./fieldRef.ts";
import { businessDayNumber, localDayNumber, parseDuration, toEpochMs, tumblingBlock } from "./time.ts";

/** One message's result over the sequence. */
export type SequenceOutcome = {
  index: number;
  eventTime: string | null;
  value: Truth;
  fired: boolean;
  decidedBy?: LeafTrace;
  /** Each aggregate's value for this message, by node pointer ("" for a root aggregate). */
  aggregates: Record<string, AggregateResult>;
};

/** Most messages one sequence evaluation takes. */
export const MAX_SEQUENCE = 20_000;

type Placed = { index: number; ms: number; message: RuleMessage };

function keyOf(node: AggregateCondition, message: RuleMessage, ctx: EvalContext): string | null {
  const parts: string[] = [];
  for (const ref of node.groupBy) {
    const values = readValues(ref, message, ctx.catalog);
    if (!values.length) return null;
    parts.push(String(values[0]));
  }
  return parts.join("\u0000");
}

/** The window "position" of an event, so membership is a contiguous range in time order. */
function windowPosition(node: AggregateCondition, ms: number): number {
  const w = node.window;
  const length = parseDuration(w.length);
  if (w.type === "sliding") return ms;
  if (w.type === "tumbling") return tumblingBlock(ms, w.timezone, length.ms);
  return w.calendar === "businessDay" ? businessDayNumber(ms, w.timezone) : localDayNumber(ms, w.timezone);
}

/** True when an earlier event at `pos` is still inside the window that ends at `endPos`. */
function inWindow(node: AggregateCondition, pos: number, endPos: number): boolean {
  const w = node.window;
  if (w.type === "sliding") return pos > endPos - parseDuration(w.length).ms;
  if (w.type === "tumbling") return pos === endPos;
  const days = parseDuration(w.length).days ?? 1;
  return pos > endPos - days;
}

function compareThreshold(node: AggregateCondition, value: number): boolean {
  switch (node.operator) {
    case "gt": return value > node.threshold;
    case "gte": return value >= node.threshold;
    case "lt": return value < node.threshold;
    case "lte": return value <= node.threshold;
    default: return value === node.threshold;
  }
}

/**
 * Computes one aggregate for every message. Returns the results by input index. Within one
 * group the window's lower edge only moves forward, so a two-pointer sweep keeps this linear
 * in the group size.
 */
function computeAggregate(node: AggregateCondition, placed: Placed[], all: RuleMessage[], ctx: EvalContext): AggregateResult[] {
  const results: AggregateResult[] = all.map(() => ({ value: missingTruth(ctx.nullPolicy), observed: null, missing: true }));
  const groups = new Map<string, Placed[]>();
  for (const item of placed) {
    const key = keyOf(node, item.message, ctx);
    if (key === null) continue;
    let list = groups.get(key);
    if (!list) groups.set(key, (list = []));
    list.push(item);
  }
  const counts = (message: RuleMessage) => !node.filter || evaluateNode(node.filter, message, { ...ctx, aggregateAt: undefined }).value === true;
  const contribution = (message: RuleMessage): { add: number; distinct?: string } | null => {
    if (!counts(message)) return null;
    if (node.function === "sum") {
      const raw = readValues(defined(node.measure, "the sum measure"), message, ctx.catalog)[0];
      const n = typeof raw === "number" ? raw : Number(String(raw ?? "").trim());
      return Number.isFinite(n) && String(raw ?? "").trim() !== "" ? { add: n } : null;
    }
    if (node.function === "distinctCount") {
      const raw = readValues(defined(node.distinctOn, "the distinct-count field"), message, ctx.catalog)[0];
      return raw === undefined ? null : { add: 1, distinct: String(raw) };
    }
    return { add: 1 };
  };
  for (const list of groups.values()) {
    const positions = list.map((item) => windowPosition(node, item.ms));
    const parts = list.map((item) => contribution(item.message));
    let start = 0;
    let total = 0;
    const distinct = new Map<string, number>();
    const add = (i: number, sign: 1 | -1) => {
      const p = parts[i];
      if (!p) return;
      total += sign * p.add;
      if (p.distinct !== undefined) {
        const next = (distinct.get(p.distinct) || 0) + sign;
        if (next > 0) distinct.set(p.distinct, next);
        else distinct.delete(p.distinct);
      }
    };
    const positionAt = (i: number) => defined(positions[i], "the event window position");
    for (let j = 0; j < list.length; j++) {
      // The events before j (start..j-1) are in the running totals; drop the ones that have
      // left the window that ends at j.
      while (start < j && !inWindow(node, positionAt(start), positionAt(j))) add(start++, -1);
      if (node.includeCurrent) add(j, 1);
      const value = node.function === "distinctCount" ? distinct.size : Math.round(total * 1e6) / 1e6;
      results[defined(list[j], "the sequence event").index] = { value: compareThreshold(node, value), observed: value, missing: false };
      if (!node.includeCurrent) add(j, 1);
    }
  }
  return results;
}

/**
 * Judges the rule over the whole sequence and returns one outcome per message, in the order
 * given. Single-message leaves are judged on each message alone; aggregates over the window
 * that ends at that message.
 */
export function evaluateSequence(condition: Condition, messages: RuleMessage[], ctx: Omit<EvalContext, "aggregateAt">): SequenceOutcome[] {
  if (messages.length > MAX_SEQUENCE) throw Object.assign(new Error(`a sequence holds at most ${MAX_SEQUENCE} messages`), { code: "validation_failed" });
  const placed: Placed[] = messages
    .map((message, index) => ({ index, ms: toEpochMs(message.eventTime), message }))
    .filter((p) => Number.isFinite(p.ms))
    .sort((a, b) => a.ms - b.ms || a.index - b.index);
  const aggregates = collectLeaves(condition).filter((l) => (l.node as AggregateCondition).kind === "aggregate");
  const byPointer = new Map<string, AggregateResult[]>();
  for (const { at, node } of aggregates) byPointer.set(at, computeAggregate(node as AggregateCondition, placed, messages, ctx as EvalContext));
  return messages.map((message, index) => {
    const own: Record<string, AggregateResult> = {};
    for (const [at, list] of byPointer) own[at] = defined(list[index], "the aggregate result");
    const outcome = evaluateNode(condition, message, { ...ctx, aggregateAt: (at) => own[at] ?? { value: missingTruth(ctx.nullPolicy), observed: null, missing: true } });
    const ms = toEpochMs(message.eventTime);
    return { index, eventTime: Number.isFinite(ms) ? new Date(ms).toISOString() : null, value: outcome.value, fired: outcome.value === true, decidedBy: outcome.decidedBy, aggregates: own };
  });
}
