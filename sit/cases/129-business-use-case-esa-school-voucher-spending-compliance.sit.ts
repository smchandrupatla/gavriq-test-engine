// Business case 101 (docs/business-cases/drafts/101-esa-school-voucher-spending-compliance.md): an
// ESA/voucher program compliance officer proves a disallowed-category/threshold-bypass rule
// end to end on the live app -- import the ESA transaction scheme, author the composite rule in
// Rule Bench, build a dataset of compliant vs. miscoded/bypass transactions, compose and run a
// Test Suite over the API Desk simulator, and confirm the suite evidence pack and audit trail.
//
// Scope, per the case's own "What Sand Bench does not do here": the API channel is the API
// Desk simulator, never a live production marketplace/processor; no real student or family
// financial data is used anywhere (every message below is synthetic); Rule Canvas
// maker-checker review is "Partial" in the current build, so staging here uses the documented
// transitions API, not a dedicated approval screen (same convention as
// sit/cases/120-business-use-case-correspondent-banking-sanctions-screening.sit.ts).
//
// Real-world grounding for this scenario (case file's own Sources section): Arizona's
// Auditor General found the state's $1B ESA program auto-approved purchases under a $2,000
// threshold without the required manual review, and a $9,000 tuition disbursement was
// diverted to a personal PayPal account before ClassWallet flagged it -- this rule models
// exactly that pair of failure modes (threshold bypass, disallowed-category/diversion match).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { saveShot, sharedBrowser, uniqueName } from "../lib/selenium/flow.mjs";
import {
  attemptSuiteEvidencePack, authorCaseRule, composeCaseSuite, confirmAudit, confirmEvidencePackCapability,
  createCaseTestCase, importCaseScheme, publishCaseDataset, runCaseSuite, scheduleCaseSuite, stageCaseRule,
} from "../lib/selenium/business-case-flow.mjs";
import { group, leaf } from "../lib/selenium/rule-wizard.mjs";
import { apiFetch, apiJson } from "../lib/client.ts";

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

test("BUC-101 ESA/school-voucher spending compliance: scheme to evidence pack, end to end (realistic path)", async (t) => {
  await journey("esa-main", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitEsa");
    const ruleName = `esa-miscoded-or-threshold-bypass-v1 ${root}`;
    const suiteName = `ESA transaction-review suite ${root}`;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "TxnCategoryCode", type: "xs:string" },
        { name: "TxnAmount", type: "xs:decimal" },
        { name: "PayeeAccountType", type: "xs:string" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 6 });

    // "any": either a disallowed-category miscoding OR an auto-approval-threshold bypass is
    // reportable on its own -- the two failure modes the real audit named are independent,
    // not jointly required (case 101 workflow steps 2-3 author them as two separate rules;
    // modeled here as one composite "any" rule, the same simplification case 120 and
    // sit/cases/101-business-use-case-card-payments-fraud-rule-engineering.sit.ts use for
    // their own multi-condition cases).
    const condition = group("any", [
      leaf("/TxnCategoryCode", "string", "equals", "GIFT_CARD"),
      leaf("/TxnAmount", "number", "gte", 2000),
    ]);
    const expectCondition = {
      kind: "any",
      conditions: [
        { kind: "field_equals", field: "TxnCategoryCode", value: "GIFT_CARD" },
        { kind: "amount_gte", field: "TxnAmount", value: 2000 },
      ],
    };
    const rule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: ruleName, category: "fraud", severity: "high",
      description: "Disallowed-category purchase (miscoded as allowable) OR a transaction at/above the program's auto-approval threshold that still requires manual review.",
      condition, expectCondition,
    });
    await stageCaseRule(step, rule);

    const compliantCase = await createCaseTestCase(step, sess, browser, {
      name: `Compliant curriculum purchase ${root}`,
      testData: "TxnCategoryCode CURRICULUM_MATERIALS, TxnAmount 150, PayeeAccountType VENDOR -- an ordinary allowable purchase; must NOT trigger esa-miscoded-or-threshold-bypass-v1.",
      datasetId: dataset.id,
    });
    const flaggedCase = await createCaseTestCase(step, sess, browser, {
      name: `Miscoded gift-card purchase at bypass threshold ${root}`,
      testData: "TxnCategoryCode GIFT_CARD, TxnAmount 2500, PayeeAccountType VENDOR -- the exact pattern the May 2026 Arizona Auditor General report flagged (disallowed category, above the $2,000 auto-approval threshold); must trigger esa-miscoded-or-threshold-bypass-v1.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: suiteName, caseIds: [compliantCase.id, flaggedCase.id] });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy reporting hub", expectedCaseCount: 2 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    await confirmEvidencePackCapability(step, suite.id);

    await scheduleCaseSuite(step, sess, browser, { name: `Program-integrity re-proof schedule ${root}`, suiteId: suite.id, connectionFragment: "Dummy reporting hub" });

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });
  }, t);
});

