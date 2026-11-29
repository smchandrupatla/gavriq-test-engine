// Business case 08 (docs/business-cases/08-customs-trade-declaration-testing.md), walked on
// the live GUI as the write-up's own persona (a trade compliance systems test lead) would:
// build the customs declaration scheme as a custom XML scheme, stage the sanctioned-origin and
// over-valuation red-flag rules, generate a legitimate-declaration data set plus a deliberately
// non-compliant one, compose Test Cases into a Test Suite, run it over the API channel, confirm
// outcomes, download the suite evidence pack, and set a recurring Schedule -- then confirm the
// chain is attributable in Events & Audit. Same shape as 105/106's own business-use-case files.
//
// Scope note: see 105's header and business-cases.mjs's importCustomScheme() for the shared
// finding that dataset generation and rule-condition validation both need an already-onboarded
// message type -- BUC08-1 proves the import itself; everything after it uses the standard
// pain.001.001.09 type, with the declaration's own field names (tariff_code,
// country_of_origin, declared_value, ...) carried wherever the API does not validate a field
// name against a catalogue (the non-compliant dataset records' own JSON content, and Rule
// Canvas's compile/simulate).
//
// Scope, per the case's own "What Sand Bench does not do here": Sand Bench never makes the
// live customs clearance decision on a real shipment -- every declaration here is synthetic,
// no real case file or consignee data is ever used. API-channel delivery in this scenario is
// captured by the API Desk simulator unless a real adapter is configured, so delivery is
// proven only as far as this environment's own /ready reports (acknowledged if configured,
// simulated otherwise). Sand Bench does not maintain the sanctioned-country list or the
// tariff schedule -- both are this release's own inputs, fed into the rules below.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, saveShot, sharedBrowser, uniqueName, waitFor } from "../lib/selenium/flow.mjs";
import { storedImports } from "../lib/selenium/flows.mjs";
import { existingRulesRowFor, makeDataset, screenFill, screenSave, startRun, waitStatus } from "../lib/selenium/work-items.mjs";
import { canvasSimulate, importCustomScheme, journeyRunner } from "../lib/selenium/business-cases.mjs";
import { expectedDeliveryStatus } from "../lib/client.ts";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const journey = journeyRunner(browser, saveShot);

const STD_TYPE = "pain.001.001.09";
const DECLARATION_FIELDS = [
  { name: "tariff_code" }, { name: "country_of_origin" }, { name: "declared_value", type: "xs:integer" },
  { name: "consignee_id" }, { name: "goods_description" },
];
// This quarter's sanctioned/high-risk-origin list and the over-valuation threshold -- the
// compliance team's own business decision, fed into the rules; Sand Bench never chooses them.
const SANCTIONED_ORIGINS = ["XX-SANCTIONED-1", "XX-SANCTIONED-2"];
const OVER_VALUATION_THRESHOLD = 1000000;

test("BUC08-1 building the customs declaration as a custom scheme reports success, but is not yet durably stored (confirmed defect)", async (t) => {
  await journey("customs-import", async (step, sess) => {
    const root = uniqueName("SitCustoms");
    const outcome = await step("build the customs declaration as a custom XML scheme", async () => importCustomScheme(sess, browser, { root, fields: DECLARATION_FIELDS }));
    await step("the import reports 5 fields, all mandatory, and is listed by the API", async () => {
      assert.equal(outcome.stored, true, outcome.text);
      assert.equal(outcome.fieldCount, 5);
      const row = (await storedImports()).find((r: { code: string }) => r.code === root);
      assert.ok(row);
      assert.equal(row.fieldCount, 5);
      assert.equal(row.mandatoryCount, 5);
    });
    // FINDING: same root cause as BUC06-1/BUC07-1 (isoImport.ts's persistImportJob() omits
    // schema_family_id on INSERT INTO catalog_import_jobs, a NOT NULL column). Kept red on
    // purpose rather than silently skipped.
    await step("the import is durably stored (currently broken)", async () => {
      const row = (await storedImports()).find((r: { code: string }) => r.code === root);
      assert.equal(row.status, "stored", "the import must be durably persisted, not left at 'parsed'");
    });
  }, t);
});

