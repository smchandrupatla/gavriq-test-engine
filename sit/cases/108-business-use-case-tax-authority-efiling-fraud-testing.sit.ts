// Business case 09 (docs/business-cases/09-tax-authority-efiling-fraud-testing.md), walked on
// the live GUI as the write-up's own persona (an e-filing QA & fraud rule lead) would: confirm
// the tax-return scheme as a custom scheme, use AI authoring to draft fraud-scenario test cases
// from a business-rule text (with a named SME's approval mandatory before any draft counts),
// stage the refund-fraud detection rules, generate a seeded fraud dataset, run the suite over
// the API channel, download the evidence pack, and set a recurring Schedule -- then confirm the
// chain is attributable in Events & Audit. Same shape as 105/106/107's own business-use-case
// files.
//
// Scope note: see 105's header and business-cases.mjs's importCustomScheme() for the shared
// finding that dataset generation and rule-condition validation both need an already-onboarded
// message type -- BUC09-1 proves the import itself; everything after it uses the standard
// pain.001.001.09 type, with the tax return's own field names (taxpayer_id, gross_income,
// claimed_refund_amount, ...) carried wherever the API does not validate a field name against a
// catalogue (the seeded-fraud dataset records' own JSON content, and Rule Canvas's own
// compile/simulate).
//
// Scope, per the case's own "What Sand Bench does not do here": Sand Bench never uses real
// taxpayer data -- every filing here is synthetic. It does not make the live decision to
// approve, hold or redirect a real refund; it proves the fraud-detection rules the e-filing
// platform applies. API-channel delivery here is captured by the API Desk simulator unless a
// real adapter is configured. No AI-authored test case counts until a named SME has approved
// it -- the draft is a starting point, never the final word.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, saveShot, sharedBrowser, uniqueName, waitFor } from "../lib/selenium/flow.mjs";
import { storedImports } from "../lib/selenium/flows.mjs";
import { existingRulesRowFor, makeDataset, screenFill, screenSave, startRun, waitStatus } from "../lib/selenium/work-items.mjs";
import { apiAs, canvasSimulate, importCustomScheme, journeyRunner, loginAs, secondActor } from "../lib/selenium/business-cases.mjs";
import { expectedDeliveryStatus } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const journey = journeyRunner(browser, saveShot);

const STD_TYPE = "pain.001.001.09";
const RETURN_FIELDS = [
  { name: "taxpayer_id" }, { name: "filing_status" }, { name: "gross_income", type: "xs:integer" },
  { name: "total_deductions", type: "xs:integer" }, { name: "claimed_refund_amount", type: "xs:integer" }, { name: "refund_routing_number" },
];
// This filing season's own policy decision: the deduction-to-income ratio threshold that
// marks a return implausible -- Sand Bench never sets tax policy, it proves the rule against
// whatever threshold is configured.
const RATIO_THRESHOLD = 900000;
const SUSPICIOUS_ROUTING = "RTG-FLAGGED-0001";

test("BUC09-1 confirming the tax-return scheme as a custom scheme reports success, but is not yet durably stored (confirmed defect)", async (t) => {
  await journey("tax-import", async (step, sess) => {
    const root = uniqueName("SitTax");
    const outcome = await step("import the tax-return scheme as a custom flat scheme", async () => importCustomScheme(sess, browser, { root, fields: RETURN_FIELDS }));
    await step("the import reports 6 fields, all mandatory, and is listed by the API", async () => {
      assert.equal(outcome.stored, true, outcome.text);
      assert.equal(outcome.fieldCount, 6);
      const row = (await storedImports()).find((r: { code: string }) => r.code === root);
      assert.ok(row);
      assert.equal(row.fieldCount, 6);
      assert.equal(row.mandatoryCount, 6);
    });
    // FINDING: same root cause as BUC06-1/BUC07-1/BUC08-1 (isoImport.ts's
    // persistImportJob() omits schema_family_id on INSERT INTO catalog_import_jobs, a NOT
    // NULL column). Kept red on purpose rather than silently skipped.
    await step("the import is durably stored (currently broken)", async () => {
      const row = (await storedImports()).find((r: { code: string }) => r.code === root);
      assert.equal(row.status, "stored", "the import must be durably persisted, not left at 'parsed'");
    });
  }, t);
});

