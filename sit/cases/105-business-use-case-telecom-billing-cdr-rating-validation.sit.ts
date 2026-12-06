// Business case 06 (docs/business-cases/06-telecom-billing-cdr-rating-validation.md), walked
// on the live GUI as the write-up's own persona (a billing/rating assurance engineer) would:
// import the carrier's proprietary CDR layout as a custom flat scheme, stage the
// minimum-charge-band and international-rate-zone rules, generate a synthetic CDR data set and
// add deliberately boundary-case records to it, run it as a Test Case over the file channel,
// assemble a Test Suite and download its evidence pack, rehearse a month-end-volume Data
// Feeder, and set a recurring Schedule -- then confirm the chain is attributable in Events &
// Audit. Same step()-labelled-journey, saveShot()-on-failure, uniqueName() shape as
// 72-selenium-business-e2e.sit.ts, split into independent test() cases (as
// 73-selenium-work-items*.sit.ts already does) so one confirmed defect (BUC06-1) cannot hide
// whether the rest of the chain still works.
//
// Scope note (confirmed live, 2026-11-12): dataset generation and rule-condition validation
// both need an already-onboarded, generator-aware message type (resolveRunnableFields()/
// getMessageType()) -- a freshly-imported custom scheme is not wired into that path yet (see
// business-cases.mjs's importCustomScheme() for the full finding on the Guided Message
// Designer's own publish mechanics, which changed since this round started and no longer
// exposes the dataset-creating step this used to drive). So BUC06-1 proves the import itself
// (Message Designer's own named capability), and every later test uses the standard
// pain.001.001.09 type to carry this case's CDR semantics -- with the actual CDR field names
// (call_type, charge_amount, rate_zone, ...) still present and meaningful wherever the API
// itself does not validate a field name against a message-type catalogue: the boundary-case
// records' own JSON content, and Rule Canvas's compile/simulate, which never ties a condition
// to any message type at all.
//
// Scope, per the case's own "What Sand Bench does not do here": every CDR here is synthetic
// (never a real subscriber call); the file channel is the one this case treats as reaching a
// real intake directory (an API/MQ target would be Testhub/MQ-Desk-simulated instead, which is
// why this case is driven over file); tariff policy (the minimum-charge bands, the rate-zone
// list) is a business decision fed into the rule, never decided by Sand Bench; a feeder run is
// capped at 500,000 messages over 31 days, so the "month-end volume" step here is a small,
// representative rehearsal of that same mechanism, not a literal nationwide replica.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, saveShot, sharedBrowser, uniqueName, waitFor, waitVisible } from "../lib/selenium/flow.mjs";
import { createExternalSystem, externalSystem, feederFromApi, fillFeeder, saveFeeder, storedImports } from "../lib/selenium/flows.mjs";
import { existingRulesRowFor, makeDataset, screenFill, screenSave, startRun, waitStatus } from "../lib/selenium/work-items.mjs";
import { canvasSimulate, importCustomScheme, journeyRunner } from "../lib/selenium/business-cases.mjs";
import { expectedDeliveryStatus } from "../lib/client.ts";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const journey = journeyRunner(browser, saveShot);

const STD_TYPE = "pain.001.001.09";
const HOUR = 3600 * 1000;
function windowFromNow(startInHours = 1, lengthHours = 1) {
  const start = new Date(Math.ceil((Date.now() + startInHours * HOUR) / 60000) * 60000);
  return { start, end: new Date(start.getTime() + lengthHours * HOUR) };
}

const CDR_FIELDS = [
  { name: "call_type" }, { name: "origin_number" }, { name: "destination_country" },
  { name: "duration_seconds", type: "xs:integer" }, { name: "rate_zone" }, { name: "charge_amount", type: "xs:integer" },
];
// The rating team's own tariff-table decision this release, fed into the rules below --
// Sand Bench never chooses these values itself (see "What Sand Bench does not do here").
const MIN_CHARGE = 500;
const INTL_ZONES = ["RZ-INTL-1", "RZ-INTL-2"];

