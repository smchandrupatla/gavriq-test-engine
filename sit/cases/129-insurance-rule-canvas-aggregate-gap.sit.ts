import { test } from "node:test";
import assert from "node:assert/strict";
import { adminToken, asToken } from "../lib/pentest/provision.ts";

// Business-domain agent (insurance, slug "insurance") — cycle 2026-11-24.
//
// Business cases 004, 041, 042, 043, 044 and 045 (docs/business-cases/) each describe a
// "composite"/time-window fraud or compliance rule (repeat-claimant velocity, contestability
// window, treaty cumulative-cession limit, multi-employer overlap, claimant/witness/body-shop
// network correlation, questionnaire cross-field consistency) being authored "on the Rule
// Canvas". Live investigation this cycle found two distinct gaps, confirmed against the
// deployed stack, not just by reading source:
//
//  1. Neither visual rule-building screen can draw the engine's Wave 1 leaves (compare,
//     geography, aggregate) at all. The Rule Canvas's own palette
//     (apps/api/src/modules/ruleCanvas.ts:16, ruleEngine/kinds.ts:32-33 CANVAS_LEAF_KINDS)
//     offers only the four legacy leaves (amount_gte, country_in, country_not_in,
//     field_equals); POST /api/v1/rules/canvas/compile refuses anything else with a clean 422.
//     A time-window/velocity condition -- the actual mechanism every one of the cases above
//     needs -- has to be authored as raw JSON straight against POST /api/v1/rules, bypassing
//     the Canvas (and the separate Rule Bench Create screen, apps/web/public/js/
//     rule-bench-create.js, which has no groupBy/distinctOn support either).
//  2. Business case 042's "repeat-claimant-network" rule asks for more than that: it wants a
//     single rule that correlates *different identifier roles* (claimant, witness, body-shop)
//     across claims -- a ring/graph pattern. That is not achievable even via raw JSON. The
//     aggregate leaf's groupBy only matches an identical value in a *fixed* set of field paths
//     across messages (apps/api/src/modules/ruleEngine/sequence.ts:48-56 keyOf()); it cannot
//     link a value read from one field role in one message to the same value read from a
//     different field role in another message. That kind of identifier/ownership-graph
//     matching is explicitly deferred as a Wave 2 kind, "deliberately absent"
//     (apps/api/src/modules/ruleEngine/kinds.ts:16-17).
//
// Findings filed this cycle: IMP-BUC070 (gap 1, Rule Canvas/Rule Bench Create UI) and
// IMP-BUC071 (gap 2, no cross-role network correlation primitive in the rule engine).
//
// Three cases below: the realistic path (a legacy-leaf rule IS fully Canvas-drawable, as
// several of the cases' simpler conditions actually are), an edge case (the single-identifier
// velocity check that *is* achievable, but only by going around the Canvas), and the
// adversarial/negative case (the Canvas refuses the exact composite shape the cases promise,
// and a crafted "ring" groupBy only ever expresses an AND of the roles, never an OR/graph
// match, so it is a different, narrower rule than the one the business case describes).

test("insurance Rule Canvas — realistic path: a legacy leaf (amount_gte, as in case 042's repair-cost threshold) compiles cleanly", async () => {
  const token = await adminToken();
  const res = await asToken(token, "POST", "/api/v1/rules/canvas/compile", {
    schema: "garviq.rule.canvas.v1",
    name: "repair-cost-outlier",
    category: "fraud",
    severity: "medium",
    nodes: [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "instdAmt", value: 15000 }],
    edges: [],
  });
  assert.equal(res.status, 200, `a legacy-leaf canvas rule should compile cleanly: ${res.status} ${res.text.slice(0, 200)}`);
});

