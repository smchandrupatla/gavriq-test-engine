// Business-domain agent (manufacturing) — permanent regression for the confirmed, documentation-
// corrected finding IMP-BUC027 (business case 018) and its sibling IMP-BUC097 (business case 078):
// Rule Canvas's server-side category allow-list (apps/api/src/modules/detectionRules.ts:19,104 —
// `CATEGORIES = ["sanctions", "fraud", "aml"]`) has no honest label for a manufacturing/supply-
// chain compliance rule (case 018's ASN-compliance composite; case 078's chain-of-custody gap
// rule), so neither case's scenario step "compose the rule on Rule Canvas" can actually be saved.
// This file proves that live against POST /api/v1/rules/canvas/{compile,save} and the plain
// POST /api/v1/rules save path, with the three variations AGENTS.md's business-domain-agent
// rules require: the realistic path (a manufacturing-shaped rule under an honest category is
// rejected), an edge case (the exact three allowed categories still work, proving the block is
// category-specific and not a general canvas outage), and an adversarial case (category-value
// manipulation cannot bypass the allow-list, and never produces a 500 or a half-saved rule).
import { test } from "node:test";
import assert from "node:assert/strict";
import { adminToken, asToken } from "../lib/pentest/provision.ts";
import { ENV } from "../lib/env.ts";

const SCHEMA = "garviq.rule.canvas.v1" as const;

function partNumberGraph(name: string, category: string) {
  return {
    schema: SCHEMA,
    name,
    category,
    severity: "medium",
    nodes: [
      { id: "out", kind: "outcome" },
      { id: "c1", kind: "condition", conditionKind: "field_equals", field: "purp", value: "matched" },
    ],
    edges: [{ from: "c1", to: "out" }],
  };
}

test("BUC018/078 realistic path — a manufacturing supplier-compliance rule has no honest Rule Canvas category and cannot be compiled or saved", async () => {
  const token = await adminToken();
  // Case 018 step 4 / case 078 step 3 both describe a compliance rule that is neither a
  // sanctions, fraud nor money-laundering check — "compliance" is the honest label a B2B/ERP
  // integration engineer or a responsible-sourcing officer would actually pick.
  const compiled = await asToken(token, "POST", "/api/v1/rules/canvas/compile", partNumberGraph("MfgPartNumberCompliance", "compliance"));
  assert.equal(compiled.status, 422, `compile must cleanly reject an honest non-finance-crime category, not accept it: ${compiled.status} ${compiled.text.slice(0, 200)}`);
  assert.match(compiled.text, /category must be sanctions, fraud, aml, or consumer_protection/i, "the 422 must name the exact allow-list case 018/078 fall outside of");

  // Confirm the plain (non-canvas) rule-save endpoint — the one both canvas's own save handler
  // and the classic Rule Bench form ultimately POST to — enforces the identical restriction, so
  // there is no alternate save path for this case's domain either (IMP-BUC027 scope note).
  const saved = await asToken(token, "POST", "/api/v1/rules", {
    name: "MfgPartNumberComplianceDirect", category: "compliance", severity: "medium",
    condition: { kind: "field_equals", field: "purp", value: "matched" },
  });
  assert.equal(saved.status, 422, `POST /api/v1/rules must reject the same honest category the canvas rejects: ${saved.status} ${saved.text.slice(0, 200)}`);
  assert.match(saved.text, /category must be sanctions, fraud, aml, or consumer_protection/i);
});

test("BUC018/078 edge case — the exact three allowed categories still compile the identical manufacturing condition, proving the block is category-specific", async () => {
  const token = await adminToken();
  for (const category of ["sanctions", "fraud", "aml"] as const) {
    const res = await asToken(token, "POST", "/api/v1/rules/canvas/compile", partNumberGraph(`MfgPartNumberOk-${category}`, category));
    assert.equal(res.status, 200, `the allowed category "${category}" must still compile the same part-number condition case 018/078 use: ${res.status} ${res.text.slice(0, 200)}`);
    assert.ok((res.json as { data?: { input?: unknown } })?.data?.input, `compiling under "${category}" must return a saveable input, confirming the condition itself is fine`);
  }
});

test("BUC018/078 adversarial case — category-value manipulation never bypasses the allow-list, never 500s, and never saves a mislabeled rule", async () => {
  const token = await adminToken();
  const attempts: Array<{ label: string; category: unknown }> = [
    { label: "mixed case", category: "Fraud" }, // detectionRules.ts lowercases before checking — must still pass, not bypass anything new
    { label: "leading/trailing whitespace", category: "  aml  " }, // trimmed server-side — must still resolve to a real allowed category, not slip past as something else
    { label: "whitespace-padded disallowed label", category: " compliance " },
    { label: "SQL-injection-shaped string", category: "fraud' OR '1'='1" },
    { label: "array instead of string", category: ["fraud", "aml"] }, // String(["fraud","aml"]) === "fraud,aml" -- must not accidentally coerce to a single allowed category
    { label: "object instead of string", category: { $ne: null } },
    { label: "empty string", category: "" },
    { label: "null", category: null },
  ];
  for (const attempt of attempts) {
    const res = await asToken(token, "POST", "/api/v1/rules", {
      name: `MfgAdversarial-${attempt.label.replace(/\W+/g, "-")}`, category: attempt.category, severity: "medium",
      condition: { kind: "field_equals", field: "purp", value: "matched" },
    });
    assert.notEqual(res.status, 500, `category manipulation (${attempt.label}) must never crash the server: ${res.status} ${res.text.slice(0, 200)}`);
    if (attempt.category === "Fraud" || attempt.category === "  aml  ") {
      // These two are the server's own documented normalization (trim + lowercase) landing on a
      // genuinely allowed category, not a bypass of the restriction — the rule saves normally.
      assert.equal(res.status, 200, `"${attempt.label}" should resolve to an allowed category after trim/lowercase, not be rejected: ${res.status} ${res.text.slice(0, 200)}`);
    } else {
      assert.equal(res.status, 422, `category manipulation (${attempt.label}) must be a clean 422, never a silent save under a disguised label: ${res.status} ${res.text.slice(0, 200)}`);
    }
  }
  const health = await fetch(`${ENV.apiBase}/health`, { signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
  assert.equal(health.status, 200, "the API must stay healthy after the adversarial category sweep");
});
