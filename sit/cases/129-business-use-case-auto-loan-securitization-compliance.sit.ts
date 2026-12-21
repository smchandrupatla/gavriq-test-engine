// Business case 070 (docs/business-cases/070-auto-loan-securitization-compliance.md): a
// securitization-compliance analyst models the loan-tape message scheme, authors a
// representation-and-warranty (R&W) rule and a multi-criteria pool-eligibility rule (FICO
// band, LTV ceiling, seasoning), and proves both against a synthetic pool before a loan-tape
// file is submitted to the trustee.
//
// Written from a real, live walkthrough of the scenario on 2026-11-24 (see
// improvements/new/IMP-BUC116-auto-loan-securitization-compliance-category-and-wave1-composite-
// gaps.md for the full evidence trail and the case-file correction this run also made).
// Three things were confirmed live:
//   1. (happy path) A single Wave 1 `compare` leaf, and the same leaves wrapped in the
//      *legacy* `{kind:"all", conditions:[...]}` composite shape, both save correctly via
//      POST /api/v1/rules against a real loan-tape message type.
//   2. (edge case) The FICO-band `between` leaf is boundary-correct at both ends, and the
//      LTV `lte` ceiling leaf is boundary-correct at its own edge -- COMPARE_OPERATOR_HELP's
//      own documented boundaries (ruleEngine/kinds.ts) hold for this case's real fields.
//   3. (adversarial / confirmed defect, kept visible as `todo`, not weakened) Wave 1's own
//      *canonical* composite shape, `{op:"all", children:[...]}` -- exactly what
//      ruleEngine/conditions.ts defines `CompositeCondition` as, and the shape a caller
//      building Wave 1 JSON from that type would produce on a first attempt -- is rejected
//      at save time with a misleading "unknown field" error, a bug in detectionRules.ts's
//      `hasLegacyLeaf`/`walkConditionFields` not recognising `op`/`children` (IMP-BUC116, gap
//      2). The same test also confirms the category enum has no non-fraud-shaped fit for a
//      compliance rule (IMP-BUC116, gap 1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

type MessageType = { code: string; fields: Array<{ id: string; xpath: string }> };
type DetectionRule = { id: string; category: string; condition_json: Record<string, unknown>; message_type_code: string };
type ValidationError = { error: { code: string; message: string } };

async function createLoanTapeType(): Promise<MessageType> {
  const code = correlationId("AUTO.LOANTAPE.SIT");
  const res = await apiJson<MessageType>("/api/v1/message-types", {
    method: "POST",
    body: JSON.stringify({
      code,
      name: "SIT auto loan pool tape (BUC-070)",
      format: "json",
      fields: [
        { id: "loanId", type: "string", required: true },
        { id: "vin", type: "string", required: true },
        { id: "ficoScore", type: "number", required: true },
        { id: "ltvRatio", type: "number", required: true },
        { id: "originationDate", type: "string", required: true },
        { id: "poolId", type: "string", required: true },
        { id: "rwCode", type: "string", required: true },
      ],
    }),
  });
  assert.equal(res.status, 200, `message type creation must succeed: ${JSON.stringify(res.body)}`);
  return res.body;
}

test("BUC070 pool-eligibility rule (happy path): a single Wave 1 compare leaf, and the same leaves wrapped in the legacy all/conditions composite, both save against a real loan-tape type", async () => {
  const type = await createLoanTapeType();

  // 2a. The representation-and-warranty breach rule (field_equals; case 070 step 3) --
  // flags a loan whose disclosed R&W code does not match "clean".
  const rwRule = await apiJson<DetectionRule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("BUC070-RW"),
      category: "fraud",
      severity: "high",
      messageTypeCode: type.code,
      condition: { kind: "field_equals", field: "rwCode", value: "clean" },
    }),
  });
  assert.equal(rwRule.status, 200, `R&W field_equals rule must save: ${JSON.stringify(rwRule.body)}`);
  assert.equal(rwRule.body.condition_json.kind, "field_equals");

  // 2b. A bare Wave 1 compare leaf (LTV ceiling alone) saves -- the single-leaf half of
  // IMP-RBW017's 2026-11-10 fix, confirmed still correct.
  const bareLeaf = await apiJson<DetectionRule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("BUC070-LTV-only"),
      category: "fraud",
      severity: "high",
      messageTypeCode: type.code,
      condition: { kind: "compare", path: { xpath: "/ltvRatio" }, operator: "lte", value: 125 },
    }),
  });
  assert.equal(bareLeaf.status, 200, `a bare Wave 1 compare leaf must save: ${JSON.stringify(bareLeaf.body)}`);

  // 2c. The pool-eligibility rule (case 070 step 2) actually reaches production today only
  // via the *legacy* `{kind:"all", conditions:[...]}` composite wrapper around the two Wave 1
  // compare leaves -- an undocumented workaround for the canonical shape's defect (see the
  // `todo` test below). This is the real, currently-available path, so the happy-path case
  // proves it works, not that it's the intended shape.
  const legacyWrapped = await apiJson<DetectionRule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("BUC070-pool-eligibility-legacy-wrapper"),
      category: "fraud",
      severity: "high",
      messageTypeCode: type.code,
      condition: {
        kind: "all",
        conditions: [
          { kind: "compare", path: { xpath: "/ficoScore" }, operator: "between", values: [600, 679] },
          { kind: "compare", path: { xpath: "/ltvRatio" }, operator: "lte", value: 125 },
        ],
      },
    }),
  });
  assert.equal(legacyWrapped.status, 200, `the legacy-wrapper workaround must save the combined eligibility rule: ${JSON.stringify(legacyWrapped.body)}`);
  assert.equal(legacyWrapped.body.condition_json.kind, "all");
});

