// Business case 084 (docs/business-cases/084-beneficial-ownership-aml.md): a title/escrow
// compliance officer proves an all-cash-purchase-by-entity rule and a known-UBO match rule
// against synthetic closing transactions -- custom entity/closing scheme, two legacy-leaf
// Rule Bench rules, an ordinary-vs-flagged case library, Test Suite run over the file channel,
// suite evidence pack, and (adversarial) a confirmation that the case's own originally-described
// composite "ownership-chain depth" correlation rule cannot be saved as a production rule today
// (business-domain-real-estate agent capability-gap finding, 2026-11-25; filed as IMP-BUC106).
//
// Scope, per the case's own "What Sand Bench does not do here": the API channel is the API Desk
// simulator, not a live title-production system; every transaction below is synthetic (no real
// buyer/owner/property data); the compliance officer, not Sand Bench, resolves the real
// ownership-chain data and the ultimate beneficial owner before it reaches this scheme.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { saveShot, sharedBrowser, uniqueName } from "../lib/selenium/flow.mjs";
import {
  attemptSuiteEvidencePack, authorCaseRule, composeCaseSuite, confirmAudit, confirmEvidencePackCapability,
  createCaseTestCase, importCaseScheme, publishCaseDataset, runCaseSuite, stageCaseRule,
} from "../lib/selenium/business-case-flow.mjs";
import { applyConditionJson, fillRuleDetails, leaf, openRuleWizard, selectExistingSchema } from "../lib/selenium/rule-wizard.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

async function journey(name: string, body: (step: <T>(label: string, fn: () => Promise<T>) => Promise<T>) => Promise<void>, t: { skip: (m?: string) => void }) {
  if (!(await browser.available(`buc84-${name}`))) { t.skip(browser.reason); return; }
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(await browser.signedIn(), `buc84-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

test("BUC-084 real-estate beneficial-ownership AML: happy path, boundary and adversarial variations", async (t) => {
  await journey("ubo-aml", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitUBO");
    const suiteName = `Closing AML suite ${root}`;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "EntityId", type: "xs:string" },
        { name: "EntityType", type: "xs:string" },
        { name: "UltimateBeneficialOwner", type: "xs:string" },
        { name: "ConsiderationAmount", type: "xs:decimal" },
        { name: "FundingSource", type: "xs:string" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 10 });

    // Rule 1 (happy path, legacy leaves, Canvas-buildable): all-cash purchase by a legal
    // entity/trust -- the Residential Real Estate Rule's real, no-dollar-floor trigger.
    const allCashRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `all-cash-to-entity-flag ${root}`, category: "aml", severity: "high",
      description: "A non-financed (cash) purchase by a legal entity or trust -- the FinCEN Residential Real Estate Rule's nationwide trigger.",
      condition: leaf("/FundingSource", "string", "equals", "cash"),
      expectCondition: { kind: "field_equals", field: "FundingSource", value: "cash" },
    });
    await stageCaseRule(step, allCashRule);

    // Rule 2 (happy path, legacy leaf): a known, already-flagged UBO recurring -- the
    // buildable fallback for "shell-entity layering" once the UBO is resolved upstream.
    const knownUboRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `known-ubo-flag ${root}`, category: "aml", severity: "high",
      description: "A purchasing entity whose resolved ultimate beneficial owner already appears on a prior flagged transaction.",
      condition: leaf("/UltimateBeneficialOwner", "string", "equals", "UBO-REPEAT-001"),
      expectCondition: { kind: "field_equals", field: "UltimateBeneficialOwner", value: "UBO-REPEAT-001" },
    });
    await stageCaseRule(step, knownUboRule);

    const flaggedCase = await createCaseTestCase(step, sess, browser, {
      name: `All-cash entity purchase, known UBO ${root}`,
      testData: "EntityType LLC, FundingSource cash, UltimateBeneficialOwner UBO-REPEAT-001, ConsiderationAmount 410000 -- must trigger both rules; no GTO dollar floor applies under the Residential Real Estate Rule.",
      datasetId: dataset.id,
    });
    // Boundary/edge case: an all-cash entity purchase at a very low consideration amount --
    // the Residential Real Estate Rule has no dollar floor, so this must still fire on the
    // all-cash rule even though it would have been *under* a GTO's old dollar threshold.
    const lowValueCashCase = await createCaseTestCase(step, sess, browser, {
      name: `All-cash entity purchase, low value, clean UBO ${root}`,
      testData: "EntityType trust, FundingSource cash, UltimateBeneficialOwner UBO-CLEAN-9001, ConsiderationAmount 1500 -- must trigger the all-cash rule (no dollar floor) but NOT the known-UBO rule.",
      datasetId: dataset.id,
    });
    const cleanFinancedCase = await createCaseTestCase(step, sess, browser, {
      name: `Ordinary financed purchase ${root}`,
      testData: "EntityType individual, FundingSource mortgage, UltimateBeneficialOwner UBO-CLEAN-0042, ConsiderationAmount 620000 -- an entirely clean, financed purchase that must NOT trigger either rule.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: suiteName, caseIds: [flaggedCase.id, lowValueCashCase.id, cleanFinancedCase.id] });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy reporting hub", expectedCaseCount: 3 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    await confirmEvidencePackCapability(step, suite.id);

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });

    // Adversarial variation: attempt to author the case's *originally worded* shell-entity
    // layering rule -- a cross-entity UBO-recurrence correlation (Wave 1 `aggregate`), which
    // the case text claimed was buildable "on the Rule Canvas." Confirms the capability gap
    // (IMP-BUC106): the condition can be entered and validated as well-formed JSON, but the
    // wizard's Save button never enables for it, because POST /api/v1/rules accepts only the
    // four legacy leaves (conditionTree.ts -> ruleEngine/kinds.ts LEGACY_LEAF_KINDS).
    await step("adversarial: the Wave 1 aggregate correlation condition cannot be saved as a rule", async () => {
      const wizSess = await openRuleWizard(browser);
      await fillRuleDetails(wizSess, {
        name: `shell-layering-correlation-attempt ${root}`, category: "aml", severity: "high",
        description: "Attempt to build the case's originally-described cross-entity UBO-recurrence correlation.",
      });
      await selectExistingSchema(wizSess, root);
      const aggregateAttempt = {
        kind: "aggregate",
        function: "distinctCount",
        groupBy: "/UltimateBeneficialOwner",
        window: { type: "sliding", length: "P30D" },
        operator: "gte",
        threshold: 2,
      };
      // applyConditionJson() itself asserts the JSON validates as well-formed and advances
      // past the Test-rule step -- that much of the wizard is reachable. What must NOT happen
      // is the Save button ever enabling for this condition shape.
      await applyConditionJson(wizSess, aggregateAttempt as unknown as Parameters<typeof applyConditionJson>[1]);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const disabled = await wizSess.exec("return document.getElementById('rw-save-rule').disabled;");
      assert.equal(disabled, true, "Save rule must stay disabled for a Wave 1 aggregate condition -- POST /api/v1/rules has no save path for this shape (code-verified: conditionTree.ts, ruleBench/registerRuleBench.ts). If this now passes as enabled, the capability gap IMP-BUC106 names has been closed -- update docs/business-cases/084-beneficial-ownership-aml.md before loosening this assertion.");
    });
  }, t);
});
