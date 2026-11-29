// Business case 05 (docs/business-cases/05-health-payer-edi-claims-qa.md): an EDI claims QA
// lead proves duplicate-claim, procedure/diagnosis-pairing and out-of-network-threshold
// adjudication rules without ever touching PHI -- a custom 837/835-style claims scheme, three
// Rule Bench rules, a synthetic claim volume dataset, a regression Test Suite run over the API
// Desk simulator, suite evidence pack, recurring schedule.
//
// Scope, per the case's own "What Sand Bench does not do here": the API channel is the API
// Desk simulator, not the live production adjudication system; no real patient/member/provider
// data is used anywhere (every field below is a synthetic re-encoding, with no real
// identifiers modeled); AI-drafted candidate cases gated by a named clinical/claims SME
// reviewer are out of scope for this automated walk, same caveat as case 04's SIU review.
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
  if (!(await browser.available(`buc05-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(sess, `buc05-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

test("BUC-05 health payer EDI claims adjudication QA: scheme to evidence pack, end to end", async (t) => {
  await journey("edi-claims", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitEdi");
    const suiteName = `Release 4.2 adjudication regression ${root}`;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "ClaimId", type: "xs:string" },
        { name: "ProcedureCode", type: "xs:string" },
        { name: "DiagnosisCode", type: "xs:string" },
        { name: "BilledAmount", type: "xs:decimal" },
        { name: "ProviderNpi", type: "xs:string" },
        { name: "MemberId", type: "xs:string" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 12 });

    const dupRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `duplicate-claim-detection ${root}`, category: "fraud", severity: "high",
      description: "The same claim id resubmitted within the adjudication window.",
      condition: leaf("/ClaimId", "string", "equals", "DUP-0001"),
      expectCondition: { kind: "field_equals", field: "ClaimId", value: "DUP-0001" },
    });
    await stageCaseRule(step, dupRule);

    const pairingRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `procedure-diagnosis-pairing ${root}`, category: "fraud", severity: "medium",
      description: "A submitted procedure code not permitted for the paired diagnosis code.",
      condition: leaf("/ProcedureCode", "string", "equals", "99999"),
      expectCondition: { kind: "field_equals", field: "ProcedureCode", value: "99999" },
    });
    await stageCaseRule(step, pairingRule);

    const networkRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `out-of-network-threshold ${root}`, category: "fraud", severity: "medium",
      description: "Billed amount above the network-tier threshold.",
      condition: leaf("/BilledAmount", "number", "gte", 25000),
      expectCondition: { kind: "amount_gte", field: "BilledAmount", value: 25000 },
    });
    await stageCaseRule(step, networkRule);

    const edgeCaseRow = await createCaseTestCase(step, sess, browser, {
      name: `Duplicate and mismatched pairing ${root}`,
      testData: "ClaimId DUP-0001 (resubmitted), ProcedureCode 99999 paired with an incompatible DiagnosisCode, BilledAmount 30000 -- must trigger all three adjudication rules.",
      datasetId: dataset.id,
    });
    const routineCase = await createCaseTestCase(step, sess, browser, {
      name: `Routine clean adjudication ${root}`,
      testData: "ClaimId CLM-9001 (first submission), ProcedureCode 99213 correctly paired, BilledAmount 180, in-network -- must adjudicate clean with no rule firing.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: suiteName, caseIds: [edgeCaseRow.id, routineCase.id] });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy reporting hub", expectedCaseCount: 2 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    await confirmEvidencePackCapability(step, suite.id);

    await scheduleCaseSuite(step, sess, browser, { name: `Adjudication release regression schedule ${root}`, suiteId: suite.id, connectionFragment: "Dummy reporting hub" });

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });
  }, t);
});
