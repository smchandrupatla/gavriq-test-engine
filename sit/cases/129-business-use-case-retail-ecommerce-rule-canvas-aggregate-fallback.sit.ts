import { test } from "node:test";
import assert from "node:assert/strict";
import { adminToken, asToken } from "../lib/pentest/provision.ts";

// Business cases 072/073 (docs/business-cases/072-gift-card-fraud-detection.md,
// docs/business-cases/073-return-fraud-detection.md): a gift-card loss-prevention analyst and a
// returns loss-prevention lead each author a composite rule "on the Rule Canvas" that needs a
// velocity/time-window aggregate (072 step 3: redemption value within minutes of activation; 073
// step 3: 90-day return frequency per loyaltyAccountId). Rule Canvas's palette
// (apps/api/src/modules/ruleCanvas.ts DEFAULT_PALETTE, lines 69-81; confirmed live via
// GET /api/v1/rules/canvas/palette, whose "kinds" field returns exactly
// ["amount_gte","country_in","field_equals"]) has no aggregate/window chip at all, so a user
// cannot pick one from the UI. But POST /api/v1/rules/canvas/compile does not validate
// conditionKind against that allow-list either: apps/api/src/modules/ruleCanvas.ts's
// leafFromNode() (lines 97-109) checks only for "amount_gte" and "country_in"/"country_not_in"
// and then falls through, unconditionally, to a field_equals leaf built from whatever
// field/value the caller supplied -- silently reinterpreting an unsupported conditionKind (e.g.
// "aggregate") as a trivial equality check, with HTTP 200 and no warning. A detection engineer
// (or a maker-checker reviewer approving what they believe is a velocity/frequency rule) gets no
// signal that the compiled rule means something completely different and much weaker than what
// they asked for. Confirmed live 2026-11-24 against http://api:8787.
//
// This file is the permanent regression for that defect (IMP-BUC043): the "adversarial" case
// below asserts the SAFE behaviour (reject an unsupported conditionKind) and is expected to FAIL
// against the current code, exactly as a confirmed defect's registered-and-failing case should,
// per AGENTS.md's "Defect resolution lifecycle" intake step.

const CATEGORY = "fraud";

async function compile(token: string, node: Record<string, unknown>) {
  return asToken(token, "POST", "/api/v1/rules/canvas/compile", {
    schema: "garviq.rule.canvas.v1",
    name: `SitCanvasAggFallback${Date.now().toString(36)}`,
    category: CATEGORY,
    severity: "high",
    nodes: [
      { id: "in", kind: "input" },
      { id: "c1", kind: "condition", ...node },
      { id: "out", kind: "outcome" },
    ],
    edges: [{ from: "in", to: "c1" }, { from: "c1", to: "out" }],
  });
}

test("BUC072/073 happy path: Rule Canvas compiles each of the three palette-supported leaf kinds to the matching condition", async () => {
  const token = await adminToken();
  const cases: Array<{ conditionKind: string; field: string; value?: unknown; values?: unknown; expectKind: string }> = [
    { conditionKind: "amount_gte", field: "instdAmt", value: 100, expectKind: "amount_gte" },
    { conditionKind: "country_in", field: "cdtrCtry", values: ["NG", "KP"], expectKind: "country_in" },
    { conditionKind: "field_equals", field: "receiptBarcode", value: "RB-1", expectKind: "field_equals" },
  ];
  for (const c of cases) {
    const res = await compile(token, c);
    assert.equal(res.status, 200, `${c.conditionKind} must compile cleanly (${res.status}: ${res.text})`);
    const condition = (res.json as { data?: { condition?: { kind?: string } } }).data?.condition;
    assert.equal(condition?.kind, c.expectKind, `expected ${c.expectKind}, got ${JSON.stringify(condition)}`);
  }
});

test("BUC072/073 edge case: an unsupported conditionKind with no field is refused outright, not silently accepted", async () => {
  const token = await adminToken();
  const res = await compile(token, { conditionKind: "aggregate", value: 5 });
  assert.equal(res.status, 422, `a fieldless unsupported leaf must be refused (${res.status}: ${res.text})`);
});

test("BUC072/073 adversarial (IMP-BUC043 defect regression -- expected to FAIL until fixed): an unsupported conditionKind with a field must not be silently reinterpreted as field_equals", async () => {
  const token = await adminToken();
  // A caller (hand-crafted request, future UI bug, or an imported canvas definition from an
  // older/different schema) asks for an "aggregate" leaf on loyaltyAccountId. Today this is
  // accepted with HTTP 200 and silently compiled as field_equals(loyaltyAccountId == 5) -- a
  // 90-day-frequency rule becomes a single-value equality check, with no error raised.
  const res = await compile(token, { conditionKind: "aggregate", field: "loyaltyAccountId", value: 5 });
  // Correct behaviour: either refuse the unrecognised kind outright, or at minimum never
  // silently relabel it as a kind the caller did not ask for.
  if (res.status === 200) {
    const condition = (res.json as { data?: { condition?: { kind?: string } } }).data?.condition;
    assert.notEqual(
      condition?.kind, "field_equals",
      `defect confirmed: conditionKind "aggregate" was silently compiled as field_equals -- ${JSON.stringify(condition)} ` +
      "(apps/api/src/modules/ruleCanvas.ts leafFromNode, lines 97-109, has no else-reject branch for an unrecognised conditionKind)"
    );
  } else {
    assert.equal(res.status, 422, `expected a clean validation rejection, got ${res.status}: ${res.text}`);
  }
});
