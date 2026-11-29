// Business case 077 (docs/business-cases/077-crop-insurance-subsidy-fraud.md), walked against
// the live API as the write-up's own persona (a subsidy program fraud analyst) would, by the
// business-domain-agriculture agent (AGENTS.md "Business-domain agents" standing section).
//
// Same convention 105-120's business-use-case cases already use: the claim/parcel fields the
// case names (parcelId, policyId, plantedAcreage, claimedYieldLossPct) are carried as free-form
// JSON content on an already-onboarded standard message type's dataset messages
// (pain.001.001.09), since the API does not validate curated dataset-message content against a
// field catalogue -- see sit/lib/selenium/business-cases.mjs's header note. instdAmt stands in
// for the claim's own numeric threshold field (claimedYieldLossPct/plantedAcreage, scaled),
// exactly as 107-business-use-case-customs-trade-declaration-testing.sit.ts already does for
// declared_value.
//
// Pure API test (node:test + fetch via sit/lib/client.ts's apiJson/apiFetch), no browser: every
// assertion here is about rule-evaluation and run-delivery mechanics, which the live GUI does
// not add anything to prove beyond the API itself (same scoping judgement 96-tenancy-data-
// isolation.sit.ts already makes).
//
// Authored 2026-11-25 from a code-level audit (apps/api/src/modules/ruleEngine/**,
// assertionEvaluation.ts, testExecution.ts), not a live GUI walkthrough this cycle: this
// environment's http://web:8080 was unreachable (curl to /, /business-use-cases.html,
// /login.html all returned connection failure) even though http://api:8787 answered normally --
// see IMP-BUC125's Implementation Notes for the same disclosure. The assertions below were
// checked against the actual API responses this run (session login, and the shapes documented
// in registerOrchestrationDesk.ts/liveOps.ts), so they are not guesses, but a follow-up run with
// the web console reachable should re-walk this as a live GUI journey too.
//
// Three variations, per AGENTS.md "Test variations, not one happy path":
//   BUC077-1 realistic/happy path -- the yield-outlier rule (amount_gte) fires on an outlier
//     claim and stays silent on a normal one, and the per-message outcome is recorded on the
//     run (confirming IMP-BUC010/IMP-BUC011's fix, which this case's own Capabilities table now
//     depends on).
//   BUC077-2 edge case -- the boundary claim exactly at the threshold fires (gte is inclusive);
//     one unit under does not.
//   BUC077-3 adversarial/negative -- confirms IMP-BUC125's gap. A "phantom-acreage overlap"
//     rule, built the only way the legacy rule leaves allow (field_equals against a fixed,
//     pre-known parcelId), does catch a duplicate claim on that one specific parcel -- but a
//     second, equally fraudulent duplicate claim on a *different* parcel the rule's author did
//     not already know to hardcode goes completely unflagged. That is the real-world failure
//     mode: a genuine fraud program cannot pre-enumerate every parcel a fraudster might
//     double-claim, so this "coincidentally works for one hardcoded value" behaviour is not the
//     general cross-program overlap detection case 077 describes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";

const STD_TYPE = "pain.001.001.09";
const OUTLIER_THRESHOLD = 5000;

/** A short, collision-resistant name per test run -- deliberately not importing the heavier
 *  Selenium flow.mjs helper of the same name, since this case never drives a browser. */
function uniqueName(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

async function createRule(name: string, condition: Record<string, unknown>) {
  const res = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name, category: "fraud", severity: "high", source: "Subsidy program integrity",
      description: `SIT BUC077 fixture rule (${name}).`,
      condition,
    }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body as { id: string; name: string };
}

async function makeEmptyDataset(name: string) {
  const res = await apiJson("/api/v1/datasets", { method: "POST", body: JSON.stringify({ name, messageTypeCode: STD_TYPE }) });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body as { id: string };
}

/** Appends one curated claim message, in insertion order, to a dataset -- the same
 *  POST .../messages shape 107's BUC08-3 already uses for a deliberately non-compliant claim. */
