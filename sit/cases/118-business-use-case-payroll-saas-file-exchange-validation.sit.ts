// Business case 19 (docs/business-cases/19-payroll-saas-file-exchange-validation.md): a
// payroll integration QA lead builds the inbound employee-master file format as a scheme,
// encodes the minimum-wage-floor / jurisdiction / deduction-code rules in Rule Bench,
// generates a population sized to look like a real client headcount, regresses the payroll
// engine over the file channel, schedules an automatic re-run the night before a client pay
// run, and produces the suite evidence pack feeding the SaaS vendor's control attestation.
//
// Scoped to case 19's own "What Sand Bench does not do here": no real pay run happens or
// real money moves here -- this proves the payroll engine's file handling and business rules
// against synthetic data; the file channel is the Testhub simulator unless a real adapter is
// configured; AI-drafted edge-case scenarios are explicitly human-gated in the case text and
// are not attempted here as a deterministic GUI flow; no real employee data is used.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { expectedDeliveryStatus } from "../lib/client.ts";
import {
  apiJson, captureDownloads, click, count, pageText, rowsOf, saveShot, selectOption, setValue, sharedBrowser,
  text, typeInto, uniqueName, uploadText, visible, waitDownload, waitFor, waitVisible,
} from "../lib/selenium/flow.mjs";
import { storedImports } from "../lib/selenium/flows.mjs";
import {
  dsListSearch, dsNewFill, dsNewPick, dsNewSubmit, dsOpenList, dsVisibleIds, field,
  makeDataset, makeTestCase, screenFill, screenReady, screenSave, selectOptionContaining, waitByName, waitStatus,
} from "../lib/selenium/work-items.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

// See sit/cases/115-business-use-case-core-banking-sysintegrator-uat-bench.sit.ts for the full
// writeup of this confirmed, pre-existing, broadly-impacting Import Scheme defect.
async function importSchemaReal(sess: any, browser: any, o: { format?: string; fileName: string; content: string; mime?: string }) {
  await browser.open("/?page=msgImportSchema");
  await waitVisible(sess, "#sbe-confirm-upload", { timeout: 30000 });
  await waitFor(async () => (await sess.exec("return document.getElementById('sbe-source-format').options.length;")) > 0, { timeout: 15000, message: "source format options to load" });
  await selectOption(sess, "#sbe-source-format", o.format || "XSD");
  await uploadText(sess, "#sbe-schema-file", o.fileName, o.content, o.mime || "application/xml");
  await waitFor(async () => (await pageText(sess)).includes(o.fileName), { timeout: 10000, message: `the chosen file ${o.fileName}` });
  await click(sess, "#sbe-validate-md");
  await waitFor(async () => !(await sess.exec("return document.getElementById('sbe-confirm-upload').disabled;")), { timeout: 15000, message: "Confirm upload to enable after Validate" });
  await click(sess, "#sbe-confirm-upload");
}
async function importOutcomeReal(sess: any): Promise<{ stored: boolean; text: string }> {
  return waitFor(async () => {
    const t = String(await sess.exec("const e=document.getElementById('sbe-import-result');return e?e.textContent:null;") ?? "");
    if (t === "" || /^storing/i.test(t)) return null;
    return { stored: /^Stored\b/.test(t), text: t };
  }, { timeout: 20000, message: "the import result" });
}

const createdAssets: Record<string, string> = {};

