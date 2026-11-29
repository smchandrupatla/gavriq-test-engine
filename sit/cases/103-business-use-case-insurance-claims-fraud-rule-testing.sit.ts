// Business case 04 (docs/business-cases/04-insurance-claims-fraud-rule-testing.md): a P&C
// SIU analyst proves repeat-claimant, inflated-amount and geo-clustering fraud-pattern rules
// ahead of the quarterly governance review -- custom claims scheme, three Rule Bench rules,
// a fraud-ring + clean-control case library, Test Suite run over the API Desk simulator,
// suite evidence pack, recurring schedule.
//
// Scope, per the case's own "What Sand Bench does not do here": the API channel is the API
// Desk simulator, not the claims platform's live production rule engine; every claim below is
// synthetic (no real policyholder/claimant/adjuster data); AI-drafted candidate cases are out
// of scope for this automated walk (a named human SIU reviewer must gate those, per the case's
// own text) -- this suite covers the hand-authored rule/case path only.
import { after, test } from "node:test";
import { saveShot, sharedBrowser, uniqueName } from "../lib/selenium/flow.mjs";
import {
  attemptSuiteEvidencePack, authorCaseRule, composeCaseSuite, confirmAudit, confirmEvidencePackCapability,
  createCaseTestCase, importCaseScheme, publishCaseDataset, runCaseSuite, scheduleCaseSuite, stageCaseRule,
} from "../lib/selenium/business-case-flow.mjs";
import { leaf } from "../lib/selenium/rule-wizard.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

async function journey(name: string, body: (step: <T>(label: string, fn: () => Promise<T>) => Promise<T>) => Promise<void>, t: { skip: (m?: string) => void }) {
  if (!(await browser.available(`buc04-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(sess, `buc04-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

test("BUC-04 P&C insurance SIU claims fraud rules: scheme to evidence pack, end to end", async (t) => {
  await journey("siu", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitSIU");
    const suiteName = `Q3 SIU rule governance review ${root}`;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "ClaimantId", type: "xs:string" },
        { name: "ClaimAmount", type: "xs:decimal" },
        { name: "LossPostcode", type: "xs:string" },
        { name: "PolicyId", type: "xs:string" },
        { name: "AdjusterId", type: "xs:string" },
        { name: "PriorClaimsCount", type: "xs:decimal" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 10 });

    const repeatRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `repeat-claimant-flag ${root}`, category: "fraud", severity: "medium",
      description: "A claimant id already flagged as filing across multiple adjusters.",
      condition: leaf("/ClaimantId", "string", "equals", "REPEAT-OFFENDER-001"),
      expectCondition: { kind: "field_equals", field: "ClaimantId", value: "REPEAT-OFFENDER-001" },
    });
    await stageCaseRule(step, repeatRule);

    const inflatedRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `inflated-amount-flag ${root}`, category: "fraud", severity: "high",
      description: "Claim amount inflated relative to typical coverage for the loss type.",
      condition: leaf("/ClaimAmount", "number", "gte", 50000),
      expectCondition: { kind: "amount_gte", field: "ClaimAmount", value: 50000 },
    });
    await stageCaseRule(step, inflatedRule);

    const geoRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `geo-clustering-flag ${root}`, category: "fraud", severity: "medium",
      description: "Loss postcode falls inside a cluster with an unusually high claim density in a short window.",
      condition: leaf("/LossPostcode", "string", "in_list", ["2000", "2010", "2020"]),
      expectCondition: { kind: "country_in", field: "LossPostcode", values: ["2000", "2010", "2020"] },
    });
    await stageCaseRule(step, geoRule);

    const ringCase = await createCaseTestCase(step, sess, browser, {
      name: `Fraud ring cluster ${root}`,
      testData: "ClaimantId REPEAT-OFFENDER-001, ClaimAmount 75000, LossPostcode 2010, 5 claims in the same postcode cluster within a 2-week window -- must trigger all three rules.",
      datasetId: dataset.id,
    });
    const cleanClaimCase = await createCaseTestCase(step, sess, browser, {
      name: `Clean control claim ${root}`,
      testData: "ClaimantId CLN-0042, ClaimAmount 1200, LossPostcode 3141, PriorClaimsCount 0 -- an entirely clean claim that must NOT trigger any rule.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: suiteName, caseIds: [ringCase.id, cleanClaimCase.id] });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy reporting hub", expectedCaseCount: 2 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    await confirmEvidencePackCapability(step, suite.id);

    await scheduleCaseSuite(step, sess, browser, { name: `SIU governance quarterly re-proof ${root}`, suiteId: suite.id, connectionFragment: "Dummy reporting hub" });

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });
  }, t);
});
