// Business case 01 (docs/business-cases/001-correspondent-banking-sanctions-screening.md):
// permanent regression coverage for the capability-gap finding filed as IMP-BUC083 -- the
// case's own Overview and workflow (step 3, the "Getting started" checklist) promise that
// Rule Bench can test "near-match names, transliterations," but the live Rule Bench condition
// model has no fuzzy or phonetic name-match leaf: `apps/api/src/modules/ruleEngine/kinds.ts:16-17`
// says so in its own doc comment ("Wave 2 kinds (fuzzy name match, identifier match, ownership
// graph, deviation from a baseline, sequences) are deliberately absent"). Only the four legacy
// leaves (amount_gte, country_in, country_not_in, field_equals) and the Wave 1 leaves (compare,
// geography, aggregate) exist; `compare`'s own normalize[] pipeline
// (`apps/api/src/modules/ruleEngine/conditions.ts:21-23`) is limited to trim, casefold,
// stripDiacritics and collapseWs -- it folds accents, it does not do edit-distance/phonetic
// matching. The `geography` leaf's spelling-variant support
// (`apps/api/src/modules/ruleEngine/geography.ts:1-10`) is scoped to country/jurisdiction names
// from CLDR data, never to a person or entity (beneficiary) name, which is what this case's own
// sanctions-screening scenario actually screens.
//
// Three cases, run directly against the live API (no browser needed -- these are rule-definition
// and validation checks, not a full dataset-and-suite run; that happy-path run for an *exact*
// sanctions name match is already covered end to end by
// sit/cases/120-business-use-case-correspondent-banking-sanctions-screening.sit.ts):
//  - BUC01G-REALISTIC: the documented workaround for "near-match names" -- enumerating each known
//    variant spelling into a compare `in` list -- is real and persists correctly.
//  - BUC01G-EDGE: a compare `eq` leaf with the full normalize[] pipeline folds a pure diacritic
//    variant (an accented vs. unaccented spelling) to the same string, but its own preview
//    explanation still reads as plain equality -- confirming the leaf is normalized exact-match,
//    not approximate/fuzzy matching, so a genuine spelling difference (not just a diacritic)
//    would not be caught by this leaf either.
//  - BUC01G-ADV: the API is asked, directly, for a condition kind that would do real fuzzy name
//    matching ("fuzzyMatch") and refuses it with the exact unknown-kind message naming every
//    kind that IS accepted -- live, authoritative confirmation that no such leaf exists to fall
//    back on today.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";

type Rule = { id: string; etag: string; condition: Record<string, unknown> };
const created: Rule[] = [];

after(async () => {
  for (const rule of created) {
    const fresh = await apiJson<{ data: Rule }>(`/api/v1/rules/${rule.id}`);
    if (fresh.status === 200) await apiJson(`/api/v1/rules/${rule.id}`, { method: "DELETE", headers: { "if-match": (fresh.body as { data: Rule }).data.etag } });
  }
});

const TYPE = "pain.001.001.09";
// Known-good field on this message type, reused from sit/cases/73r-rule-bench-wave1-model.sit.ts.
const PAYEE = { xpath: "/Document/CstmrCdtTrfInitn/PmtInf/CdtTrfTxInf/Cdtr/Nm", fieldId: "cdtrNm" };

test("BUC01G-REALISTIC sanctions near-match workaround: an enumerated variant-spelling list is the real, documented path, and it persists", async () => {
  const condition = { kind: "compare", path: PAYEE, operator: "in", values: ["OSAMA BIN LADEN", "USAMA BIN LADIN", "OSAMA BIN LADIN"] };
  const res = await apiJson<Rule & { id: string }>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name: `near-match enumerated variants ${Date.now()}`, category: "sanctions", severity: "high", condition, messageTypeCode: TYPE }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  created.push(res.body);
  const saved = await apiJson<{ data: { condition_json: { operator: string; values: string[] } } }>(`/api/v1/rules/${res.body.id}`);
  assert.equal(saved.body.data.condition_json.operator, "in");
  assert.equal(saved.body.data.condition_json.values.length, 3, "every manually enumerated variant spelling is kept verbatim -- there is no dedupe/merge/fuzzy-expansion of the list");
});

test("BUC01G-EDGE normalize[] on a compare leaf folds diacritics, but stays plain equality -- not fuzzy/phonetic matching", async () => {
  const condition = { kind: "compare", path: PAYEE, operator: "eq", value: "JOSE MARTINEZ", caseSensitive: false, normalize: ["trim", "casefold", "stripDiacritics", "collapseWs"] };
  const res = await apiJson<{ data: { explanation: string; problems: string[] } }>("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({ condition, category: "sanctions", severity: "high", messageTypeCode: TYPE }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.problems, [], "the normalized compare leaf is a well-formed, acceptable rule on this message type");
  // compareDsl() (apps/api/src/modules/ruleEngine/conditions.ts:643-654) renders "eq" as a plain
  // "=" over the normalize-pipeline-wrapped field -- a deterministic string transform (trim,
  // casefold, stripDiacritics, collapseWs) compared for exact equality, never a similarity score.
  assert.match(res.body.data.explanation, /collapseWs\(stripDiacritics\(casefold\(trim\(.+\)\)\)\)\s*=\s*"JOSE MARTINEZ"/, `expected a normalized exact-equality explanation, got: ${res.body.data.explanation}`);
  assert.ok(
    !/fuzzy|similar|approximat|phonetic|distance/i.test(res.body.data.explanation),
    `the explanation must never claim fuzzy/approximate matching -- got: ${res.body.data.explanation}`,
  );
});

test("BUC01G-ADV the API refuses an invented fuzzy-name-match condition kind -- no such leaf exists to fall back on", async () => {
  const condition = { kind: "fuzzyMatch", path: PAYEE, value: "OSAMA BIN LADEN", threshold: 0.8 };
  const res = await apiJson("/api/v1/rules/preview", {
    method: "POST",
    body: JSON.stringify({ condition, category: "sanctions", severity: "high", messageTypeCode: TYPE }),
  });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  const message = JSON.stringify(res.body);
  assert.match(message, /condition\.kind must be/i);
  // Every kind the API actually accepts today is named in its own refusal message, live --
  // fuzzy/phonetic name matching is not among them.
  for (const acceptedKind of ["amount_gte", "country_in", "country_not_in", "field_equals", "compare", "geography", "aggregate"]) {
    assert.ok(message.includes(acceptedKind), `refusal message should list accepted kind "${acceptedKind}": ${message}`);
  }
  assert.ok(!/fuzzy/i.test(message), `the refusal message must not itself claim a fuzzy kind exists: ${message}`);
});
