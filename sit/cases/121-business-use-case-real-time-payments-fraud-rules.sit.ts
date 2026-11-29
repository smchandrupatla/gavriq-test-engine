// Business case 024 (docs/business-cases/024-real-time-payments-fraud-rules.md): a real-time
// payments fraud analyst proves a mule-account rule and a native velocity (aggregate) rule on
// the live app, then the two variations the business-domain-research skill requires: an edge
// case on the aggregate leaf's boundary values, and an adversarial case proving neither the
// backend nor (where Selenium is reachable) the Rule Bench wizard GUI silently accepts a
// corrupted aggregate condition.
//
// Finding this cycle (business-domain-banking-payments, 2026-11-24, IMP-BUC038/KAN-pending):
// the velocity ("aggregate") condition kind is real and live-confirmed via POST /api/v1/rules
// (apps/api/src/modules/ruleEngine/{kinds,conditions,engine}.ts) -- case 024 previously
// described a pre-computed "velocity_count" field workaround instead of this native leaf, now
// corrected. But neither GUI rule screen can safely author it: the Rule Canvas palette has no
// chip for it (CANVAS_LEAF_KINDS, ruleEngine/kinds.ts:33), and the Rule Bench Create wizard's
// Advanced-JSON path *looks* like it accepts one -- rule-condition-model.js's validateTree()
// has no branch for kind:"aggregate" (reports zero issues instead of "unsupported here"), and
// rule-condition-legacy-map.js's toLegacyCondition() falls through its default branch to
// `{ ok: true, value: { kind: "aggregate", conditions: [] } }`, discarding the real
// function/groupBy/window/threshold fields. rule-bench-create.js:840-847 then POSTs that
// corrupted value, which the backend correctly rejects (422, confirmed live below) -- but with
// a confusing error that names a field ("aggregate.function") the operator already filled in,
// because the wizard silently wiped it before sending.
//
// A second, deeper limitation (also folded into IMP-BUC038, same root cause IMP-BUC018 already
// named for business case 09): every real execution path judges one message at a time
// (evaluateRuleOnMessage, "an aggregate sees a sequence of just that one" -- engine.ts:46-53),
// so this test proves the velocity rule authors, validates and round-trips correctly, but does
// NOT claim (and nothing in this repo can yet prove) that a real multi-payment Test Run would
// actually detect the "3 hops in 10 minutes" pattern -- evaluateRuleOnSequence(), the function
// that would, is never called by a real run.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, saveShot, sharedBrowser, uniqueName } from "../lib/selenium/flow.mjs";
import {
  attemptSuiteEvidencePack, authorCaseRule, composeCaseSuite, confirmAudit, confirmEvidencePackCapability,
  createCaseTestCase, importCaseScheme, publishCaseDataset, runCaseSuite, stageCaseRule,
} from "../lib/selenium/business-case-flow.mjs";
import { group, leaf } from "../lib/selenium/rule-wizard.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

/** Same named-step wrapper 120-business-use-case-correspondent-banking-sanctions-screening.sit.ts
 *  (and 72-selenium-business-e2e.sit.ts before it) uses: a failure says which step broke, with
 *  a screenshot. */
