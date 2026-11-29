// Business case 102 (docs/business-cases/drafts/102-payroll-ghost-employee-sod-fraud-testing.md): a
// payroll internal-controls / SOX lead proves a payroll change-event scheme, a segregation-of-
// duties bank-detail-change composite rule (change-type + amount threshold + disbursement
// country, all on one record -- a genuine fit for the `fraud` category, unlike case 19/101's
// wage-floor rules), a realistic + boundary + injected-suspicious test population, a regression
// suite run and the SOX control evidence pack -- end to end on the live app.
//
// Scope, per the case's own "What Sand Bench does not do here": there is no duplicate-
// identifier (ghost-employee) detection capability today; the API channel is the API Desk
// simulator, never the payroll engine's real change-event feed; no real employee or bank-
// account data is used anywhere (every message below is synthetic).
//
// This file's adversarial case proves that gap live (IMP-BUC100, filed this cycle): Wave 2's
// "identifier match" kind (apps/api/src/modules/ruleEngine/kinds.ts:16-17, "deliberately
// absent") is not an accepted condition.kind anywhere in the API -- posting one gets the engine's
// own unknownKindMessage() validation error, not a working duplicate-bank-account/SSN check.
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

async function journey(name: string, body: (step: <T>(label: string, fn: () => Promise<T>) => Promise<T>) => Promise<void>, t: { skip: (m?: string) => void }) {
  if (!(await browser.available(`buc102-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(sess, `buc102-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

test("BUC-102 payroll ghost-employee & SOD fraud: change-event scheme, segregation-of-duties composite rule, realistic/boundary/injected-suspicious population, regression suite, SOX evidence pack", async (t) => {
  await journey("sod-main", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitPaySod");
    const ruleName = `bank-detail-change-sod ${root}`;
    const suiteName = `SOX bank-detail control ${root}`;
    const approvedCountries = ["US", "GB", "AU"];
    const threshold = 5000;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "EmployeeId", type: "xs:string" },
        { name: "ChangeType", type: "xs:string" },
        { name: "Amount", type: "xs:decimal" },
        { name: "DisbursementCountry", type: "xs:string" },
        { name: "RequestedBy", type: "xs:string" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Change-event population ${root}`, messages: 6 });

    // The segregation-of-duties composite: change-type match + amount threshold + approved-
    // disbursement-country, all on the same change-event record -- a genuine, honest `fraud`
    // fit, unlike case 19/101's wage-floor/benefit rules (see IMP-BUC098 for why those differ).
    const condition = group("all", [
      leaf("/ChangeType", "string", "equals", "bankDetailUpdate"),
      leaf("/Amount", "number", "gte", threshold),
      leaf("/DisbursementCountry", "string", "in_list", approvedCountries),
    ]);
    const expectCondition = {
      kind: "all",
      conditions: [
        { kind: "field_equals", field: "ChangeType", value: "bankDetailUpdate" },
        { kind: "amount_gte", field: "Amount", value: threshold },
        { kind: "country_in", field: "DisbursementCountry", values: approvedCountries },
      ],
    };
    const rule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: ruleName, category: "fraud", severity: "high",
      description: "Bank-detail change above the segregation-of-duties threshold, or routed outside the approved disbursement-country list.",
      condition, expectCondition,
    });
    await stageCaseRule(step, rule);

    const ordinaryCase = await createCaseTestCase(step, sess, browser, {
      name: `Ordinary overtime adjustment ${root}`,
      testData: "ChangeType=overtimeAdjustment, Amount 200, DisbursementCountry=US -- must NOT trigger bank-detail-change-sod.",
      datasetId: dataset.id,
    });
    const boundaryCase = await createCaseTestCase(step, sess, browser, {
      name: `Boundary bank-detail change at threshold ${root}`,
      testData: `ChangeType=bankDetailUpdate, Amount exactly ${threshold} (the gte boundary), DisbursementCountry=US -- must trigger (inclusive threshold).`,
      datasetId: dataset.id,
    });
    const injectedCase = await createCaseTestCase(step, sess, browser, {
      name: `Injected suspicious bank-detail change ${root}`,
      testData: `ChangeType=bankDetailUpdate, Amount ${threshold * 3}, DisbursementCountry=KP (not approved) -- the deliberately injected suspicious record the case's step 6 describes; must trigger bank-detail-change-sod.`,
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: suiteName, caseIds: [ordinaryCase.id, boundaryCase.id, injectedCase.id] });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy", expectedCaseCount: 3 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    const pack = await confirmEvidencePackCapability(step, suite.id);
    assert.ok(pack, "the SOX control evidence pack capability must be real even though its dedicated screen's button is dead");

    await scheduleCaseSuite(step, sess, browser, { name: `Pre-pay-run SOD gate ${root}`, suiteId: suite.id, connectionFragment: "Dummy" });

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });

    // Adversarial / negative case: there is no duplicate-identifier (ghost-employee) detection
    // kind. Confirmed live, not only cited from source -- IMP-BUC100.
    await step("adversarial: duplicate-identifier (ghost-employee) detection is not an accepted condition kind (422)", async () => {
      const res = await apiJson("/api/v1/rules", {
        method: "POST",
        body: JSON.stringify({
          name: `${ruleName}-ghost-employee-blocked`,
          category: "fraud",
          severity: "high",
          messageTypeCode: "pain.001.001.09",
          condition: { kind: "identifier_match", field: "BankAccountNumber", acrossField: "EmployeeId" },
        }),
      });
      assert.equal(res.status, 422, JSON.stringify(res.body));
      const message = String(res.body?.error?.message ?? res.body?.message ?? JSON.stringify(res.body));
      assert.match(message, /condition\.kind must be/i, message);
    });

    console.log(`BUC102 assets created this run: rule=${rule.id}, suite=${suite.id}, dataset=${dataset.id}`);
  }, t);
});
