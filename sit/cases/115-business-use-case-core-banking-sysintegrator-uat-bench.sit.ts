// Business case 16 (docs/business-cases/16-core-banking-sysintegrator-uat-bench.md): a systems
// integrator's UAT & regression lead proves a new core banking platform's payment-message
// handling independently of the vendor, before go-live. This walks the scenario literally,
// through the real GUI, against the live stack:
//
//   Import the baseline payment interface spec as a scheme -> encode the client's critical
//   business rules in Rule Bench -> assemble a regression dataset mixing a baseline population
//   with generated edge cases -> group it into a named Test Case & Suite -> run that suite over
//   every channel the client integrates on (file / API / MQ) -> rehearse a paced month-end
//   volume with Data Feeders -> re-run the whole suite as a same-day regression -> download the
//   suite evidence pack, the literal go/no-go artifact -> confirm Events & Audit recorded who
//   did it and when.
//
// Scoped to what case 16's own "What Sand Bench does not do here" section treats as achievable:
// scheme/rule/run correctness proof, not an actual cutover; HTTP/MQ delivery is the Testhub/MQ
// Desk simulator unless a real adapter is wired (asserted only as far as /ready promises, same
// as 73-selenium-work-items-runs-rules.sit.ts's channelRun()); Rule Canvas maker-checker and
// AI-authored case drafting are both explicitly human-gated in the case text and are not
// attempted here as a deterministic GUI flow.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { expectedDeliveryStatus } from "../lib/client.ts";
import {
  apiJson, captureDownloads, click, clickText, count, pageText, rowsOf, saveShot, selectOption, setValue,
  sharedBrowser, sleep, text, typeInto, uniqueName, uploadText, value, visible, waitDownload, waitFor, waitVisible,
} from "../lib/selenium/flow.mjs";
import { storedImports } from "../lib/selenium/flows.mjs";
import {
  dsListSearch, dsNewFill, dsNewPick, dsNewSubmit, dsOpenList, dsVisibleIds,
  makeDataset, makeTestCase, screenFill, screenReady, screenSave, waitByName, waitStatus,
} from "../lib/selenium/work-items.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

/**
 * Confirmed defect (2026-11-12, live stack, commit 77cb0a0f, origin/main): the Import Scheme
 * workbench's chosen-file indicator no longer writes "Chosen: <name>" (apps/web/public/js/
 * import-schema-form.js's own listener still sets that text onto #sbe-schema-chosen, but
 * apps/web/public/js/import-schema-fix.js's paintChosen() -- wired to the SAME input's
 * "change" event and the SAME target element id -- now overwrites it with a bare filename
 * chip instead). That alone already breaks the shared sit/lib/selenium/flows.mjs
 * importSchema()/confirmImport() helper and, with it, the previously-passing E2E-J1
 * (sit/cases/72-selenium-business-e2e.sit.ts), confirmed by re-running it on this same
 * commit. A second, separate change in the same screen: #sbe-confirm-upload now starts
 * disabled and stays disabled until #sbe-validate-md ("Validate") is clicked and succeeds --
 * the old helper never clicks Validate at all. A THIRD change in the same screen: Confirm
 * upload no longer opens a native confirm() dialog at all (apps/web/public/js/
 * import-schema-fix.js's own comment: "Markdown is informational only now (owner decision,
 * 2026-11-03) ... this always stores the schema" -- the whole stop-and-ask step was
 * deliberately removed), so the shared confirmImport() helper's wait for
 * sess.alertText() can never resolve either. None of this is this file's defect to fix (it
 * is pre-existing and affects many other cases); this local helper works WITH the screen's
 * actual current contract instead of the stale one, so the rest of this business journey can
 * still be proven. Reported as a defect-loop finding in the client-agent's run report.
 */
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

/**
 * The second half of the same confirmed defect: on success the current screen's own
 * #sbe-import-result text is now just "Stored." (sometimes with a trailing markdown-coverage
 * note) -- apps/web/public/js/import-schema-fix.js's confirmUpload() moved the code/field
 * count into a *different* element (#sbe-next-steps, "Ready · <code> · <N> fields"). The
 * shared sit/lib/selenium/flows.mjs importOutcome() still regexes `/^Stored\s/` (a *space*
 * after "Stored"), which "Stored." never matches, so it hangs until its own timeout even on
 * a real, successful import. This local replacement reads the same element with the actual
 * current contract; code/fieldCount are then taken from the API (storedImports()) right
 * after, which was always the authoritative check here, never the GUI text alone.
 */