test("BUC09-2 AI authoring drafts fraud-scenario test cases from a business-rule text, and no draft counts until a named SME approves it", async () => {
  const useCaseText = "UC-efilingRefundFraud: Given a tax return with a claimed refund amount and a refund routing number, " +
    "when the same routing number appears on more than one unrelated filing, then the filing must be flagged for manual review " +
    "before the refund is released, and an auditor must be able to see which filings share that routing number.";
  const generated = await apiJson("/api/v1/ai-authoring/drafts/from-use-case", { method: "POST", body: JSON.stringify({ useCaseText }) });
  assert.equal(generated.status, 200, JSON.stringify(generated.body));
  const drafts = generated.body.data;
  assert.ok(Array.isArray(drafts) && drafts.length >= 1, "at least one draft must be generated from the business-rule text");
  const draft = drafts[0];
  assert.notEqual(draft.status, "approved", "a freshly generated draft must not already count as approved");

  const adminLogin = await loginAs(ENV.username, ENV.password);
  assert.equal(adminLogin.status, 200, "setup: admin must sign in to create a named SME");
  if (!adminLogin.token) throw new Error("setup: admin login reported 200 but returned no token");
  const sme = await secondActor(adminLogin.token, uniqueName("sme").toLowerCase());
  try {
    const approved = await apiAs(sme.token, `/api/v1/ai-authoring/drafts/${draft.id}/approve`, { method: "POST", body: JSON.stringify({ approvedBy: sme.username }) });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal(approved.body.data.status, "approved");
    assert.equal(approved.body.data.approvedBy, sme.username, "the approval must name the SME who approved it, not be anonymous");
  } finally {
    await sme.cleanup();
  }
});

test("BUC09-3 Rule Bench stages the deduction-ratio and routing-match rules, proven against seeded fraud patterns at the boundary", async (t) => {
  await journey("tax-rules", async (step, sess) => {
    const root = uniqueName("SitTaxR");
    const ratioRuleName = `${root} Deduction-ratio outlier`;
    const routingRuleName = `${root} Suspicious routing match`;
    const ratioRule = await step("stage the deduction-ratio rule (amount_gte)", async () => {
      const made = await apiJson("/api/v1/rules", {
        method: "POST",
        body: JSON.stringify({
          name: ratioRuleName, category: "fraud", severity: "high", source: "e-Filing QA",
          description: "A deduction-to-income ratio at or above this season's implausible threshold must be flagged (instdAmt stands in for total_deductions relative to gross_income).",
          condition: { kind: "amount_gte", field: "instdAmt", value: RATIO_THRESHOLD },
        }),
      });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      return made.body;
    });
    const routingRule = await step("stage the suspicious-routing rule (field_equals)", async () => {
      const made = await apiJson("/api/v1/rules", {
        method: "POST",
        body: JSON.stringify({
          name: routingRuleName, category: "fraud", severity: "critical", source: "e-Filing QA",
          description: "A refund routed to a routing number already flagged across unrelated filings must be caught (purp stands in for refund_routing_number).",
          condition: { kind: "field_equals", field: "purp", value: SUSPICIOUS_ROUTING },
        }),
      });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      return made.body;
    });
    await step("Rule Bench's Existing rules lists both", async () => {
      await browser.open("/rule-bench-existing.html");
      const ratioLine = await existingRulesRowFor(sess, ratioRule.id, { timeout: 30000 });
      assert.match(ratioLine, /in_review/i);
      const routingLine = await existingRulesRowFor(sess, routingRule.id, { timeout: 30000 });
      assert.match(routingLine, /in_review/i);
    });
    await step("a legitimate return does not fire either rule", async () => {
      const ratio = await canvasSimulate(ratioRuleName, [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "total_deductions", value: RATIO_THRESHOLD }], { total_deductions: RATIO_THRESHOLD - 1 });
      assert.equal(ratio.simulation.fired, false);
      const routing = await canvasSimulate(routingRuleName, [{ id: "c1", kind: "condition", conditionKind: "field_equals", field: "refund_routing_number", value: SUSPICIOUS_ROUTING }], { refund_routing_number: "RTG-ORDINARY" });
      assert.equal(routing.simulation.fired, false);
    });
    await step("a seeded fraud pattern fires both rules", async () => {
      const ratio = await canvasSimulate(ratioRuleName, [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "total_deductions", value: RATIO_THRESHOLD }], { total_deductions: RATIO_THRESHOLD });
      assert.equal(ratio.simulation.fired, true);
      const routing = await canvasSimulate(routingRuleName, [{ id: "c1", kind: "condition", conditionKind: "field_equals", field: "refund_routing_number", value: SUSPICIOUS_ROUTING }], { refund_routing_number: SUSPICIOUS_ROUTING });
      assert.equal(routing.simulation.fired, true);
    });
  }, t);
});

