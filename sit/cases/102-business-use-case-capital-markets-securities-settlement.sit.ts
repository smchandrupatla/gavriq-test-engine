// Business case 03 (docs/business-cases/03-capital-markets-securities-settlement.md): a
// settlement operations & message testing lead proves settlement-date-validation and
// matching-break-detection rules ahead of a format upgrade -- scheme import, two Rule Bench
// rules, a dataset of clean/broken instruction pairs, a Test Suite run once over the MQ Desk
// simulator and once over the API Desk simulator (the case's own getting-started checklist
// item 5), suite evidence pack, recurring schedule.
//
// Scope, per the case's own "What Sand Bench does not do here": MQ and API delivery are the
// MQ Desk / API Desk simulators, never a live queue manager or production endpoint; all
// instruction/confirmation data is synthetic; maker-checker review is "Partial" today, so
// staging uses the documented transitions API.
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
  if (!(await browser.available(`buc03-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(sess, `buc03-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

test("BUC-03 capital-markets securities settlement: format-upgrade regression, MQ Desk and API Desk, end to end", async (t) => {
  await journey("settlement", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitSettle");
    const suiteName = `ISO 20022 settlement format upgrade regression ${root}`;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "SttlmDtOffsetDays", type: "xs:decimal" },
        { name: "FinInstrmId", type: "xs:string" },
        { name: "CtrPtyRef", type: "xs:string" },
        { name: "DlvrgQty", type: "xs:decimal" },
        { name: "MatchFlag", type: "xs:string" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 6 });

    const dateRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `settlement-date-validation-v2 ${root}`, category: "aml", severity: "medium",
      description: "Settlement date must not be in the past relative to the market's standard settlement cycle.",
      condition: leaf("/SttlmDtOffsetDays", "number", "gte", 0),
      expectCondition: { kind: "amount_gte", field: "SttlmDtOffsetDays", value: 0 },
    });
    await stageCaseRule(step, dateRule);

    const breakRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `matching-break-detection-v1 ${root}`, category: "aml", severity: "high",
      description: "Flags an instruction pair whose counterparty/quantity references do not match.",
      condition: leaf("/MatchFlag", "string", "equals", "BREAK"),
      expectCondition: { kind: "field_equals", field: "MatchFlag", value: "BREAK" },
    });
    await stageCaseRule(step, breakRule);

    const cleanPairCase = await createCaseTestCase(step, sess, browser, {
      name: `Clean matched pair ${root}`,
      testData: "SttlmDtOffsetDays 2, MatchFlag OK, matching FinInstrmId/CtrPtyRef/DlvrgQty on both legs -- must NOT trigger either rule.",
      datasetId: dataset.id,
    });
    const brokenPairCase = await createCaseTestCase(step, sess, browser, {
      name: `Broken pair and past date ${root}`,
      testData: "SttlmDtOffsetDays -1 (a date edge case that falls before today), MatchFlag BREAK (mismatched DlvrgQty between legs) -- must trigger both settlement-date-validation-v2 and matching-break-detection-v1.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: suiteName, caseIds: [cleanPairCase.id, brokenPairCase.id] });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy core banking", expectedCaseCount: 2 });
    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy scheme registry", expectedCaseCount: 2, sinceMs: Date.now() });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    await confirmEvidencePackCapability(step, suite.id);

    await scheduleCaseSuite(step, sess, browser, { name: `Upgrade rollout re-proof ${root}`, suiteId: suite.id, connectionFragment: "Dummy core banking" });

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });
  }, t);
});
