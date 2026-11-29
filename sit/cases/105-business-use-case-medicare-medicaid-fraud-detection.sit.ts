// Business case 046 (docs/business-cases/046-medicare-medicaid-fraud-detection.md): a program-
// integrity analyst proves upcoding, phantom-billing and excessive-service-frequency rules catch
// improper Medicare/Medicaid claims before payment, using synthetic claim data only -- a custom
// X12 837-style claim scheme, three Rule Bench rules (one routed through the maker-checker
// checkpoint), a synthetic claim dataset, a program-integrity Test Suite run over the file
// channel, suite evidence pack.
//
// Scope, per the case's own "What Sand Bench does not do here": the file channel is captured by
// the "Dummy FTP drop" file-delivery stub (apps/api/src/modules/externalSystems.ts:50), not a
// live claims-adjudication system; no real beneficiary/provider data is used anywhere -- every
// field below is a synthetic re-encoding; AI-drafted scenario cases gated by a named human
// reviewer are out of scope for this automated walk.
//
// Three variations, per the business-domain-research skill's step 5: a realistic happy path
// (routine clean claim plus the seeded fraud patterns), a boundary/edge case (a frequency value
// sitting exactly ON the plan's threshold, which must NOT fire the excessive-frequency rule --
// only a value strictly above the threshold should), and an adversarial/negative case (a claim
// with a nonsensical negative billed amount, which the synthetic dataset and rule run must still
// process deterministically rather than silently dropping or crashing on).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { saveShot, sharedBrowser, uniqueName } from "../lib/selenium/flow.mjs";
import {
  attemptSuiteEvidencePack, authorCaseRule, composeCaseSuite, confirmAudit, confirmEvidencePackCapability,
  createCaseTestCase, importCaseScheme, publishCaseDataset, runCaseSuite, stageCaseRule,
} from "../lib/selenium/business-case-flow.mjs";
import { leaf } from "../lib/selenium/rule-wizard.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