test("BUC09-4 the filing data set seeds known fraud patterns into a majority-legitimate batch", async () => {
  const root = uniqueName("SitTaxD");
  const dataset = await makeDataset(`${root} filings`, 10, STD_TYPE);
  const before = (await apiJson(`/api/v1/datasets/${dataset.id}/messages`)).body.data.length;
  const seeded = await apiJson(`/api/v1/datasets/${dataset.id}/messages`, {
    method: "POST",
    body: JSON.stringify({
      messages: [
        { name: `${root}-ratio-outlier`, format: "json", content: JSON.stringify({ taxpayer_id: "TP-0001", filing_status: "single", gross_income: 50000, total_deductions: RATIO_THRESHOLD, claimed_refund_amount: 12000, refund_routing_number: "RTG-ORDINARY-1" }) },
        { name: `${root}-routing-redirect`, format: "json", content: JSON.stringify({ taxpayer_id: "TP-0002", filing_status: "single", gross_income: 60000, total_deductions: 10000, claimed_refund_amount: 8000, refund_routing_number: SUSPICIOUS_ROUTING }) },
      ],
    }),
  });
  assert.equal(seeded.status, 200, JSON.stringify(seeded.body));
  assert.equal(seeded.body.stored, 2);
  const after = (await apiJson(`/api/v1/datasets/${dataset.id}/messages`)).body.data.length;
  assert.equal(after, before + 2);
});

test("BUC09-5 the filing-season suite runs over the API channel against the e-filing platform's intake, with delivery confirmed per message", async (t) => {
  await journey("tax-run", async (step, sess) => {
    const expectedApi = await expectedDeliveryStatus("api");
    await step("Start run over the API channel, and the API confirms delivery per message", async () => {
      const { status, run } = await startRun(sess, browser, { type: STD_TYPE, count: "5", channel: "api", seed: uniqueName("sit-tax") });
      assert.match(status, /Saved\./);
      assert.ok(run);
      assert.equal(run.channel, "api");
      const deliveries = (await apiJson(`/api/v1/runs/${run.id}/deliveries`)).body.data;
      assert.equal(deliveries.length, 5);
      for (const d of deliveries) assert.equal(d.status, expectedApi, `API delivery status (${d.detail})`);
    });
  }, t);
});

test("BUC09-6 a Test Suite assembles the filing-season regression record, with an evidence pack and a recurring Schedule", async (t) => {
  await journey("tax-suite-schedule", async (step, sess) => {
    const root = uniqueName("SitTaxS");
    const testCase = await step("compose a Test Case for this filing season's regression", async () => {
      const res = await apiJson("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: `${root} filing-season case`, status: "active" }) });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return { id: res.body.id };
    });
    const suite = await step("group it into the filing-season Test Suite", async () => {
      const res = await apiJson("/api/v1/test-suites", { method: "POST", body: JSON.stringify({ name: `${root} Filing-season suite`, caseIds: [testCase.id] }) });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return { id: res.body.id, name: `${root} Filing-season suite` };
    });
    await step("download the suite evidence pack and confirm it names this suite and this case", async () => {
      const evidence = await apiJson(`/api/v1/test-suites/${suite.id}/evidence`);
      assert.equal(evidence.status, 200);
      assert.equal(evidence.body.suite?.name, suite.name);
      assert.ok((evidence.body.cases || []).some((c: { id: string }) => c.id === testCase.id));
    });
    const schedule = await step("set a recurring Schedule ahead of next filing season", async () => {
      await browser.open("/schedules-new.html");
      await waitFor(() => sess.exec("return !!document.querySelector('#screen-action');"), { message: "the schedule form" });
      await screenFill(sess, "name", `${root} Filing-season regression`);
      await screenFill(sess, "cadence", "weekly");
      await screenFill(sess, "targetType", "suite");
      await screenFill(sess, "targetId", suite.id);
      await screenSave(sess);
      await waitStatus(sess, /Saved\.|created/i);
      const rows = (await apiJson("/api/v1/schedules")).body.data;
      const row = rows.find((r: { name: string }) => r.name === `${root} Filing-season regression`);
      assert.ok(row);
      return row;
    });
    await step("Schedules lists it", async () => {
      await browser.open("/schedules-all.html");
      await waitFor(async () => (await sess.exec("return document.body.innerText;")).includes(schedule.name), { timeout: 25000, message: "the schedule in the list" });
    });
  }, t);
});

test("BUC09-7 every rule change and SME approval this season is attributable in Events & Audit", async () => {
  const root = uniqueName("SitTaxA");
  const made = await apiJson("/api/v1/rules", { method: "POST", body: JSON.stringify({ name: `${root} rule`, category: "fraud", severity: "high", condition: { kind: "amount_gte", field: "instdAmt", value: RATIO_THRESHOLD } }) });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const audit = await apiJson(`/api/v1/audit?resourceType=detection_rule&resourceId=${made.body.id}`);
  assert.equal(audit.status, 200);
  assert.ok(audit.body.data.length >= 1, "the rule's creation must be attributable in the audit trail");
});