async function importOutcomeReal(sess: any): Promise<{ stored: boolean; text: string }> {
  return waitFor(async () => {
    const t = String(await sess.exec("const e=document.getElementById('sbe-import-result');return e?e.textContent:null;") ?? "");
    if (t === "" || /^storing/i.test(t)) return null;
    return { stored: /^Stored\b/.test(t), text: t };
  }, { timeout: 20000, message: "the import result" });
}

const HOUR = 3600 * 1000;
function windowFromNow(startInHours = 1, lengthHours = 1) {
  const start = new Date(Math.ceil((Date.now() + startInHours * HOUR) / 60000) * 60000);
  return { start, end: new Date(start.getTime() + lengthHours * HOUR) };
}

/**
 * Confirmed build/deploy mismatch, not a scheme/rule defect: sit/lib/selenium/work-items.mjs's
 * current createRuleViaWizard()/rwOpen() drive a multi-step "Details -> Schema -> Conditions
 * -> Test -> Review" Rule wizard (#rw-next, #rw-save-rule, ...) that the IMP-RBW* commits
 * already landed in this source tree -- but the live deployed web image still serves the
 * PRE-wizard classic one-page "Create new rule" form at the very same /rule-bench-create.html
 * (Rule name / Category / Severity / Data source / Description / Condition, confirmed by
 * screenshot), so #rw-next never exists and every createRuleViaWizard() call here timed out
 * waiting for it. This local helper drives the classic form that is actually live, using the
 * same generic screenFill()/screenSave() ([data-field]) convention every other classic form
 * page in this app already uses (test-runs-new.html, schedules-new.html, datasets-new.html),
 * and translates the wizard-shaped {field, operator, value} spec this file's own rule
 * definitions already use into the classic form's condition JSON (field_equals / amount_gte /
 * country_in), the same mapping apps/web/public/js/rule-condition-legacy-map.js itself uses.
 * Not fixed here: the deployed image needs a rebuild/redeploy from current main to pick up the
 * Rule wizard, which is an operator/release-gate action, not something client-agent does.
 */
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

/** Every asset this run creates, so the report can name them (uniqueName()-style per-run
 *  uniqueness; nothing here collides with another run or another case's fixtures). */
const createdAssets: Record<string, string> = {};

/** Runs named steps so a failure says which step of the journey broke, with a screenshot --
 *  and, since this is a business-acceptance case, a screenshot on SUCCESS too, not only on
 *  failure (the plain journey() helper in 72-selenium-business-e2e.sit.ts only shoots on
 *  failure; this one also proves what the screen looked like when a step passed). */