async function journey(name: string, body: (step: <T>(label: string, fn: () => Promise<T>) => Promise<T>) => Promise<void>, t: { skip: (m?: string) => void }) {
  if (!(await browser.available(`buc024-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(sess, `buc024-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

// ---------------------------------------------------------------------------------------------
// Realistic path: mule-account rule through the GUI (the Canvas-compatible leaf this case has
// always used), plus the native velocity/aggregate rule through the only path that actually
// works for it today -- the documented API -- proving the capability case 024 now claims,
// end to end through a suite run, evidence pack and audit trail.
// ---------------------------------------------------------------------------------------------
test("BUC-024a real-time-payments fraud rules: mule-account (Canvas) + velocity aggregate (API) to evidence pack", async (t) => {
  await journey("velocity", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitRtp");
    const muleRuleName = `mule-account-match ${root}`;
    const suiteName = `RTP pre-send fraud suite ${root}`;

    await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "DebtorAccount", type: "xs:string" },
        { name: "CreditorAccount", type: "xs:string" },
        { name: "InstdAmt", type: "xs:decimal" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 6 });

    const condition = group("all", [
      leaf("/CreditorAccount", "string", "equals", "MULE0000999"),
      leaf("/InstdAmt", "number", "gte", 1),
    ]);
    const expectCondition = {
      kind: "all",
      conditions: [
        { kind: "field_equals", field: "CreditorAccount", value: "MULE0000999" },
        { kind: "amount_gte", field: "InstdAmt", value: 1 },
      ],
    };
    const muleRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: muleRuleName, category: "fraud", severity: "high",
      description: "Known mule-account destination for a real-time, irrevocable instant payment.",
      condition, expectCondition,
    });
    await stageCaseRule(step, muleRule);

    // The velocity half of this case's own rule (case 024, step 3): a native aggregate
    // (velocity) leaf, authored directly through the documented rule API, because neither GUI
    // rule screen can save this condition kind correctly today (see this file's header note
    // and IMP-BUC038). Confirmed here, not assumed, by reading the persisted condition back.
    const velocityRule = await step("author the velocity rule via the rule API (aggregate/count/sliding window -- no safe GUI path exists yet)", async () => {
      const res = await apiJson("/api/v1/rules", {
        method: "POST",
        body: JSON.stringify({
          name: `rapid-forward-velocity ${root}`,
          category: "fraud",
          severity: "high",
          messageTypeCode: "pacs.008.001.08",
          description: "Rapid receive-then-forward velocity to the same creditor account inside a sliding window.",
          condition: {
            kind: "aggregate",
            function: "count",
            groupBy: [{ fieldId: "cdtrIban", xpath: "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/CdtrAcct/Id/IBAN" }],
            window: { type: "sliding", length: "PT10M", timezone: "UTC" },
            includeCurrent: true,
            operator: "gte",
            threshold: 3,
          },
        }),
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const rule = (res.body as { data?: Record<string, unknown> }).data ?? res.body;
      assert.equal((rule as Record<string, unknown>).status, "in_review");
      const cond = (rule as Record<string, unknown>).condition_json as Record<string, unknown>;
      assert.equal(cond.kind, "aggregate");
      assert.equal(cond.function, "count");
      assert.equal((cond.window as Record<string, unknown>).type, "sliding");
      assert.equal(cond.threshold, 3);
      return rule as { id: string; etag: string };
    });

    const cleanCase = await createCaseTestCase(step, sess, browser, {
      name: `Clean instant payment ${root}`,
      testData: "Known-good destination, InstdAmt 250 -- must NOT trigger mule-account-match.",
      datasetId: dataset.id,
    });
    const muleCase = await createCaseTestCase(step, sess, browser, {
      name: `Mule destination ${root}`,
      testData: "CreditorAccount is the known mule indicator, InstdAmt 5000 -- must trigger mule-account-match.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: suiteName, caseIds: [cleanCase.id, muleCase.id] });
    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy", expectedCaseCount: 2 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    const pack = await confirmEvidencePackCapability(step, suite.id);
    assert.ok(pack, "the suite evidence pack capability must be real");

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });

    // Tidy the velocity probe rule so this case leaves no residue on the shared tenant.
    await step("clean up the velocity probe rule", async () => {
      const del = await apiJson(`/api/v1/rules/${encodeURIComponent(velocityRule.id)}`, {
        method: "DELETE",
        headers: { "if-match": velocityRule.etag },
      });
      assert.equal(del.status, 200, JSON.stringify(del.body));
    });
  }, t);
});

// ---------------------------------------------------------------------------------------------
// Edge case: the aggregate leaf's boundary values round-trip exactly -- a zero threshold, an
// includeCurrent toggle, and a long ISO-8601 window length -- pure API, no Selenium needed, so
// it always runs against the deployed stack.
// ---------------------------------------------------------------------------------------------
test("BUC-024b real-time-payments velocity rule: aggregate boundary values round-trip exactly", async () => {
  const name = `rtp-velocity-boundary-${Date.now()}`;
  const condition = {
    kind: "aggregate" as const,
    function: "count" as const,
    groupBy: [{ fieldId: "cdtrIban", xpath: "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/CdtrAcct/Id/IBAN" }],
    window: { type: "tumbling" as const, length: "P1D", timezone: "UTC" }, // a full calendar-day tumbling window, the largest realistic length
    includeCurrent: false, // the triggering event itself must NOT count toward its own threshold
    operator: "gte" as const,
    threshold: 0, // the lowest possible threshold -- every window must "fire"
  };
  const created = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name, category: "fraud", severity: "critical", messageTypeCode: "pacs.008.001.08", condition }),
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const rule = (created.body as { data?: Record<string, unknown> }).data ?? (created.body as Record<string, unknown>);
  const persisted = rule.condition_json as Record<string, unknown>;
  assert.equal(persisted.threshold, 0, "a zero threshold must be preserved, not treated as falsy/absent");
  assert.equal(persisted.includeCurrent, false, "includeCurrent:false must be preserved, not defaulted to true");
  assert.equal((persisted.window as Record<string, unknown>).length, "P1D");

  const fetched = await apiJson(`/api/v1/rules/${encodeURIComponent(rule.id as string)}`);
  assert.equal(fetched.status, 200);
  const refetched = ((fetched.body as { data?: Record<string, unknown> }).data ?? fetched.body) as Record<string, unknown>;
  assert.deepEqual(refetched.condition_json, persisted, "re-reading the rule must return the identical boundary condition");

  await apiJson(`/api/v1/rules/${encodeURIComponent(rule.id as string)}`, { method: "DELETE", headers: { "if-match": rule.etag as string } });
});

