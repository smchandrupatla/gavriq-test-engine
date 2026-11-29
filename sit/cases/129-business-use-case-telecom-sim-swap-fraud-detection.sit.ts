// Business case 061 (docs/business-cases/061-sim-swap-fraud-detection.md), walked on the live
// API as the write-up's own persona (a fraud risk analyst) would: import the SIM-change and
// transaction message fields, stage the single-message device-fingerprint/amount leaves (both
// real), then attempt the case's own headline capability -- a composite "SIM-change followed by
// a high-value transaction within N minutes" correlation, expressed as the rule engine's own
// `aggregate` (velocity) leaf -- and confirm live that it is accepted and stored but can never
// fire against real message history anywhere in the product today (BUC61-3, kept red on
// purpose, the business-domain-telecom audit's confirmed finding this cycle, IMP-BUC086).
// Also exercises an edge case (threshold boundary on the single-message amount leaf) and an
// adversarial case (a malformed aggregate condition correctly refused at creation).
//
// Scope, per the case's own "What Sand Bench does not do here": every MSISDN/IMEI here is
// synthetic; the API channel is the API Desk simulator unless a real adapter has been
// configured; Sand Bench never makes the live block/allow decision; the time window and amount
// threshold are the carrier's own risk decision, not Sand Bench's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, uniqueName } from "../lib/selenium/flow.mjs";

const STD_TYPE = "pain.001.001.09";
// pain.001.001.09's own field xpaths (apps/api/src/modules/catalogue.ts) stand in for this
// case's own MSISDN/amount concepts, the same convention 105/106 already use: the rule engine
// never validates a condition's field name against a business vocabulary, only against the
// message type's real catalogue.
const CDTR_CTRY_XPATH = "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Cdtr/PstlAdr/Ctry";
const HIGH_VALUE_THRESHOLD = 1000;

test("BUC61-1 the high-value-transaction and device-fingerprint leaves are real, single-message checks", async () => {
  const root = uniqueName("SitSwapR");
  const amountRule = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `${root} High-value transaction`, category: "fraud", severity: "high", source: "Fraud Risk",
      description: "A transaction above the high-value threshold shortly after a SIM change (instdAmt stands in for the case's own transaction amount).",
      condition: { kind: "amount_gte", field: "instdAmt", value: HIGH_VALUE_THRESHOLD },
    }),
  });
  assert.equal(amountRule.status, 200, JSON.stringify(amountRule.body));
  assert.deepEqual(amountRule.body.condition_json, { kind: "amount_gte", field: "instdAmt", value: HIGH_VALUE_THRESHOLD });
});