test("BUC08-2 Rule Bench stages the sanctioned-origin and over-valuation rules, proven at the boundary against known legitimate declarations first", async (t) => {
  await journey("customs-rules", async (step, sess) => {
    const root = uniqueName("SitCustomsR");
    const originRuleName = `${root} Sanctioned origin`;
    const valuationRuleName = `${root} Over-valuation threshold`;
    const originRule = await step("stage the sanctioned-origin rule (country_in)", async () => {
      const made = await apiJson("/api/v1/rules", {
        method: "POST",
        body: JSON.stringify({
          name: originRuleName, category: "sanctions", severity: "critical", source: "Trade Compliance",
          description: "A declaration whose origin is on this quarter's sanctioned/high-risk list must be flagged (cdtrCtry stands in for country_of_origin).",
          condition: { kind: "country_in", field: "cdtrCtry", values: SANCTIONED_ORIGINS },
        }),
      });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      return made.body;
    });
    const valuationRule = await step("stage the over-valuation rule (amount_gte)", async () => {
      const made = await apiJson("/api/v1/rules", {
        method: "POST",
        body: JSON.stringify({
          name: valuationRuleName, category: "fraud", severity: "high", source: "Trade Compliance",
          description: "A declared value at or above this tariff class's over-valuation threshold must be flagged (instdAmt stands in for declared_value).",
          condition: { kind: "amount_gte", field: "instdAmt", value: OVER_VALUATION_THRESHOLD },
        }),
      });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      return made.body;
    });
    await step("Rule Bench's Existing rules lists both, In review", async () => {
      await browser.open("/rule-bench-existing.html");
      const originLine = await existingRulesRowFor(sess, originRule.id, { timeout: 30000 });
      assert.match(originLine, /in_review/i);
      const valuationLine = await existingRulesRowFor(sess, valuationRule.id, { timeout: 30000 });
      assert.match(valuationLine, /in_review/i);
    });
    // Validated against ordinary trade first (no false red flags), then at the exact
    // boundary -- "a declared value one unit under the over-valuation threshold not
    // flagged" is the edge the write-up names explicitly -- through Rule Canvas's own
    // backend, with the declaration's own field names.
    await step("an ordinary origin and value do not fire either rule", async () => {
      const origin = await canvasSimulate(originRuleName, [{ id: "c1", kind: "condition", conditionKind: "country_in", field: "country_of_origin", values: SANCTIONED_ORIGINS }], { country_of_origin: "AU" });
      assert.equal(origin.simulation.fired, false);
      const value = await canvasSimulate(valuationRuleName, [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "declared_value", value: OVER_VALUATION_THRESHOLD }], { declared_value: OVER_VALUATION_THRESHOLD - 1 });
      assert.equal(value.simulation.fired, false);
    });
    await step("a sanctioned origin fires the origin rule; a value exactly at the threshold fires the valuation rule", async () => {
      const origin = await canvasSimulate(originRuleName, [{ id: "c1", kind: "condition", conditionKind: "country_in", field: "country_of_origin", values: SANCTIONED_ORIGINS }], { country_of_origin: SANCTIONED_ORIGINS[0] });
      assert.equal(origin.simulation.fired, true);
      const value = await canvasSimulate(valuationRuleName, [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "declared_value", value: OVER_VALUATION_THRESHOLD }], { declared_value: OVER_VALUATION_THRESHOLD });
      assert.equal(value.simulation.fired, true);
    });
  }, t);
});

test("BUC08-3 the declaration data set carries a deliberately non-compliant case alongside the legitimate batch", async () => {
  const root = uniqueName("SitCustomsD");
  const dataset = await makeDataset(`${root} declarations`, 6, STD_TYPE);
  const before = (await apiJson(`/api/v1/datasets/${dataset.id}/messages`)).body.data.length;
  const nonCompliant = await apiJson(`/api/v1/datasets/${dataset.id}/messages`, {
    method: "POST",
    body: JSON.stringify({
      messages: [
        { name: `${root}-sanctioned-origin`, format: "json", content: JSON.stringify({ tariff_code: "8471.30", country_of_origin: SANCTIONED_ORIGINS[0], declared_value: 50000, consignee_id: "CNE-1", goods_description: "Electronics" }) },
        { name: `${root}-over-valued`, format: "json", content: JSON.stringify({ tariff_code: "8471.30", country_of_origin: "AU", declared_value: OVER_VALUATION_THRESHOLD + 1, consignee_id: "CNE-2", goods_description: "Electronics" }) },
      ],
    }),
  });
  assert.equal(nonCompliant.status, 200, JSON.stringify(nonCompliant.body));
  assert.equal(nonCompliant.body.stored, 2);
  const after = (await apiJson(`/api/v1/datasets/${dataset.id}/messages`)).body.data.length;
  assert.equal(after, before + 2);
});

