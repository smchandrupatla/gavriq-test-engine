import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";
import { screenFetch } from "../lib/screens.ts";

// Business case 076 (docs/business-cases/076-bill-of-lading-fraud-detection.md), walked as the
// write-up's own persona (a trade finance risk officer) would: try to build the duplicate-BoL
// detection rule the case's own workflow step 2 describes ("the same bolNumber presented for
// more than one consignee or at more than one port of discharge"). That is a cross-record count
// (a "velocity"/aggregate check), not a single-message field_equals/amount_gte comparison, so
// this file proves, against the live deployed stack, both halves of IMP-BUC078's finding:
//
//   1. The one rule-engine mechanism that CAN express it -- the `aggregate` condition kind
//      (count/sum/distinctCount, groupBy, time window) -- exists, parses and persists through
//      a direct POST /api/v1/rules call (ruleEngine/conditions.ts parseAggregate), but no
//      screen a risk officer actually uses exposes it: the Create-new-rule wizard's condition
//      model only ever builds `kind: "compare"` leaves, and Rule Canvas is a stub page.
//   2. Even a rule built by hand-crafting that API call never fires in practice, because the
//      live Test Run/validation execution path (dataResponderRevisions.ts ->
//      evaluateRuleOnMessage) judges an aggregate "as a sequence of just that one message"
//      (ruleEngine/engine.ts), so a `count >= 2` duplicate check can never see a second message.
//
// Scope, per the case's own "What Sand Bench does not do here": every rule and dataset here is
// synthetic; this file proves the detection *mechanism*, not a real BoL, vessel or financing
// decision.

const STD_TYPE = "pain.001.001.09";

function aggregateDuplicateCondition(groupByField: string, threshold = 2) {
  return {
    kind: "aggregate",
    function: "count",
    groupBy: [{ xpath: "", fieldId: groupByField, quantifier: "any" }],
    window: { type: "sliding", length: "P30D", timezone: "UTC" },
    includeCurrent: true,
    operator: "gte",
    threshold,
  };
}

test("BUC76-1 the duplicate-BoL aggregate rule can only be built by a direct API call -- the Create-new-rule wizard's condition model has no aggregate leaf at all", async () => {
  // The wizard's own served model: createLeaf() only ever produces kind: 'compare', and no
  // field type's operator list includes anything that could mean "count how many times this
  // value repeats". A trade finance risk officer following step 2 of the case's own workflow
  // cannot select a "duplicate" or "count" operator anywhere in this file.
  const model = await (await fetch(`${ENV.webBase}/js/rule-condition-model.js`, { signal: AbortSignal.timeout(15000) })).text();
  assert.match(model, /kind:\s*'compare'/, "createLeaf must still only build compare leaves (confirms the gap, not a false positive)");
  assert.doesNotMatch(model, /aggregate/i, "the wizard's condition model has no concept of an aggregate/velocity leaf");
  // The Advanced (JSON) escape hatch's own save-path translator silently drops anything that
  // is not compare/all/any/not -- so even a power user pasting a correct aggregate leaf into
  // the wizard's "Advanced (JSON)" box would have it corrupted into an empty, meaningless node
  // on save, not rejected with a clear error.
  const legacyMap = await (await fetch(`${ENV.webBase}/js/rule-condition-legacy-map.js`, { signal: AbortSignal.timeout(15000) })).text();
  assert.match(legacyMap, /node\.kind === 'compare'/);
  assert.doesNotMatch(legacyMap, /aggregate/i, "toLegacyCondition has no aggregate-specific handling -- it falls through to the generic composite branch and drops function/groupBy/window/threshold");
  // Rule Canvas, the other screen this case names, is a stub: no API contract, no persistence.
  const canvas = await (await screenFetch(`${ENV.webBase}/rule-canvas.html`, { signal: AbortSignal.timeout(15000) })).text();
  assert.match(canvas, /persistence is not claimed/i, "Rule Canvas must still be the documented stub, not a real authoring surface");
});

