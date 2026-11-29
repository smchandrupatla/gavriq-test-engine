// Business cases 061 (docs/business-cases/061-sim-swap-fraud-detection.md), 062
// (docs/business-cases/062-number-portability-fraud.md) and 063
// (docs/business-cases/063-iot-device-telemetry-validation.md) all depend on the same Level-3
// capability: a composite Rule Canvas/Rule Bench condition that correlates events ACROSS
// messages -- SIM-change-then-high-value-transaction within N minutes (061), repeat-port
// velocity on one MSISDN/identity within a rolling window (062), and telemetry burst rate per
// device within a window (063). All three case files describe this as "Partially available...
// cross-message/rolling-window views are thinner than the underlying rule API" -- wording that
// implies the API itself can run the correlation even where the UI cannot.
//
// This is the exact root cause IMP-BUC016 (case 07) already confirmed code-level for the
// identical SIM-box-velocity pattern: the rule engine's sequence/aggregate evaluator
// (apps/api/src/modules/ruleEngine/sequence.ts's evaluateSequence(), exported as
// evaluateRuleOnSequence() in ruleEngine/engine.ts:56-57) is real, but is never called from any
// registered API route -- grep confirms its only callers are ruleEngine/engine.ts itself and
// tests/rule-engine-wave1.test.ts. Every live execution path (detectionRules.ts's
// evaluateCondition(), used by both POST /api/v1/rules/:id/validate and the batch "hits" filter
// at detectionRules.ts:560) calls evaluateRuleOnMessage() with exactly ONE message, so an
// "aggregate" leaf's window can only ever contain the one message being judged.
//
// This case (filed as IMP-BUC073/031/032) is new, live confirmation -- run 2026-11-24 against
// this deployment -- that the gap is not just a code reading, but reproduces on demand: an
// aggregate rule with a low, realistic threshold (gte 2, includeCurrent true) never fires, at
// any sample size up to the validate endpoint's own cap of 500, because every message is judged
// alone. Case 061's own pattern is narrower still: it needs correlation ACROSS TWO DIFFERENT
// message schemas (a SIM-change event and a transaction event), while the aggregate leaf's
// groupBy/FieldRef mechanism reads one message type's own field catalog -- so even a wired-up
// evaluateRuleOnSequence would not, by itself, satisfy 061's cross-schema correlation; it is
// built for same-schema velocity (which is exactly 062's and 063's pattern).
//
// Scope, per each case's own "What Sand Bench does not do here": this proves the rule engine's
// own behaviour, not a production fraud-scoring decision; every message here is synthetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

type DetectionRule = {
  id: string;
  name: string;
  condition_json: Record<string, unknown>;
  last_validation_result?: string | null;
  last_validation_json?: { cases?: number; triggered?: number; messageTypeCode?: string } | null;
  etag: string;
};

// Case 062's own pattern: "more than N port attempts on the same MSISDN/identity document
// within a rolling window" -- a textbook same-schema velocity/aggregate condition, the shape
// the WAVE1 "aggregate" leaf is designed for (ruleEngine/kinds.ts's WAVE1_LEAF_KINDS).
function portingVelocityCondition(threshold: number) {
  return {
    kind: "aggregate",
    window: { type: "sliding", length: "P1D", timezone: "UTC" },
    groupBy: [{ xpath: "/msisdn", quantifier: "any" }],
    function: "count",
    operator: "gte",
    threshold,
    includeCurrent: true,
  };
}

test("BUC062-1 a porting-velocity aggregate rule (realistic path) compiles and saves through Rule Bench", async () => {
  const name = correlationId("SIT-Porting-Velocity");
  const created = await apiJson<DetectionRule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name,
      category: "fraud",
      severity: "high",
      source: "Number Portability Gateway",
      description: "More than 2 port attempts on the same MSISDN within a rolling day — case 062's velocity pattern.",
      condition_json: portingVelocityCondition(2),
    }),
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.condition_json.kind, "aggregate", "Rule Bench genuinely accepts and stores an aggregate/velocity leaf");
  const fetched = await apiJson<{ data: DetectionRule }>(`/api/v1/rules/${created.body.id}`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.body.data.name, name);
});