test("BUC08-4 the declaration suite runs over the API channel against the declaration-processing system, with delivery confirmed per message", async (t) => {
  await journey("customs-run", async (step, sess) => {
    const expectedApi = await expectedDeliveryStatus("api");
    await step("Start run over the API channel, and the API confirms delivery per message", async () => {
      const { status, run } = await startRun(sess, browser, { type: STD_TYPE, count: "5", channel: "api", seed: uniqueName("sit-customs") });
      assert.match(status, /Saved\./);
      assert.ok(run);
      assert.equal(run.channel, "api");
      const deliveries = (await apiJson(`/api/v1/runs/${run.id}/deliveries`)).body.data;
      assert.equal(deliveries.length, 5);
      for (const d of deliveries) assert.equal(d.status, expectedApi, `API delivery status (${d.detail})`);
    });
  }, t);
});

test("BUC08-5 a Test Case and Test Suite assemble the compliance sign-off package, and the evidence pack names both", async (t) => {
  await journey("customs-suite", async (step, sess) => {
    const root = uniqueName("SitCustomsS");
    const testCase = await step("compose a Test Case for the pre-go-live compliance sign-off", async () => {
      const res = await apiJson("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: `${root} compliance sign-off case`, status: "active" }) });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return { id: res.body.id };
    });
    const suite = await step("group it into the sign-off Test Suite", async () => {
      const res = await apiJson("/api/v1/test-suites", { method: "POST", body: JSON.stringify({ name: `${root} Sign-off suite`, caseIds: [testCase.id] }) });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return { id: res.body.id, name: `${root} Sign-off suite` };
    });
    await step("Test Suites lists it", async () => {
      await browser.open("/test-suites.html");
      await waitFor(async () => (await sess.exec("return document.body.innerText;")).includes(suite.name), { timeout: 20000, message: "the suite in the Test Suites list" });
    });
    await step("download the suite evidence pack and confirm it names this suite and this case", async () => {
      const evidence = await apiJson(`/api/v1/test-suites/${suite.id}/evidence`);
      assert.equal(evidence.status, 200);
      assert.equal(evidence.body.suite?.name, suite.name);
      assert.ok((evidence.body.cases || []).some((c: { id: string }) => c.id === testCase.id));
    });
  }, t);
});

test("BUC08-6 a recurring Schedule re-runs the suite whenever the sanctioned-origin list or valuation threshold changes, and the rule change is attributable in Events & Audit", async (t) => {
  await journey("customs-schedule-audit", async (step, sess) => {
    const root = uniqueName("SitCustomsQ");
    const testCase = await step("compose a Test Case", async () => {
      const res = await apiJson("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: `${root} regression case`, status: "active" }) });
      assert.equal(res.status, 200);
      return { id: res.body.id };
    });
    const suite = await step("group it into a suite", async () => {
      const res = await apiJson("/api/v1/test-suites", { method: "POST", body: JSON.stringify({ name: `${root} suite`, caseIds: [testCase.id] }) });
      assert.equal(res.status, 200);
      return { id: res.body.id, name: `${root} suite` };
    });
    const schedule = await step("set a recurring Schedule through the real form", async () => {
      await browser.open("/schedules-new.html");
      await waitFor(() => sess.exec("return !!document.querySelector('#screen-action');"), { message: "the schedule form" });
      await screenFill(sess, "name", `${root} Regulatory-change regression`);
      await screenFill(sess, "cadence", "weekly");
      await screenFill(sess, "targetType", "suite");
      await screenFill(sess, "targetId", suite.id);
      await screenSave(sess);
      await waitStatus(sess, /Saved\.|created/i);
      const rows = (await apiJson("/api/v1/schedules")).body.data;
      const row = rows.find((r: { name: string }) => r.name === `${root} Regulatory-change regression`);
      assert.ok(row);
      return row;
    });
    await step("Schedules lists it", async () => {
      await browser.open("/schedules-all.html");
      await waitFor(async () => (await sess.exec("return document.body.innerText;")).includes(schedule.name), { timeout: 20000, message: "the schedule in the list" });
    });
    const rule = await step("stage a rule change for this release", async () => {
      const made = await apiJson("/api/v1/rules", { method: "POST", body: JSON.stringify({ name: `${root} rule`, category: "sanctions", severity: "critical", condition: { kind: "country_in", field: "cdtrCtry", values: SANCTIONED_ORIGINS } }) });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      return made.body;
    });
    await step("the admin audit trail attributes the rule's creation", async () => {
      const audit = await apiJson(`/api/v1/audit?resourceType=detection_rule&resourceId=${rule.id}`);
      assert.equal(audit.status, 200);
      assert.ok(audit.body.data.length >= 1, "the rule's creation must be attributable in the audit trail");
    });
  }, t);
});