test("BUC06-1 importing the carrier's CDR layout as a custom scheme reports success, but is not yet durably stored (confirmed defect)", async (t) => {
  await journey("cdr-import", async (step, sess) => {
    const root = uniqueName("SitCdr");
    const outcome = await step("import the CDR layout as a custom flat scheme", async () => importCustomScheme(sess, browser, { root, fields: CDR_FIELDS }));
    await step("the import reports 6 fields, all mandatory, and is listed by the API", async () => {
      assert.equal(outcome.stored, true, outcome.text);
      assert.equal(outcome.fieldCount, 6, "call_type, origin_number, destination_country, duration_seconds, rate_zone, charge_amount");
      const row = (await storedImports()).find((r: { code: string }) => r.code === root);
      assert.ok(row, "the import must be listed by the API");
      assert.equal(row.fieldCount, 6);
      assert.equal(row.mandatoryCount, 6);
    });
    // FINDING (confirmed live, 2026-11-12): apps/api/src/modules/isoImport.ts's
    // persistImportJob() INSERTs into catalog_import_jobs without schema_family_id, which the
    // table requires NOT NULL -- confirmed in docker logs sand-bench-enterprise-api-1 as
    // "null value in column \"schema_family_id\" of relation \"catalog_import_jobs\" violates
    // not-null constraint", on every single import, not intermittently. The UI still tells the
    // operator "Stored." (the insert failure is swallowed into a console.warn), and the job
    // stays listed/usable for the rest of the session (listImportJobs() does not filter by
    // status) -- but the scheme is never durably saved: an API restart or a reseed loses it,
    // breaking the write-up's own "built once, reused release after release" claim. Kept red
    // on purpose; do not weaken this assertion to force a pass. File as IMP-TED through the
    // defect-loop.
    await step("the import is durably stored (currently broken)", async () => {
      const row = (await storedImports()).find((r: { code: string }) => r.code === root);
      assert.equal(row.status, "stored", "the import must be durably persisted, not left at 'parsed'");
    });
  }, t);
});

test("BUC06-2 Rule Bench stages the minimum-charge and international-zone rules, proven at the boundary", async (t) => {
  await journey("cdr-rules", async (step, sess) => {
    const root = uniqueName("SitCdrR");
    const minChargeRuleName = `${root} Minimum charge band`;
    const intlZoneRuleName = `${root} International rate zone`;
    // A rule's condition.field is validated against its own message type's known field list
    // (detectionRules.ts's assertConditionMatchesMessageType) -- pain.001.001.09's instdAmt/
    // cdtrCtry stand in for the CDR's own charge_amount/rate_zone concepts here (see this
    // file's header note). Rule Bench's "Create new rule" screen is now a multi-step wizard
    // bound to an existing schema's own field tree (rule-bench-create.js's #rw-* steps,
    // replacing the old one-shot JSON form) -- staged here through the same POST /api/v1/rules
    // the wizard's own Save step ends on, real and unchanged; the wizard itself is out of scope
    // for this round. Rule Bench's "Existing rules" screen is driven for real, right below, to
    // confirm both rules are genuinely listed on the live page.
    const minChargeRule = await step("stage the minimum-charge-band rule (amount_gte)", async () => {
      const made = await apiJson("/api/v1/rules", {
        method: "POST",
        body: JSON.stringify({
          name: minChargeRuleName, category: "fraud", severity: "high", source: "Rating Assurance",
          description: "Any call in a premium rate zone must bill at least the minimum charge band floor (instdAmt stands in for the CDR's own charge_amount).",
          condition: { kind: "amount_gte", field: "instdAmt", value: MIN_CHARGE },
        }),
      });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      assert.deepEqual(made.body.condition_json, { kind: "amount_gte", field: "instdAmt", value: MIN_CHARGE });
      return made.body;
    });
    const intlZoneRule = await step("stage the international-rate-zone rule (country_in)", async () => {
      const made = await apiJson("/api/v1/rules", {
        method: "POST",
        body: JSON.stringify({
          name: intlZoneRuleName, category: "fraud", severity: "medium", source: "Rating Assurance",
          description: "A call to an international rate-zone must pick up the international multiplier, not the domestic rate (cdtrCtry stands in for the CDR's own rate_zone).",
          condition: { kind: "country_in", field: "cdtrCtry", values: INTL_ZONES },
        }),
      });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      return made.body;
    });
    await step("Rule Bench's Existing rules lists both, In review", async () => {
      await browser.open("/rule-bench-existing.html");
      const minLine = await existingRulesRowFor(sess, minChargeRule.id, { timeout: 30000 });
      assert.match(minLine, /in_review/i);
      const intlLine = await existingRulesRowFor(sess, intlZoneRule.id, { timeout: 30000 });
      assert.match(intlLine, /in_review/i);
    });
    // Validated against hand-picked boundary CDRs first -- "a second under and over the
    // minimum-charge band", the exact edge the write-up says matters most -- deterministically,
    // through Rule Canvas's own backend (the same compileCanvas() the companion /rule-canvas/
    // page calls), rather than hoping a generated sample happens to land on the boundary.
    // Rule Canvas never ties a condition to a message type, so the CDR's own field names
    // (charge_amount, rate_zone) are used here directly, proving the same rule logic the staged
    // rule above encodes (amount_gte / country_in) against this case's own business vocabulary.
    await step("a charge one unit under the minimum band does not fire the rule; exactly at the band, it does", async () => {
      const nodes = [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "charge_amount", value: MIN_CHARGE }];
      const under = await canvasSimulate(minChargeRuleName, nodes, { charge_amount: MIN_CHARGE - 1 });
      assert.equal(under.simulation.fired, false);
      const at = await canvasSimulate(minChargeRuleName, nodes, { charge_amount: MIN_CHARGE });
      assert.equal(at.simulation.fired, true);
    });
    await step("a domestic rate zone does not fire the international-zone rule; a listed international zone does", async () => {
      const nodes = [{ id: "c1", kind: "condition", conditionKind: "country_in", field: "rate_zone", values: INTL_ZONES }];
      const domestic = await canvasSimulate(intlZoneRuleName, nodes, { rate_zone: "RZ-DOMESTIC" });
      assert.equal(domestic.simulation.fired, false);
      const intl = await canvasSimulate(intlZoneRuleName, nodes, { rate_zone: INTL_ZONES[0] });
      assert.equal(intl.simulation.fired, true);
    });
  }, t);
});

