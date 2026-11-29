// Business-domain agent (telecom), cycle 2026-11-24. Business cases 061 (SIM-swap fraud
// detection, docs/business-cases/061-sim-swap-fraud-detection.md) and 062 (number-portability
// fraud, docs/business-cases/062-number-portability-fraud.md) both name a composite,
// time-windowed "velocity" correlation (SIM-change-then-transaction within N minutes; more
// than N port attempts on the same MSISDN within a rolling window) as their central
// Advanced-tier mechanism, built "on the Rule Canvas". This case proves, against the live
// stack, that mechanism cannot actually be exercised anywhere today:
//
//  1. (adversarial) Rule Canvas's own POST /api/v1/rules/canvas/simulate refuses an
//     aggregate/velocity node outright -- it only recognises amount_gte/country_in/
//     country_not_in/field_equals leaves under all/any/not/outcome groupings
//     (apps/api/src/modules/ruleCanvas.ts lines 162-172, 204-207).
//  2. (realistic path) An aggregate (rolling-window count) condition CAN be authored and
//     saved directly through POST /api/v1/rules, bypassing Canvas -- so the underlying
//     condition schema exists -- but POST /api/v1/rules/:id/validate against its own
//     20-message generated sample never fires it (triggered: 0), at threshold 3 (the
//     case's own "more than N port attempts" shape).
//  3. (boundary/edge) The same unconditional non-firing holds even at threshold 1 with
//     includeCurrent:true, where the message's own self-count should trivially satisfy the
//     threshold -- proving the gap is not "the window undercounts past events" but that the
//     aggregate is never evaluated in a window at all through this path. Root cause:
//     evaluateRuleOnMessage() (ruleEngine/engine.ts line 49) builds the sequence-of-one
//     message as `{ fields: payload }` with no eventTime (detectionRules.ts line 220), and
//     sequence.ts's own doc comment says a message with no readable event time gets the
//     null policy for every aggregate it owns -- never true, regardless of threshold.
//
// The one function that computes an aggregate correctly across an ordered run of messages,
// evaluateRuleOnSequence() (ruleEngine/engine.ts lines 56-58), has no caller anywhere in
// apps/api/src outside its own file and one code comment (conditionTree.ts line 82) --
// confirmed by a repo-wide search, kept as a standing fact in this file's header rather than
// re-run on every test pass.
//
// Filed as IMP-BUC040 / Jira (biz-telecom, prefix-buc). Kept red on purpose: do not weaken
// these assertions to force a pass once the engine is wired up, the first two assertions in
// BUC-VEL-2 should start returning triggered > 0 and this file should be updated, not skipped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, uniqueName } from "../lib/selenium/flow.mjs";

const STD_TYPE = "pain.001.001.09";
const GROUP_XPATH = "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/CdtrAcct/Id/IBAN";

function velocityCondition(threshold: number) {
  return {
    kind: "aggregate" as const,
    function: "count" as const,
    groupBy: [{ xpath: GROUP_XPATH }],
    window: { type: "sliding" as const, length: "PT1H" },
    operator: "gte" as const,
    threshold,
    includeCurrent: true,
  };
}

async function stageVelocityRule(name: string, threshold: number) {
  const res = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name,
      category: "fraud",
      severity: "high",
      messageTypeCode: STD_TYPE,
      condition: velocityCondition(threshold),
    }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((res.body as { condition_json: { kind: string } }).condition_json.kind, "aggregate", "the aggregate condition must be stored as authored");
  return res.body as { id: string };
}

test("BUC-VEL-1 Rule Canvas refuses an aggregate/velocity node outright (adversarial: unsupported node kind)", async () => {
  const res = await apiJson("/api/v1/rules/canvas/simulate", {
    method: "POST",
    body: JSON.stringify({
      name: uniqueName("SitVelCanvas"),
      nodes: [{ id: "a1", kind: "aggregate", function: "count", groupBy: ["msisdn"], window: { type: "sliding", length: "PT1H" }, operator: "gte", threshold: 3 }],
      payload: { msisdn: "+61400000001" },
    }),
  });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.match(
    (res.body as { error?: { message?: string } }).error?.message || "",
    /drop a condition node: amount_gte, country_in, country_not_in, or field_equals/,
    "Rule Canvas's compiler must name the only leaf kinds it accepts, confirming it has none for a velocity/aggregate correlation",
  );
});

test("BUC-VEL-2 a 'more than N port attempts in a window' velocity rule can be saved, but never fires through rule validation (realistic path, defect confirmed live)", async () => {
  const root = uniqueName("SitVel3");
  const rule = await stageVelocityRule(`${root} port-velocity gte3`, 3);
  const validated = await apiJson(`/api/v1/rules/${rule.id}/validate`, { method: "POST", body: JSON.stringify({}) });
  assert.equal(validated.status, 200, JSON.stringify(validated.body));
  const body = validated.body as { cases: number; triggered: number; result: string };
  assert.equal(body.cases, 20, "validate must generate its usual 20-message sample");
  // FINDING (confirmed live, 2026-11-24, IMP-BUC040): this is the defect, not the expected
  // behaviour -- a velocity rule meant to catch "3 or more port attempts on the same MSISDN
  // within an hour" never fires against its own generated sample. Kept red on purpose.
  assert.equal(body.triggered, 0, "current (broken) behaviour: the velocity rule never fires through rule validation, regardless of real repeat-port sequences in the data");
  assert.equal(body.result, "failed");
});

test("BUC-VEL-3 the same rule never fires even at threshold=1 with includeCurrent (boundary: self-count alone should trivially pass, but does not)", async () => {
  const root = uniqueName("SitVel1");
  const rule = await stageVelocityRule(`${root} port-velocity gte1`, 1);
  const validated = await apiJson(`/api/v1/rules/${rule.id}/validate`, { method: "POST", body: JSON.stringify({}) });
  assert.equal(validated.status, 200, JSON.stringify(validated.body));
  const body = validated.body as { cases: number; triggered: number; result: string };
  // FINDING (confirmed live, 2026-11-24, IMP-BUC040): threshold=1 with includeCurrent:true
  // means a single message counting only itself should already satisfy the threshold -- if
  // this ever starts returning triggered > 0, the root cause in this file's header comment
  // has changed and this assertion (and the case docs it backs) need updating, not loosening
  // blindly to match whatever the new number is.
  assert.equal(body.triggered, 0, "current (broken) behaviour: even the degenerate self-count-only case never fires -- the aggregate is never placed in a window at all on this path, confirming the root cause is a missing eventTime, not an undercounted window");
  assert.equal(body.result, "failed");
});
