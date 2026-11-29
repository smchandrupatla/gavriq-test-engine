// Shared capability-gap regression for the Government & Public Sector business cases that
// describe a "duplicate" or "structuring" rule as comparing one record against *another*
// record: business case 051 (AML/FIU structuring across a rolling window), 053 (social
// welfare duplicate-claimant across claims) and 057 (public-sector payroll duplicate-bank-
// account across employee IDs) -- docs/business-cases/051-aml-fiu-str-testing.md,
// 053-social-welfare-benefits-fraud.md, 057-public-sector-payroll-fraud.md.
//
// Root cause (same one already proven and corrected for business case 009 by IMP-BUC018):
// every reachable rule-execution path (Rule Bench canvas simulate, and by extension Rule
// Bench validate / Test Run, which call the same evaluateRuleOnMessage()) judges exactly one
// message at a time -- apps/api/src/modules/ruleEngine/engine.ts:46,48 ("a rule with an
// aggregate is judged as a sequence of just that one message"). The legacy field_equals leaf
// (apps/api/src/modules/ruleEngine/conditions.ts) has no parameter for a second, different
// record to compare against; it only tests a field against a fixed literal `value` within the
// one message it is given. This case captures that boundary live, with three variations, so a
// future fix (wiring the existing aggregate/velocity leaf, ruleEngine/sequence.ts, into a real
// execution path) is proven by this suite turning green rather than by a doc claim.
//
// This cycle's finding: IMP-BUC089 / KAN (government-public-sector business-domain agent,
// 2026-11-25). Cases 051/053/057 were corrected in the same commit to no longer claim
// "Available" for cross-record matching via field_equals.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { uniqueName } from "../lib/selenium/flow.mjs";

async function simulate(name: string, nodes: unknown, payload: unknown) {
  const res = await apiJson<{ data: { simulation: { fired: boolean } } }>("/api/v1/rules/canvas/simulate", {
    method: "POST",
    body: JSON.stringify({ name, nodes, payload }),
  });
  if (res.status !== 200) throw new Error(`canvas simulate failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
}

test("GOV-CROSS-1 (realistic path) field_equals correctly flags a known literal value within one claim/pay/transaction record", async () => {
  const root = uniqueName("GovCross1");
  const result = await simulate(`${root} literal match`, [
    { id: "c1", kind: "condition", conditionKind: "field_equals", field: "bank_account", value: "ACC-SHARED-001" },
  ], { claimant_id: "CLM-0002", bank_account: "ACC-SHARED-001" });
  assert.equal(result.simulation.fired, true, "a field_equals rule must fire when the single record's own field matches the configured literal");

  const clean = await simulate(`${root} literal non-match`, [
    { id: "c1", kind: "condition", conditionKind: "field_equals", field: "bank_account", value: "ACC-SHARED-001" },
  ], { claimant_id: "CLM-0003", bank_account: "ACC-ORDINARY-9" });
  assert.equal(clean.simulation.fired, false, "a legitimate record with a different value must not fire");
});

test("GOV-CROSS-2 (edge/boundary) two records sharing the same value are never cross-referenced -- 'duplicate across records' cannot be expressed", async () => {
  const root = uniqueName("GovCross2");
  // Business case framing: 053's duplicate-claimant rule and 057's duplicate-bank-account rule
  // both describe flagging a value that recurs on a *different* record, not a value matching a
  // known literal. There is no rule-engine parameter for a second record, so the only thing
  // that can actually be tested is each record against a literal, in isolation.
  const first = await simulate(`${root} record A`, [
    { id: "c1", kind: "condition", conditionKind: "field_equals", field: "bank_account", value: "ACC-SHARED-001" },
  ], { claimant_id: "CLM-A", bank_account: "ACC-SHARED-001" });
  const second = await simulate(`${root} record B`, [
    { id: "c1", kind: "condition", conditionKind: "field_equals", field: "bank_account", value: "ACC-SHARED-001" },
  ], { claimant_id: "CLM-B", bank_account: "ACC-SHARED-001" });
  // Both fire only because each, independently, was tested against the same hand-picked
  // literal -- proving the rule author already knew the suspicious value in advance. The real
  // "appeared on more than one active claim/pay record" scenario -- where the *second* value is
  // discovered by comparison, not known ahead of time -- has no expression here: passing both
  // records together as a single simulate payload (the only way to even present two records to
  // this endpoint) does not make the engine compare them against each other.
  assert.equal(first.simulation.fired, true);
  assert.equal(second.simulation.fired, true);
  const both = await simulate(`${root} both records at once`, [
    { id: "c1", kind: "condition", conditionKind: "field_equals", field: "bank_account", value: "ACC-SHARED-001" },
  ], [
    { claimant_id: "CLM-A", bank_account: "ACC-SHARED-001" },
    { claimant_id: "CLM-B", bank_account: "ACC-SHARED-001" },
  ]);
  // CONFIRMED CAPABILITY GAP (IMP-BUC089): an array payload is not treated as "the set of
  // records to cross-compare" -- the engine looks for a top-level bank_account field on the
  // payload itself, finds none on an array, and the condition silently does not fire. No error
  // is raised to tell the rule author their cross-record intent was not understood.
  assert.equal(both.simulation.fired, false, "FINDING: an array of records sharing the flagged value does not fire -- cross-record duplicate detection is not supported by field_equals (same root cause as IMP-BUC018, now also documented for cases 051/053/057)");
});

test("GOV-CROSS-3 (adversarial) otherPath on the legacy field_equals leaf is silently dropped, not honoured or rejected", async () => {
  const root = uniqueName("GovCross3");
  // An adversarial/malformed author might reasonably expect field_equals to accept an
  // `otherPath`, the same way the Wave-1 `compare` kind does, to flag a claim whose
  // bank_account matches its own prior_bank_account field. The legacy leaf has no such
  // parameter; it is dropped rather than causing a validation error, and the rule falls back
  // to comparing against an undefined literal -- which can never fire. This is adversarial
  // input (a malformed/unsupported condition shape) handled silently rather than rejected, a
  // second, smaller finding folded into the same IMP-BUC089 spec.
  const result = await simulate(`${root} otherPath ignored`, [
    { id: "c1", kind: "condition", conditionKind: "field_equals", field: "bank_account", otherPath: "prior_bank_account" },
  ], { claimant_id: "CLM-0002", bank_account: "ACC-SHARED-001", prior_bank_account: "ACC-SHARED-001" });
  assert.equal(result.simulation.fired, false, "otherPath is not supported on the legacy field_equals leaf -- it is dropped, leaving the condition comparing against an undefined value, so it can never fire even when both named fields on the one record actually match");
});