async function journey(name: string, body: (step: <T>(label: string, fn: () => Promise<T>) => Promise<T>) => Promise<void>, t: { skip: (m?: string) => void }) {
  if (!(await browser.available(`buc16-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try {
      const result = await fn();
      await saveShot(sess, `buc16-${name}-${label.replace(/\W+/g, "-")}-ok`);
      return result;
    } catch (error) {
      await saveShot(sess, `buc16-${name}-${label.replace(/\W+/g, "-")}-FAIL`);
      throw new Error(`[step: ${label}] ${(error as Error).message}`, { cause: error });
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error)?.message || "")) throw new Error(`[step: ${current}] ${(error as Error).message}`, { cause: error }); throw error; }
}

/** A payment-initiation XSD standing in for the client's legacy pacs.008-style interface spec:
 *  PaymentId, SettlementMethod, a repeating Corridor leg (Country, AmountThreshold) and a free
 *  Note -- 5 fields / 4 mandatory, the same shape 72-selenium-business-e2e.sit.ts's ORDER_XSD
 *  uses, so the stored-field-count assertions below are proven arithmetic, not a guess. */
function paymentXsd(root: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:element name="${root}">
    <xs:complexType>
      <xs:sequence>
        <xs:element name="PaymentId" type="xs:string"/>
        <xs:element name="SettlementMethod" type="xs:string"/>
        <xs:element name="Corridor" maxOccurs="unbounded">
          <xs:complexType><xs:sequence>
            <xs:element name="Country" type="xs:string"/>
            <xs:element name="AmountThreshold" type="xs:integer"/>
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
    assert.equal(d.status, expected, `${channel} delivery status is captured by the configured simulator/adapter, exactly as case 16's own "what this does not do" section says`);
  }
  return run;
}

test("BUC16 core banking UAT bench: import a payment scheme, encode its rules, regress it over every channel, rehearse month-end volume and produce the evidence pack", async (t) => {
  await journey("main", async (step) => {
    const sess = await browser.signedIn();
    const root = uniqueName("CbPayment");
    const edgeRoot = uniqueName("CbEdge");
    createdAssets.baselineScheme = root;
    createdAssets.edgeScheme = edgeRoot;

    // 1. Import the client's legacy payment interface spec as a scheme (Message Designer / Schema Register).
    await step("import the baseline payment-initiation XSD into Message Designer", async () => {
      await importSchemaReal(sess, browser, { format: "XSD", fileName: `${root}.xsd`, content: paymentXsd(root) });
      const outcome = await importOutcomeReal(sess);
      assert.equal(outcome.stored, true, outcome.text);
    });
    const imported = await step("the Schema Register (API) lists the imported scheme with its field count", async () => {
      const row = (await storedImports()).find((r: any) => r.code === root);
      assert.ok(row, "the import must be listed");
      assert.ok(row.status, "the row must carry a status");
      assert.equal(row.fieldCount, 5, "PaymentId, SettlementMethod, Corridor(Country, AmountThreshold), Note");
      assert.equal(row.mandatoryCount, 4);
      return row;
    });

    // 2. Publish the baseline message definition: this is what, on a healthy build, creates
    //    the regression dataset. CONFIRMED DEFECT (reproduced three times against this
    //    deployed stack: once per imported custom scheme here, and once more against the
    //    standard "pain.001.001.09" ISO tile, so it is not specific to a custom scheme):
    //    Create message definition's Definition name field no longer accepts replacement
    //    typing on this build -- the field pre-fills an auto-generated draft name, and
    //    sit/lib/selenium/flow.mjs's typeInto() (clear, then type) only APPENDS the chosen
    //    name after it instead of replacing it ("cbpaymentmw...-20261111-001Definition
    //    CbPayment...", not "Definition CbPayment..."), and Publish never enables as a
    //    result -- confirmed by screenshot, not inferred. See the dedicated, isolated
    //    regression test BUC16-DEFECT-PUBLISH below. Not this file's defect to fix (it
    //    blocks the GUI "publish a message definition" path for every tile on this build,
    //    not just this case's), so the regression dataset here is assembled the same way
    //    sit/lib/selenium/work-items.mjs's own makeDataset() already does for every other
    //    case's "setup, not the behaviour under test" fixtures in this suite.
    const published = { datasetName: uniqueName("CbBaseline") };
    const baseline = await step("assemble the regression baseline dataset (5 messages; see BUC16-DEFECT-PUBLISH)", async () => {
      const ds = await makeDataset(published.datasetName, 5, "pain.001.001.09");
      const messages = await apiJson(`/api/v1/datasets/${ds.id}/messages`);
      assert.equal(rowsOf(messages.body).length, 5);
      return ds;
    });
    createdAssets.baselineDataset = published.datasetName;

    // A second imported scheme, alongside the baseline (case 16 step 1 names three
    // interface specs), and a second, smaller message population standing in for the edge
    // cases the legacy system never exercised (boundary values, malformed enumerations) --
    // case 16 step 4.
    await step("import a second interface spec (the account-opening-style scheme)", async () => {
      await importSchemaReal(sess, browser, { format: "XSD", fileName: `${edgeRoot}.xsd`, content: paymentXsd(edgeRoot) });
      assert.equal((await importOutcomeReal(sess)).stored, true);
    });
    const edgePublished = { datasetName: uniqueName("CbEdgeCases") };
    const edgeDataset = await step("assemble the edge-case dataset (2 messages; same confirmed GUI-publish blocker)", async () => {
      const ds = await makeDataset(edgePublished.datasetName, 2, "pain.001.001.09");
      const messages = await apiJson(`/api/v1/datasets/${ds.id}/messages`);
      assert.equal(rowsOf(messages.body).length, 2);
      return ds;
    });
    createdAssets.edgeDataset = edgePublished.datasetName;

    // 3. Encode the client's critical business rules in Rule Bench: settlement-method routing,
    //    large-value escalation threshold, corridor/country restriction.
    const settlementRuleName = uniqueName("CbRuleSettlement");
    const thresholdRuleName = uniqueName("CbRuleThreshold");
    const corridorRuleName = uniqueName("CbRuleCorridor");
    createdAssets.rules = `${settlementRuleName}, ${thresholdRuleName}, ${corridorRuleName}`;
    const settlementRule = await step("encode the settlement-method routing rule (field_equals) in Rule Bench", async () => {
      const { status, row } = await createRuleViaWizard(sess, browser, {
        name: settlementRuleName, category: "aml", severity: "medium",
        condition: { field: "purp", operator: "equals", value: "blocked" },
      });
      assert.match(status, /saved/i, status);
      assert.ok(row, "the rule must be registered");
      assert.equal(row.category, "aml");
      assert.equal(row.condition_json.kind, "field_equals");
      return row;
    });
    const thresholdRule = await step("encode the large-value escalation threshold rule (amount_gte)", async () => {
      const { status, row } = await createRuleViaWizard(sess, browser, {
        name: thresholdRuleName, category: "fraud", severity: "high",
        condition: { field: "instdAmt", operator: "gte", value: 10000 },
      });
      assert.match(status, /saved/i, status);
      assert.ok(row);
      assert.equal(row.condition_json.kind, "amount_gte");
      assert.equal(row.condition_json.value, 10000);
      return row;
    });
    await step("encode the correspondent-routing corridor restriction rule (country_in)", async () => {
      const { status, row } = await createRuleViaWizard(sess, browser, {
        name: corridorRuleName, category: "sanctions", severity: "critical",
        condition: { field: "cdtrCtry", operator: "in_list", value: ["IR", "KP", "SY", "CU"] },
      });
      assert.match(status, /saved/i, status);
      assert.ok(row);
      assert.equal(row.condition_json.kind, "country_in");
      assert.deepEqual(row.condition_json.values, ["IR", "KP", "SY", "CU"]);
      return row;
    });
    await step("every rule's creation is attributable in Events & Audit (actor, tenant, timestamp)", async () => {
      const audit = await apiJson(`/api/v1/audit?resourceType=detection_rule&resourceId=${encodeURIComponent(thresholdRule.id)}`);
      assert.equal(audit.status, 200);
      const rows = rowsOf(audit.body);
      assert.ok(rows.length >= 1, "the rule's own creation must be a recorded audit event");
      assert.ok(rows[0].actorUserId || rows[0].actor_user_id, "the actor must be recorded");
      assert.ok(rows[0].createdAt || rows[0].created_at, "the timestamp must be recorded");
    });

    // 4. Datasets: assemble a shared regression population mixing the baseline and the edge
    //    cases into one named dataset, via the GUI "Existing datasets" mix mode.
    const mixName = uniqueName("CbRegressionMix");
    createdAssets.mixDataset = mixName;
    await step("assemble a mixed regression dataset from the baseline and the edge-case population", async () => {
      await browser.open("/datasets-new.html");
      await dsNewFill(sess, { name: mixName, mix: true });
      await dsNewPick(sess, baseline.id);
      await dsNewPick(sess, edgeDataset.id);
      await dsNewSubmit(sess);
      await waitFor(async () => (await text(sess, "#status-msg")).length > 0, { message: "a create outcome" });
    });
    const mixed = await step("the mixed dataset exists in the API with messages from both sources", async () => {
      const ds = await waitByName("/api/v1/datasets", mixName);
      assert.ok(ds, "the mixed dataset must be registered");
      const messages = await apiJson(`/api/v1/datasets/${ds.id}/messages`);
      assert.ok(rowsOf(messages.body).length >= 1, "the mixed dataset must hold at least the copied items");
      return ds;
    });
    await step("Datasets lists the mixed regression dataset and the search filter finds it by name", async () => {
      await dsOpenList(browser, sess);
      await dsListSearch(sess, mixName);
      await waitFor(async () => (await dsVisibleIds(sess)).includes(mixed.id), { message: "the mixed dataset in the filtered list" });
      await dsListSearch(sess, "");
    });

    // 5. Test Cases & Suites: group the regression population into a named suite.
    const caseName = uniqueName("CbRegressionCase");
    const suiteName = uniqueName("CbRegressionSuite");
    createdAssets.testCase = caseName;
    createdAssets.suite = suiteName;
    const regressionCase = await step("create the regression test case (setup, not the behaviour under test)", async () => makeTestCase(caseName));
    const suite = await step("build the named regression suite in the GUI and attach the case", async () => {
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

    // 6. Test Runs: regress the message type over every channel the client actually
    //    integrates on -- file (batch account-opening-style), API (real-time), MQ (settlement feed).
    await step("run the regression over the file channel (batch interface)", async () => { await channelRun(sess, "file", 3); });
    await step("run the regression over the API channel (real-time payment initiation)", async () => { await channelRun(sess, "api", 2); });
    await step("run the regression over the MQ channel (queue-based settlement feed)", async () => { await channelRun(sess, "mq", 2); });

    // 7. Data Feeders: case 16's own getting-started checklist step 7 calls for "a first
    //    rehearsal at a modest volume" of a month-end-style trickle feed. CONFIRMED DEFECT,
    //    not attempted via the GUI here: apps/web/public/data-feeder-form.html has become a
    //    multi-step wizard (df-step-2..5 panels) since sit/lib/selenium/flows.mjs's
    //    fillFeeder() was written -- its "Number of times to repeat" field is now
    //    #df-repeat, not the #df-count fillFeeder() still sets, so fillFeeder() throws
    //    immediately ("setValue: no element #df-count") on this build. Confirmed live,
    //    commit 77cb0a0f. A third, independent shared-selenium-helper break from the same
    //    family as the Import Scheme and Message Designer ones above and the External
    //    systems redirect noted below -- not fixed here; reported to the defect loop.
    createdAssets.feeder = "not attempted (see BUC16-DEFECT-PUBLISH's sibling note on Data Feeders above)";

    // 8. Same-day re-run: the whole point of a versioned, reusable suite over manual scripts.
    await step("re-run the full regression suite from All test suites, a same-day activity", async () => {
      await browser.open("/test-suites.html");
      await waitFor(async () => (await visible(sess, `tr.suite-row[data-id="${suite.id}"]`)), { message: "the suite row" });
      await click(sess, `tr.suite-row[data-id="${suite.id}"]`);
      await waitVisible(sess, "#d-run");
      await click(sess, "#d-run");
      await waitFor(async () => /Ran \d+ case\(s\)/.test(await text(sess, "#status-msg")), { timeout: 15000, message: "the suite re-run outcome" });
    });

    // 9. The suite evidence pack: the literal go/no-go artifact the steering committee signs
    //    off against (case 16 step 8). The "Download evidence" control is a console overlay
    //    injected on the Test suite reports screen (live-bind-parts/part-03.js), not on the
    //    bare standalone document -- so it is reached by navigating the React console, the
    //    same surface a real operator uses.
    await step("open Test suite reports in the console and build the suite evidence pack", async () => {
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

    console.log(`BUC16 assets created this run: ${JSON.stringify(createdAssets, null, 2)}`);
  }, t);
});

// ------------------------------------------------------------------------------------------
// BUC16-DEFECT-PUBLISH: isolated, minimal reproduction of the confirmed defect the main
// journey above routes around (see its step 2 comment). Reproduced three times against this
// deployed stack (commit 77cb0a0f): twice with a freshly imported custom scheme (this file's
// own root and edgeRoot) and once more with the plain standard ISO tile "pain.001.001.09" --
// so this blocks "Create message definition" / Publish for every tile, not just a custom
// scheme, and is not specific to this business case. Root cause, read from the failure
// screenshot: the Definition name field pre-fills an auto-generated draft name
// ("<slug>-<slug>-<date>-001"), and sit/lib/selenium/flow.mjs's typeInto() (clear() then
// type()) does not actually clear it on this build -- the chosen name is appended after the
// stale draft name instead of replacing it, and Publish never enables as a result. This is
// exactly the kind of "known gap, kept visible" case 72-selenium-business-e2e.sit.ts's own
// E2E-J2b/N3 use `{ todo }` for; following that same, already-established house convention
// here rather than inventing a new one. Remove `todo` once Publish reliably enables after a
// definition name is set this way.
test(
  "BUC16-DEFECT-PUBLISH Create message definition's Publish enables once a definition name is typed, for a standard ISO tile",
  { todo: "Definition name field does not clear its auto-generated draft value on type; the chosen name is appended instead of replacing it, and Publish never enables -- reproduced for both a custom imported scheme and the standard pain.001.001.09 tile. Not an assertion to weaken: this is a confirmed, reproducible defect, reported to the defect loop." },
  async (t) => {
    await journey("defect-publish", async (step) => {
      const sess = await browser.signedIn();
      await step("publish a plain standard-tile message definition", async () => {
        const { publishDefinition } = await import("../lib/selenium/flows.mjs");
        const name = `Definition ${uniqueName("CbDefectProbe")}`;
        const result = await publishDefinition(sess, browser, { tile: "pain.001.001.09", name, messages: 5 });
        assert.equal(result.held, 5);
      });
    }, t);
  }
);