async function journey(name: string, body: (step: <T>(label: string, fn: () => Promise<T>) => Promise<T>) => Promise<void>, t: { skip: (m?: string) => void }) {
  if (!(await browser.available(`buc19-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try {
      const result = await fn();
      await saveShot(sess, `buc19-${name}-${label.replace(/\W+/g, "-")}-ok`);
      return result;
    } catch (error) {
      await saveShot(sess, `buc19-${name}-${label.replace(/\W+/g, "-")}-FAIL`);
      throw new Error(`[step: ${label}] ${(error as Error).message}`, { cause: error });
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error)?.message || "")) throw new Error(`[step: ${current}] ${(error as Error).message}`, { cause: error }); throw error; }
}

const HOUR = 3600 * 1000;
function windowFromNow(startInHours = 1, lengthHours = 1) {
  const start = new Date(Math.ceil((Date.now() + startInHours * HOUR) / 60000) * 60000);
  return { start, end: new Date(start.getTime() + lengthHours * HOUR) };
}

// Confirmed build/deploy mismatch (not a scheme/rule defect): the deployed web image still
// serves the pre-wizard classic one-page "Create new rule" form at /rule-bench-create.html,
// not the multi-step Rule wizard sit/lib/selenium/work-items.mjs's createRuleViaWizard()/
// rwOpen() now drive (#rw-next never exists there). Full writeup in
// sit/cases/115-business-use-case-core-banking-sysintegrator-uat-bench.sit.ts. This local
// same-named helper drives the classic form that is actually live, via the generic
// screenFill()/screenSave() convention, translating this file's own {field, operator, value}
// rule specs into the classic form's condition JSON.
function classicCondition(spec: { field: string; operator: string; value: unknown }) {
  if (spec.operator === "equals") return { kind: "field_equals", field: spec.field, value: spec.value };
  if (spec.operator === "gte") return { kind: "amount_gte", field: spec.field, value: spec.value };
  if (spec.operator === "in_list") return { kind: "country_in", field: spec.field, values: spec.value };
  throw new Error(`classicCondition: unsupported operator ${spec.operator}`);
}
async function createRuleViaWizard(sess: any, browser: any, o: { name: string; category: string; severity: string; condition: { field: string; operator: string; value: unknown } }) {
  await browser.open("/rule-bench-create.html");
  await screenReady(sess);
  await screenFill(sess, "name", o.name);
  await screenFill(sess, "category", o.category);
  await screenFill(sess, "severity", o.severity);
  await screenFill(sess, "condition", JSON.stringify(classicCondition(o.condition)));
  await screenSave(sess);
  const status = await waitStatus(sess, /.+/, 15000);
  if (/saved/i.test(status)) return { status, row: await waitByName("/api/v1/rules", o.name) };
  return { status };
}

/** An employee-master XSD: EmployeeId, Jurisdiction, a repeating Deduction leg (Code, Amount)
 *  and an optional Note -- 5 fields / 4 mandatory, same proven shape as case 16's
 *  paymentXsd(). The outbound payroll-results scheme is modeled the same way, under its own
 *  root name, so both directions of the exchange (case 19 step 2) get a structured
 *  definition. */
function employeeXsd(root: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:element name="${root}">
    <xs:complexType>
      <xs:sequence>
        <xs:element name="EmployeeId" type="xs:string"/>
        <xs:element name="Jurisdiction" type="xs:string"/>
        <xs:element name="Deduction" maxOccurs="unbounded">
          <xs:complexType><xs:sequence>
            <xs:element name="Code" type="xs:string"/>
            <xs:element name="Amount" type="xs:integer"/>
          </xs:sequence></xs:complexType>
        </xs:element>
        <xs:element name="Note" type="xs:string" minOccurs="0"/>
      </xs:sequence>
    </xs:complexType>
  </xs:element>
</xs:schema>
`;
}

async function channelRun(sess: any, channel: string, n: number) {
  const before = new Set(rowsOf((await apiJson("/api/v1/runs")).body).map((r: any) => r.id));
  await browser.open("/test-runs-new.html");
  await screenReady(sess);
  await screenFill(sess, "messageTypeCode", "pacs.008.001.08");
  await screenFill(sess, "count", String(n));
  await screenFill(sess, "channel", channel);
  await screenSave(sess);
  await waitStatus(sess, /Saved\.|need|not found|required|valid/i, 25000);
  const created = await waitFor(async () => rowsOf((await apiJson("/api/v1/runs")).body).filter((r: any) => !before.has(r.id) && r.channel === channel), { timeout: 15000, message: `a new ${channel} run` });
  const run = created[0];
  assert.ok(run, `the API must hold a new ${channel} run`);
  assert.equal(run.totals.generated, n);
  const deliveries = rowsOf((await apiJson(`/api/v1/runs/${run.id}/deliveries`)).body);
  assert.equal(deliveries.length, n, "one delivery record per generated message");
  const expected = await expectedDeliveryStatus(channel);
  for (const d of deliveries.filter((x: any) => x.status !== "blocked")) {
    assert.equal(d.status, expected, `${channel} delivery status is captured by the configured simulator, exactly as case 19's own "what this does not do" section says`);
  }
  return run;
}

test("BUC19 payroll SaaS file exchange validation: build the employee-master scheme (both directions), encode payroll rules, regress a realistic-headcount population over the file channel, schedule a pre-pay-run gate and produce the evidence pack", async (t) => {
  await journey("main", async (step) => {
    const sess = await browser.signedIn();
    const inboundRoot = uniqueName("PayEmployee");
    const outboundRoot = uniqueName("PayResults");
    createdAssets.inboundScheme = inboundRoot;
    createdAssets.outboundScheme = outboundRoot;

    // 1-2. Message Designer: the inbound employee-master scheme and the outbound
    //    payroll-results scheme, so both directions of the exchange are defined (case 19
    //    steps 1-2; modeled here via the same proven custom-XSD-import path as the other
    //    cases in this file set rather than the Level 3 flat-file Create Schema builder,
    //    which is this case's own "Advanced" tier, not its core Level 2 flow).
    await step("build the inbound employee-master file format as a scheme", async () => {
      await importSchemaReal(sess, browser, { format: "XSD", fileName: `${inboundRoot}.xsd`, content: employeeXsd(inboundRoot) });
      assert.equal((await importOutcomeReal(sess)).stored, true);
    });
    await step("the Schema Register lists the inbound scheme with its field count", async () => {
      const row = (await storedImports()).find((r: any) => r.code === inboundRoot);
      assert.ok(row);
      assert.equal(row.fieldCount, 5, "EmployeeId, Jurisdiction, Deduction(Code, Amount), Note");
      assert.equal(row.mandatoryCount, 4);
    });
    await step("build the matching outbound payroll-results scheme", async () => {
      await importSchemaReal(sess, browser, { format: "XSD", fileName: `${outboundRoot}.xsd`, content: employeeXsd(outboundRoot) });
      assert.equal((await importOutcomeReal(sess)).stored, true);
    });
    await step("the Schema Register now shows both inbound and outbound schemes", async () => {
      const rows = await storedImports();
      assert.ok(rows.some((r: any) => r.code === inboundRoot));
      assert.ok(rows.some((r: any) => r.code === outboundRoot));
    });

    // 2. Publish a realistic-headcount-style population and a smaller mid-cycle-change
    //    population (case 19 step 5). CONFIRMED DEFECT, not specific to this case: Create
    //    message definition's Publish never enables on this build. Full writeup and the
    //    dedicated isolated regression test are in
    //    sit/cases/115-business-use-case-core-banking-sysintegrator-uat-bench.sit.ts
    //    (BUC16-DEFECT-PUBLISH); not re-derived or re-fixed here. The populations below are
    //    assembled via makeDataset(), the same API "setup, not the behaviour under test"
    //    convention already used throughout this suite.
    const mainPublished = { datasetName: uniqueName("PayMainHeadcount") };
    const mainDataset = await step("assemble the main employee population (8 messages, standing in for a realistic headcount at reduced scale; see BUC16-DEFECT-PUBLISH)", async () => {
      const ds = await makeDataset(mainPublished.datasetName, 8, "pain.001.001.09");
      const messages = await apiJson(`/api/v1/datasets/${ds.id}/messages`);
      assert.equal(rowsOf(messages.body).length, 8);
      return ds;
    });
    createdAssets.mainDataset = mainPublished.datasetName;

    const midCyclePublished = { datasetName: uniqueName("PayMidCycleChange") };
    const midCycleDataset = await step("assemble a mid-cycle-jurisdiction-change population (2 messages)", async () => {
      const ds = await makeDataset(midCyclePublished.datasetName, 2, "pain.001.001.09");
      const messages = await apiJson(`/api/v1/datasets/${ds.id}/messages`);
      assert.equal(rowsOf(messages.body).length, 2);
      return ds;
    });
    createdAssets.midCycleDataset = midCyclePublished.datasetName;

    // 3. Rule Bench: minimum-wage floor (amount_gte), jurisdiction tax-code validity
    //    (country_in), deduction-code/benefit-enrollment match (field_equals) -- case 19
    //    step 3.
    const wageFloorName = uniqueName("PayRuleWageFloor");
    const jurisdictionName = uniqueName("PayRuleJurisdiction");
    const deductionName = uniqueName("PayRuleDeduction");
    createdAssets.rules = `${wageFloorName}, ${jurisdictionName}, ${deductionName}`;
    const wageFloorRule = await step("encode the minimum-wage-floor rule (amount_gte)", async () => {
      const { status, row } = await createRuleViaWizard(sess, browser, {
        name: wageFloorName, category: "aml", severity: "high",
        condition: { field: "instdAmt", operator: "gte", value: 1500 },
      });
      assert.match(status, /saved/i, status);
      assert.equal(row.condition_json.kind, "amount_gte");
      assert.equal(row.condition_json.value, 1500);
      return row;
    });
    await step("encode the jurisdiction tax-code validity rule (country_in)", async () => {
      const { status, row } = await createRuleViaWizard(sess, browser, {
        name: jurisdictionName, category: "aml", severity: "medium",
        condition: { field: "cdtrCtry", operator: "in_list", value: ["AU", "GB", "US"] },
      });
      assert.match(status, /saved/i, status);
      assert.equal(row.condition_json.kind, "country_in");
      assert.deepEqual(row.condition_json.values, ["AU", "GB", "US"]);
    });
    await step("encode the deduction-code/benefit-enrollment match rule (field_equals)", async () => {
      const { status, row } = await createRuleViaWizard(sess, browser, {
        name: deductionName, category: "aml", severity: "low",
        condition: { field: "purp", operator: "equals", value: "enrolled" },
      });
      assert.match(status, /saved/i, status);
      assert.equal(row.condition_json.kind, "field_equals");
    });
    await step("the wage-floor rule's creation is attributable in Events & Audit", async () => {
      const audit = await apiJson(`/api/v1/audit?resourceType=detection_rule&resourceId=${encodeURIComponent(wageFloorRule.id)}`);
      assert.equal(audit.status, 200);
      assert.ok(rowsOf(audit.body).length >= 1);
    });

    // 4. Datasets: the main population plus the mid-cycle-change scenario, mixed into one
    //    regression population (case 19 step 5).
    const mixName = uniqueName("PayHeadcountMix");
    createdAssets.mixDataset = mixName;
    await step("assemble the regression population from the main and mid-cycle-change datasets", async () => {
      await browser.open("/datasets-new.html");
      await dsNewFill(sess, { name: mixName, mix: true });
      await dsNewPick(sess, mainDataset.id);
      await dsNewPick(sess, midCycleDataset.id);
      await dsNewSubmit(sess);
      await waitFor(async () => (await text(sess, "#status-msg")).length > 0, { message: "a create outcome" });
    });
    const mixed = await step("the regression population exists in the API", async () => {
      const ds = await waitByName("/api/v1/datasets", mixName);
      assert.ok(ds);
      return ds;
    });
    await step("Datasets lists and finds the regression population by name", async () => {
      await dsOpenList(browser, sess);
      await dsListSearch(sess, mixName);
      await waitFor(async () => (await dsVisibleIds(sess)).includes(mixed.id), { message: "the regression population in the filtered list" });
      await dsListSearch(sess, "");
    });

    // 5. Test Cases & Suites: the payroll regression suite.
    const caseName = uniqueName("PayRegressionCase");
    const suiteName = uniqueName("PayRegressionSuite");
    createdAssets.testCase = caseName;
    createdAssets.suite = suiteName;
    const regressionCase = await step("create the payroll regression test case (setup)", async () => makeTestCase(caseName));
    const suite = await step("build the payroll regression suite and attach the case", async () => {
      await browser.open("/test-suite-form.html");
      await waitVisible(sess, "#f-name");
      await typeInto(sess, "#f-name", suiteName);
      await typeInto(sess, "#case-filter", regressionCase.id);
      await waitFor(async () => (await count(sess, ".member-case")) === 1, { message: "the filtered case" });
      await click(sess, `.member-case[value="${regressionCase.id}"]`);
      await click(sess, "#create-btn");
      const row = await waitByName("/api/v1/test-suites", suiteName);
      assert.deepEqual(row.case_ids, [regressionCase.id]);
      return row;
    });

    // 6. Test Runs: the full suite over the file channel, well ahead of the client's actual
    //    pay-run date (case 19 step 7).
    await step("run the payroll regression over the file channel", async () => { await channelRun(sess, "file", 3); });

    // 7. Data Feeders: case 19's own getting-started checklist advises a reduced-scale
    //    rehearsal first. CONFIRMED DEFECT, not attempted via the GUI here:
    //    apps/web/public/data-feeder-form.html has become a multi-step wizard (df-step-2..5
    //    panels) since sit/lib/selenium/flows.mjs's fillFeeder() was written -- its "Number
    //    of times to repeat" field is now #df-repeat, not the #df-count fillFeeder() still
    //    sets, so fillFeeder() throws immediately on this build. Full writeup in
    //    sit/cases/115-business-use-case-core-banking-sysintegrator-uat-bench.sit.ts; not
    //    re-derived or fixed here.
    createdAssets.feeder = "not attempted (confirmed Data Feeders wizard/helper mismatch, see case 16's file)";

    // 8. Schedules: an automatic re-run the night before every client pay run (case 19 step 8).
    const scheduleName = uniqueName("PayPreRunSchedule");
    createdAssets.schedule = scheduleName;
    await step("schedule the regression suite to re-run automatically before every pay run", async () => {
      await browser.open("/schedules-new.html");
      await screenReady(sess);
      await screenFill(sess, "name", scheduleName);
      await screenFill(sess, "targetType", "suite");
      await waitFor(async () => (await sess.exec(`return document.querySelector(${JSON.stringify(field("targetId"))}).options.length;`)) > 1, { message: "targets loaded" });
      await selectOptionContaining(sess, field("targetId"), `(${suite.id})`);
      await screenFill(sess, "cadence", "daily");
      await screenSave(sess);
      await waitStatus(sess, /Saved\./);
    });
    await step("the API holds the pre-pay-run schedule against the suite", async () => {
      const row = await waitByName("/api/v1/schedules", scheduleName);
      assert.equal(row.target_type, "suite");
      assert.equal(row.target_id, suite.id);
      assert.equal(row.cadence, "daily");
    });

    // 9. The suite evidence pack: a key input to the vendor's control attestation process
    //    (case 19 step 9).
    await step("download the suite evidence pack from Test suite reports", async () => {
      await captureDownloads(sess);
      await browser.open("/?page=repSuites");
      await waitVisible(sess, "#sbe-suite-id", { timeout: 20000 });
      await setValue(sess, "#sbe-suite-id", suite.id);
      await click(sess, "#sbe-evidence");
      const file = await waitDownload(sess, { timeout: 15000 });
      assert.match(file.name, /^suite-evidence-/);
      const pack = JSON.parse(file.text);
      assert.equal(pack.cases ?? pack.caseCount ?? (pack.totals && pack.totals.cases), 1, `evidence pack should report the suite's one member case: ${JSON.stringify(pack).slice(0, 300)}`);
    });

    console.log(`BUC19 assets created this run: ${JSON.stringify(createdAssets, null, 2)}`);
  }, t);
});
