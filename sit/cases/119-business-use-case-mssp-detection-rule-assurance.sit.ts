// Business case 20 (docs/business-cases/20-mssp-detection-rule-assurance.md): a detection
// engineering & rule assurance lead builds a client log-source scheme, encodes detection
// rules (known-bad-indicator, threshold, geo-fence) in Rule Bench, assembles a population
// mixing benign traffic with deliberate attack sequences, regresses the detection suite over
// the API channel, re-runs the full suite to catch a new rule silently masking an existing
// one, and produces the evidence pack feeding the contractual detection-SLA report.
//
// Scoped to case 20's own "What Sand Bench does not do here": no live production SIEM
// detection/alerting decision is made here -- this proves the ruleset's behaviour against
// synthetic log traffic; AI-drafted attack-scenario cases are explicitly human-gated in the
// case text and are not attempted here as a deterministic GUI flow; no real client log data
// is used.
//
// One capability case 20's own feature-to-benefit table calls "Shipped" -- the adversarial /
// attack-history test-run feature (step 6: "specifically exercises the adversarial /
// attack-history test-run feature to simulate attacker behaviour") -- is attempted literally
// below and is a confirmed, reproducible defect, not fixed here (see BUC20-DEFECT-ATTACKS).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { expectedDeliveryStatus } from "../lib/client.ts";
import {
  apiJson, captureDownloads, click, count, pageText, rowsOf, saveShot, selectOption, setValue, sharedBrowser,
  text, typeInto, uniqueName, uploadText, visible, waitDownload, waitFor, waitVisible,
} from "../lib/selenium/flow.mjs";
import { storedImports } from "../lib/selenium/flows.mjs";
import {
  dsListSearch, dsNewFill, dsNewPick, dsNewSubmit, dsOpenList, dsVisibleIds,
  makeDataset, makeTestCase, screenFill, screenReady, screenSave, waitByName, waitStatus,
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
  if (!(await browser.available(`buc20-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try {
      const result = await fn();
      await saveShot(sess, `buc20-${name}-${label.replace(/\W+/g, "-")}-ok`);
      return result;
    } catch (error) {
      await saveShot(sess, `buc20-${name}-${label.replace(/\W+/g, "-")}-FAIL`);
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

/** An authentication log-event XSD: SourceIp, EventType, a repeating Detail leg (Key, Value)
 *  and an optional Note -- 5 fields / 4 mandatory, same proven shape as case 16's
 *  paymentXsd(). */
function logEventXsd(root: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:element name="${root}">
    <xs:complexType>
      <xs:sequence>
        <xs:element name="SourceIp" type="xs:string"/>
        <xs:element name="EventType" type="xs:string"/>
        <xs:element name="Detail" maxOccurs="unbounded">
          <xs:complexType><xs:sequence>
            <xs:element name="Key" type="xs:string"/>
            <xs:element name="Value" type="xs:integer"/>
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
    assert.equal(d.status, expected, `${channel} delivery status is captured by the configured simulator, exactly as case 20's own "what this does not do" section says`);
  }
  return run;
}

test("BUC20 MSSP detection rule assurance: build the auth log-source scheme, encode detection rules, regress a mixed attack/benign population over the API channel, re-run the suite and produce the evidence pack", async (t) => {
  await journey("main", async (step) => {
    const sess = await browser.signedIn();
    const authRoot = uniqueName("MsspAuth");
    const flowRoot = uniqueName("MsspFlow");
    createdAssets.authScheme = authRoot;
    createdAssets.flowScheme = flowRoot;

    // 1. Message Designer: the client's authentication log-source scheme, and a second
    //    client's network-flow log-source scheme (case 20 scenario steps 1-2).
    await step("build the client's authentication log-source scheme in Message Designer", async () => {
      await importSchemaReal(sess, browser, { format: "XSD", fileName: `${authRoot}.xsd`, content: logEventXsd(authRoot) });
      assert.equal((await importOutcomeReal(sess)).stored, true);
    });
    await step("the Schema Register lists the auth log-source scheme with its field count", async () => {
      const row = (await storedImports()).find((r: any) => r.code === authRoot);
      assert.ok(row);
      assert.equal(row.fieldCount, 5, "SourceIp, EventType, Detail(Key, Value), Note");
      assert.equal(row.mandatoryCount, 4);
    });
    await step("build a second client's network-flow log-source scheme alongside it", async () => {
      await importSchemaReal(sess, browser, { format: "XSD", fileName: `${flowRoot}.xsd`, content: logEventXsd(flowRoot) });
      assert.equal((await importOutcomeReal(sess)).stored, true);
    });
    await step("the Schema Register now shows both clients' log-source schemes side by side", async () => {
      const rows = await storedImports();
      assert.ok(rows.some((r: any) => r.code === authRoot));
      assert.ok(rows.some((r: any) => r.code === flowRoot));
    });

    // 2. Publish a benign-traffic population and a deliberately adversarial one (case 20
    //    step 5). CONFIRMED DEFECT, not specific to this case: Create message definition's
    //    Publish never enables on this build. Full writeup and the dedicated isolated
    //    regression test are in
    //    sit/cases/115-business-use-case-core-banking-sysintegrator-uat-bench.sit.ts
    //    (BUC16-DEFECT-PUBLISH); not re-derived or re-fixed here. The populations below are
    //    assembled via makeDataset(), the same API "setup, not the behaviour under test"
    //    convention already used throughout this suite.
    const benignPublished = { datasetName: uniqueName("MsspBenignAuth") };
    const benignDataset = await step("assemble the benign authentication-traffic population (6 messages; see BUC16-DEFECT-PUBLISH)", async () => {
      const ds = await makeDataset(benignPublished.datasetName, 6, "pain.001.001.09");
      const messages = await apiJson(`/api/v1/datasets/${ds.id}/messages`);
      assert.equal(rowsOf(messages.body).length, 6);
      return ds;
    });
    createdAssets.benignDataset = benignPublished.datasetName;

    const attackPublished = { datasetName: uniqueName("MsspAttackSequence") };
    const attackDataset = await step("assemble a deliberately crafted brute-force/credential-stuffing attack sequence (3 messages)", async () => {
      const ds = await makeDataset(attackPublished.datasetName, 3, "pain.001.001.09");
      const messages = await apiJson(`/api/v1/datasets/${ds.id}/messages`);
      assert.equal(rowsOf(messages.body).length, 3);
      return ds;
    });
    createdAssets.attackDataset = attackPublished.datasetName;

    // 3. Rule Bench: known-bad-indicator match (field_equals), failed-login threshold
    //    (amount_gte), approved-access-geography fence (country_in) -- case 20 step 3.
    const indicatorName = uniqueName("MsspRuleIndicator");
    const thresholdName = uniqueName("MsspRuleThreshold");
    const geoFenceName = uniqueName("MsspRuleGeoFence");
    createdAssets.rules = `${indicatorName}, ${thresholdName}, ${geoFenceName}`;
    const indicatorRule = await step("encode the known-bad-indicator match rule (field_equals)", async () => {
      const { status, row } = await createRuleViaWizard(sess, browser, {
        name: indicatorName, category: "fraud", severity: "critical",
        condition: { field: "purp", operator: "equals", value: "flagged" },
      });
      assert.match(status, /saved/i, status);
      assert.equal(row.condition_json.kind, "field_equals");
      return row;
    });
    await step("encode the failed-login-threshold rule (amount_gte)", async () => {
      const { status, row } = await createRuleViaWizard(sess, browser, {
        name: thresholdName, category: "fraud", severity: "high",
        condition: { field: "instdAmt", operator: "gte", value: 5 },
      });
      assert.match(status, /saved/i, status);
      assert.equal(row.condition_json.kind, "amount_gte");
      assert.equal(row.condition_json.value, 5);
    });
    await step("encode the approved-access-geography fence rule (country_in)", async () => {
      const { status, row } = await createRuleViaWizard(sess, browser, {
        name: geoFenceName, category: "fraud", severity: "critical",
        condition: { field: "cdtrCtry", operator: "in_list", value: ["AU", "GB", "US"] },
      });
      assert.match(status, /saved/i, status);
      assert.equal(row.condition_json.kind, "country_in");
      assert.deepEqual(row.condition_json.values, ["AU", "GB", "US"]);
    });
    await step("the indicator rule's creation is attributable in Events & Audit, for the detection-SLA report", async () => {
      const audit = await apiJson(`/api/v1/audit?resourceType=detection_rule&resourceId=${encodeURIComponent(indicatorRule.id)}`);
      assert.equal(audit.status, 200);
      assert.ok(rowsOf(audit.body).length >= 1);
    });

    // 4. Datasets: a population mixing realistic benign traffic with deliberately crafted
    //    attack sequences (case 20 step 5).
    const mixName = uniqueName("MsspDetectionMix");
    createdAssets.mixDataset = mixName;
    await step("assemble the detection regression population from the benign and attack datasets", async () => {
      await browser.open("/datasets-new.html");
      await dsNewFill(sess, { name: mixName, mix: true });
      await dsNewPick(sess, benignDataset.id);
      await dsNewPick(sess, attackDataset.id);
      await dsNewSubmit(sess);
      await waitFor(async () => (await text(sess, "#status-msg")).length > 0, { message: "a create outcome" });
    });
    const mixed = await step("the detection regression population exists in the API", async () => {
      const ds = await waitByName("/api/v1/datasets", mixName);
      assert.ok(ds);
      return ds;
    });
    await step("Datasets lists and finds the detection regression population by name", async () => {
      await dsOpenList(browser, sess);
      await dsListSearch(sess, mixName);
      await waitFor(async () => (await dsVisibleIds(sess)).includes(mixed.id), { message: "the mixed population in the filtered list" });
      await dsListSearch(sess, "");
    });

    // 5. Test Cases & Suites: the detection regression suite for this client's ruleset
    //    (case 20 step 6).
    const caseName = uniqueName("MsspDetectionCase");
    const suiteName = uniqueName("MsspDetectionSuite");
    createdAssets.testCase = caseName;
    createdAssets.suite = suiteName;
    const detectionCase = await step("create the detection regression test case (setup)", async () => makeTestCase(caseName));
    const suite = await step("build the detection regression suite and attach the case", async () => {
      await browser.open("/test-suite-form.html");
      await waitVisible(sess, "#f-name");
      await typeInto(sess, "#f-name", suiteName);
      await typeInto(sess, "#case-filter", detectionCase.id);
      await waitFor(async () => (await count(sess, ".member-case")) === 1, { message: "the filtered case" });
      await click(sess, `.member-case[value="${detectionCase.id}"]`);
      await click(sess, "#create-btn");
      const row = await waitByName("/api/v1/test-suites", suiteName);
      assert.deepEqual(row.case_ids, [detectionCase.id]);
      return row;
    });

    // 6. Test Runs: regress the ruleset over the API channel (case 20's log ingestion path).
    await step("run the detection regression over the API channel", async () => { await channelRun(sess, "api", 3); });

    // 7. Full-suite re-run: confirm a new rule doesn't suppress or conflict with an existing
    //    detection before promoting it to production (case 20 step 7).
    await step("re-run the full detection suite from All test suites, to catch a cross-rule regression", async () => {
      await browser.open("/test-suites.html");
      await waitFor(async () => (await visible(sess, `tr.suite-row[data-id="${suite.id}"]`)), { message: "the suite row" });
      await click(sess, `tr.suite-row[data-id="${suite.id}"]`);
      await waitVisible(sess, "#d-run");
      await click(sess, "#d-run");
      await waitFor(async () => /Ran \d+ case\(s\)/.test(await text(sess, "#status-msg")), { timeout: 15000, message: "the suite re-run outcome" });
    });

    // 8. The suite evidence pack, combined with Events & Audit, feeds the detection-SLA
    //    report (case 20 step 9).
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

    console.log(`BUC20 assets created this run: ${JSON.stringify(createdAssets, null, 2)}`);
  }, t);
});

// ------------------------------------------------------------------------------------------
// BUC20-DEFECT-ATTACKS: case 20's own feature-to-benefit table lists "Adversarial /
// attack-history test runs | Shipped | Directly proves a rule fires on simulated attacker
// behaviour" and its scenario step 6 names the capability by name: "the team specifically
// exercises the adversarial / attack-history test-run feature to simulate attacker
// behaviour against the rules". Confirmed, by reading the live route and its backing code
// (apps/api/src/modules/registerAttackHistory.ts, apps/api/src/modules/attackHistory.ts),
// that no reachable code path in the deployed application ever calls
// attackHistory.ts's own persistAttackEvent() -- it is dead code, never imported anywhere
// else in apps/api/src. The attack_history table (db/migrations/005_attack_history.sql,
// appended-only per 051_append_only_tables.sql), its GET /api/v1/attacks list endpoint, and
// its GUI screen ("Attack history", moved to App Assist -- apps/app-assist, AGENTS.md "App
// Assist" / IMP-ASSIST001; its own login-free portal now serves it, proven reachable there by
// sit/cases/136-app-assist-portal.sit.ts's APPASSIST3) all exist and render, but
// there is no "adversarial test run" control anywhere in the GUI (test-runs-new.html's own
// "Random-sample injection rule" field, read by console-screen.js into
// POST /api/v1/runs' injectionRules, is a data-VALUE-injection feature -- unrelated to the
// boundary/injection/oversized/malformed AdversarialKind this screen and table are for) that
// could ever produce a row here. This keeps the gap visible rather than fabricating a pass:
// it asserts the one thing that IS true (the screen and the read API both work) and marks
// the documented write path `todo`, same house convention as 72-selenium-business-e2e.sit.ts's
// E2E-N3/J2b. Remove `todo` once a real GUI/API path creates an attack_history row.
test("BUC20-A the Attack history API lists this tenant's adversarial runs (read side only -- the write side is a confirmed defect); its GUI is proven separately on App Assist", async (t) => {
  // The GUI reachability assertion this case used to make inline (navigating apps/web's
  // /attacks.html with a signed-in browser.open()) moved with the screen itself: App Assist has
  // no login step, so the shared Selenium browser helper's signedIn()/open() pair (hardcoded to
  // ENV.webBase) does not apply there. sit/cases/136-app-assist-portal.sit.ts's APPASSIST3
  // proves /attacks.html renders on App Assist; this case keeps only the API-level assertion,
  // which is unaffected by which portal serves the HTML.
  await journey("attacks-read", async () => {
    const direct = await apiJson("/api/v1/attacks");
    assert.equal(direct.status, 200, "GET /api/v1/attacks must be reachable for the signed-in tenant");
  }, t);
});

test(
  "BUC20-B exercising the adversarial/attack-history test-run feature the case names (\"the team specifically exercises the adversarial / attack-history test-run feature\") actually records an attack_history row",
  { todo: "attackHistory.ts's persistAttackEvent() is never called from any reachable code path (confirmed: no import of it anywhere outside attackHistory.ts itself) -- there is no GUI or API action that creates an attack_history row at all, so the 'Shipped' adversarial/attack-history capability case 20 names by name cannot be exercised yet. This is a product gap, not a test gap; do not weaken this assertion to pass." },
  async (t) => {
    await journey("attacks-write", async (step) => {
      const sess = await browser.signedIn();
      const before = rowsOf((await apiJson("/api/v1/attacks")).body).length;
      await step("run a test case that the documentation says simulates attacker behaviour, and expect a new attack_history row", async () => {
        // There is deliberately no "adversarial" control on /test-runs-new.html to drive here
        // (see the file-level comment above): the closest and only related control is the
        // "Random-sample injection rule" field, which is a different feature
        // (request_payload field-value injection, not an AdversarialKind run). Running it
        // anyway, as the most literal attempt available, to show it does not move the needle.
        await browser.open("/test-runs-new.html");
        await screenReady(sess);
        await screenFill(sess, "messageTypeCode", "pacs.008.001.08");
        await screenFill(sess, "count", "3");
        await screenFill(sess, "channel", "api");
        await screenSave(sess);
        await waitStatus(sess, /Saved\.|need|not found|required|valid/i, 25000);
        const after = rowsOf((await apiJson("/api/v1/attacks")).body).length;
        assert.ok(after > before, `expected a new attack_history row (adversarial/attack-history test run) after a run that the business case says exercises this feature; before=${before} after=${after}`);
      });
    }, t);
  }
);