test("BUC06-3 the CDR data set carries deliberately boundary-case records alongside the generated batch", async () => {
  const root = uniqueName("SitCdrD");
  const dataset = await makeDataset(`${root} CDR dataset`, 8, STD_TYPE);
  const before = (await apiJson(`/api/v1/datasets/${dataset.id}/messages`)).body.data.length;
  assert.equal(before, 8, "the generated batch must hold 8 messages");
  const boundary = await apiJson(`/api/v1/datasets/${dataset.id}/messages`, {
    method: "POST",
    body: JSON.stringify({
      messages: [
        { name: `${root}-boundary-under`, format: "json", content: JSON.stringify({ call_type: "voice", origin_number: "+61000000001", destination_country: "AU", duration_seconds: 59, rate_zone: "RZ-PREMIUM", charge_amount: MIN_CHARGE - 1 }) },
        { name: `${root}-boundary-over`, format: "json", content: JSON.stringify({ call_type: "voice", origin_number: "+61000000002", destination_country: "AU", duration_seconds: 61, rate_zone: "RZ-PREMIUM", charge_amount: MIN_CHARGE + 1 }) },
      ],
    }),
  });
  assert.equal(boundary.status, 200, JSON.stringify(boundary.body));
  assert.equal(boundary.body.stored, 2);
  const after = (await apiJson(`/api/v1/datasets/${dataset.id}/messages`)).body.data.length;
  assert.equal(after, before + 2);
});

