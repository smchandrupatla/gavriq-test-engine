import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

// Manufacturing business cases 18 (docs/business-cases/018-manufacturing-b2b-edi-integration.md),
// 78 (docs/business-cases/078-conflict-minerals-due-diligence.md) and 101
// (docs/business-cases/drafts/101-manufacturing-recall-lot-traceability.md) each describe a composite
// compliance rule meant for the Rule Canvas (ASN tolerance+delivery-window, chain-of-custody gap,
// genealogy-gap). All three, on inspection, name a rule category that is not "sanctions", "fraud"
// or "aml" -- the three the server's category allow-list accepts
// (apps/api/src/modules/detectionRules.ts:19, CATEGORIES; :104, the 422 check) and the only three
// options the Rule Canvas's own category <select> offers (apps/web/public/rule-canvas/index.html:38).
// This file is the permanent regression confirming that a manufacturing/compliance rule has no
// honest category to pick, so a composite rule in any of these three cases' scenarios can be
// authored on the canvas but never saved. Originally found for case 18 as IMP-BUC027; this file
// extends that confirmed finding's coverage to cases 78/101 as IMP-BUC114, with explicit edge and
// adversarial variations per the business-domain-agent charter (AGENTS.md "Test variations, not
// one happy path").
//
// POST /api/v1/rules is exercised directly over the API (not the Rule Canvas GUI) because the
// defect is server-side and category-driven: the canvas's own save handler
// (apps/web/public/rule-canvas/canvas.js) posts straight to this same endpoint, so an API-level
// assertion is the same proof the IMP-BUC027 finding already relied on, without the added
// flakiness of driving the canvas's multi-step compile-then-save UI for a result the server
// alone determines.

// "purp" is a field that genuinely exists on the SIT fixture message type (pain.001.001.09) --
// confirmed live 2026-11-24 ("Known fields: bic, ccy, cdtrCtry, ..., purp"); a condition field
// that doesn't exist on the rule's message type fails its own, separate validation (422
// "unknown_field") before category is even reached, which would mask the defect under test.
function ruleBody(overrides: Record<string, unknown>) {
  return {
    name: correlationId("SIT-BUC-mfg-rule"),
    category: "fraud",
    severity: "medium",
    condition: { kind: "field_equals", field: "purp", value: "matched" },
    ...overrides,
  };
}

test("BUC18/78/101 manufacturing Rule Canvas category gap -- happy path: a rule saved under an allowed category (fraud) succeeds, confirming rule creation itself works and the defect is category-specific, not a general outage", async () => {
  const res = await apiJson("/api/v1/rules", { method: "POST", body: JSON.stringify(ruleBody({})) });
  assert.equal(res.status, 200, `expected a sanctioned-category rule to save: ${JSON.stringify(res.body)}`);
  const body = res.body as { id?: string; category?: string };
  assert.ok(body.id, "a saved rule must have an id");
  assert.equal(body.category, "fraud");
});

test("BUC18/78/101 manufacturing Rule Canvas category gap -- edge case: the exact non-financial-crime category each case's own scenario names (compliance / supply-chain / product-safety) is rejected with 422, confirming no honest category fits a manufacturing/EDI, conflict-minerals or recall-traceability rule", async () => {
  for (const category of ["compliance", "supply-chain", "product-safety"]) {
    const res = await apiJson("/api/v1/rules", { method: "POST", body: JSON.stringify(ruleBody({ category })) });
    assert.equal(res.status, 422, `category "${category}" should be rejected (case 18/78/101 scenario category), got ${res.status}: ${JSON.stringify(res.body)}`);
    const body = res.body as { error?: { message?: string } };
    assert.match(body.error?.message ?? "", /category must be sanctions, fraud, aml, or consumer_protection/i, `rejection must name the real allow-list so a reader can diagnose it, got: ${JSON.stringify(res.body)}`);
  }
});

test("BUC18/78/101 manufacturing Rule Canvas category gap -- adversarial: malformed/boundary category values are handled safely (either a clean 422, or a safely-normalized accept), never a 500, a DB error, or an unfiltered echo of the payload", async () => {
  // Confirmed live 2026-11-24: the server trims surrounding whitespace before the allow-list
  // check, so " fraud " normalizes to "fraud" and is accepted (200) -- not a defect, just
  // documented here so this case doesn't wrongly assert it should be rejected.
  const normalizedAndAccepted = await apiJson("/api/v1/rules", { method: "POST", body: JSON.stringify(ruleBody({ category: " fraud " })) });
  assert.equal(normalizedAndAccepted.status, 200, `whitespace-padded "fraud" should normalize and save: ${JSON.stringify(normalizedAndAccepted.body)}`);
  assert.equal((normalizedAndAccepted.body as { category?: string }).category, "fraud", "the stored category must be the trimmed value, not the raw padded string");

  const rejected = [
    "",
    "a".repeat(10_000),
    "fraud'; DROP TABLE detection_rules; --",
    "<script>alert(1)</script>",
  ];
  for (const category of rejected) {
    const res = await apiJson("/api/v1/rules", { method: "POST", body: JSON.stringify(ruleBody({ category })) });
    assert.equal(res.status, 422, `malformed category ${JSON.stringify(category.slice(0, 40))}${category.length > 40 ? "..." : ""} must be rejected as a validation error, not accepted or crashed, got ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`);
    const raw = JSON.stringify(res.body);
    assert.ok(!raw.includes("<script>"), "the server must not echo an unsanitized script payload back in the error response");
  }
});
