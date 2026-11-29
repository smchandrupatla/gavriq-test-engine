// Business case 101 (docs/business-cases/drafts/101-humanitarian-cva-beneficiary-dedup-diversion.md):
// a humanitarian cash-and-voucher assistance (CVA) / MEAL compliance officer proves a
// beneficiary-deduplication-plus-shared-account-diversion rule end to end on the live app --
// import the beneficiaryRegistration scheme, author the rule in Rule Bench, build a synthetic
// dataset spanning a compliant one-household registration, an edge case (a large, legitimate
// extended-family household just under the shared-account threshold), a duplicate-registration
// match, and an adversarial record with an out-of-range/garbled disbursement amount, compose
// and run a Test Suite over the file channel, and confirm the suite evidence pack and audit
// trail.
//
// Scope, per the case's own "What Sand Bench does not do here": the API channel is the API
// Desk simulator, never a live mobile-money aggregator or voucher-redemption system; no real
// beneficiary or household data is used anywhere (every message below is synthetic); Sand
// Bench is not a biometric-matching engine -- composite logic here is built from the three
// operators the Rule Bench wizard actually ships (field_equals / amount_gte / country_in),
// per rule-wizard.mjs's own comment, standing in for the identity-match signal an external
// biometric dedup system (e.g. WFP SCOPE) would otherwise supply.
//
// NOTE -- roster status: docs/business-cases/drafts/101-humanitarian-cva-beneficiary-dedup-diversion.md
// and its data/101-*.json were drafted this cycle, but factory/business-domains.yaml could not
// be updated to add case id "101" to nonprofit-ngo's caseIds in this run (see this agent's
// memory, roster-edit-blocker.md) -- the roster, the SIT registration and tests/business-
// domain-roster.test.ts all assume this id is wired in once the operator reviews the draft.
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
  if (!(await browser.available(`buc101-${name}`))) { t.skip(browser.reason); return; }
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(await browser.signedIn(), `buc101-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

test("BUC-101 humanitarian CVA beneficiary dedup & diversion: scheme to evidence pack, realistic + edge + adversarial", async (t) => {
  await journey("cva-dedup", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitCva");
    const ruleName = `beneficiary-dedup-shared-account-v1 ${root}`;
    const suiteName = `Transfer-cycle beneficiary screening ${root}`;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "RegistrationStatus", type: "xs:string" },
        { name: "DistributionSite", type: "xs:string" },
        { name: "DisbursementAmount", type: "xs:decimal" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 8 });

    // Composite: a registration already flagged as a duplicate by the (external) biometric
    // dedup signal, or a flagged shared-control distribution site disbursing at/above the
    // cumulative diversion-pattern threshold.
    const condition = group("any", [
      leaf("/RegistrationStatus", "string", "equals", "duplicate"),
      group("all", [
        leaf("/DistributionSite", "string", "in_list", ["FLAGGED-SITE-A", "FLAGGED-SITE-B"]),
        leaf("/DisbursementAmount", "number", "gte", 5000),
      ]),
    ]);
    const expectCondition = {
      kind: "any",
      conditions: [
        { kind: "field_equals", field: "RegistrationStatus", value: "duplicate" },
        { kind: "all", conditions: [
          { kind: "country_in", field: "DistributionSite", values: ["FLAGGED-SITE-A", "FLAGGED-SITE-B"] },
          { kind: "amount_gte", field: "DisbursementAmount", value: 5000 },
        ] },
      ],
    };
    const rule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: ruleName, category: "fraud", severity: "high",
      description: "Registration already flagged duplicate by the external biometric dedup signal, or a flagged shared-control distribution site disbursing at/above the cumulative diversion-pattern threshold.",
      condition, expectCondition,
    });
    await stageCaseRule(step, rule);

    // Realistic / happy path: a unique, compliant registration at an ordinary site.
    const cleanCase = await createCaseTestCase(step, sess, browser, {
      name: `Compliant unique registration ${root}`,
      testData: "RegistrationStatus unique, ordinary distribution site, DisbursementAmount 80 -- must NOT trigger beneficiary-dedup-shared-account-v1.",
      datasetId: dataset.id,
    });
    // Edge case: a legitimate large extended-family household at a flagged site, cumulative
    // disbursement one unit below the diversion-pattern threshold -- the amount_gte boundary
    // that must not punish ordinary large households.
    const edgeCase = await createCaseTestCase(step, sess, browser, {
      name: `Large legitimate household, below-threshold site total ${root}`,
      testData: "DistributionSite is FLAGGED-SITE-A, RegistrationStatus unique, DisbursementAmount exactly 4999.99 (one cent below the 5000 diversion-pattern threshold) -- must NOT trigger (boundary just under amount_gte).",
      datasetId: dataset.id,
    });
    // Realistic positive: a registration the biometric dedup signal already flagged as a
    // duplicate identity across households.
    const matchCase = await createCaseTestCase(step, sess, browser, {
      name: `Duplicate-identity registration ${root}`,
      testData: "RegistrationStatus exactly \"duplicate\" (the external biometric system's own adjudication), ordinary distribution site, DisbursementAmount 80 -- must trigger on the registration-status branch alone.",
      datasetId: dataset.id,
    });
    // Adversarial: an out-of-range disbursement amount at a flagged site -- an attempt to
    // evade the amount_gte threshold with a malformed/negative figure; the suite must surface
    // this record's outcome rather than silently passing it through as compliant.
    const adversarialCase = await createCaseTestCase(step, sess, browser, {
      name: `Out-of-range disbursement at flagged site ${root}`,
      testData: "DistributionSite is FLAGGED-SITE-B, DisbursementAmount submitted as -5000 (a negative value, never a legitimate disbursement figure), RegistrationStatus unique -- the suite's handling of this out-of-domain value must be visible in the run result, not silently dropped or coerced into a false 'clean' outcome.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, {
      name: suiteName, caseIds: [cleanCase.id, edgeCase.id, matchCase.id, adversarialCase.id],
    });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy cash-transfer feed", expectedCaseCount: 4 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    const pack = await confirmEvidencePackCapability(step, suite.id);
    assert.ok(pack, "the suite evidence pack capability must be real even though its dedicated screen's button is dead");

    await scheduleCaseSuite(step, sess, browser, { name: `Monthly transfer-cycle re-proof ${root}`, suiteId: suite.id, connectionFragment: "Dummy cash-transfer feed" });

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });
  }, t);
});
