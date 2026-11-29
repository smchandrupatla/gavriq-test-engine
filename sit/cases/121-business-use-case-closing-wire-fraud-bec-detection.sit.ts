// Business case 101 (docs/business-cases/drafts/101-closing-wire-fraud-bec-detection.md), drafted by
// the business-domain-real-estate agent, 2026-11-24 cycle: an escrow wire-transfer risk officer
// authors and proves a lookalike-domain + late-instruction-change rule end to end -- custom
// wire-instruction scheme, Rule Bench, a BEC + legitimate-callback + boundary-threshold case
// library, Test Suite run over the file channel, suite evidence pack, and the maker-checker
// enforcement the case's own capability table claims ("Rule Canvas with maker-checker --
// Partially available"), proven as a genuine negative/adversarial case rather than asserted
// from reading the source.
//
// Scope, per the case's own "What Sand Bench does not do here": the file/API channel is
// simulated in this deployment (GET /ready lists both as "unconfigured" -> simulated), not a
// live wire-transfer system; no real buyer/seller/lender bank data anywhere (every value below
// is synthetic); maker-checker review has no dedicated Rule Canvas approval screen yet, so
// staging and the self-publish rejection below both use the documented transitions API, exactly
// as sit/lib/selenium/business-case-flow.mjs's existing comment already states for every other
// business-case journey in this suite.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { saveShot, sharedBrowser, uniqueName } from "../lib/selenium/flow.mjs";
import { apiJson } from "../lib/selenium/flow.mjs";
import {
  attemptSuiteEvidencePack, authorCaseRule, composeCaseSuite, confirmAudit, confirmEvidencePackCapability,
  createCaseTestCase, importCaseScheme, publishCaseDataset, runCaseSuite, scheduleCaseSuite, stageCaseRule,
} from "../lib/selenium/business-case-flow.mjs";
import { group, leaf } from "../lib/selenium/rule-wizard.mjs";
import { apiRule } from "../lib/selenium/work-items.mjs";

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

// Maker-checker's "author cannot publish their own rule" is confirmed live rather than read
// from the source (apps/api/src/modules/ruleLifecycle.ts:48). This is this case's adversarial
// case per the business-domain-research skill step 5: a request the rule-lifecycle layer must
// reject, not malformed input the schema layer rejects -- the maker-checker claim is precisely
// about who may publish a rule, not about input validation.
async function attemptSelfPublishRule(step: <T>(label: string, fn: () => Promise<T>) => Promise<T>, rule: { id: string }) {
  return step("adversarial: the rule's own author attempts to publish their staged rule (maker-checker must reject)", async () => {
    const now = await apiRule(rule.id);
    assert.ok(now, "the staged rule must still exist via the API");
    const res = await apiJson(`/api/v1/rules/${rule.id}/transitions`, {
      method: "POST",
      headers: { "if-match": now!.etag },
      body: JSON.stringify({ transition: "activate", reason: "promoting the lookalike-domain rule to production", environment: "lab" }),
    });
    assert.notEqual(res.status, 200, `expected the self-publish attempt to be rejected, got ${res.status} ${JSON.stringify(res.body)}`);
    const message = JSON.stringify(res.body);
    assert.match(message, /author cannot publish their own rule|maker-checker/i, `expected a maker-checker rejection message, got: ${message}`);
    return res;
  });
}

test("BUC-101 real-estate closing wire fraud / BEC detection: custom scheme to evidence pack, plus a boundary case and the maker-checker self-publish rejection", async (t) => {
  await journey("wire-fraud", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitWire");
    const ruleName = `lookalike-domain-instruction-change-v1 ${root}`;
    const suiteName = `BEC and legitimate-callback regression R1 ${root}`;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "SenderDomainStatus", type: "xs:string" },
        { name: "InstructionChangedFlag", type: "xs:string" },
        { name: "HoursBeforeDisbursement", type: "xs:decimal" },
        { name: "DisbursementAmount", type: "xs:decimal" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 8 });

    // Only equals / gte / in_list translate into the legacy persisted condition shape this
    // business case's own words name (field_equals / amount_gte) -- sit/lib/selenium/
    // rule-wizard.mjs's own header comment. The $10,000 threshold models a materiality floor
    // below which a wire-instruction change is not worth an automatic hold.
    const condition = group("all", [
      leaf("/SenderDomainStatus", "string", "equals", "lookalike"),
      leaf("/InstructionChangedFlag", "string", "equals", "yes"),
      leaf("/DisbursementAmount", "number", "gte", 10000),
    ]);
    const expectCondition = {
      kind: "all",
      conditions: [
        { kind: "field_equals", field: "SenderDomainStatus", value: "lookalike" },
        { kind: "field_equals", field: "InstructionChangedFlag", value: "yes" },
        { kind: "amount_gte", field: "DisbursementAmount", value: 10000 },
      ],
    };
    const rule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: ruleName, category: "fraud", severity: "high",
      description: "Lookalike sender domain combined with a changed wire instruction on a disbursement above the materiality floor.",
      condition, expectCondition,
    });
    await stageCaseRule(step, rule);

    // Adversarial case (skill step 5): the maker-checker claim this case's own capability
    // table makes ("Rule Canvas with maker-checker -- Partially available") is proven by trying
    // to break it, not by reading ruleLifecycle.ts and trusting the comment.
    await attemptSelfPublishRule(step, rule);

    const becCase = await createCaseTestCase(step, sess, browser, {
      name: `BEC lookalike-domain wire redirect ${root}`,
      testData: "SenderDomainStatus lookalike, InstructionChangedFlag yes, DisbursementAmount 250000 -- payoff wire instructions changed two hours before disbursement from a typo-squatted domain; must trigger lookalike-domain-instruction-change-v1.",
      datasetId: dataset.id,
    });
    const legitimateCallbackCase = await createCaseTestCase(step, sess, browser, {
      name: `Legitimate verified-callback payoff change ${root}`,
      testData: "SenderDomainStatus trusted, InstructionChangedFlag yes, DisbursementAmount 250000 -- the real lender changed its payoff bank after a merger, confirmed by an outbound callback to the number on file; must NOT trigger lookalike-domain-instruction-change-v1.",
      datasetId: dataset.id,
    });
    // Edge/boundary case: the disbursement amount sits exactly on the amount_gte threshold
    // (10000), with every other condition also true -- gte is inclusive, so this must still
    // fire. A rule that silently used a strict "gt" here would pass the two cases above and
    // only be caught by this boundary value.
    const boundaryCase = await createCaseTestCase(step, sess, browser, {
      name: `Boundary-threshold BEC case ${root}`,
      testData: "SenderDomainStatus lookalike, InstructionChangedFlag yes, DisbursementAmount 10000 -- exactly the materiality floor; must still trigger lookalike-domain-instruction-change-v1 because amount_gte is inclusive.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: suiteName, caseIds: [becCase.id, legitimateCallbackCase.id, boundaryCase.id] });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy reporting hub", expectedCaseCount: 3 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    await confirmEvidencePackCapability(step, suite.id);

    await scheduleCaseSuite(step, sess, browser, { name: `Release regression schedule ${root}`, suiteId: suite.id, connectionFragment: "Dummy reporting hub" });

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });
  }, t);
});
