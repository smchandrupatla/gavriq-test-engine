// Business case 101 (docs/business-cases/drafts/101-global-eor-payroll-compliance-testing.md): a
// global payroll operations lead proves a multi-country Employer-of-Record payroll record
// scheme, an approved-disbursement-country rule, a realistic + boundary + mis-routed test
// population, a regression suite run and the suite evidence pack -- end to end on the live
// app, the same scheme -> rule -> synthetic data -> test -> evidence pattern case 120 (business
// case 01) and case 118 (business case 19) already use via business-case-flow.mjs.
//
// Scope, per the case's own "What Sand Bench does not do here": there is no live FX-rate
// conversion service (each country's threshold stays in its own local currency); the API
// channel is the API Desk simulator, never a real per-country receiving system; no real
// employee data is used anywhere (every message below is synthetic).
//
// This file also carries the negative/adversarial regression for the case's own documented
// capability gap (IMP-BUC098, filed this cycle): the composite wage-floor + approved-country +
// benefit-enrollment rule the case's step 5 describes cannot be saved from Rule Canvas (or the
// rules API directly) under any honest category today, because the server only accepts
// category in {sanctions, fraud, aml} (apps/api/src/modules/detectionRules.ts:19,104) and a
// payroll minimum-wage/benefit rule is none of the three -- the same root cause IMP-BUC028 found
// for case 19 and IMP-BUC029 found for case 20. Proving the 422 live, rather than only citing the
// source, is this test's adversarial case.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, saveShot, sharedBrowser, uniqueName } from "../lib/selenium/flow.mjs";
import {
  attemptSuiteEvidencePack, authorCaseRule, composeCaseSuite, confirmAudit, confirmEvidencePackCapability,
  createCaseTestCase, importCaseScheme, publishCaseDataset, runCaseSuite, scheduleCaseSuite, stageCaseRule,
} from "../lib/selenium/business-case-flow.mjs";
import { leaf } from "../lib/selenium/rule-wizard.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

async function journey(name: string, body: (step: <T>(label: string, fn: () => Promise<T>) => Promise<T>) => Promise<void>, t: { skip: (m?: string) => void }) {
  if (!(await browser.available(`buc101-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(sess, `buc101-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

test("BUC-101 global EOR payroll compliance: multi-country scheme, approved-disbursement-country rule, realistic/boundary/mis-routed population, regression suite, evidence pack", async (t) => {
  await journey("eor-main", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitEorPay");
    const ruleName = `approved-disbursement-country ${root}`;
    const suiteName = `Quarterly multi-country compliance ${root}`;
    const approvedCountries = ["US", "GB", "AU", "SG"];

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "EmployeeId", type: "xs:string" },
        { name: "Country", type: "xs:string" },
        { name: "Currency", type: "xs:string" },
        { name: "GrossPay", type: "xs:decimal" },
        { name: "BenefitCode", type: "xs:string" },
        { name: "DisbursementCountry", type: "xs:string" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Multi-country workforce ${root}`, messages: 6 });

    // Approved-disbursement-country rule: a genuine fit for an existing category (`fraud` --
    // payment-routing/diversion risk), unlike the wage-floor/benefit-enrollment half of the
    // case's own composite (see the adversarial step below).
    const condition = leaf("/DisbursementCountry", "string", "in_list", approvedCountries);
    const expectCondition = { kind: "country_in", field: "DisbursementCountry", values: approvedCountries };
    const rule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: ruleName, category: "fraud", severity: "high",
      description: "Payroll disbursement routed outside the EOR's approved-country list for this client entity.",
      condition, expectCondition,
    });
    await stageCaseRule(step, rule);

    const compliantCase = await createCaseTestCase(step, sess, browser, {
      name: `Compliant disbursement ${root}`,
      testData: "Employee paid in-country, DisbursementCountry=US (approved) -- must NOT trigger approved-disbursement-country.",
      datasetId: dataset.id,
    });
    const boundaryCase = await createCaseTestCase(step, sess, browser, {
      name: `Boundary last-approved-country ${root}`,
      testData: "DisbursementCountry=SG, the last entry in the approved list -- must NOT trigger (inclusive list-membership boundary).",
      datasetId: dataset.id,
    });
    const mismatchCase = await createCaseTestCase(step, sess, browser, {
      name: `Mis-routed disbursement ${root}`,
      testData: "DisbursementCountry=KP, not in the EOR's approved-country list for any client entity -- must trigger approved-disbursement-country.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: suiteName, caseIds: [compliantCase.id, boundaryCase.id, mismatchCase.id] });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy", expectedCaseCount: 3 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    const pack = await confirmEvidencePackCapability(step, suite.id);
    assert.ok(pack, "the suite evidence pack capability must be real even though its dedicated screen's button is dead");

    await scheduleCaseSuite(step, sess, browser, { name: `Pre-cycle multi-country gate ${root}`, suiteId: suite.id, connectionFragment: "Dummy" });

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });

    // Adversarial / negative case: the case's own step 5 composite (wage-floor + approved-
    // country + benefit-enrollment on one record) cannot be saved under any honest category.
    // Confirmed live, not only cited from source -- IMP-BUC098.
    await step("adversarial: the wage-floor/benefit composite rule cannot be saved under any honest category (422)", async () => {
      const res = await apiJson("/api/v1/rules", {
        method: "POST",
        body: JSON.stringify({
          name: `${ruleName}-composite-blocked`,
          category: "payroll",
          severity: "high",
          messageTypeCode: "pain.001.001.09",
          condition: {
            kind: "all",
            conditions: [
              { kind: "amount_gte", field: "GrossPay", value: 1500 },
              { kind: "country_in", field: "DisbursementCountry", values: approvedCountries },
              { kind: "field_equals", field: "BenefitCode", value: "ENROLLED" },
            ],
          },
        }),
      });
      assert.equal(res.status, 422, JSON.stringify(res.body));
      const message = String(res.body?.error?.message ?? res.body?.message ?? JSON.stringify(res.body));
      assert.match(message, /category must be sanctions, fraud, aml, or consumer_protection/i, message);
    });

    console.log(`BUC101 assets created this run: rule=${rule.id}, suite=${suite.id}, dataset=${dataset.id}`);
  }, t);
});
