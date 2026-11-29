// Business case 042 (docs/business-cases/042-auto-insurance-claims-fraud.md): an auto
// insurance SIU analyst proves staged-accident, repeat-claimant-network and repair-cost-outlier
// fraud-pattern rules ahead of routing First Notice of Loss (FNOL) claims to SIU review --
// custom FNOL/repair-estimate scheme, three Rule Bench rules, a staged-loss + boundary +
// near-miss evasion case library, Test Suite run over the API Desk simulator, suite evidence
// pack.
//
// Scope, per the case's own "What Sand Bench does not do here", plus one gap this suite's own
// write-up confirmed live rather than assumed from the business case's wording:
//  - the API channel is the API Desk simulator, not the claims platform's live production rule
//    engine; every claim below is synthetic (no real claimant/witness/shop identities);
//  - the case's own workflow step 3 describes "a rule correlating claimant, witness and
//    body-shop identifiers across multiple claims within a lookback window" -- true cross-claim
//    correlation. Confirmed live and in source that this cannot be built or proven as described
//    today: GET /api/v1/rules/canvas/palette returns only
//    {"kinds":["amount_gte","country_in","field_equals"]} (apps/api/src/modules/ruleEngine/
//    kinds.ts CANVAS_LEAF_KINDS, line 33) -- no aggregate/velocity leaf is offered, so the
//    Rule Canvas cannot draw this rule at all. Even a hand-written Advanced-JSON `aggregate`
//    condition (groupBy + window, ruleEngine/conditions.ts lines 79-91) is never evaluated with
//    real cross-record state by either execution path a user can actually trigger: Rule Bench's
//    "Validate rules" (detectionRules.ts validateDetectionRuleAgainstData, line 560:
//    `messages.filter((message) => evaluateCondition(condition, message.payload, ...))`) and the
//    Test Suite assertion evaluator (assertionEvaluation.ts, line 183, the same per-message
//    `evaluateCondition` call) both judge one message at a time. The real sequence-aware
//    evaluator, `evaluateRuleOnSequence` (ruleEngine/engine.ts line 56, backed by sequence.ts's
//    groupBy bucketing), has no caller anywhere in apps/api/src outside its own module and one
//    comment -- confirmed by a repo-wide grep. So this suite proves the network-correlation rule
//    the same honest way sit/cases/103 (business case 004) already proves "repeat-claimant": a
//    single-field stand-in (ClaimantId equals a named ring member), not real cross-claim
//    velocity -- see docs/business-cases/042-auto-insurance-claims-fraud.md's corrected
//    capability row and IMP-BUC082 for the product-capability gap this stands in for.
import { after, test } from "node:test";
import { saveShot, sharedBrowser, uniqueName } from "../lib/selenium/flow.mjs";
import {
  attemptSuiteEvidencePack, authorCaseRule, composeCaseSuite, confirmAudit, confirmEvidencePackCapability,
  createCaseTestCase, importCaseScheme, publishCaseDataset, runCaseSuite, stageCaseRule,
} from "../lib/selenium/business-case-flow.mjs";
import { leaf } from "../lib/selenium/rule-wizard.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

async function journey(name: string, body: (step: <T>(label: string, fn: () => Promise<T>) => Promise<T>) => Promise<void>, t: { skip: (m?: string) => void }) {
  if (!(await browser.available(`buc42-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(sess, `buc42-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

test("BUC-42 auto insurance SIU claims fraud rules: scheme to evidence pack, with boundary and near-miss-evasion variations", async (t) => {
  await journey("siu", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitAuto");
    const suiteName = `SIU FNOL screening suite ${root}`;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "ClaimantId", type: "xs:string" },
        { name: "WitnessId", type: "xs:string" },
        { name: "BodyShopId", type: "xs:string" },
        { name: "PoliceReportFiled", type: "xs:string" },
        { name: "RepairCost", type: "xs:decimal" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 10 });

    // Real single-field threshold -- "repair-cost-outlier" is genuinely a single-record check,
    // no stand-in needed (same category as case 004's inflated-amount-flag).
    const outlierRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `repair-cost-outlier-flag ${root}`, category: "fraud", severity: "high",
      description: "Repair estimate at or above the SIU's outlier threshold for this loss type.",
      condition: leaf("/RepairCost", "number", "gte", 25000),
      expectCondition: { kind: "amount_gte", field: "RepairCost", value: 25000 },
    });
    await stageCaseRule(step, outlierRule);

    // Single-field stand-in for the "no police report filed" element of the staged-accident
    // composite (loss shortly after policy inception + single-vehicle low-speed collision +
    // no police report) -- the timing/collision-type legs are out of scope for a leaf rule,
    // same simplification case 004 already uses for its own composite patterns.
    const stagedRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `staged-accident-flag ${root}`, category: "fraud", severity: "high",
      description: "No police report on file for the loss -- one element of the staged-accident composite.",
      condition: leaf("/PoliceReportFiled", "string", "equals", "N"),
      expectCondition: { kind: "field_equals", field: "PoliceReportFiled", value: "N" },
    });
    await stageCaseRule(step, stagedRule);

    // Single-field stand-in for the repeat-claimant-network rule -- see the file header: true
    // cross-claim correlation (claimant/witness/shop identifiers across multiple claims) cannot
    // be authored on the Rule Canvas or proven with real cross-record semantics today.
    const networkRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `network-correlation-flag ${root}`, category: "fraud", severity: "medium",
      description: "Claimant id already identified as a member of a known fraud ring (stand-in for cross-claim network correlation -- see IMP-BUC082).",
      condition: leaf("/ClaimantId", "string", "equals", "RING-NODE-01"),
      expectCondition: { kind: "field_equals", field: "ClaimantId", value: "RING-NODE-01" },
    });
    await stageCaseRule(step, networkRule);

    // Happy path: a staged loss by a known ring member, high repair cost, no police report --
    // must trigger all three rules.
    const stagedCase = await createCaseTestCase(step, sess, browser, {
      name: `Staged loss, ring member ${root}`,
      testData: "ClaimantId RING-NODE-01, WitnessId WIT-RING-9, BodyShopId SHOP-RING-3, PoliceReportFiled N, RepairCost 32000 -- must trigger all three rules.",
      datasetId: dataset.id,
    });
    // Edge case: RepairCost exactly at the outlier threshold (gte is inclusive) on an otherwise
    // clean claim -- must trigger only the outlier rule, confirming the boundary itself matches.
    const boundaryCase = await createCaseTestCase(step, sess, browser, {
      name: `Repair cost exactly at threshold ${root}`,
      testData: "ClaimantId CLN-7001, WitnessId WIT-7001, BodyShopId SHOP-CLEAN-1, PoliceReportFiled Y, RepairCost 25000 -- the amount_gte boundary itself; only the outlier rule may fire.",
      datasetId: dataset.id,
    });
    // Adversarial/near-miss-evasion case: a clean claimant one cent under the outlier threshold,
    // report filed, not a ring member -- designed to look like it is testing the edge of fraud
    // but must trigger NONE of the rules.
    const evasionCase = await createCaseTestCase(step, sess, browser, {
      name: `Near-miss evasion attempt, clean claim ${root}`,
      testData: "ClaimantId CLN-7002, WitnessId WIT-7002, BodyShopId SHOP-CLEAN-2, PoliceReportFiled Y, RepairCost 24999.99 -- just under every threshold; must trigger no rule.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: suiteName, caseIds: [stagedCase.id, boundaryCase.id, evasionCase.id] });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy reporting hub", expectedCaseCount: 3 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    await confirmEvidencePackCapability(step, suite.id);

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });
  }, t);
});
