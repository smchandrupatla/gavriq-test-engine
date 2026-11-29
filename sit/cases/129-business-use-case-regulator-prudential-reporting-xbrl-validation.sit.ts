// Business case 101 (docs/business-cases/drafts/101-prudential-reporting-xbrl-validation.md): a banking
// supervisor's reporting-framework team registers the quarter's tabular return layout once, and
// a reporting bank rehearses its draft filing against that layout before the live collection
// window opens -- catching a structural break (wrong column count / missing value) in rehearsal,
// never in the live system.
//
// Scope, per the case's own "What Sand Bench does not do here" section:
//   IN scope (asserted here): Message Designer's compute-only schema-workbench endpoints
//   (infer / validate / samples) used as the tabular-layout structural check this case's
//   workflow step 1 and 3 describe, exercised realistic + edge + adversarial.
//   OUT of scope (NOT asserted here): native XBRL/DPM taxonomy import (the case's own
//   capability table already marks this "Planned" -- see the case file); cross-template
//   reconciliation across two different return templates (also "Planned" there); submission
//   into a live supervisory collection system.
//
// Pattern: plain API-only SIT case (sit/cases/30-api-round-trip.sit.ts's style), no browser --
// this exercises Message Designer's Schema Workbench compute routes directly, the same routes
// apps/web/public's Designer Studio screen calls (apps/api/src/modules/registerSchemaRoutes.ts,
// schemaWorkbench.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";

type SchemaDraft = {
  name: string;
  format: "flat";
  root: string;
  flat: { style: "csv"; recordSeparator: "lf"; hasHeader: boolean; delimiter?: string };
  tree: { name: string; kind: "group"; children: Array<{ name: string; type: string; required: boolean }> };
};
type ValidateResult = { ok: boolean; engine: string; errors: string[] };

/** The quarter's tabular return layout: entity code, template line id and a reported amount --
 *  stands in for one row of a COREP/FINREP-style xBRL-CSV template, inferred the same way the
 *  Designer Studio screen infers a flat scheme from a pasted CSV header + sample row. */
function returnTemplateDraft(): SchemaDraft {
  return {
    name: "SIT prudential return template",
    format: "flat",
    root: "Row",
    flat: { style: "csv", recordSeparator: "lf", hasHeader: true, delimiter: "," },
    tree: {
      name: "Row",
      kind: "group",
      children: [
        { name: "entityCode", type: "string", required: true },
        { name: "templateLine", type: "string", required: true },
        { name: "reportedAmount", type: "decimal", required: true },
      ],
    },
  };
}

test("BUC101 a reporting bank's draft filing row conforms to the quarter's registered tabular return layout", async () => {
  const draft = returnTemplateDraft();
  const validRow = "BANK01,CO010100,1000000.00";
  const result = await apiJson<{ data: ValidateResult }>("/api/v1/catalog/schemas/validate", {
    method: "POST",
    body: JSON.stringify({ draft, instance: validRow }),
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.data.ok, true, `a well-formed return row must validate: ${JSON.stringify(result.body.data.errors)}`);
});

test("BUC101 edge: a return row with a zero reported amount (the scheme's own boundary, not a missing value) still conforms structurally", async () => {
  // Zero is a real, allowed reported amount for an unused template line -- the structural check
  // must not confuse "present and zero" with "missing"; that distinction belongs to a staged
  // Rule Bench business rule (amount_gte 0), not to schema-level structural validation.
  const draft = returnTemplateDraft();
  const boundaryRow = "BANK01,CO010200,0.00";
  const result = await apiJson<{ data: ValidateResult }>("/api/v1/catalog/schemas/validate", {
    method: "POST",
    body: JSON.stringify({ draft, instance: boundaryRow }),
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.data.ok, true, `a present-but-zero amount must still validate structurally: ${JSON.stringify(result.body.data.errors)}`);
});

test("BUC101 adversarial: a return row missing the mandatory reported-amount column fails structural validation before it ever reaches the live collection system", async () => {
  const draft = returnTemplateDraft();
  const malformedRow = "BANK01,CO010100"; // only 2 of the 3 mandatory columns present
  const result = await apiJson<{ data: ValidateResult }>("/api/v1/catalog/schemas/validate", {
    method: "POST",
    body: JSON.stringify({ draft, instance: malformedRow }),
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.data.ok, false, "a row missing a mandatory column must be rejected, not silently accepted");
  assert.ok(result.body.data.errors.length > 0, "a rejected row must carry at least one explaining error, for the filer's rehearsal evidence pack");
});
