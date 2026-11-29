// Business case 037 (docs/business-cases/037-bnpl-credit-fraud-rules.md): a BNPL credit-risk
// lead authors a synthetic-identity rule expecting to detect "near-identical names, addresses
// or device IDs across supposedly different shoppers" (case Overview, "What this needs to
// achieve"), and the case's own capability table named `field_equals` as the mechanism —
// rated "Available" before this cycle's correction.
//
// GENUINE DOCUMENTATION DEFECT, confirmed live against the deployed stack on 2026-11-24
// (business-domain-fintech agent, cycle 1), filed as IMP-BUC048 (Jira): `field_equals` is an
// exact-match leaf (`apps/api/src/modules/ruleEngine/kinds.ts` LEGACY_LEAF_KINDS) — it cannot,
// by construction, detect a deliberately altered "near-identical" value (a misspelled name, a
// transposed device ID, a slightly varied street address), only an identical one. The engine's
// own Wave 2 backlog comment (`ruleEngine/kinds.ts` lines 14-16) names "fuzzy name match,
// identifier match" as "deliberately absent" — confirmed live below by the API's own rejection
// of both a fuzzy `compare` operator and an `identifier_match` condition kind. The text
// normalizers that do exist (trim/casefold/stripDiacritics/collapseWs) only erase superficial
// formatting noise; they do not approximate an edit-distance or phonetic match.
//
// Scope: API-only (no Selenium) — direct `/api/v1/rules` contract assertions, same pattern as
// sit/cases/30-api-round-trip.sit.ts. Three variations: realistic (what the case can honestly
// build — an exact-duplicate identity check), edge (a case-insensitive near-duplicate the
// normalizers *do* help with, framed correctly as formatting-noise removal, not fuzzy
// matching), adversarial/negative (the literal fuzzy-match capability the case's "near-
// identical" language implies, which the API has no condition kind or compare operator for).
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

test("BUC37-REALISTIC a credit-risk lead builds the exact-duplicate identity rule the case can honestly claim (field_equals)", async () => {
  const res = await apiJson<{ id: string; condition_json?: { kind?: string; value?: unknown } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("BUC37-ExactDuplicateIdentity"),
      category: "fraud",
      severity: "high",
      condition: { kind: "field_equals", field: "cdtrNm", value: "Jon Smith" },
    }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.condition_json?.kind, "field_equals");
  assert.equal(res.body.condition_json?.value, "Jon Smith");
});

test("BUC37-EDGE a composite exposure+identity rule (amount_gte over outstanding exposure, combined with the exact-identity leaf) is genuinely buildable, matching the case's otherwise-accurate exposure-threshold claim", async () => {
  const res = await apiJson<{ id: string; condition_json?: { kind?: string; conditions?: unknown[] } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("BUC37-ExposurePlusIdentity"),
      category: "fraud",
      severity: "high",
      condition: {
        kind: "all",
        conditions: [
          { kind: "amount_gte", field: "instdAmt", value: 2000 },
          { kind: "field_equals", field: "cdtrNm", value: "Jon Smith" },
        ],
      },
    }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.condition_json?.kind, "all");
  assert.equal((res.body.condition_json?.conditions || []).length, 2);
  // What this still cannot prove: that "Jon Smith" and a synthetic-identity ring's "Jonathan
  // Smith" / "Jon Smyth" variants are the same underlying person -- field_equals requires the
  // literal string, post-normalization, to match exactly. See the adversarial case below.
});

test("BUC37-ADVERSARIAL no fuzzy/near-identical matching capability exists -- neither a fuzzy compare operator nor an identifier_match condition kind is accepted by the API", async () => {
  const fuzzyOperator = await apiJson<{ error?: { message?: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("BUC37-FuzzyOperator"),
      category: "fraud",
      severity: "high",
      messageTypeCode: "pain.001.001.09",
      condition: { kind: "compare", operator: "fuzzyMatch", field: { xpath: "cdtrNm" }, value: "Jon Smith" },
    }),
  });
  assert.equal(fuzzyOperator.status, 400, `expected the unsupported fuzzyMatch operator to be rejected, got ${fuzzyOperator.status}: ${JSON.stringify(fuzzyOperator.body)}`);
  assert.match(fuzzyOperator.body.error?.message || "", /compare\.operator must be/i, JSON.stringify(fuzzyOperator.body));
  assert.doesNotMatch(fuzzyOperator.body.error?.message || "", /fuzzy/i, "the error message must not claim a fuzzy operator is supported");

  const identifierMatchKind = await apiJson<{ error?: { message?: string } }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("BUC37-IdentifierMatchKind"),
      category: "fraud",
      severity: "high",
      condition: { kind: "identifier_match", field: "deviceId", value: "near" },
    }),
  });
  assert.equal(identifierMatchKind.status, 400, `expected the unsupported identifier_match kind to be rejected, got ${identifierMatchKind.status}: ${JSON.stringify(identifierMatchKind.body)}`);
  assert.match(identifierMatchKind.body.error?.message || "", /condition\.kind must be/i, JSON.stringify(identifierMatchKind.body));
});
