// Business case 101 (docs/business-cases/drafts/101-luxury-vehicle-yacht-aircraft-dealer-aml-reporting.md),
// drafted and walked this cycle by the luxury-goods business-domain agent as the write-up's own
// persona (a dealer compliance officer) would: prove that each luxury-asset category's own
// EU AMLR Annex IV reporting threshold (motor vehicles EUR 250,000; watercraft/aircraft
// EUR 7,500,000; jewelry/watches EUR 10,000) fires independently through Rule Canvas's live
// backend, that a boundary sale one unit under threshold never fires, and that a sale left
// unclassified or mis-declared into no known category is itself caught by a dedicated catch-all
// rule rather than silently clearing every category gate at once. Pure API-level (no Selenium
// browser dependency), the same pattern 86-89-pentest-*.sit.ts already use, since every claim
// this case makes is backed by Rule Canvas's own HTTP API
// (apps/api/src/modules/ruleCanvas.ts), not a screen.
//
// Scope, per the case's own "What Sand Bench does not do here": every sale here is synthetic;
// the API channel is captured by the API Desk simulator, not a real registration system; the
// EUR figures are the dealer's/regulator's own policy input (AMLR Annex IV, see the case's
// Sources section) fed into the rule, never decided by Sand Bench itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";

type CanvasNode = { id: string; kind: "condition"; conditionKind: string; field: string; value?: unknown; values?: string[] };

async function simulate(name: string, nodes: CanvasNode[], payload: Record<string, unknown>) {
  const res = await apiJson<{ data: { simulation: { fired: boolean } } }>("/api/v1/rules/canvas/simulate", {
    method: "POST",
    body: JSON.stringify({ name, nodes, payload }),
  });
  assert.equal(res.status, 200, `canvas simulate must succeed: ${JSON.stringify(res.body)}`);
  return res.body.data.simulation.fired;
}

const CATEGORIES = ["motor_vehicle", "watercraft_or_aircraft", "jewelry_watch"] as const;
const THRESHOLD_EUR: Record<(typeof CATEGORIES)[number], number> = {
  motor_vehicle: 250_000,
  watercraft_or_aircraft: 7_500_000,
  jewelry_watch: 10_000,
};

function categoryThresholdNodes(category: string): CanvasNode[] {
  return [
    { id: "c1", kind: "condition", conditionKind: "field_equals", field: "assetCategory", value: category },
    { id: "c2", kind: "condition", conditionKind: "amount_gte", field: "saleValueEur", value: THRESHOLD_EUR[category as (typeof CATEGORIES)[number]] },
  ];
}

const CATCHALL_NODES: CanvasNode[] = [
  { id: "c1", kind: "condition", conditionKind: "country_not_in", field: "assetCategory", values: [...CATEGORIES] },
];

// --- BUC101-1: the realistic path — each category's own threshold fires at or above its own
// figure, and never bleeds into another category's much larger or smaller figure. -------------
for (const category of CATEGORIES) {
  test(`BUC101-1 ${category} sale at or above its own EUR ${THRESHOLD_EUR[category]} threshold fires that category's rule`, async () => {
    const nodes = categoryThresholdNodes(category);
    const fired = await simulate(`${category}-threshold`, nodes, { assetCategory: category, saleValueEur: THRESHOLD_EUR[category] });
    assert.equal(fired, true, `${category} at exactly its own threshold must fire`);
  });
}

test("BUC101-1b a watercraft/aircraft sale under the vehicle's own EUR 250,000 figure does not fire the vehicle rule, even though it is far above the vehicle threshold in absolute terms", async () => {
  // Cross-category guard: a EUR 8,000,000 yacht sale must never trip the *vehicle* rule just
  // because 8,000,000 >= 250,000 -- the rule's field_equals leg must keep the categories apart.
  const nodes = categoryThresholdNodes("motor_vehicle");
  const fired = await simulate("vehicle-threshold-cross-check", nodes, { assetCategory: "watercraft_or_aircraft", saleValueEur: 8_000_000 });
  assert.equal(fired, false, "the vehicle rule must not fire for a sale declared in a different category");
});