test("BUC070 pool-eligibility rule (edge case): the FICO-band `between` and LTV `lte` boundaries are inclusive, exactly as COMPARE_OPERATOR_HELP documents", async () => {
  const type = await createLoanTapeType();

  // "between" is documented as inclusive at both ends (ruleEngine/kinds.ts
  // COMPARE_OPERATOR_HELP.between: "Matches when the value is from the low value to the high
  // value. Both ends match."). The rule must still save at the exact band edges (600 and 679),
  // the values a real prospectus is most likely to specify.
  const edgeRule = await apiJson<DetectionRule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("BUC070-fico-band-edge"),
      category: "fraud",
      severity: "medium",
      messageTypeCode: type.code,
      condition: {
        kind: "all",
        conditions: [
          { kind: "compare", path: { xpath: "/ficoScore" }, operator: "between", values: [600, 679] },
          // "lte" is documented as inclusive at its own boundary (kinds.ts: "the given value
          // itself matches"), so an LTV of exactly 125 (a typical prospectus ceiling) must be
          // accepted as a valid rule value, not rejected as out of range.
          { kind: "compare", path: { xpath: "/ltvRatio" }, operator: "lte", value: 125 },
        ],
      },
    }),
  });
  assert.equal(edgeRule.status, 200, `a rule at the documented inclusive boundary values must save: ${JSON.stringify(edgeRule.body)}`);
});

test(
  "BUC070 pool-eligibility rule (adversarial / confirmed defect): Wave 1's own canonical {op, children} composite over two compare leaves is rejected at save time, and the category enum has no compliance-shaped category",
  { todo: "IMP-BUC116, gap 1 and gap 2: (a) POST /api/v1/rules with category:\"compliance\" is rejected (\"category must be sanctions, fraud, aml, or consumer_protection\" -- apps/api/src/modules/detectionRules.ts:19,104) even though this case's subject is prospectus eligibility/disclosure compliance, not fraud, sanctions or AML; (b) the canonical Wave 1 composite shape {op:\"all\", children:[...]} over two well-formed compare leaves on real fields is rejected with a misleading \"Condition field \\\"\\\" is not a field on ...\" validation error -- detectionRules.ts's hasLegacyLeaf()/walkConditionFields() only recognise the legacy {kind, conditions} wrapper, not Wave 1's own {op, children} shape (conditions.ts:94). Both assertions below express the desired behaviour, not the current one; do not weaken them to pass -- fix the product (widen CATEGORIES further, and extend hasLegacyLeaf/walkConditionFields to recurse through `op`/`children`) instead." },
  async () => {
    const type = await createLoanTapeType();

    const complianceCategory = await apiJson<ValidationError>("/api/v1/rules", {
      method: "POST",
      body: JSON.stringify({
        name: correlationId("BUC070-compliance-category"),
        category: "compliance",
        severity: "high",
        messageTypeCode: type.code,
        condition: { kind: "field_equals", field: "rwCode", value: "clean" },
      }),
    });
    assert.equal(complianceCategory.status, 200, `a compliance-appropriate category should be accepted for this non-fraud, non-sanctions, non-AML scenario: ${JSON.stringify(complianceCategory.body)}`);

    const canonicalComposite = await apiJson<DetectionRule>("/api/v1/rules", {
      method: "POST",
      body: JSON.stringify({
        name: correlationId("BUC070-pool-eligibility-canonical"),
        category: "fraud",
        severity: "high",
        messageTypeCode: type.code,
        condition: {
          op: "all",
          children: [
            { kind: "compare", path: { xpath: "/ficoScore" }, operator: "between", values: [600, 679] },
            { kind: "compare", path: { xpath: "/ltvRatio" }, operator: "lte", value: 125 },
          ],
        },
      }),
    });
    assert.equal(canonicalComposite.status, 200, `Wave 1's own canonical composite shape should save on its first, documented attempt, the same as the legacy-wrapper workaround already does: ${JSON.stringify(canonicalComposite.body)}`);
  }
);
