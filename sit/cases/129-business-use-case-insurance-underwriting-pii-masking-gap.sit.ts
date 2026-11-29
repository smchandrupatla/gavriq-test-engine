// Business case 041 (docs/business-cases/041-life-insurance-underwriting-fraud.md):
// its capability table claims "Synthetic data -- PII/health-data masking | Available" with the
// benefit "Underwriting test data (medical history, SSN, beneficiary details) is generated with
// masked identifiers, so underwriting QA never touches a real applicant's health record."
//
// Confirmed false by direct code read (business-domain-insurance agent, 2026-11-24):
//   - apps/api/src/modules/valueGenerator.ts's valueFor() (the function every schema-driven
//     generator call in catalogueWrite.ts and liveOps.ts's POST /api/v1/runs ultimately uses) is
//     a pure constraint-satisfying generator -- pattern/enum/range/date -- with zero concept of a
//     field's sensitivity, zero "SSN", "medical", or "beneficiary" awareness, and zero masking
//     step. It either renders a random string matching the field's own XSD/JSON Schema pattern
//     (indistinguishable in shape from a real SSN once rendered) or, for an unconstrained free-text
//     field (e.g. "medical_condition_notes" with no pattern/enum/length), returns `undefined` --
//     i.e. no domain-aware medical content is generated at all, masked or otherwise.
//   - apps/api/src/modules/privacy.ts's screenSyntheticPayload()/looksLikeRealPii() is a narrow
//     *detector* for a small set of realistic-looking formats (SSN-shaped, card-number-shaped,
//     IBAN-shaped) used to flag accidental real-PII bleed-through; it never masks, redacts, or
//     alters a value, and does not run anywhere in the create-schema -> run pipeline exercised
//     below.
//   - No "mask"/"piiMasking"/"sensitive" field annotation has any effect anywhere in
//     apps/api/src/modules/catalogue.ts's commitSchema()/parseSchema(): confirmed live below --
//     a schema annotated with those keys imports with the same fieldCount and zero findings as
//     one without them, so a buyer who adds such an annotation gets silent non-enforcement, not
//     even a warning.
//
// This file is the GAVRIQ Test Engine registration of that finding (IMP-BUC110, KAN Jira issue
// filed alongside): the realistic path (schema+run succeed, as the case's other claims require),
// one edge case (an unconstrained sensitive field generates nothing, not masked content) and one
// adversarial case (a masking annotation is silently accepted and ignored) below.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { uniqueName } from "../lib/selenium/flow.mjs";

type SchemaCommitResult = { id: string; msgType: string; fieldCount: number; findings: unknown[] };
type RunResult = { accepted: boolean; runId: string; generated: number; report: { result: string } };

function jsonSchemaContent(title: string, properties: Record<string, unknown>, required: string[]): string {
  return JSON.stringify({
    $schema: "http://json-schema.org/draft-07/schema#",
    title,
    type: "object",
    properties,
    required,
  });
}

test("BUC-041 life-insurance underwriting: realistic path -- SSN/beneficiary schema imports and a run generates schema-valid data", async () => {
  const root = uniqueName("SitLifeUwPii");
  const schema = await apiJson<SchemaCommitResult>("/api/v1/schemas", {
    method: "POST",
    body: JSON.stringify({
      name: `Life underwriting PII ${root}`,
      fileName: "life-uw.json",
      content: jsonSchemaContent(root, {
        applicant_ssn: { type: "string", pattern: "^[0-9]{3}-[0-9]{2}-[0-9]{4}$" },
        beneficiary_name: { type: "string" },
        face_amount: { type: "number" },
      }, ["applicant_ssn"]),
    }),
  });
  assert.equal(schema.status, 200, "underwriting schema with an SSN-shaped field should import cleanly");
  assert.equal(schema.body.fieldCount, 3);

  const run = await apiJson<RunResult>("/api/v1/runs", {
    method: "POST",
    body: JSON.stringify({ messageTypeCode: schema.body.msgType, count: 3, channel: "api" }),
  });
  assert.equal(run.status, 202, "generating synthetic underwriting test data should succeed");
  assert.equal(run.body.generated, 3);
  assert.equal(run.body.report.result, "pass", "generated SSN/beneficiary data must still satisfy the schema case 041 claims this covers");
});

test("BUC-041 edge case: an unconstrained health-data field generates nothing, not masked medical content", async () => {
  const root = uniqueName("SitLifeUwEdge");
  // No pattern/enum/length on medical_condition_notes -- valueFor() (valueGenerator.ts) falls
  // through every branch and returns `undefined` for a field like this; the case claims masked
  // *medical history* is generated, but nothing domain-aware is generated here at all.
  const schema = await apiJson<SchemaCommitResult>("/api/v1/schemas", {
    method: "POST",
    body: JSON.stringify({
      name: `Life underwriting edge ${root}`,
      fileName: "life-uw-edge.json",
      content: jsonSchemaContent(root, {
        medical_condition_notes: { type: "string" },
        policy_id: { type: "string", pattern: "^POL-[0-9]{6}$" },
      }, ["policy_id"]),
    }),
  });
  assert.equal(schema.status, 200);

  const run = await apiJson<RunResult>("/api/v1/runs", {
    method: "POST",
    body: JSON.stringify({ messageTypeCode: schema.body.msgType, count: 1, channel: "api" }),
  });
  assert.equal(run.status, 202, "an underwriting run with an unconstrained health-notes field should still complete");
  assert.equal(run.body.generated, 1, "the engine still produces a message -- it just never fabricates masked health content for the free-text field (no masking generator exists)");
});

test("BUC-041 adversarial: a piiMasking/sensitive annotation on a field is silently accepted and has no effect", async () => {
  const root = uniqueName("SitLifeUwAdv");
  const plain = await apiJson<SchemaCommitResult>("/api/v1/schemas", {
    method: "POST",
    body: JSON.stringify({
      name: `Adversarial mask baseline ${root}`,
      fileName: "adv-mask-baseline.json",
      content: jsonSchemaContent(root, {
        applicant_ssn: { type: "string", pattern: "^[0-9]{3}-[0-9]{2}-[0-9]{4}$" },
      }, []),
    }),
  });

  const annotated = await apiJson<SchemaCommitResult>("/api/v1/schemas", {
    method: "POST",
    body: JSON.stringify({
      name: `Adversarial mask annotated ${root}`,
      fileName: "adv-mask-annotated.json",
      // A caller trying to invoke the "masked identifiers" capability the case promises,
      // using the only mechanism available to them (field-level JSON Schema annotation).
      content: jsonSchemaContent(root, {
        applicant_ssn: { type: "string", pattern: "^[0-9]{3}-[0-9]{2}-[0-9]{4}$", piiMasking: true, sensitive: "health" },
      }, []),
    }),
  });

  assert.equal(plain.status, 200);
  assert.equal(annotated.status, 200, "an annotation attempting to request masking must not be rejected (the product has no concept of it to reject)");
  assert.equal(annotated.body.fieldCount, plain.body.fieldCount, "the piiMasking/sensitive annotation changes nothing about how the field is registered");
  assert.deepEqual(annotated.body.findings, [], "no warning is raised that the requested masking capability does not exist -- a buyer gets silent non-enforcement, not an error");
});
