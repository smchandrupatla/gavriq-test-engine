// Business case 089 (docs/business-cases/089-grant-fund-misuse-detection.md): an NGO/foundation
// program finance officer proves a budget-deviation-plus-premature-disbursement rule end to
// end on the live app -- import the subGranteeExpenditure scheme, author the rule in Rule
// Bench, build a synthetic dataset spanning a compliant reporting cycle, a borderline (edge)
// variance right at the allowed tolerance, a budget-line overrun, and an adversarial record
// with a negative/garbled reported amount, compose and run a Test Suite over the file channel,
// and confirm the suite evidence pack and the audit trail.
//
// Scope, per the case's own "What Sand Bench does not do here": the API channel is the API
// Desk simulator, never a live production disbursement system; no real sub-grantee data is
// used anywhere (every message below is synthetic); composite logic here is built from the
// three operators the Rule Bench wizard actually ships (field_equals / amount_gte /
// country_in), per rule-wizard.mjs's own comment, not a literal milestone-timestamp
// comparison -- the milestone leg is modeled as a field_equals on a milestoneStatus token.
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
  if (!(await browser.available(`buc089-${name}`))) { t.skip(browser.reason); return; }
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(await browser.signedIn(), `buc089-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

test("BUC-089 grant-fund misuse detection: scheme to evidence pack, realistic + edge + adversarial", async (t) => {
  await journey("grant-misuse", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitGrant");
    const ruleName = `budget-deviation-premature-disbursement-v1 ${root}`;
    const suiteName = `Funder-cycle stewardship review ${root}`;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "MilestoneStatus", type: "xs:string" },
        { name: "SubGranteeCountry", type: "xs:string" },
        { name: "ReportedAmount", type: "xs:decimal" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 8 });

    // Composite: a disbursement reported against an incomplete milestone, or an expenditure
    // at/above the budget-line-plus-tolerance ceiling for a flagged high-risk sub-grantee
    // jurisdiction.
    const condition = group("any", [
      leaf("/MilestoneStatus", "string", "equals", "incomplete"),
      group("all", [
        leaf("/SubGranteeCountry", "string", "in_list", ["HIGH-RISK-A", "HIGH-RISK-B"]),
        leaf("/ReportedAmount", "number", "gte", 50000),
      ]),
    ]);
    const expectCondition = {
      kind: "any",
      conditions: [
        { kind: "field_equals", field: "MilestoneStatus", value: "incomplete" },
        { kind: "all", conditions: [
          { kind: "country_in", field: "SubGranteeCountry", values: ["HIGH-RISK-A", "HIGH-RISK-B"] },
          { kind: "amount_gte", field: "ReportedAmount", value: 50000 },
        ] },
      ],
    };
    const rule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: ruleName, category: "fraud", severity: "high",
      description: "Disbursement reported against an incomplete milestone, or a high-risk-jurisdiction sub-grantee's expenditure at/above the budget-overrun threshold.",
      condition, expectCondition,
    });
    await stageCaseRule(step, rule);

    // Realistic / happy path: a compliant cycle, milestone complete, spend well inside budget.
    const cleanCase = await createCaseTestCase(step, sess, browser, {
      name: `Compliant reporting cycle ${root}`,
      testData: "MilestoneStatus complete, ordinary sub-grantee jurisdiction, ReportedAmount 12000 -- must NOT trigger budget-deviation-premature-disbursement-v1.",
      datasetId: dataset.id,
    });
    // Edge case: a high-risk-jurisdiction sub-grantee reporting exactly one unit below the
    // budget-overrun threshold, milestone complete -- the amount_gte boundary.
    const edgeCase = await createCaseTestCase(step, sess, browser, {
      name: `Below-threshold high-risk-jurisdiction spend ${root}`,
      testData: "SubGranteeCountry is HIGH-RISK-A, MilestoneStatus complete, ReportedAmount exactly 49999.99 (one cent below the 50000 overrun threshold) -- must NOT trigger (boundary just under amount_gte).",
      datasetId: dataset.id,
    });
    // Realistic positive: milestone incomplete, tranche disbursed anyway.
    const matchCase = await createCaseTestCase(step, sess, browser, {
      name: `Premature disbursement ahead of milestone ${root}`,
      testData: "MilestoneStatus exactly \"incomplete\", ordinary sub-grantee jurisdiction, ReportedAmount 5000 -- must trigger on the milestone-status branch alone.",
      datasetId: dataset.id,
    });
    // Adversarial: a negative/garbled reported amount -- an attempt to evade an amount_gte
    // threshold check by submitting an out-of-domain value; the suite must surface this
    // record's outcome rather than silently passing it through as compliant.
    const adversarialCase = await createCaseTestCase(step, sess, browser, {
      name: `Negative/garbled reported amount ${root}`,
      testData: "ReportedAmount submitted as -50000 (a negative value, which should never be a legitimate expenditure figure), MilestoneStatus complete, ordinary jurisdiction -- the suite's handling of this out-of-domain value must be visible in the run result, not silently dropped or coerced into a false 'compliant' outcome.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, {
      name: suiteName, caseIds: [cleanCase.id, edgeCase.id, matchCase.id, adversarialCase.id],
    });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy disbursement feed", expectedCaseCount: 4 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    const pack = await confirmEvidencePackCapability(step, suite.id);
    assert.ok(pack, "the suite evidence pack capability must be real even though its dedicated screen's button is dead");

    await scheduleCaseSuite(step, sess, browser, { name: `Quarterly funder-cycle re-proof ${root}`, suiteId: suite.id, connectionFragment: "Dummy disbursement feed" });

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });
  }, t);
});