// --- BUC101-2: the edge case — the exact boundary, one EUR under and one EUR over, for the
// category with the highest, least forgiving figure (watercraft/aircraft). ---------------------
test("BUC101-2 a watercraft/aircraft sale one EUR under its own EUR 7,500,000 threshold does not fire; exactly at it, it does", async () => {
  const nodes = categoryThresholdNodes("watercraft_or_aircraft");
  const under = await simulate("watercraft-threshold-boundary", nodes, { assetCategory: "watercraft_or_aircraft", saleValueEur: THRESHOLD_EUR.watercraft_or_aircraft - 1 });
  assert.equal(under, false, "one EUR under the threshold must not fire");
  const at = await simulate("watercraft-threshold-boundary", nodes, { assetCategory: "watercraft_or_aircraft", saleValueEur: THRESHOLD_EUR.watercraft_or_aircraft });
  assert.equal(at, true, "exactly at the threshold must fire");
});

// --- BUC101-3: the adversarial/negative case — a sale left blank, or deliberately mis-declared
// with an asset-category label that matches none of the three known values, must not silently
// clear every rule; the dedicated catch-all must fire instead. This is the real-world evasion
// pattern this case's Rule Canvas note names: mis-declaring or omitting the asset category to
// dodge a category-specific reporting gate. ----------------------------------------------------
test("BUC101-3 a sale with a blank or unrecognized asset category fires none of the three category rules, but does fire the catch-all", async () => {
  const adversarialPayloads = [
    { assetCategory: "", saleValueEur: 9_000_000 },
    { assetCategory: "classic_car", saleValueEur: 9_000_000 }, // a plausible-looking but unmapped label
  ];
  for (const payload of adversarialPayloads) {
    for (const category of CATEGORIES) {
      const fired = await simulate(`${category}-threshold`, categoryThresholdNodes(category), payload);
      assert.equal(fired, false, `category ${category} must not fire for payload ${JSON.stringify(payload)} -- it is not that category`);
    }
    const caughtByCatchAll = await simulate("unclassified-catchall", CATCHALL_NODES, payload);
    assert.equal(caughtByCatchAll, true, `the catch-all rule must fire for an unclassified/mis-declared sale: ${JSON.stringify(payload)}`);
  }
});

test("BUC101-3b the catch-all does not fire for a correctly declared, known category (no false positive)", async () => {
  for (const category of CATEGORIES) {
    const fired = await simulate("unclassified-catchall", CATCHALL_NODES, { assetCategory: category, saleValueEur: 1 });
    assert.equal(fired, false, `the catch-all must not fire once ${category} is a recognized category`);
  }
});

// --- BUC101-4: maker-checker staging -- a staged threshold rule is held in_review, not
// immediately active, matching the case's own "named compliance officer" sign-off claim. -------
test("BUC101-4 staging a category threshold rule through POST /api/v1/rules leaves it in_review pending maker-checker sign-off", async () => {
  const name = `SIT BUC101 watercraft threshold ${Date.now()}`;
  const made = await apiJson<{ id: string; status: string; etag: string }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name,
      category: "sanctions",
      severity: "high",
      source: "Luxury Goods Compliance",
      description: "EU AMLR Art 74 Annex IV watercraft/aircraft EUR 7,500,000 threshold",
      condition: { kind: "all", conditions: [{ kind: "field_equals", field: "cdtrCtry", value: "watercraft_or_aircraft" }, { kind: "amount_gte", field: "instdAmt", value: 7_500_000 }] },
    }),
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.status, "in_review", "a freshly staged rule must wait for maker-checker sign-off, not go live unapproved");
  // best-effort cleanup -- a leaked rule from a prior failed run must never block this one
  await apiJson(`/api/v1/rules/${made.body.id}`, { method: "DELETE", headers: { "if-match": made.body.etag } }).catch(() => {});
});