test("BUC76-2 the aggregate condition DOES persist through a direct API call -- proving the backend half of the mechanism genuinely exists", async () => {
  const name = `SIT-BUC76-duplicate-${Date.now()}`;
  const made = await apiJson<{ id: string; condition_json: { kind: string; threshold: number }; status: string }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name,
      category: "fraud",
      severity: "high",
      source: "Trade Finance",
      description: "Flags a bolNumber (stand-in field: purp) presented more than once within a 30-day window.",
      messageTypeCode: STD_TYPE,
      condition: aggregateDuplicateCondition("purp"),
    }),
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.condition_json.kind, "aggregate");
  assert.equal(made.body.condition_json.threshold, 2);
  assert.equal(made.body.status, "in_review");
});

test("BUC76-3 edge case: a below-threshold single presentation never fires, which is correct -- but the aggregate also never fires once a real duplicate exists, which is the defect", async () => {
  const name = `SIT-BUC76-neverFires-${Date.now()}`;
  const made = await apiJson<{ id: string }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "fraud", severity: "high", source: "Trade Finance", messageTypeCode: STD_TYPE,
      condition: aggregateDuplicateCondition("purp", 2),
    }),
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  // validateDetectionRuleAgainstData always self-generates its own independent sample messages
  // (IMP-BUC019 Gap 4's root cause) -- but the deeper defect this case proves is structural, not
  // just "no custom dataset": run validation twice and confirm it is *consistently* 0 triggered,
  // which is what evaluateRuleOnMessage's single-message-sequence semantics guarantees for any
  // aggregate with threshold >= 2, no matter what data is behind it.
  const first = await apiJson<{ triggered: number; cases: number; result: string }>(`/api/v1/rules/${made.body.id}/validate`, { method: "POST", body: "{}" });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.triggered, 0);
  const second = await apiJson<{ triggered: number }>(`/api/v1/rules/${made.body.id}/validate`, { method: "POST", body: "{}" });
  assert.equal(second.status, 200);
  assert.equal(second.body.triggered, 0, "a count>=2 aggregate structurally cannot fire when every case is judged as a sequence of one message -- this is deterministic, not an unlucky random sample");
});

test("BUC76-4 adversarial: a malformed aggregate (threshold below 1, or an unknown window type) is rejected, not silently accepted as a weaker rule", async () => {
  const badThreshold = await apiJson(`/api/v1/rules`, {
    method: "POST",
    body: JSON.stringify({
      name: `SIT-BUC76-bad-threshold-${Date.now()}`, category: "fraud", severity: "high", messageTypeCode: STD_TYPE,
      condition: { kind: "aggregate", function: "count", groupBy: [{ xpath: "", fieldId: "purp", quantifier: "any" }], window: { type: "sliding", length: "P30D", timezone: "UTC" }, includeCurrent: true, operator: "gte", threshold: -1 },
    }),
  });
  assert.equal(badThreshold.status, 422, JSON.stringify(badThreshold.body));

  const badWindow = await apiJson(`/api/v1/rules`, {
    method: "POST",
    body: JSON.stringify({
      name: `SIT-BUC76-bad-window-${Date.now()}`, category: "fraud", severity: "high", messageTypeCode: STD_TYPE,
      condition: { kind: "aggregate", function: "count", groupBy: [{ xpath: "", fieldId: "purp", quantifier: "any" }], window: { type: "not-a-real-window-type", length: "P30D", timezone: "UTC" }, includeCurrent: true, operator: "gte", threshold: 2 },
    }),
  });
  assert.equal(badWindow.status, 422, JSON.stringify(badWindow.body));

  const noLinkedSchema = await apiJson(`/api/v1/rules`, {
    method: "POST",
    body: JSON.stringify({
      name: `SIT-BUC76-no-schema-${Date.now()}`, category: "fraud", severity: "high",
      // Deliberately omits messageTypeCode/linkedDefinitionId -- an attempt to stage a rule
      // whose field paths can never be checked against any catalogue.
      condition: aggregateDuplicateCondition("bolNumber"),
    }),
  });
  assert.equal(noLinkedSchema.status, 422, JSON.stringify(noLinkedSchema.body));
});
