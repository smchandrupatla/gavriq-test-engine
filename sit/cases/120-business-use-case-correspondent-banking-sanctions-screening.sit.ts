// Business case 01 (docs/business-cases/01-correspondent-banking-sanctions-screening.md):
// a correspondent-banking sanctions & fraud control owner proves a sanctions-name-match rule
// end to end on the live app -- import the scheme, author the rule in Rule Bench, build a
// synthetic dataset of clean vs. sanctioned-match payments, compose and run a Test Suite over
// the API Desk simulator, and confirm the suite evidence pack and the audit trail.
//
// Scope, per the case's own "What Sand Bench does not do here": the API channel is the API
// Desk simulator, never a live production screening engine; no real customer data is used
// anywhere (every message below is synthetic); Rule Canvas maker-checker review is "Partial"
// in the current build, so the staging step here uses the documented transitions API, not a
// dedicated approval screen (see business-case-flow.mjs's own comment on that step).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, saveShot, sharedBrowser, uniqueName } from "../lib/selenium/flow.mjs";
import {
  attemptSuiteEvidencePack, authorCaseRule, composeCaseSuite, confirmAudit, confirmEvidencePackCapability,
  createCaseTestCase, importCaseScheme, publishCaseDataset, runCaseSuite, scheduleCaseSuite, stageCaseRule,
} from "../lib/selenium/business-case-flow.mjs";
import { group, leaf } from "../lib/selenium/rule-wizard.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

/** Runs named steps so a failure says which step of the journey broke, with a screenshot --
 *  the same helper 72-selenium-business-e2e.sit.ts's own journey() uses. */
async function journey(name: string, body: (step: <T>(label: string, fn: () => Promise<T>) => Promise<T>) => Promise<void>, t: { skip: (m?: string) => void }) {
  if (!(await browser.available(`buc01-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(sess, `buc01-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

test("BUC-01 correspondent-banking sanctions screening: scheme to evidence pack, end to end", async (t) => {
  await journey("sanctions", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitSanct");
    const ruleName = `sanctions-name-match-v3 ${root}`;
    const suiteName = `Q4 sanctions attestation ${root}`;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "DbtrNm", type: "xs:string" },
        { name: "CdtrNm", type: "xs:string" },
        { name: "CdtrAgtCtry", type: "xs:string" },
        { name: "InstdAmt", type: "xs:decimal" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 6 });

    const condition = group("all", [
      leaf("/DbtrNm", "string", "equals", "SANCTIONED PARTY LTD"),
      leaf("/CdtrAgtCtry", "string", "in_list", ["IR", "KP", "SY"]),
      leaf("/InstdAmt", "number", "gte", 10000),
    ]);
    const expectCondition = {
      kind: "all",
      conditions: [
        { kind: "field_equals", field: "DbtrNm", value: "SANCTIONED PARTY LTD" },
        { kind: "country_in", field: "CdtrAgtCtry", values: ["IR", "KP", "SY"] },
        { kind: "amount_gte", field: "InstdAmt", value: 10000 },
      ],
    };
    const rule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: ruleName, category: "sanctions", severity: "high",
      description: "Near-match beneficiary name + sanctioned-jurisdiction correspondent + structuring-threshold amount.",
      condition, expectCondition,
    });
    await stageCaseRule(step, rule);

    const cleanCase = await createCaseTestCase(step, sess, browser, {
      name: `Clean payment ${root}`,
      testData: "Domestic payment, no sanctioned counterparty, InstdAmt 500 -- must NOT trigger sanctions-name-match-v3.",
      datasetId: dataset.id,
    });
    const matchCase = await createCaseTestCase(step, sess, browser, {
      name: `Sanctions match ${root}`,
      testData: "DbtrNm matches the watch-list token, CdtrAgtCtry is a sanctioned jurisdiction, InstdAmt 15000 -- must trigger sanctions-name-match-v3.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: suiteName, caseIds: [cleanCase.id, matchCase.id] });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy sanctions list", expectedCaseCount: 2 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    const pack = await confirmEvidencePackCapability(step, suite.id);
    assert.ok(pack, "the suite evidence pack capability must be real even though its dedicated screen's button is dead");

    await scheduleCaseSuite(step, sess, browser, { name: `Monthly sanctions re-proof ${root}`, suiteId: suite.id, connectionFragment: "Dummy sanctions list" });

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });
  }, t);
});
