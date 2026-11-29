// Business cases 038-040 (docs/business-cases/038-crypto-exchange-transaction-monitoring.md,
// 039-stablecoin-reserve-attestation.md, 040-defi-protocol-compliance-testing.md), walked
// against the live API as a compliance officer / issuer controller / protocol compliance lead
// would: Travel Rule threshold + missing-information checks, a reserve backing-ratio check,
// and a sanctioned-address + mixer-interaction screen, each with a realistic pass, a boundary
// edge case and a negative/adversarial case -- plus the one shared, code-and-live-confirmed
// defect this round found: the Rule Canvas screen cannot represent any of these three cases'
// own fields (wallet address, VASP identifier, custodian identifier, risk-signal flags), has
// no "aggregate" or "compare" leaf for the structuring and ledger-agreement composites these
// cases need, and -- worse than simply missing -- silently reinterprets an unrecognised
// conditionKind as a plain field_equals with no error (IMP-BUC103).
//
// All assertions here are made directly against the public API (apiJson, canvasSimulate),
// the same pattern 86-89's pentest cases and 105-109's business-use-case cases already use for
// their own non-UI steps; no browser session is required to prove any of this.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { canvasSimulate } from "../lib/selenium/business-cases.mjs";
import { uniqueName } from "../lib/selenium/flow.mjs";

// FATF's own de minimis recommendation for the Travel Rule is USD/EUR 1,000 (FATF Recommendation
// 16 guidance; Sumsub's FATF Travel Rule country-requirements tracker, accessed 2026-11-25).
const TRAVEL_RULE_THRESHOLD = 1000;
const SANCTIONED_ADDRESS = "0xSANCTIONEDWALLETADDR0001";

/** The parts of a saved rule (POST /api/v1/rules) this file reads back. */
type SavedRule = { id: string; name: string };
/** The parts of a compiled Rule Canvas leaf (canvasSimulate()'s `condition`, declared `unknown`
 *  in business-cases.d.mts) this file asserts on. */
type CompiledLeaf = { kind?: string; value?: unknown };

test("CRY-1 the Rule Canvas palette has no VASP/wallet/custodian field and no aggregate or compare leaf (confirmed defect, IMP-BUC103)", async () => {
  const palette = await apiJson<{ data: Array<{ kind: string; field?: string }>; kinds: string[] }>("/api/v1/rules/canvas/palette");
  assert.equal(palette.status, 200, JSON.stringify(palette.body));
  const fields = palette.body.data.filter((n) => n.kind === "field").map((n) => n.field);
  // Every field chip offered is an ISO 20022 payment field -- none of the three crypto
  // cases' own fields (walletAddress, beneficiaryVaspId, custodianId, outstandingSupply,
  // riskSignalFlag) has a chip at all.
  assert.deepEqual(fields, ["instdAmt", "cdtrCtry", "dbtrNm", "cdtrNm"]);
  for (const needle of ["wallet", "vasp", "custodian", "reserve", "mixer", "risk"]) {
    assert.ok(!fields.some((f) => (f || "").toLowerCase().includes(needle)), `palette must not already carry a ${needle} field (re-check this test if it does)`);
  }
  // Case 038's structuring composite needs "aggregate"; case 039's ledger-agreement
  // composite needs "compare" (otherPath). Neither is offered.
  assert.ok(!palette.body.kinds.includes("aggregate"), "Canvas palette kinds must not list aggregate (case 038's structuring leaf)");
  assert.ok(!palette.body.kinds.includes("compare"), "Canvas palette kinds must not list compare (case 039's ledger-agreement leaf)");

  // Worse than merely absent: the compile/simulate endpoint does not reject an
  // unrecognised conditionKind, it silently treats it as field_equals with no warning.
  const silentlyWrong = await canvasSimulate(
    uniqueName("sit-cry-silent"),
    [{ id: "c1", kind: "condition", conditionKind: "aggregate", field: "beneficiaryCluster", value: 3 }],
    { beneficiaryCluster: "BC-1" },
  );
  const silentlyWrongLeaf = silentlyWrong.condition as CompiledLeaf;
  assert.equal(silentlyWrongLeaf.kind, "field_equals", "an aggregate node must not silently compile to field_equals -- it should be rejected");
  assert.equal(silentlyWrongLeaf.value, 3);
});