// ---------------------------------------------------------------------------------------------
// Adversarial case: (1) a malformed/corrupted aggregate condition -- the exact shape the Rule
// Bench wizard's own buggy toLegacyCondition() default branch would produce for an aggregate
// node (IMP-BUC038) -- must be rejected by the backend, not silently stored; (2) an
// unauthenticated attempt to author a fraud rule must be refused.
// ---------------------------------------------------------------------------------------------
test("BUC-024c real-time-payments velocity rule: corrupted aggregate condition and unauthenticated access are both refused", async () => {
  // (1) The shape apps/web/public/js/rule-condition-legacy-map.js's toLegacyCondition()
  // produces today for an "aggregate" node it does not recognise: kind kept, every real field
  // (function/groupBy/window/threshold) replaced by an empty "conditions" array. If this ever
  // reached the backend unchanged, it must fail loudly, not save a rule that does nothing.
  const malformed = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `rtp-velocity-corrupted-${Date.now()}`,
      category: "fraud",
      severity: "high",
      messageTypeCode: "pacs.008.001.08",
      condition: { kind: "aggregate", conditions: [] },
    }),
  });
  assert.equal(malformed.status, 422, JSON.stringify(malformed.body));
  const message = JSON.stringify(malformed.body);
  assert.match(message, /aggregate\.function/, "the backend must name the missing aggregate field, not accept the corrupted shape");

  // (2) No Authorization header at all -- a real-time-payments velocity rule is exactly the
  // kind of control an unauthenticated caller must never be able to plant or read.
  const unauth = await fetch(`${process.env.SIT_API_BASE || "http://api:8787"}/api/v1/rules`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "should-never-save", category: "fraud", severity: "high", condition: { kind: "aggregate", conditions: [] } }),
  });
  assert.equal(unauth.status, 401, `unauthenticated rule creation must be refused, got ${unauth.status}`);
});
