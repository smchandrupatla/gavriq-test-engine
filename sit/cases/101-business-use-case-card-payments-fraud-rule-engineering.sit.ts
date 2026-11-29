// Business case 02 (docs/business-cases/02-card-payments-fraud-rule-engineering.md): a card
// fraud rule engineering lead authors and soak-proves a high-velocity/high-amount rule end to
// end -- custom authorisation scheme, Rule Bench, a known-fraud + known-good case library,
// Test Suite run over the API Desk simulator, suite evidence pack, recurring schedule.
//
// Scope, per the case's own "What Sand Bench does not do here": the API channel is the API
// Desk simulator, not the real authorisation network; no real cardholder data anywhere
// (every case below is a synthetic re-encoding); maker-checker review of the composite rule
// is "Partial" in the current build, so staging uses the documented transitions API.
import { after, test } from "node:test";
import { saveShot, sharedBrowser, uniqueName } from "../lib/selenium/flow.mjs";
import {
  attemptSuiteEvidencePack, authorCaseRule, composeCaseSuite, confirmAudit, confirmEvidencePackCapability,
  createCaseTestCase, importCaseScheme, publishCaseDataset, runCaseSuite, scheduleCaseSuite, stageCaseRule,
} from "../lib/selenium/business-case-flow.mjs";
import { group, leaf } from "../lib/selenium/rule-wizard.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

async function journey(name: string, body: (step: <T>(label: string, fn: () => Promise<T>) => Promise<T>) => Promise<void>, t: { skip: (m?: string) => void }) {
  if (!(await browser.available(`buc02-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(sess, `buc02-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

test("BUC-02 card-payments fraud rule engineering: custom scheme to evidence pack, end to end", async (t) => {
  await journey("card-fraud", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitCard");
    const ruleName = `high-velocity-high-amount-v7 ${root}`;
    const suiteName = `Known-fraud and known-good regression R1 ${root}`;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "TxnAmount", type: "xs:decimal" },
        { name: "MccCode", type: "xs:string" },
        { name: "MerchantCountry", type: "xs:string" },
        { name: "CardBin", type: "xs:string" },
        { name: "VelocityCount5Min", type: "xs:decimal" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 8 });

    const condition = group("all", [
      leaf("/TxnAmount", "number", "gte", 5000),
      leaf("/MccCode", "string", "equals", "7995"),
      leaf("/VelocityCount5Min", "number", "gte", 10),
    ]);
    const expectCondition = {
      kind: "all",
      conditions: [
        { kind: "amount_gte", field: "TxnAmount", value: 5000 },
        { kind: "field_equals", field: "MccCode", value: "7995" },
        { kind: "amount_gte", field: "VelocityCount5Min", value: 10 },
      ],
    };
    const rule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: ruleName, category: "fraud", severity: "high",
      description: "High-amount transaction at a watch-listed MCC with a high 5-minute velocity count.",
      condition, expectCondition,
    });
    await stageCaseRule(step, rule);

    const fraudCase = await createCaseTestCase(step, sess, browser, {
      name: `High-velocity fraud case ${root}`,
      testData: "TxnAmount 7500, MccCode 7995, VelocityCount5Min 14 -- a chargeback-confirmed pattern from last quarter; must trigger high-velocity-high-amount-v7.",
      datasetId: dataset.id,
    });
    const goodCase = await createCaseTestCase(step, sess, browser, {
      name: `Known-good holiday spend ${root}`,
      testData: "TxnAmount 7500, MccCode 5411, VelocityCount5Min 1 -- legitimate high-spend holiday grocery purchase; must NOT trigger high-velocity-high-amount-v7.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: suiteName, caseIds: [fraudCase.id, goodCase.id] });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy reporting hub", expectedCaseCount: 2 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    await confirmEvidencePackCapability(step, suite.id);

    await scheduleCaseSuite(step, sess, browser, { name: `Release regression schedule ${root}`, suiteId: suite.id, connectionFragment: "Dummy reporting hub" });

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });
  }, t);
});
