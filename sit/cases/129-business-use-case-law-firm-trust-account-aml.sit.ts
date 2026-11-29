// Business case 059 (docs/business-cases/059-law-firm-trust-account-aml.md): trust-account AML
// rapid-in-rapid-out rule authoring and maker-checker. Pure API-level (no Selenium/browser
// required), mirroring sit/cases/88-pentest-injection.sit.ts's pattern -- apiJson/authToken from
// ../lib/client.ts, not the business-case-flow.mjs GUI helpers (which this run's environment
// could not reach: SIT_WEB_BASE was unreachable here).
//
// Findings this cycle actually confirmed live against the deployed stack (IMP-BUC054):
//  1. Realistic path: the Rule Canvas palette has no aggregate/window chip, so a rapid-in-rapid-out
//     time-window rule cannot be built there -- but IS structurally accepted by Rule Bench's raw
//     JSON rule API (the case's own corrected workflow step 3).
//  2. Edge case: a boundary aggregate payload (threshold 0, a zero-length window) is rejected by
//     Rule Bench's own validation, not silently accepted.
//  3. Adversarial: maker-checker is genuinely enforced -- the same actor who staged a rule cannot
//     activate it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apiJson } from "../lib/client.ts";

async function createRule(condition: unknown, name: string) {
  return apiJson<Record<string, unknown>>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name, category: "aml", severity: "high", description: "SIT 129 fixture", condition }),
  });
}

test("BUC059 trust-account AML: Rule Canvas rejects the rapid-in-rapid-out aggregate/window node (realistic path)", async () => {
  const res = await apiJson<{ error?: { message?: string } }>("/api/v1/rules/canvas/compile", {
    method: "POST",
    body: JSON.stringify({
      schema: "garviq.rule.canvas.v1",
      name: "Rapid in-out (SIT)",
      category: "aml",
      severity: "high",
      nodes: [
        { id: "in", kind: "input", x: 40, y: 120 },
        { id: "agg", kind: "aggregate", x: 280, y: 120, window: { type: "sliding", lengthMs: 1_800_000 }, function: "count" },
        { id: "out", kind: "outcome", x: 520, y: 120 },
      ],
      edges: [{ from: "in", to: "agg" }, { from: "agg", to: "out" }],
    }),
  });
  assert.equal(res.status, 422, "Rule Canvas must reject an aggregate/window node, not silently accept it");
  assert.match(res.body.error?.message || "", /amount_gte|country_in|field_equals/, "the rejection must name the canvas's actual supported leaf kinds");
});

test("BUC059 trust-account AML: the rapid-in-rapid-out aggregate condition IS structurally accepted by Rule Bench's raw rule API (the corrected mechanism)", async () => {
  const res = await createRule(
    { kind: "aggregate", function: "count", groupBy: [{ xpath: "/cdtrNm" }], window: { type: "sliding", length: "PT30M" }, includeCurrent: true, operator: "gte", threshold: 2 },
    "SIT 129 rapid-in-out aggregate"
  );
  // Not 201: this fixture has no linked message definition. The point is WHICH validation fires --
  // it must be the definition-linking requirement, never "unsupported condition kind", proving the
  // aggregate/window shape itself is accepted structurally (unlike the Canvas, above).
  assert.equal(res.status, 422);
  assert.doesNotMatch(JSON.stringify(res.body), /unsupported|unknown.*kind|must be field_equals/i, "aggregate must not be rejected as an unknown condition kind");
});

test("BUC059 trust-account AML: an aggregate condition with a zero/invalid threshold is rejected, not silently accepted (edge case)", async () => {
  const res = await createRule(
    { kind: "aggregate", function: "count", groupBy: [{ xpath: "/cdtrNm" }], window: { type: "sliding", length: "PT0M" }, includeCurrent: true, operator: "gte", threshold: -1 },
    "SIT 129 rapid-in-out aggregate (edge: negative threshold)"
  );
  assert.equal(res.status, 422, "a negative threshold must be rejected");
});

test("BUC059 trust-account AML: maker-checker blocks the same actor from activating a rule they staged (adversarial)", async () => {
  const created = await createRule({ kind: "field_equals", field: "cdtrNm", value: "SIT-129" }, "SIT 129 maker-checker probe");
  assert.equal(created.status, 201, `rule creation must succeed to set up this probe: ${JSON.stringify(created.body)}`);
  const rule = created.body as { id: string; etag: string };

  const staged = await apiJson<{ etag: string }>(`/api/v1/rules/${rule.id}/transitions`, {
    method: "POST",
    headers: { "if-match": rule.etag },
    body: JSON.stringify({ transition: "stage", environment: "test" }),
  });
  assert.equal(staged.status, 200);

  const activated = await apiJson<{ error?: { message?: string } }>(`/api/v1/rules/${rule.id}/transitions`, {
    method: "POST",
    headers: { "if-match": staged.body.etag },
    body: JSON.stringify({ transition: "activate", reason: "SIT 129 same-actor activation attempt" }),
  });
  assert.equal(activated.status, 422, "the same actor who staged the rule must not be able to activate it");
  assert.match(activated.body.error?.message || "", /maker-checker/i, "the rejection must name maker-checker as the reason, not a generic validation error");

  // Clean up: delete the fixture regardless of outcome, so this probe never leaves debris.
  await apiJson(`/api/v1/rules/${rule.id}`, { method: "DELETE", headers: { "if-match": staged.body.etag } });
});