test("BUC06-4 a Test Case and Test Suite assemble the release regression, and the evidence pack names both", async (t) => {
  await journey("cdr-suite", async (step, sess) => {
    const root = uniqueName("SitCdrS");
    const testCase = await step("compose a Test Case for this release's CDR rating regression", async () => {
      const res = await apiJson("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: `${root} CDR rating regression`, status: "active" }) });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return { id: res.body.id, name: `${root} CDR rating regression` };
    });
    const suite = await step("group it into a release Test Suite", async () => {
      const res = await apiJson("/api/v1/test-suites", { method: "POST", body: JSON.stringify({ name: `${root} Release suite`, caseIds: [testCase.id] }) });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return { id: res.body.id, name: `${root} Release suite` };
    });
    await step("Test Suites lists it", async () => {
      await browser.open("/test-suites.html");
      await waitFor(async () => (await sess.exec("return document.body.innerText;")).includes(suite.name), { message: "the suite in the Test Suites list" });
    });
    await step("download the suite evidence pack and confirm it names this suite and this case", async () => {
      const evidence = await apiJson(`/api/v1/test-suites/${suite.id}/evidence`);
      assert.equal(evidence.status, 200);
      assert.equal(evidence.body.suite?.name ?? evidence.body.suiteName, suite.name);
      const cases = evidence.body.cases ?? [];
      assert.ok(cases.some((c: { id: string }) => c.id === testCase.id), "the evidence pack must list this release's test case");
    });
  }, t);
});

test("BUC06-5 the CDR data runs over the file channel into the rating engine's intake, with delivery confirmed per message", async (t) => {
  await journey("cdr-run", async (step, sess) => {
    const expectedFile = await expectedDeliveryStatus("file");
    await step("Start run over the file channel, and the API confirms delivery per message", async () => {
      const { status, run } = await startRun(sess, browser, { type: STD_TYPE, count: "5", channel: "file", seed: uniqueName("sit-cdr") });
      assert.match(status, /Saved\./);
      assert.ok(run, "the API must hold a new run");
      assert.equal(run.channel, "file");
      assert.equal(run.totals.generated, 5);
      const deliveries = (await apiJson(`/api/v1/runs/${run.id}/deliveries`)).body.data;
      assert.equal(deliveries.length, 5);
      for (const d of deliveries) assert.equal(d.status, expectedFile, `file delivery status (${d.detail})`);
    });
  }, t);
});

test("BUC06-6 a month-end-volume Data Feeder is built against the rating intake, its delivery plan reviewed before anything starts", async (t) => {
  await journey("cdr-feeder", async (step, sess) => {
    const root = uniqueName("SitCdrF");
    const dataset = await step("generate a CDR-volume dataset", async () => makeDataset(`${root} CDR feeder dataset`, 30, STD_TYPE));
    // The Connections form assigns the connection id itself; createExternalSystem returns it.
    let targetId = "";
    await step("create the rating engine's intake as a file-channel target system", async () => {
      targetId = await createExternalSystem(sess, browser, { name: `Rating intake ${root}`, channel: "file", destination: "" });
      const target = await externalSystem(targetId);
      assert.ok(target);
      assert.equal(target.channel, "file");
    });
    const { start, end } = windowFromNow(1, 24);
    const feederId = await step("build a month-end-volume Data Feeder with random-gaps pacing over a 24h window", async () => {
      await browser.open("/data-feeder-form.html");
      await waitVisible(sess, "#df-name", { timeout: 20000 });
      await fillFeeder(sess, { name: `Feeder ${root}`, description: "BUC-06 month-end rehearsal", dataset: dataset.name, count: 30, system: `Rating intake ${root}`, start, end, gaps: ["10 s"] });
      return saveFeeder(sess);
    });
    await step("review the delivery plan before anything starts", async () => {
      const plan = await apiJson(`/api/v1/data-feeders/${feederId}/plan`);
      assert.equal(plan.status, 200);
      const summary = (plan.body.data?.plan || plan.body.plan || plan.body.data || plan.body).summary;
      assert.equal(summary.messageCount, 30);
      assert.equal(summary.durationSeconds, 24 * 3600);
    });
    await step("the API holds the feeder scheduled to the rating intake with the chosen pacing", async () => {
      const feeder = await feederFromApi(feederId);
      assert.ok(feeder);
      assert.equal(feeder.externalSystemId, targetId);
      assert.equal(feeder.pacing.mode, "random-gaps");
    });
  }, t);
});

test("BUC06-7 a recurring Schedule re-runs the suite ahead of every tariff change, and the rule change is attributable in Events & Audit", async (t) => {
  await journey("cdr-schedule-audit", async (step, sess) => {
    const root = uniqueName("SitCdrQ");
    const testCase = await step("compose a Test Case", async () => {
      const res = await apiJson("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: `${root} regression case`, status: "active" }) });
      assert.equal(res.status, 200);
      return { id: res.body.id };
    });
    const suite = await step("group it into a suite", async () => {
      const res = await apiJson("/api/v1/test-suites", { method: "POST", body: JSON.stringify({ name: `${root} suite`, caseIds: [testCase.id] }) });
      assert.equal(res.status, 201);
      return { id: res.body.id, name: `${root} suite` };
    });
    // The product's own cadence choices are once/hourly/daily/weekly (scheduleStore.ts's
    // CADENCES) -- there is no literal "monthly"; weekly is this case's closest fit for "ahead
    // of every monthly tariff change".
    const schedule = await step("set a recurring Schedule through the real form", async () => {
      await browser.open("/schedules-new.html");
      await waitFor(() => sess.exec("return !!document.querySelector('#screen-action');"), { message: "the schedule form" });
      await screenFill(sess, "name", `${root} Tariff-change regression`);
      await screenFill(sess, "cadence", "weekly");
      await screenFill(sess, "targetType", "suite");
      await screenFill(sess, "targetId", suite.id);
      await screenSave(sess);
      await waitStatus(sess, /Saved\.|created/i);
      const rows = (await apiJson("/api/v1/schedules")).body.data;
      const row = rows.find((r: { name: string }) => r.name === `${root} Tariff-change regression`);
      assert.ok(row, "the schedule must exist");
      assert.equal(row.targetId ?? row.target_id, suite.id);
      return row;
    });
    await step("Schedules lists it", async () => {
      await browser.open("/schedules-all.html");
      await waitFor(async () => (await sess.exec("return document.body.innerText;")).includes(schedule.name), { timeout: 20000, message: "the schedule in the list" });
    });
    const rule = await step("stage a rule change for this release", async () => {
      const made = await apiJson("/api/v1/rules", { method: "POST", body: JSON.stringify({ name: `${root} rule`, category: "fraud", severity: "medium", condition: { kind: "amount_gte", field: "instdAmt", value: MIN_CHARGE } }) });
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