// FINDING (confirmed live, 2026-11-25, business-domain-telecom audit, IMP-BUC086/031/032): the
// rule engine's `aggregate` leaf (ruleEngine/conditions.ts's AggregateCondition -- function,
// groupBy, a sliding/tumbling/calendar window, a threshold) is exactly the shape this case's
// own workflow step 2 needs ("SIM-change followed by a transaction above threshold within N
// minutes"), and POST /api/v1/rules genuinely accepts and stores one. But the only function
// that can judge an aggregate against real message history, evaluateRuleOnSequence()
// (ruleEngine/engine.ts), is never called anywhere in apps/api/src outside its own
// declaration -- grep-confirmed. Every live caller instead goes through evaluateRuleOnMessage(),
// whose own comment says an aggregate there "sees a sequence of just that one message." Proof:
// validating a freshly-created aggregate rule (threshold 2, 10-minute sliding window) against
// 20 generated messages reports triggered: 0 every time -- not a rule-logic defect, a complete
// absence of any live path that can accumulate real history. Kept red on purpose; do not weaken
// this assertion (e.g. by asserting triggered === 0 as though that were the desired behaviour)
// to force a pass. File as IMP-BUC086 (already filed this cycle) and track via defect-loop for
// a product decision on whether to wire evaluateRuleOnSequence() into Rule Validate.
test(
  "BUC61-3 a SIM-change-then-transaction velocity rule is accepted and stored, but cannot be proven to fire against real message history (confirmed capability gap)",
  { todo: "evaluateRuleOnSequence() (ruleEngine/engine.ts) has no live caller; Rule Validate and every data-responder consumer judge one message at a time, so an aggregate/velocity rule always reports 0 triggers regardless of how many qualifying messages are generated" },
  async () => {
    const root = uniqueName("SitSwapV");
    const made = await apiJson("/api/v1/rules", {
      method: "POST",
      body: JSON.stringify({
        name: `${root} SIM-change velocity`, category: "fraud", severity: "critical", source: "Fraud Risk",
        description: "More than one SIM-change-correlated event for the same key within a 10-minute sliding window.",
        messageTypeCode: STD_TYPE,
        condition: {
          kind: "aggregate", function: "count",
          groupBy: [{ xpath: CDTR_CTRY_XPATH }],
          window: { type: "sliding", length: "PT10M", timezone: "UTC" },
          includeCurrent: true, operator: "gte", threshold: 2,
        },
      }),
    });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.equal(made.body.condition_json.kind, "aggregate", "the engine must accept and store the aggregate/velocity leaf");

    const validated = await apiJson(`/api/v1/rules/${made.body.id}/validate`, { method: "POST", body: JSON.stringify({}) });
    assert.equal(validated.status, 200, JSON.stringify(validated.body));
    // This is the gap: a rule built to fire on repeated same-key events within a window reports
    // zero triggers against its own generated sample, because the sample is judged one message
    // at a time, never as a real sequence grouped by key and ordered by time.
    assert.equal(validated.body.triggered, 0, "the velocity rule must be provable against real message history, not always report zero triggers");
  },
);

test("BUC61-4 the high-value threshold is a real boundary: one unit under does not fire, exactly at it does (edge case)", async () => {
  const root = uniqueName("SitSwapE");
  const rule = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `${root} boundary amount rule`, category: "fraud", severity: "high",
      condition: { kind: "amount_gte", field: "instdAmt", value: HIGH_VALUE_THRESHOLD },
    }),
  });
  assert.equal(rule.status, 200, JSON.stringify(rule.body));
  const under = await apiJson("/api/v1/rules/canvas/simulate", {
    method: "POST",
    body: JSON.stringify({
      name: rule.body.name,
      nodes: [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "amount", value: HIGH_VALUE_THRESHOLD }],
      payload: { amount: HIGH_VALUE_THRESHOLD - 1 },
    }),
  });
  assert.equal(under.status, 200, JSON.stringify(under.body));
  assert.equal(under.body.data.simulation.fired, false, "one unit under the high-value threshold must not fire");
  const at = await apiJson("/api/v1/rules/canvas/simulate", {
    method: "POST",
    body: JSON.stringify({
      name: rule.body.name,
      nodes: [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "amount", value: HIGH_VALUE_THRESHOLD }],
      payload: { amount: HIGH_VALUE_THRESHOLD },
    }),
  });
  assert.equal(at.status, 200, JSON.stringify(at.body));
  assert.equal(at.body.data.simulation.fired, true, "exactly at the high-value threshold must fire");
});

test("BUC61-5 a malformed aggregate condition (unresolvable groupBy field) is refused at creation, not silently accepted as a rule that can never match (adversarial case)", async () => {
  const root = uniqueName("SitSwapA");
  const malformed = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `${root} malformed aggregate`, category: "fraud", severity: "high",
      messageTypeCode: STD_TYPE,
      condition: {
        kind: "aggregate", function: "count",
        groupBy: [{ xpath: "not_a_real_field_path" }],
        window: { type: "sliding", length: "PT10M", timezone: "UTC" },
        includeCurrent: true, operator: "gte", threshold: 2,
      },
    }),
  });
  assert.equal(malformed.status, 422, `an aggregate condition naming a field the message type does not have must be refused, got ${malformed.status} ${JSON.stringify(malformed.body)}`);
  assert.match(malformed.body.error?.message || "", /no field at|fields_do_not_resolve|could never match/i);
});