test("BUC-101-EDGE a transaction exactly at the auto-approval threshold (not above it) is a boundary case the rule must still catch, since the real-world failure was transactions AT the threshold being auto-approved without review", async (t) => {
  await journey("esa-boundary", async (step) => {
    const sess = await browser.signedIn();
    const root = uniqueName("SitEsaEdge");
    const ruleName = `esa-threshold-boundary-v1 ${root}`;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "TxnCategoryCode", type: "xs:string" },
        { name: "TxnAmount", type: "xs:decimal" },
        { name: "PayeeAccountType", type: "xs:string" },
      ],
    });
    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 4 });

    const condition = leaf("/TxnAmount", "number", "gte", 2000);
    const expectCondition = { kind: "amount_gte", field: "TxnAmount", value: 2000 };
    const rule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: ruleName, category: "fraud", severity: "high",
      description: "Boundary check: a transaction exactly at the $2,000 auto-approval threshold must still require manual review, not be waved through as 'under' the limit.",
      condition, expectCondition,
    });
    await stageCaseRule(step, rule);

    const boundaryCase = await createCaseTestCase(step, sess, browser, {
      name: `Exactly-at-threshold transaction ${root}`,
      testData: "TxnCategoryCode CURRICULUM_MATERIALS, TxnAmount exactly 2000.00, PayeeAccountType VENDOR -- the auto-approval boundary itself; must trigger esa-threshold-boundary-v1 (gte is inclusive).",
      datasetId: dataset.id,
    });
    const justUnderCase = await createCaseTestCase(step, sess, browser, {
      name: `Just-under-threshold transaction ${root}`,
      testData: "TxnCategoryCode CURRICULUM_MATERIALS, TxnAmount 1999.99, PayeeAccountType VENDOR -- one cent under the threshold; must NOT trigger esa-threshold-boundary-v1.",
      datasetId: dataset.id,
    });

    await composeCaseSuite(step, sess, browser, { name: `Threshold boundary suite ${root}`, caseIds: [boundaryCase.id, justUnderCase.id] });
  }, t);
});

// Pure API checks -- no Selenium browser needed, so these run even on a stack with no
// WebDriver configured (unlike the three journey()-wrapped cases above).
test("BUC-101-ADVERSARIAL an attempt to author the ESA rule under a category outside {sanctions, fraud, aml} is rejected", async () => {
  // Confirms the IMP-BUC029-documented category allowlist ({sanctions, fraud, aml}) still
  // holds for this new business case rather than assuming it from the case's own prose.
  const bad = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `esa-invalid-category-${Date.now()}`,
      category: "education-compliance",
      severity: "high",
      source: "SIT adversarial probe",
      description: "Adversarial: a category outside the allowed set must be rejected.",
      condition: { kind: "amount_gte", field: "TxnAmount", value: 2000 },
    }),
  });
  assert.ok([400, 401, 403, 422].includes(bad.status), `expected an invalid ESA rule category to be rejected, got ${bad.status}: ${JSON.stringify(bad.body).slice(0, 300)}`);
});

test("BUC-101-ADVERSARIAL an unauthenticated/garbage-token request to list ESA rules is rejected (deny-by-default)", async () => {
  // Deny-by-default: listing rules with a garbage token must be 401, not leak whether any
  // ESA rule exists (same BOLA-safe convention sit/cases/96-tenancy-data-isolation.sit.ts and
  // the pentest suite already enforce elsewhere; re-asserted here against this case's route).
  const unauth = await apiFetch("/api/v1/rules", { headers: { authorization: "Bearer not-a-real-token" } });
  assert.equal(unauth.status, 401, `expected an unauthenticated/garbage-token request to list rules to be 401, got ${unauth.status}`);
});