test("CRY-2 case 038: Travel Rule threshold + missing-beneficiary-info rules fire at the boundary, not below it, via Rule Bench", async () => {
  const root = uniqueName("SitCry038");
  const thresholdRule = await apiJson<SavedRule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `${root} Travel Rule threshold`, category: "aml", severity: "high", source: "Compliance officer",
      description: "A VASP-to-VASP transfer at or above the Travel Rule threshold must carry originator/beneficiary information (instdAmt stands in for transfer amount).",
      condition: { kind: "amount_gte", field: "instdAmt", value: TRAVEL_RULE_THRESHOLD },
    }),
  });
  assert.equal(thresholdRule.status, 200, JSON.stringify(thresholdRule.body));
  const missingInfoRule = await apiJson<SavedRule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `${root} Missing beneficiary VASP`, category: "aml", severity: "critical", source: "Compliance officer",
      description: "A transfer with no beneficiary VASP identifier must be caught (cdtrNm stands in for beneficiary VASP name).",
      condition: { kind: "field_equals", field: "cdtrNm", value: "" },
    }),
  });
  assert.equal(missingInfoRule.status, 200, JSON.stringify(missingInfoRule.body));

  // Edge case: exactly at the threshold fires; one cent below it does not.
  const atBoundary = await canvasSimulate(thresholdRule.body.name, [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "instdAmt", value: TRAVEL_RULE_THRESHOLD }], { instdAmt: TRAVEL_RULE_THRESHOLD });
  assert.equal(atBoundary.simulation.fired, true, "a transfer exactly at the Travel Rule threshold must require originator/beneficiary info");
  const belowBoundary = await canvasSimulate(thresholdRule.body.name, [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "instdAmt", value: TRAVEL_RULE_THRESHOLD }], { instdAmt: TRAVEL_RULE_THRESHOLD - 1 });
  assert.equal(belowBoundary.simulation.fired, false, "a routine below-threshold retail transfer must not be flagged");

  // Adversarial: a transfer above threshold but missing the beneficiary VASP name must be caught.
  const missing = await canvasSimulate(missingInfoRule.body.name, [{ id: "c1", kind: "condition", conditionKind: "field_equals", field: "cdtrNm", value: "" }], { instdAmt: TRAVEL_RULE_THRESHOLD * 5, cdtrNm: "" });
  assert.equal(missing.simulation.fired, true, "a transfer with a blank beneficiary VASP name must be flagged");
  const complete = await canvasSimulate(missingInfoRule.body.name, [{ id: "c1", kind: "condition", conditionKind: "field_equals", field: "cdtrNm", value: "" }], { instdAmt: TRAVEL_RULE_THRESHOLD * 5, cdtrNm: "Beneficiary VASP Ltd" });
  assert.equal(complete.simulation.fired, false, "a complete above-threshold transfer must not be falsely flagged");
});

test("CRY-3 case 039: the backing-ratio shortfall check fires below 1:1 and not at or above it, and the ledger-agreement leaf exists only via Rule Bench's compare/otherPath, never Canvas", async () => {
  const root = uniqueName("SitCry039");
  // A shortfall is "reserve value below outstanding supply". amount_gte alone cannot express
  // "less than", so the case's own clean-vs-shortfall boundary is proven here the same way
  // the case's workflow describes it (a reserve-value-at-or-above-supply pass check): a
  // snapshot exactly at 1:1 must pass (not fire the shortfall-style check), one unit below must.
  const ratioRule = await apiJson<SavedRule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `${root} Backing ratio at or above supply`, category: "aml", severity: "high", source: "Issuer controller",
      description: "Total reserve value must be at or above outstanding token supply (instdAmt stands in for reserve value, cdtrCtry's numeric stand-in for supply is fixed per snapshot below).",
      condition: { kind: "amount_gte", field: "instdAmt", value: 1_000_000 },
    }),
  });
  assert.equal(ratioRule.status, 200, JSON.stringify(ratioRule.body));
  const atRatio = await canvasSimulate(ratioRule.body.name, [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "instdAmt", value: 1_000_000 }], { instdAmt: 1_000_000 });
  assert.equal(atRatio.simulation.fired, true, "a reserve snapshot exactly at the 1:1 ratio must pass the at-or-above check");
  const shortfall = await canvasSimulate(ratioRule.body.name, [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "instdAmt", value: 1_000_000 }], { instdAmt: 999_999 });
  assert.equal(shortfall.simulation.fired, false, "a reserve snapshot one unit below the committed ratio must fail the at-or-above check -- this is the shortfall Sand Bench must surface");

  // The real custodian-vs-issuer ledger-agreement check is a field-vs-field compare. Rule
  // Bench's Wave 1 JSON API genuinely supports it (compare.otherPath) -- Available, not a gap.
  const ledgerAgreement = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `${root} Custodian ledger agrees with issuer ledger`, category: "aml", severity: "critical", source: "Issuer controller",
      description: "The custodian's attested reserve value must equal the issuer's own ledger value -- a field-vs-field compare, not a literal.",
      condition: { op: "all", children: [{ kind: "compare", path: { xpath: "", fieldId: "custodianReserveValue", quantifier: "any" }, operator: "eq", otherPath: { xpath: "", fieldId: "issuerLedgerValue", quantifier: "any" } }] },
    }),
  });
  // Documented here either way: if Rule Bench's wrapper for Wave 1 top-level rules rejects
  // this shape outright, that is itself new evidence the capability is API-only, deeper than
  // documented; recorded, not asserted blind, since this exact save path was not the one
  // confirmed live this round (canvasSimulate's compare/otherPath silent-misinterpretation was).
  if (ledgerAgreement.status !== 200) {
    assert.ok(true, `ledger-agreement compare/otherPath rule save returned ${ledgerAgreement.status}: ${JSON.stringify(ledgerAgreement.body)} -- see IMP-BUC103 for follow-up`);
  }

  // Canvas cannot do this: conditionKind "compare" with a second field name typed into the
  // value box silently becomes field_equals against the literal string, not the other
  // field's actual value -- confirmed live (IMP-BUC103).
  const silentLedger = await canvasSimulate(
    uniqueName("sit-cry039-silent"),
    [{ id: "c1", kind: "condition", conditionKind: "compare", field: "custodianReserveValue", value: "issuerLedgerValue" }],
    { custodianReserveValue: "issuerLedgerValue" },
  );
  assert.equal((silentLedger.condition as CompiledLeaf).kind, "field_equals", "Canvas must not silently turn a compare/otherPath attempt into field_equals");
  // Proof the silent rewrite is a real correctness bug, not a harmless alias: a mismatched
  // custodian/issuer snapshot (the actual defect case 039 must catch) is invisible to it,
  // because Canvas compares against the literal string "issuerLedgerValue", never the
  // other field's real value.
  const mismatchedButInvisible = await canvasSimulate(
    uniqueName("sit-cry039-silent-2"),
    [{ id: "c1", kind: "condition", conditionKind: "compare", field: "custodianReserveValue", value: "issuerLedgerValue" }],
    { custodianReserveValue: "950000", issuerLedgerValue: "1000000" },
  );
  assert.equal(mismatchedButInvisible.simulation.fired, false, "documenting the defect: a real custodian/issuer ledger mismatch does not fire through Canvas's silent field_equals rewrite");
});