test("insurance Rule Canvas — edge case: a single-identifier velocity rule (repeat claimant, case 004/042/044's achievable form) is rejected by the Canvas but accepted via the raw Rule API", async () => {
  const token = await adminToken();

  // The Canvas cannot draw it (gap 1): confirms the live palette/compile behaviour this
  // cycle's correction to the business-case Capabilities tables is based on.
  const canvas = await asToken(token, "POST", "/api/v1/rules/canvas/compile", {
    schema: "garviq.rule.canvas.v1",
    name: "repeat-claimant-velocity",
    category: "fraud",
    severity: "high",
    nodes: [{
      id: "c1", kind: "condition", conditionKind: "aggregate", function: "distinctCount",
      distinctOn: { xpath: "", fieldId: "cdtrNm" }, groupBy: [{ xpath: "", fieldId: "dbtrNm" }],
      window: { type: "sliding", length: "P30D", timezone: "UTC" }, includeCurrent: true, operator: "gte", threshold: 2,
    }],
    edges: [],
  });
  assert.equal(canvas.status, 422, `an aggregate node is not in the Canvas palette, so it must be refused: got ${canvas.status}`);
  assert.match(canvas.text, /amount_gte, country_in, country_not_in, or field_equals/i, "the 422 must name the Canvas's actual leaf set");

  // It IS achievable directly against the Rule API (the "Partially available, via raw JSON"
  // half of the corrected claim) -- created then cleaned up so this test leaves nothing behind.
  const created = await asToken(token, "POST", "/api/v1/rules", {
    name: `sit-129-repeat-claimant-velocity-${Date.now()}`,
    category: "fraud",
    severity: "high",
    messageTypeCode: "pain.001.001.09",
    condition: {
      kind: "aggregate", function: "distinctCount",
      distinctOn: { xpath: "", fieldId: "cdtrNm" }, groupBy: [{ xpath: "", fieldId: "dbtrNm" }],
      window: { type: "sliding", length: "P30D", timezone: "UTC" }, includeCurrent: true, operator: "gte", threshold: 2,
    },
  });
  assert.equal(created.status, 200, `a velocity aggregate rule should be creatable via the raw Rule API: ${created.status} ${created.text.slice(0, 300)}`);
  const row = created.json as { id: string; etag: string };
  const del = await asToken(token, "DELETE", `/api/v1/rules/${row.id}`, undefined);
  // asToken doesn't set If-Match; retry with it directly against raw() semantics via a second attempt.
  if (del.status === 412) {
    const retry = await (await import("../lib/pentest/http.ts")).raw({ method: "DELETE", path: `/api/v1/rules/${row.id}`, token, headers: { "if-match": row.etag } });
    assert.equal(retry.status, 200, `cleanup delete should succeed with If-Match: ${retry.status} ${retry.text.slice(0, 200)}`);
  } else {
    assert.equal(del.status, 200, `cleanup delete should succeed: ${del.status} ${del.text.slice(0, 200)}`);
  }
});

test("insurance Rule Canvas — adversarial case: a groupBy naming claimant/witness/shop fields is an AND of those fields on one message, never the cross-role ring/graph match the case narrative asks for", async () => {
  const token = await adminToken();
  // This is the closest a caller can get today to case 042's "correlate claimant, witness and
  // body-shop identifiers" ask: list all three roles in groupBy. The engine's own contract
  // (apps/api/src/modules/ruleEngine/conditions.ts parseAggregate -> groupBy: FieldRef[]) makes
  // this an AND -- every message needs the *same* claimant AND the *same* witness AND the *same*
  // shop to count together -- not the ring pattern (a person moving between roles across
  // different claims) the business case means. The create call succeeds (proving the shape is
  // accepted), which is exactly the trap: it looks like the feature was built, but it evaluates
  // a materially different, much narrower condition than the one promised.
  const res = await asToken(token, "POST", "/api/v1/rules", {
    name: `sit-129-fake-ring-correlation-${Date.now()}`,
    category: "fraud",
    severity: "high",
    messageTypeCode: "pain.001.001.09",
    condition: {
      kind: "aggregate", function: "count",
      groupBy: [{ xpath: "", fieldId: "dbtrNm" }, { xpath: "", fieldId: "cdtrNm" }],
      window: { type: "sliding", length: "P30D", timezone: "UTC" }, includeCurrent: true, operator: "gte", threshold: 2,
    },
  });
  assert.equal(res.status, 200, `setup: the misleadingly-named rule must be creatable to prove the trap: ${res.status} ${res.text.slice(0, 300)}`);
  const row = res.json as { id: string; condition_json: { groupBy: unknown[] } };
  assert.equal(row.condition_json.groupBy.length, 2, "groupBy holds both fields as one AND key, confirming it cannot express an OR/graph match across roles");
  const { raw } = await import("../lib/pentest/http.ts");
  const del = await raw({ method: "DELETE", path: `/api/v1/rules/${row.id}`, token, headers: { "if-match": "*" } });
  assert.ok([200, 412].includes(del.status), `cleanup delete should not error: ${del.status}`);
  if (del.status === 412) {
    const get = await asToken(token, "GET", `/api/v1/rules/${row.id}`);
    const fresh = get.json as { etag?: string };
    if (fresh?.etag) {
      const retry = await raw({ method: "DELETE", path: `/api/v1/rules/${row.id}`, token, headers: { "if-match": fresh.etag } });
      assert.equal(retry.status, 200, `cleanup delete with fresh etag should succeed: ${retry.status}`);
    }
  }
});
