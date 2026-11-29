// Business case 052 (docs/business-cases/052-procurement-fraud-detection.md): a procurement
// integrity officer proves vendor-concentration and split-purchase flagging rules, and probes
// the cover-bidding ("bid amounts clustered within a narrow percentage band") composite rule
// the case's own workflow describes being built on the Rule Canvas.
//
// Live research against this build, 2026-11-24, confirmed the case text overstated what is
// buildable today (corrected in the same commit as this file -- see that case's "Capabilities"
// table and "Sources" section):
//   - The achievable scope is split-purchase (aggregate sum) and vendor-concentration
//     (aggregate count/distinctCount) via the Wave 1 `aggregate` rule kind
//     (apps/api/src/modules/ruleEngine/kinds.ts:88), authored through POST /api/v1/rules with a
//     `messageTypeCode` or `linkedDefinitionId` so FieldRef groupBy/measure paths resolve --
//     NOT through the drag-and-drop Rule Canvas, whose leaf palette is only amount_gte,
//     country_in, country_not_in, field_equals (ruleCanvas.ts:207, kinds.ts:33).
//   - There is no percentage-band / deviation-from-baseline rule kind anywhere in the engine
//     (AGGREGATE_FUNCTIONS is only count, sum, distinctCount -- kinds.ts:88, enforced at
//     ruleEngine/conditions.ts:324) -- so "cover bidding" cannot be expressed as a rule at all
//     yet. Filed as IMP-BUC076 (KAN feature-area biz-government-public-sector), enhancement.
//   - A second, sharper defect surfaced while probing that gap live: POST
//     /api/v1/rules/canvas/simulate does not validate `conditionKind` against the four leaves
//     it actually supports -- an unrecognised kind (e.g. a caller attempting a percentage-band
//     check) is silently reinterpreted as `field_equals` (ruleCanvas.ts:97-109's `leafFromNode`
//     has no `else` branch that rejects) instead of being refused, so a procurement officer who
//     thinks they built a clustering check in fact got an unrelated exact-equality rule with no
//     warning at all. Confirmed live, 2026-11-24: POST .../canvas/simulate with
//     { conditionKind: "percentSpread", field: "bidAmount", value: 5 } returned 200 and
//     "explanation": "Fire when bidAmount equals 5." Filed as IMP-BUC077 (Bug).
//
// Test 3 below reproduces IMP-BUC077 and is the formal Defect Report for it, per AGENTS.md's
// "Test Engine registration" and "Defect resolution lifecycle" sections -- it asserts the
// CORRECT behaviour (a rejection), so it is expected to fail until the fix lands; that failing
// run is deliberate, not a mistake in this file.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

const MESSAGE_TYPE = ENV.messageTypeCode; // pain.001.001.09, seeded on every stack

const createdRuleIds: string[] = [];

async function cleanupRule(id: string) {
  const current = await apiJson<{ etag?: string }>(`/api/v1/rules/${id}`);
  if (current.status === 200 && current.body.etag) {
    await apiJson(`/api/v1/rules/${id}`, { method: "DELETE", headers: { "if-match": current.body.etag } });
  }
}

test("BUC-052-1 (realistic): a vendor-concentration aggregate rule for repeat sole-source awards is accepted and stored", async () => {
  const name = correlationId("SIT-BUC052-vendor-concentration");
  const made = await apiJson<{ id: string; status: string; condition_json: Record<string, unknown>; etag: string }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "fraud", severity: "high", source: "Procurement Integrity",
      description: "Repeat sole-source awards to one vendor within a rolling 30-day window (msgId field stands in for a real vendorId field).",
      messageTypeCode: MESSAGE_TYPE,
      condition: {
        kind: "aggregate", function: "count",
        groupBy: [{ fieldId: "msgId" }],
        window: { type: "sliding", length: "P30D" },
        includeCurrent: true, operator: "gte", threshold: 3,
      },
    }),
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  createdRuleIds.push(made.body.id);
  assert.equal(made.body.status, "in_review", "a newly authored rule awaits maker-checker sign-off, same as case 052's checkpoint step");
  assert.equal((made.body.condition_json as { function?: string }).function, "count");
  assert.equal((made.body.condition_json as { threshold?: number }).threshold, 3);
});

test("BUC-052-2 (edge: boundary value): a count aggregate's threshold must be a whole number -- 2.5 is refused, 3 and 0 are accepted", async () => {
  const rejected = await apiJson<{ error: { message: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("SIT-BUC052-boundary-bad"), category: "fraud", severity: "high",
      messageTypeCode: MESSAGE_TYPE,
      condition: {
        kind: "aggregate", function: "count", groupBy: [{ fieldId: "msgId" }],
        window: { type: "sliding", length: "P30D" }, includeCurrent: true, operator: "gte", threshold: 2.5,
      },
    }),
  });
  assert.equal(rejected.status, 422, "a fractional count threshold must be refused, not silently truncated or accepted");
  assert.match(rejected.body.error.message, /whole number/);

  const accepted = await apiJson<{ id: string }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("SIT-BUC052-boundary-ok"), category: "fraud", severity: "medium",
      messageTypeCode: MESSAGE_TYPE,
      condition: {
        kind: "aggregate", function: "count", groupBy: [{ fieldId: "msgId" }],
        window: { type: "sliding", length: "P30D" }, includeCurrent: true, operator: "gte", threshold: 0,
      },
    }),
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  createdRuleIds.push(accepted.body.id);
});

test("BUC-052-3 (adversarial, IMP-BUC077, expected to fail until fixed): Rule Canvas must refuse an unrecognised conditionKind instead of silently treating it as field_equals", async () => {
  const res = await apiJson<{ data?: { condition: Record<string, unknown>; explanation: string }; error?: { message: string } }>(
    "/api/v1/rules/canvas/simulate",
    {
      method: "POST",
      body: JSON.stringify({
        name: "cover-bid-cluster-check-SIT",
        nodes: [{ id: "c1", kind: "condition", conditionKind: "percentSpread", field: "bidAmount", value: 5 }],
        payload: { bidAmount: 5 },
      }),
    },
  );
  // Correct behaviour: a conditionKind the Canvas does not actually support is a validation
  // error (422), naming the kinds it does support -- never a silent 200.
  assert.equal(res.status, 422, `Canvas accepted an unknown conditionKind ("percentSpread") as if it were valid and silently compiled it to ${JSON.stringify((res.body as { data?: { condition?: unknown } }).data?.condition)} -- IMP-BUC077 (confirmed live 2026-11-24, not yet fixed)`);
});

after(async () => {
  for (const id of createdRuleIds) await cleanupRule(id);
});