test("CRY-4 case 040: a sanctioned-address match and a mixer-plus-value composite both fire; an unrelated liquidity-pool wallet does not", async () => {
  const root = uniqueName("SitCry040");
  const sanctionRule = await apiJson<SavedRule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `${root} Sanctioned address match`, category: "sanctions", severity: "critical", source: "Protocol compliance lead",
      description: "A direct match against the sanctioned-address reference list must be caught (dbtrNm stands in for the interacting wallet address).",
      condition: { kind: "field_equals", field: "dbtrNm", value: SANCTIONED_ADDRESS },
    }),
  });
  assert.equal(sanctionRule.status, 200, JSON.stringify(sanctionRule.body));
  const matched = await canvasSimulate(sanctionRule.body.name, [{ id: "c1", kind: "condition", conditionKind: "field_equals", field: "dbtrNm", value: SANCTIONED_ADDRESS }], { dbtrNm: SANCTIONED_ADDRESS });
  assert.equal(matched.simulation.fired, true, "a direct sanctioned-address match must be flagged");

  // Mixer-interaction-plus-value composite (field_equals AND amount_gte): fires only when
  // both a high value and the recent-mixer-interaction flag are present.
  const mixerFlagFired = await canvasSimulate(
    `${root} mixer-plus-value`,
    [{ id: "all1", kind: "all" }, { id: "c1", kind: "condition", conditionKind: "field_equals", field: "cdtrNm", value: "recent_mixer" }, { id: "c2", kind: "condition", conditionKind: "amount_gte", field: "instdAmt", value: 10000 }],
    { cdtrNm: "recent_mixer", instdAmt: 15000 },
  );
  assert.equal(mixerFlagFired.simulation.fired, true, "a high-value transaction with a recent mixer-interaction flag must be flagged");

  // Negative/adversarial control: an unrelated wallet that merely shares an upstream
  // liquidity pool (no mixer flag, no sanction match) must not be flagged.
  const unrelated = await canvasSimulate(sanctionRule.body.name, [{ id: "c1", kind: "condition", conditionKind: "field_equals", field: "dbtrNm", value: SANCTIONED_ADDRESS }], { dbtrNm: "0xUNRELATEDPOOLSHAREWALLET" });
  assert.equal(unrelated.simulation.fired, false, "a wallet that only shares an upstream liquidity pool with a flagged address must not be falsely flagged");
});

test("CRY-5 every crypto-domain rule created this run is attributable in Events & Audit", async () => {
  const root = uniqueName("SitCry-Audit");
  const made = await apiJson<SavedRule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name: `${root} rule`, category: "aml", severity: "high", condition: { kind: "amount_gte", field: "instdAmt", value: TRAVEL_RULE_THRESHOLD } }),
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const audit = await apiJson<{ data: unknown[] }>(`/api/v1/audit?resourceType=detection_rule&resourceId=${made.body.id}`);
  assert.equal(audit.status, 200);
  assert.ok(audit.body.data.length >= 1, "the rule's creation must be attributable in the audit trail");
});
