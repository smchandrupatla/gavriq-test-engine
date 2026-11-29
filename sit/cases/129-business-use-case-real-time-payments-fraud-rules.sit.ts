// Business case 024 (docs/business-cases/024-real-time-payments-fraud-rules.md): a real-time
// payments pre-send fraud analyst proves a mule-account + velocity pre-send rule end to end on
// the live app -- import the instant-payment scheme, author the rule in Rule Bench, build a
// synthetic dataset spanning a clean payment, a boundary-amount edge case and an
// adversarial/malformed velocity-spike case, compose and run a Test Suite over the API Desk
// simulator, and confirm the suite evidence pack capability and the audit trail.
//
// Scope, per the case's own corrected "What Sand Bench does not do here" (business-domain-agent
// banking-payments, 2026-11-24, IMP-BUC080): the rule built here is the mule-account
// field_equals leaf plus the velocity amount_gte leaf -- both real and shipped. The case's
// originally-described "rapid receive-then-forward" cross-event sequence check is NOT built as
// a condition here, because Rule Bench has no cross-event, time-ordered sequence leaf today
// (apps/api/src/modules/ruleEngine/kinds.ts:16-17, "Wave 2 kinds ... sequences ... are
// deliberately absent") -- the same root cause IMP-BUC029 already found for business case 20.
// The suite evidence pack's capability is confirmed real but its per-case results and
// scheme/hash are fabricated placeholders (IMP-CR198), same pattern as sit/cases/120's own note.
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
 *  the same helper 120's own journey() uses. */
async function journey(name: string, body: (step: <T>(label: string, fn: () => Promise<T>) => Promise<T>) => Promise<void>, t: { skip: (m?: string) => void }) {
  if (!(await browser.available(`buc24-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(sess, `buc24-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

test("BUC-24 real-time payments pre-send fraud rules: scheme to evidence pack, with edge and adversarial cases", async (t) => {
  await journey("rtp-fraud", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitRtp");
    const ruleName = `rtp-mule-velocity-v1 ${root}`;
    const suiteName = `Pre-send fraud attestation ${root}`;
    const MULE_ACCOUNT = "MULE-ACCT-00913";
    const VELOCITY_THRESHOLD = 5000;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "debtor_account", type: "xs:string" },
        { name: "creditor_account", type: "xs:string" },
        { name: "amount", type: "xs:decimal" },
        { name: "velocity_count", type: "xs:decimal" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 6 });

    // The composite rule is mule-account match OR velocity-count over the threshold -- both
    // real leaves (field_equals, amount_gte). The "rapid receive-then-forward" sequence this
    // case's own prose originally described is deliberately NOT modelled here; see IMP-BUC080.
    const condition = group("any", [
      leaf("/creditor_account", "string", "equals", MULE_ACCOUNT),
      leaf("/velocity_count", "number", "gte", VELOCITY_THRESHOLD),
    ]);
    const expectCondition = {
      kind: "any",
      conditions: [
        { kind: "field_equals", field: "creditor_account", value: MULE_ACCOUNT },
        { kind: "amount_gte", field: "velocity_count", value: VELOCITY_THRESHOLD },
      ],
    };
    const rule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: ruleName, category: "fraud", severity: "high",
      description: "Pre-send instant-payment rule: known mule-account destination OR velocity_count at/over the pre-send threshold.",
      condition, expectCondition,
    });
    await stageCaseRule(step, rule);

    // Happy path -- a clean payment, well under threshold, to a non-mule account.
    const cleanCase = await createCaseTestCase(step, sess, browser, {
      name: `Clean instant payment ${root}`,
      testData: "creditor_account is not on the mule list, velocity_count 1, amount 250 -- must NOT trigger rtp-mule-velocity-v1.",
      datasetId: dataset.id,
    });

    // Edge case -- velocity_count sitting exactly on the gte boundary. amount_gte's own
    // documented boundary rule (kinds.ts COMPARE_OPERATOR_HELP.gte) says the threshold value
    // itself must match, so this is the sharpest edge a tester can pick for this leaf.
    const boundaryCase = await createCaseTestCase(step, sess, browser, {
      name: `Velocity boundary edge case ${root}`,
      testData: `creditor_account is not on the mule list, velocity_count exactly ${VELOCITY_THRESHOLD} (the gte boundary value itself) -- MUST trigger rtp-mule-velocity-v1, since gte matches its own boundary.`,
      datasetId: dataset.id,
    });

    // Adversarial / negative case -- a malformed, extreme velocity_count (far beyond any
    // plausible real-time-payments window count) combined with the known mule account, so a
    // sloppy implementation that silently clamps or drops an out-of-range numeric field would
    // under-report instead of firing on both independent legs of the OR.
    const adversarialCase = await createCaseTestCase(step, sess, browser, {
      name: `Adversarial mule+overflow velocity case ${root}`,
      testData: `creditor_account IS the known mule account ${MULE_ACCOUNT} AND velocity_count is an implausible, out-of-range 999999999 -- MUST trigger rtp-mule-velocity-v1 on both independent legs, not be silently dropped by numeric-range handling.`,
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, {
      name: suiteName,
      caseIds: [cleanCase.id, boundaryCase.id, adversarialCase.id],
    });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy", expectedCaseCount: 3 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    const pack = await confirmEvidencePackCapability(step, suite.id);
    assert.ok(pack, "the suite evidence pack capability must be real even though its dedicated screen's button is dead");
    // IMP-CR198 / IMP-BUC080: confirm the known fabrication is still present rather than
    // silently assuming it, so this case starts failing the moment it is fixed and someone
    // notices the claim needs upgrading back to Available.
    assert.equal(pack.scheme, "sben.001.001.01", "evidence pack scheme is still the fabricated placeholder (IMP-CR198) -- update this assertion and business case 024's text together once that spec lands");
    for (const c of pack.cases) assert.equal(c.result, "stored", `case ${c.id} result is still the fabricated "stored" placeholder (IMP-CR198)`);

    await scheduleCaseSuite(step, sess, browser, { name: `Weekly pre-send fraud re-proof ${root}`, suiteId: suite.id, connectionFragment: "Dummy" });

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });
  }, t);
});