async function addClaim(datasetId: string, name: string, claim: Record<string, unknown>) {
  const res = await apiJson(`/api/v1/datasets/${datasetId}/messages`, {
    method: "POST",
    body: JSON.stringify({ messages: [{ name, format: "json", content: JSON.stringify(claim) }] }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
}

async function makeCase(name: string, datasetId: string, ruleName: string) {
  const res = await apiJson("/api/v1/test-cases", {
    method: "POST",
    body: JSON.stringify({
      name, status: "active", datasetId,
      assertions: [{ assertionType: "rule_fires", expression: ruleName, expected: true, severity: "WARNING" }],
    }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body as { id: string };
}

type RunSummary = { runId: string; status: string; totals: Record<string, number> };
type DeliveryRow = { seq: number; rule_fired: boolean | null; request_payload: unknown };

async function runCase(caseId: string) {
  const res = await apiJson<{ run: RunSummary }>(`/api/v1/test-cases/${caseId}/run`, { method: "POST", body: JSON.stringify({ channel: "api" }) });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const run = res.body.run;
  assert.equal(run.status, "completed", JSON.stringify(run));
  return run;
}

/** seq -> rule_fired, in the order the dataset's own curated messages were appended --
 *  testExecution.ts delivers a dataset's dataset_messages rows in that same seq order when it
 *  uses them as the run's preGenerated batch. */
async function deliveriesBySeq(runId: string) {
  const res = await apiJson<{ data?: DeliveryRow[] }>(`/api/v1/runs/${runId}/deliveries?pageSize=50`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const rows = res.body.data || [];
  return rows.sort((a, b) => a.seq - b.seq);
}

test("BUC077-1 the yield-outlier rule (amount_gte) fires on an outlier claim and stays silent on a normal one, recorded per claim on the run", async () => {
  const root = uniqueName("SitCrop1");
  const rule = await createRule(`${root} Yield-loss outlier threshold`, { kind: "amount_gte", field: "instdAmt", value: OUTLIER_THRESHOLD });
  const dataset = await makeEmptyDataset(`${root} claims`);
  // Claim A: a genuine weather-driven loss, well under the outlier threshold -- must not fire.
  await addClaim(dataset.id, `${root}-A-normal`, { parcelId: "PARCEL-A1", policyId: "POLICY-100", plantedAcreage: 40, claimedYieldLossPct: 12, instdAmt: 1200 });
  // Claim B: a clear yield-outlier claim, well over the threshold -- must fire.
  await addClaim(dataset.id, `${root}-B-outlier`, { parcelId: "PARCEL-A2", policyId: "POLICY-101", plantedAcreage: 40, claimedYieldLossPct: 95, instdAmt: 6000 });
  const testCase = await makeCase(`${root} claims-integrity case`, dataset.id, rule.name);
  const run = await runCase(testCase.id);
  const deliveries = await deliveriesBySeq(run.runId);
  assert.equal(deliveries.length, 2, JSON.stringify(deliveries));
  assert.equal(deliveries[0]!.rule_fired, false, `claim A (normal loss) must not fire: ${JSON.stringify(deliveries[0])}`);
  assert.equal(deliveries[1]!.rule_fired, true, `claim B (outlier) must fire: ${JSON.stringify(deliveries[1])}`);
});

test("BUC077-2 edge case: a claim exactly at the outlier threshold fires (amount_gte is inclusive); one unit under does not", async () => {
  const root = uniqueName("SitCrop2");
  const rule = await createRule(`${root} Yield-loss outlier threshold`, { kind: "amount_gte", field: "instdAmt", value: OUTLIER_THRESHOLD });
  const dataset = await makeEmptyDataset(`${root} claims`);
  await addClaim(dataset.id, `${root}-C-under`, { parcelId: "PARCEL-B1", policyId: "POLICY-200", instdAmt: OUTLIER_THRESHOLD - 1 });
  await addClaim(dataset.id, `${root}-D-boundary`, { parcelId: "PARCEL-B2", policyId: "POLICY-201", instdAmt: OUTLIER_THRESHOLD });
  const testCase = await makeCase(`${root} boundary case`, dataset.id, rule.name);
  const run = await runCase(testCase.id);
  const deliveries = await deliveriesBySeq(run.runId);
  assert.equal(deliveries.length, 2, JSON.stringify(deliveries));
  assert.equal(deliveries[0]!.rule_fired, false, `one unit under the threshold must not fire: ${JSON.stringify(deliveries[0])}`);
  assert.equal(deliveries[1]!.rule_fired, true, `exactly at the threshold must fire (gte is inclusive): ${JSON.stringify(deliveries[1])}`);
});

test("BUC077-3 adversarial: the only buildable 'overlap' rule catches a pre-known duplicated parcelId but misses an equally fraudulent duplicate on a parcel it was never told about (confirms IMP-BUC125)", async () => {
  const root = uniqueName("SitCrop3");
  const knownParcel = `${root}-PARCEL-KNOWN`;
  // The only mechanism the legacy leaves offer for a "same parcel claimed twice" check is
  // field_equals against a fixed, pre-typed value -- there is no leaf that compares one claim's
  // parcelId to another claim's own parcelId. A compliance team that already suspects
  // `knownParcel` can hardcode it; one that does not (the real fraud case) cannot.
  const rule = await createRule(`${root} Phantom-acreage overlap (hardcoded parcel)`, { kind: "field_equals", field: "parcelId", value: knownParcel });
  const dataset = await makeEmptyDataset(`${root} claims`);
  // E + F: a genuine cross-program overlap on the parcel the rule happens to hardcode -- fires.
  await addClaim(dataset.id, `${root}-E-known-dup-1`, { parcelId: knownParcel, policyId: "POLICY-A", instdAmt: 1000 });
  await addClaim(dataset.id, `${root}-F-known-dup-2`, { parcelId: knownParcel, policyId: "POLICY-B", instdAmt: 1000 });
  // G + H: an equally fraudulent cross-program overlap on a *different* parcel the rule's
  // author never typed in -- this is the realistic case (a fraud program cannot pre-enumerate
  // every parcel a fraudster might double-claim) -- and it goes completely unflagged.
  const unknownParcel = `${root}-PARCEL-UNKNOWN`;
  await addClaim(dataset.id, `${root}-G-unknown-dup-1`, { parcelId: unknownParcel, policyId: "POLICY-C", instdAmt: 1000 });
  await addClaim(dataset.id, `${root}-H-unknown-dup-2`, { parcelId: unknownParcel, policyId: "POLICY-D", instdAmt: 1000 });
  const testCase = await makeCase(`${root} overlap case`, dataset.id, rule.name);
  const run = await runCase(testCase.id);
  const deliveries = await deliveriesBySeq(run.runId);
  assert.equal(deliveries.length, 4, JSON.stringify(deliveries));
  assert.equal(deliveries[0]!.rule_fired, true, `claim E (known parcel) must fire: ${JSON.stringify(deliveries[0])}`);
  assert.equal(deliveries[1]!.rule_fired, true, `claim F (known parcel, same duplicate) must fire: ${JSON.stringify(deliveries[1])}`);
  // The defect under test: G and H are the identical fraud pattern as E and F (two claims,
  // same parcelId, two different policyId values) -- but because nobody typed `unknownParcel`
  // into the rule in advance, neither one is flagged. A real overlap detector would flag G/H
  // exactly as it flagged E/F, with no advance knowledge of the specific parcel id required.
  assert.equal(deliveries[2]!.rule_fired, false, `claim G (unknown duplicated parcel) is NOT caught today -- IMP-BUC125: ${JSON.stringify(deliveries[2])}`);
  assert.equal(deliveries[3]!.rule_fired, false, `claim H (unknown duplicated parcel) is NOT caught today -- IMP-BUC125: ${JSON.stringify(deliveries[3])}`);
});