test("BUC062-2/BUC063-2 the aggregate rule never fires at any sample size, because validate judges one message at a time (confirmed defect, shares root cause with IMP-BUC016 Gap 1)", async () => {
  const name = correlationId("SIT-Porting-Velocity-Validate");
  const created = await apiJson<DetectionRule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name,
      category: "fraud",
      severity: "high",
      source: "Number Portability Gateway",
      // threshold 2 with includeCurrent:true means "this message's own key already seen
      // once before" -- a low bar a true cross-message evaluator would trip readily across
      // a few hundred synthetic messages sharing a small field domain.
      condition_json: portingVelocityCondition(2),
    }),
  });
  assert.equal(created.status, 201);

  // Boundary/edge: push the sample to the endpoint's own documented cap (500 -- same cap
  // detectionRules.ts:539-548 clamps `count` to) rather than a small, easy-to-miss sample.
  const validated = await apiJson<{ cases: number; triggered: number; result: string }>(`/api/v1/rules/${created.body.id}/validate`, {
    method: "POST",
    body: JSON.stringify({ count: 500, seed: 1337 }),
  });
  assert.equal(validated.status, 200, JSON.stringify(validated.body));
  assert.equal(validated.body.cases, 500, "the full 500-message sample ran");
  // FINDING (confirmed live, 2026-11-24, this run): triggered is always 0 regardless of
  // threshold or sample size, because evaluateCondition() (detectionRules.ts) only ever calls
  // evaluateRuleOnMessage() with a single message -- an aggregate's window can never contain
  // more than the one message being judged, so "count >= 2 within a window" can never be true.
  // The real cross-message evaluator (evaluateRuleOnSequence(), ruleEngine/engine.ts:56-57) is
  // never invoked by any registered route -- see this file's header. This is the live proof
  // behind IMP-BUC073 (case 061)/IMP-BUC074 (case 062)/IMP-BUC075 (case 063).
  assert.equal(validated.body.triggered, 0, "a velocity/aggregate rule can never trigger through any live execution path today");
  assert.equal(validated.body.result, "failed");
});

test("BUC063-3 adversarial/negative: a malformed aggregate condition is rejected, and an unauthenticated rule read is rejected", async () => {
  // Adversarial: an aggregate condition with an empty groupBy (the key events are meant to be
  // grouped by) must be refused, not silently accepted as "no grouping".
  const malformed = await apiJson<{ error: { code: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("SIT-Malformed-Aggregate"),
      category: "fraud",
      severity: "high",
      source: "IoT Telemetry Ingestion",
      condition_json: { kind: "aggregate", window: { type: "sliding", length: "P1D", timezone: "UTC" }, groupBy: [], function: "count", operator: "gte", threshold: -5 },
    }),
  });
  assert.equal(malformed.status, 422, JSON.stringify(malformed.body));
  assert.equal(malformed.body.error.code, "validation_failed");

  // Negative: a rule read with no bearer token is rejected, not quietly defaulted.
  const res = await fetch(`${process.env.SIT_API_BASE || "http://api:8787"}/api/v1/rules`, { signal: AbortSignal.timeout(5000) });
  assert.equal(res.status, 401);
});

test("BUC061-4 the suite evidence pack is a stub regardless of case content (confirmed defect, shares root cause with IMP-BUC015 Gap 1)", async () => {
  const suiteName = correlationId("SIT-Telecom-Fraud-Suite");
  const created = await apiJson<{ id: string }>("/api/v1/test-suites", {
    method: "POST",
    body: JSON.stringify({ name: suiteName, caseIds: ["sim-swap-case-1", "porting-velocity-case-1", "iot-burst-case-1"] }),
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const evidence = await apiJson<{ cases: Array<{ id: string; result: string }>; totals: { passed: number; failed: number; detected: number } }>(
    `/api/v1/test-suites/${created.body.id}/evidence`
  );
  assert.equal(evidence.status, 200);
  // FINDING (confirmed live, 2026-11-24): every case's result is the literal string "stored"
  // regardless of what the case actually is or whether it ever ran — registerTestSuites.ts:65
  // hardcodes `result: "stored"` into the evidence request before buildEvidencePack() ever
  // sees a real outcome. Case 061/062/063's "Suite evidence pack | Available" row (no caveat)
  // is therefore inaccurate; cases 006/007 already carry the corrected "Partially available"
  // wording (IMP-BUC015/016) and this run shows 061/062/063 still need the same correction.
  for (const row of evidence.body.cases) assert.equal(row.result, "stored");
  assert.equal(evidence.body.totals.passed, 0);
  assert.equal(evidence.body.totals.failed, 0);
  assert.equal(evidence.body.totals.detected, 0);
});