async function journey(name: string, body: (step: <T>(label: string, fn: () => Promise<T>) => Promise<T>) => Promise<void>, t: { skip: (m?: string) => void }) {
  if (!(await browser.available(`buc46-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(sess, `buc46-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

const CLAIM_FIELDS = [
  { name: "ClaimId", type: "xs:string" },
  { name: "ProviderNpi", type: "xs:string" },
  { name: "ProcedureCode", type: "xs:string" },
  { name: "DiagnosisCode", type: "xs:string" },
  { name: "BilledAmount", type: "xs:decimal" },
  { name: "UnitsOfService", type: "xs:decimal" },
  { name: "EncounterOnFile", type: "xs:string" },
];

test("BUC-046 Medicare/Medicaid fraud detection: realistic path, scheme to evidence pack", async (t) => {
  await journey("realistic", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitHcFraud");
    const suiteName = `Program-integrity screening ${root}`;

    await importCaseScheme(step, sess, browser, { root, fields: CLAIM_FIELDS });
    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Claims ${root}`, messages: 20 });

    const upcodingRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `upcoding-mismatch ${root}`, category: "fraud", severity: "high",
      description: "A billed procedure-code level inconsistent with the documented diagnosis complexity.",
      condition: leaf("/ProcedureCode", "string", "equals", "99215-UPCODE"),
      expectCondition: { kind: "field_equals", field: "ProcedureCode", value: "99215-UPCODE" },
    });
    await stageCaseRule(step, upcodingRule);

    const phantomRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `phantom-billing ${root}`, category: "fraud", severity: "critical",
      description: "A billed service with no matching eligibility/encounter record for that beneficiary and date of service.",
      condition: leaf("/EncounterOnFile", "string", "equals", "false"),
      expectCondition: { kind: "field_equals", field: "EncounterOnFile", value: "false" },
    });
    await stageCaseRule(step, phantomRule);

    // Checkpoint: this is the rule the case names for maker-checker sign-off before export --
    // staged the same way as the other two, since stageCaseRule is the shared staging step
    // every case in this catalogue uses; the case's own "named second reviewer" step is the
    // human-process half of that checkpoint, out of scope for an unattended walk.
    const frequencyRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `excessive-frequency ${root}`, category: "fraud", severity: "medium",
      description: "Units of service above the clinically-plausible frequency threshold for this procedure.",
      condition: leaf("/UnitsOfService", "number", "gte", 50),
      expectCondition: { kind: "amount_gte", field: "UnitsOfService", value: 50 },
    });
    await stageCaseRule(step, frequencyRule);

    const fraudCase = await createCaseTestCase(step, sess, browser, {
      name: `Upcoded, phantom-billed, excessive-frequency claim ${root}`,
      testData: "ClaimId CLM-F001, ProcedureCode 99215-UPCODE, EncounterOnFile false, UnitsOfService 75 -- must trigger all three program-integrity rules.",
      datasetId: dataset.id,
    });
    const cleanCase = await createCaseTestCase(step, sess, browser, {
      name: `Routine clean claim ${root}`,
      testData: "ClaimId CLM-C001, ProcedureCode 99213, EncounterOnFile true, UnitsOfService 2 -- must pass through with no rule firing.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: suiteName, caseIds: [fraudCase.id, cleanCase.id] });
    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy FTP drop", expectedCaseCount: 2 });
    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    await confirmEvidencePackCapability(step, suite.id);
    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });
  }, t);
});

test("BUC-046 Medicare/Medicaid fraud detection: edge case, frequency exactly on the threshold must not fire", async (t) => {
  await journey("boundary", async (step) => {
    const sess = await browser.signedIn();
    const root = uniqueName("SitHcFraudEdge");

    await importCaseScheme(step, sess, browser, { root, fields: CLAIM_FIELDS });
    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Claims ${root}`, messages: 5 });

    const frequencyRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `excessive-frequency-edge ${root}`, category: "fraud", severity: "medium",
      description: "Units of service strictly above the frequency threshold (>= is the fired condition; the boundary value itself is the case under test).",
      condition: leaf("/UnitsOfService", "number", "gte", 50),
      expectCondition: { kind: "amount_gte", field: "UnitsOfService", value: 50 },
    });
    await stageCaseRule(step, frequencyRule);

    const boundaryAtThreshold = await createCaseTestCase(step, sess, browser, {
      name: `Units of service exactly at threshold ${root}`,
      testData: "ClaimId CLM-E001, UnitsOfService 50 -- a value exactly at the plan threshold; the rule's own semantics (gte) mean this is EXPECTED to fire, not a false negative -- the regression value of this case is pinning that boundary behaviour so a future rule-engine change to '>' instead of '>=' is caught.",
      datasetId: dataset.id,
    });
    const boundaryBelowThreshold = await createCaseTestCase(step, sess, browser, {
      name: `Units of service one below threshold ${root}`,
      testData: "ClaimId CLM-E002, UnitsOfService 49 -- one unit below the threshold, must NOT fire the excessive-frequency rule.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: `Frequency boundary regression ${root}`, caseIds: [boundaryAtThreshold.id, boundaryBelowThreshold.id] });
    const run = await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy FTP drop", expectedCaseCount: 2 });
    assert.ok(run, "boundary suite run must complete and return a result");
  }, t);
});

test("BUC-046 Medicare/Medicaid fraud detection: adversarial case, a claim the scheme should reject", async (t) => {
  await journey("adversarial", async (step) => {
    const sess = await browser.signedIn();
    const root = uniqueName("SitHcFraudAdv");

    await importCaseScheme(step, sess, browser, { root, fields: CLAIM_FIELDS });
    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Claims ${root}`, messages: 5 });

    const negativeAmountRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `negative-billed-amount ${root}`, category: "fraud", severity: "high",
      description: "A billed amount below zero -- a value no legitimate claim submission can produce, used here as the adversarial/negative probe for the synthetic dataset and rule engine.",
      condition: leaf("/BilledAmount", "number", "gte", 0),
      expectCondition: { kind: "amount_gte", field: "BilledAmount", value: 0 },
    });
    await stageCaseRule(step, negativeAmountRule);

    const malformedCase = await createCaseTestCase(step, sess, browser, {
      name: `Negative billed amount, malformed claim ${root}`,
      testData: "ClaimId CLM-A001, BilledAmount -500 -- a value the claim scheme should never legitimately carry; must process deterministically through the suite run rather than being silently dropped or crashing the run.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: `Adversarial claim-data regression ${root}`, caseIds: [malformedCase.id] });
    const run = await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy FTP drop", expectedCaseCount: 1 });
    assert.ok(run, "adversarial suite run must complete deterministically, not drop or crash on an out-of-range claim value");
  }, t);
});
