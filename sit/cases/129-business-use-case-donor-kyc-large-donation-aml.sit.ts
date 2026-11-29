// Business case 088 (docs/business-cases/088-donor-kyc-large-donation-aml.md): a nonprofit
// development compliance officer proves a structured-donation-plus-sanctioned-donor rule end
// to end on the live app -- import the giftTransaction scheme, author the rule in Rule Bench,
// build a synthetic dataset spanning a routine gift, a borderline (edge) gift just under the
// due-diligence threshold, a sanctioned-donor name/jurisdiction match, and an adversarial gift
// with a malformed/missing country code, compose and run a Test Suite over the file channel,
// and confirm the suite evidence pack and the audit trail.
//
// Scope, per the case's own "What Sand Bench does not do here": the API channel is the API
// Desk simulator, never a live production payment processor; no real donor data is used
// anywhere (every message below is synthetic); Rule Canvas maker-checker review is "Partial"
// in the current build, so composite logic here is built from the three operators the wizard
// actually ships (field_equals / amount_gte / country_in), per rule-wizard.mjs's own comment,
// not a literal rolling-window aggregate count.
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
  if (!(await browser.available(`buc088-${name}`))) { t.skip(browser.reason); return; }
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(await browser.signedIn(), `buc088-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

test("BUC-088 nonprofit donor KYC & structured-donation AML: scheme to evidence pack, realistic + edge + adversarial", async (t) => {
  await journey("donor-kyc", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitDonor");
    const ruleName = `structured-donation-sanctioned-donor-v1 ${root}`;
    const suiteName = `Giving-day screening ${root}`;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "DonorName", type: "xs:string" },
        { name: "DonorCountry", type: "xs:string" },
        { name: "GiftAmount", type: "xs:decimal" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 8 });

    // Composite: a sanctioned/high-risk-jurisdiction donor giving at or above the
    // due-diligence threshold, or a name matching the watch-list token directly.
    const condition = group("any", [
      leaf("/DonorName", "string", "equals", "SANCTIONED DONOR LTD"),
      group("all", [
        leaf("/DonorCountry", "string", "in_list", ["IR", "KP", "SY"]),
        leaf("/GiftAmount", "number", "gte", 10000),
      ]),
    ]);
    const expectCondition = {
      kind: "any",
      conditions: [
        { kind: "field_equals", field: "DonorName", value: "SANCTIONED DONOR LTD" },
        { kind: "all", conditions: [
          { kind: "country_in", field: "DonorCountry", values: ["IR", "KP", "SY"] },
          { kind: "amount_gte", field: "GiftAmount", value: 10000 },
        ] },
      ],
    };
    const rule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: ruleName, category: "aml", severity: "high",
      description: "Sanctioned-donor name match, or high-risk-jurisdiction donor at/above the due-diligence gift threshold.",
      condition, expectCondition,
    });
    await stageCaseRule(step, rule);

    // Realistic / happy path: a routine small domestic gift -- must not fire.
    const cleanCase = await createCaseTestCase(step, sess, browser, {
      name: `Routine annual-appeal gift ${root}`,
      testData: "Domestic donor, no sanctioned name or jurisdiction match, GiftAmount 250 -- must NOT trigger structured-donation-sanctioned-donor-v1.",
      datasetId: dataset.id,
    });
    // Edge case: a gift one unit below the due-diligence threshold from a high-risk
    // jurisdiction -- the boundary the amount_gte comparison must get right.
    const edgeCase = await createCaseTestCase(step, sess, browser, {
      name: `Below-threshold high-risk-jurisdiction gift ${root}`,
      testData: "DonorCountry is a high-risk jurisdiction (IR), GiftAmount exactly 9999.99 (one cent below the 10000 due-diligence threshold) -- must NOT trigger (boundary just under amount_gte).",
      datasetId: dataset.id,
    });
    // Realistic positive: sanctioned-donor name match.
    const matchCase = await createCaseTestCase(step, sess, browser, {
      name: `Sanctioned-donor name match ${root}`,
      testData: "DonorName matches the watch-list token exactly (\"SANCTIONED DONOR LTD\"), GiftAmount 500 -- must trigger on the name-match branch alone.",
      datasetId: dataset.id,
    });
    // Adversarial: a gift missing/garbling the country code (an attempt to dodge the
    // jurisdiction check by submitting an unrecognized or malformed country token) paired
    // with a gift at the threshold -- the rule must not silently pass this through as clean.
    const adversarialCase = await createCaseTestCase(step, sess, browser, {
      name: `Malformed country code, at-threshold gift ${root}`,
      testData: "DonorCountry is a malformed/non-ISO token (\"XX-UNKNOWN\") rather than a real sanctioned-jurisdiction code, GiftAmount exactly 10000 -- the jurisdiction leg must not match on bad data, and the suite's handling of this unresolvable record must be visible in the run result, not silently dropped.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, {
      name: suiteName, caseIds: [cleanCase.id, edgeCase.id, matchCase.id, adversarialCase.id],
    });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy sanctions list", expectedCaseCount: 4 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    const pack = await confirmEvidencePackCapability(step, suite.id);
    assert.ok(pack, "the suite evidence pack capability must be real even though its dedicated screen's button is dead");

    await scheduleCaseSuite(step, sess, browser, { name: `Monthly giving-day re-proof ${root}`, suiteId: suite.id, connectionFragment: "Dummy sanctions list" });

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });
  }, t);
});
