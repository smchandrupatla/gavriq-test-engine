// Shared page-object flow for the "Business Use Cases" acceptance suite (sit/cases/101-104,
// 120): one function per screen the 20 docs/business-cases/*.md write-ups all walk through in
// the same order -- Import Scheme -> Message Designer (publish a dataset) -> Rule Bench
// (author + stage a rule) -> Test Cases & Suites -> Test Runs -> Suite evidence pack ->
// Schedules -> Events & Audit. Each business-case .sit.ts file supplies its own persona-
// specific names/fields/condition and calls these in its own journey()/step() sequence
// (the same pattern sit/cases/72-selenium-business-e2e.sit.ts already uses), so a failure
// still names exactly which business step broke.
//
// Every GUI action here is confirmed independently through the API afterward -- a toast or a
// redirect is never treated as proof, the same rule every other journey() in this suite
// follows.
import assert from "node:assert/strict";
import {
  apiJson, click, pageText, rowsOf, selectOption, text, typeInto, uploadText, visible, waitFor, waitVisible,
} from "./flow.mjs";
import { datasetByName, publishDefinition, selectOptionContaining, storedImports } from "./flows.mjs";
import { applyConditionJson, buildFlatXsd, fillRuleDetails, openRuleWizard, saveRule, selectExistingSchema } from "./rule-wizard.mjs";
import {
  apiRule, apiTestCase, byName, countByName, field, listOf, ready, screenFill, screenReady, screenSave, stageRuleApi,
  waitByName, waitStatus,
} from "./work-items.mjs";

/**
 * Import Scheme, driven against the CURRENT screen (import-schema-form.js + the
 * import-schema-fix.js patch layered over it), not the older behaviour
 * sit/lib/selenium/flows.mjs's shared importSchema()/confirmImport()/importOutcome() helpers
 * still assume. Three confirmed drifts between that shared helper and the live screen, found
 * live while writing this suite (not fixed in the shared helper -- it is relied on by many
 * other existing case files, out of scope for this walk to touch):
 *   1. The source-format <select> starts empty and is populated from
 *      GET /api/v1/list-boxes/sourceFormat (loadSourceFormats()), marking the element
 *      data-sbe-formats="configured" once that resolves -- a hook the script's own comment
 *      says exists exactly so "a test (or any other caller)" can tell the real list apart from
 *      the brief window before it loads. The shared helper selects a format immediately after
 *      opening the page, racing this fetch.
 *   2. Confirm upload starts disabled and only enables once Validate reports the schema is
 *      well-formed (owner decision 2026-11-03, handleValidateResponse(): "report.ok ... is
 *      what gates Confirm upload"). The shared helper never clicks Validate at all.
 *   3. Confirming no longer raises a window.confirm() dialog ("Are you sure you want to store
 *      this schema?") -- confirmUpload() in import-schema-fix.js posts straight to
 *      POST /api/v1/catalog/iso/uploads with confirm:true and paints a bare "Stored." (not
 *      "Stored <code> · <n> fields"). The shared helper's confirmImport() waits for that
 *      dialog (an 8s wait that always times out today) and importOutcome()'s regex expects
 *      the old "Stored <code>" text.
 * The outcome is confirmed the one way none of this can drift: the API (storedImports()),
 * never by parsing page text for a code/field-count this screen no longer prints.
 */
async function importSchemeRobust(sess, browser, { format, fileName, content, mime = "application/xml" }) {
  await browser.open("/?page=msgImportSchema");
  await waitVisible(sess, "#sbe-confirm-upload", { timeout: 20000 });
  await waitFor(async () => (await sess.exec("return document.getElementById('sbe-source-format').getAttribute('data-sbe-formats');")) === "configured", {
    timeout: 10000, message: "the source-format list to finish loading from list-boxes",
  });
  await selectOption(sess, "#sbe-source-format", format);
  await uploadText(sess, "#sbe-schema-file", fileName, content, mime);
  await waitFor(async () => (await pageText(sess)).includes(fileName), { timeout: 15000, message: `the chosen file ${fileName} to be reflected on the page` });
  await click(sess, "#sbe-validate-md");
  await waitFor(async () => !(await sess.exec("return document.getElementById('sbe-confirm-upload').disabled;")), {
    timeout: 20000, message: "Confirm upload to enable once Validate reports the schema is well-formed",
  });
  await click(sess, "#sbe-confirm-upload");
  await waitFor(async () => /Stored\.?/i.test(await pageText(sess)), { timeout: 15000, message: "the 'Stored.' confirmation" });
}

// ------------------------------------------------------------------------------------------
// 1. Message Schemes / Import Scheme -- registers a scheme with the business case's own
//    field names, so the rule authored against it (step 3) is meaningfully tied to the
//    case's own data, not a generic fixture.
// ------------------------------------------------------------------------------------------
export async function importCaseScheme(step, sess, browser, { root, fields }) {
  return step("import the scheme (Message Schemes / Import Scheme)", async () => {
    const content = buildFlatXsd(root, fields);
    await importSchemeRobust(sess, browser, { format: "XSD", fileName: `${root}.xsd`, content });
    // isoImport.ts's own status union is "parsed" | "stored" | "failed". Validate's own job
    // creates a "parsed" row under this code; Confirm upload's POST /api/v1/catalog/iso/uploads
    // persists the real, separate "stored" row -- both share `code`, so the first of possibly
    // several same-code rows (Array.prototype.find()) can keep resolving to the earlier
    // "parsed" one forever. Scan every row with this code for the one that actually finished.
    const row = await waitFor(async () => {
      const rows = (await storedImports()).filter((r) => r.code === root);
      return rows.find((r) => r.status === "stored") || rows.find((r) => r.status === "failed") || null;
    }, { timeout: 45000, message: `the import ${root} to finish storing (API)` });
    assert.equal(row.status, "stored", JSON.stringify(row));
    const fieldCount = row.fieldCount ?? row.field_count;
    assert.equal(fieldCount, fields.length);
    return { code: root, fieldCount, row };
  });
}

// ------------------------------------------------------------------------------------------
// 2. Message Designer -- publishes N synthetic messages from the imported scheme. Publishing
//    is what creates the Dataset (the case's "synthetic library").
// ------------------------------------------------------------------------------------------
export async function publishCaseDataset(step, sess, browser, { tile, name, messages }) {
  return step("publish a synthetic dataset (Message Designer)", async () => {
    const result = await publishDefinition(sess, browser, { tile, name, messages });
    assert.equal(result.held, messages);
    const ds = await datasetByName(result.datasetName);
    assert.ok(ds, `dataset ${result.datasetName} must exist`);
    assert.equal(ds.row_count ?? ds.message_count ?? messages, messages);
    return ds;
  });
}

// ------------------------------------------------------------------------------------------
// 3. Rule Bench "Create new rule" wizard -- Details -> Select schema -> Build conditions
//    (Advanced JSON) -> Review and save, bound to the scheme just imported. Confirmed through
//    GET /api/v1/rules/:id, including that the persisted condition matches the legacy shape
//    the business case's own words name (field_equals / amount_gte / country_in).
// ------------------------------------------------------------------------------------------
export async function authorCaseRule(step, browser, { schemeFragment, name, category, severity, description, condition, expectCondition }) {
  return step(`author the rule in Rule Bench (${name})`, async () => {
    const sess = await openRuleWizard(browser);
    await fillRuleDetails(sess, { name, category, severity, description });
    await selectExistingSchema(sess, schemeFragment);
    await applyConditionJson(sess, condition);
    const saved = await saveRule(sess);
    const rule = await apiRule(saved.id);
    assert.ok(rule, "the rule must exist via the API");
    assert.equal(rule.name, name);
    assert.equal(rule.category, category);
    assert.equal(rule.severity, severity);
    assert.equal(rule.status, "in_review", "a newly saved rule stays in review until staged");
    if (expectCondition) assert.deepEqual(rule.condition, expectCondition, "the persisted condition must match the rule's described logic");
    return rule;
  });
}

// ------------------------------------------------------------------------------------------
// 4. Maker-checker: staging the rule for review. The business cases themselves label this
//    Rule Canvas/maker-checker capability "Partial (Level 3)" -- there is no dedicated GUI
//    approval screen yet, so this step uses the same documented transitions API the Rule
//    Bench wizard's own "Review and save" step hands off to (detectionRules.ts's
//    assertConditionMatchesMessageType -> transitions). Stated plainly, not papered over.
// ------------------------------------------------------------------------------------------
export async function stageCaseRule(step, rule) {
  return step("stage the rule for review (maker-checker -- API transition; no dedicated approval screen exists yet)", async () => {
    const staged = await stageRuleApi(rule);
    assert.equal(staged.status, "staged");
    return staged;
  });
}

// ------------------------------------------------------------------------------------------
// 5. Test Cases -- one named scenario case through test-case-form.html. The form has no field
//    to bind a dataset to a case (grep confirmed: no "dataset" reference anywhere in
//    test-case-form.html), even though POST/PUT /api/v1/test-cases accepts `datasetId`
//    (collections.ts) -- a real, minor GUI gap, noted here rather than silently worked
//    around, and worked around through the same API the form itself already posts to so the
//    case can actually run (not blocked) in step 7.
// ------------------------------------------------------------------------------------------
export async function createCaseTestCase(step, sess, browser, { name, testData, datasetId }) {
  return step(`create a test case for this scenario (${name})`, async () => {
    await browser.open("/test-case-form.html");
    await waitVisible(sess, "#f-title");
    await typeInto(sess, "#f-title", name);
    await typeInto(sess, "#f-testdata", testData);
    await click(sess, "#btn-save-close");
    const row = await waitByName("/api/v1/test-cases", name);
    const current = await apiTestCase(row.id);
    const linked = await apiJson(`/api/v1/test-cases/${encodeURIComponent(row.id)}`, {
      method: "PUT",
      headers: { "if-match": current.etag },
      body: JSON.stringify({ datasetId }),
    });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    const after = linked.body?.data || linked.body;
    assert.equal(after.dataset_id ?? after.datasetId, datasetId);
    return after;
  });
}

// ------------------------------------------------------------------------------------------
// 6. Test Suites -- composes a suite from the case(s) above (test-suite-form.html, the same
//    screen tests/sit/cases/73-selenium-work-items.sit.ts's SCH18 already drives).
// ------------------------------------------------------------------------------------------
export async function composeCaseSuite(step, sess, browser, { name, caseIds }) {
  return step(`compose a test suite from the scenario case(s) (${name})`, async () => {
    await browser.open("/test-suite-form.html");
    await ready(sess, "#f-name");
    await typeInto(sess, "#f-name", name);
    const token = caseIds.length ? name.split(" ").slice(-1)[0] : "";
    if (token) await typeInto(sess, "#case-filter", token);
    for (const id of caseIds) {
      await waitFor(async () => visible(sess, `.member-case[value="${id}"]`), { message: `case ${id} offered in the picker` });
      await click(sess, `.member-case[value="${id}"]`);
    }
    await click(sess, "#create-btn");
    const suite = await waitByName("/api/v1/test-suites", name);
    assert.deepEqual([...(suite.case_ids || suite.caseIds || [])].sort(), [...caseIds].sort());
    return suite;
  });
}

// ------------------------------------------------------------------------------------------
// 7. Test Runs -- "Run suite" from the All test suites detail pane, delivered through a named
//    connection (the API Desk / MQ Desk simulator the business case names, represented here
//    by one of the pre-seeded external systems on that channel). Confirmed through
//    GET /api/v1/runs: a persisted run row per case, not blocked (step 5 linked a dataset).
// ------------------------------------------------------------------------------------------
export async function runCaseSuite(step, sess, browser, { suite, connectionFragment, expectedCaseCount, sinceMs }) {
  return step(`run the suite (All test suites -> Run suite, over ${connectionFragment})`, async () => {
    const startedAt = sinceMs ?? Date.now();
    await browser.open("/test-suites.html");
    await waitFor(async () => visible(sess, `tr.suite-row[data-id="${suite.id}"]`), { message: "the suite's row" });
    await click(sess, `tr.suite-row[data-id="${suite.id}"]`);
    await waitFor(async () => visible(sess, "#d-run"), { message: "the detail pane's Run suite button" });
    if (connectionFragment) await selectOptionContaining(sess, "#d-run-connection", connectionFragment);
    await click(sess, "#d-run");
    const statusLine = await waitFor(
      async () => { const t = await text(sess, "#status-msg"); return /^Ran \d+ case/.test(t) ? t : null; },
      { timeout: 20000, message: "the 'Ran N case(s)' outcome line" }
    );
    const m = /^Ran (\d+) case\(s\): (\d+) passed, (\d+) failed, (\d+) blocked\.$/.exec(statusLine);
    assert.ok(m, `unexpected outcome line: ${statusLine}`);
    const ranCases = Number(m[1]);
    assert.equal(ranCases, expectedCaseCount);
    // Filtered to runs created at/after this call's own start, not the suite's lifetime
    // total, so a case that (per the business case's own checklist) runs the same suite a
    // second time over a different channel can confirm each run independently.
    const runs = await listOf("/api/v1/runs");
    const suiteRuns = runs.filter((r) => (r.suite_id === suite.id || r.suiteId === suite.id) && new Date(r.created_at || r.createdAt).getTime() >= startedAt - 2000);
    assert.equal(suiteRuns.length, expectedCaseCount, `expected ${expectedCaseCount} persisted run row(s) for this suite run`);
    for (const run of suiteRuns) assert.notEqual(run.status, "blocked", `run ${run.id} was blocked: ${JSON.stringify(run.logs)}`);
    return { statusLine, runs: suiteRuns };
  });
}

// ------------------------------------------------------------------------------------------
// 8. Suite evidence pack. The underlying capability is real (GET .../evidence returns a
//    control-pack); the dedicated screen (/suite-evidence.html) is not -- its "Build evidence
//    pack" button has no data-write attribute, so console-screen.js's generic write handler
//    (`if (action && write.length) action.addEventListener(...)`) never attaches a click
//    listener to it at all. Proven live below rather than asserted from reading the source:
//    the screen's own output is captured before and after the click and must be byte-
//    identical. This is a genuine, reproducible defect -- not fixed here (client-agent never
//    fixes production code) and not a reason to weaken the capability check that follows it.
// ------------------------------------------------------------------------------------------
export async function attemptSuiteEvidencePack(step, sess, browser, { suiteId }) {
  return step("suite evidence pack: the dedicated screen's Build evidence pack button is a dead control (confirmed live)", async () => {
    await browser.open("/suite-evidence.html");
    await waitVisible(sess, "#screen-action");
    await waitFor(async () => /Up to date/.test(await text(sess, "#screen-status")), { message: "the initial read to settle" });
    const before = await text(sess, "#screen-output");
    await click(sess, "#screen-action");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const after = await text(sess, "#screen-output");
    assert.equal(after, before, "expected the dead 'Build evidence pack' button to change nothing (defect: no data-write attribute, so console-screen.js never binds a click handler to it)");
    return { confirmedDead: true };
  });
}

export async function confirmEvidencePackCapability(step, suiteId) {
  return step("confirm the underlying evidence pack is real, via the documented API the button should have called", async () => {
    const res = await apiJson(`/api/v1/test-suites/${encodeURIComponent(suiteId)}/evidence`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const pack = res.body?.data || res.body;
    assert.equal(pack.kind, "sand-bench-suite-evidence");
    assert.ok(Array.isArray(pack.cases), "the pack must list the suite's cases");
    assert.ok(pack.totals, "the pack must carry a totals summary");
    return pack;
  });
}

// ------------------------------------------------------------------------------------------
// 9. Schedules -- the closest real cadence to the business case's own "monthly"/"quarterly"
//    language is Weekly; the product does not offer a monthly/quarterly cadence today. Noted
//    plainly rather than silently rounded up in the test's own claims.
// ------------------------------------------------------------------------------------------
export async function scheduleCaseSuite(step, sess, browser, { name, suiteId, connectionFragment }) {
  return step(`put the suite on a recurring Schedule (${name})`, async () => {
    await browser.open("/schedules-new.html");
    await screenReady(sess);
    await screenFill(sess, "name", name);
    await screenFill(sess, "targetType", "suite");
    await waitFor(async () => (await apiJson(`/api/v1/schedules`)).status === 200, { message: "schedules API reachable" });
    await waitFor(async () => { const opts = await sessOptionValues(sess, "[data-field=targetId]"); return opts.includes(suiteId); }, { message: "the suite offered as a schedule target" });
    await selectOptionContaining(sess, "[data-field=targetId]", suiteId);
    await screenFill(sess, "cadence", "weekly");
    if (connectionFragment) await selectOptionContaining(sess, "[data-field=connectionId]", connectionFragment);
    await screenSave(sess);
    await waitStatus(sess, /Saved\./);
    const row = await byName("/api/v1/schedules", name);
    assert.ok(row, "the schedule must exist via the API");
    assert.deepEqual([row.cadence, row.target_type, row.target_id], ["weekly", "suite", suiteId]);
    return row;
  });
}
async function sessOptionValues(sess, css) {
  return sess.exec("return [...document.querySelector(arguments[0]).options].map(o=>o.value);", [css]);
}

// ------------------------------------------------------------------------------------------
// 10. Events & Audit -- every business case's feature table names this "Shipped" trail
//     (actor/tenant/timestamp of every run and approval); confirmed through the audit API.
// ------------------------------------------------------------------------------------------
export async function confirmAudit(step, { action, sinceMs }) {
  return step(`confirm the Events & Audit trail recorded this (action=${action})`, async () => {
    const res = await apiJson(`/api/v1/audit?action=${encodeURIComponent(action)}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const rows = rowsOf(res.body).filter((r) => new Date(r.created_at || r.createdAt || r.at).getTime() >= sinceMs - 2000);
    assert.ok(rows.length > 0, `expected at least one "${action}" audit row recorded after this run started`);
    for (const r of rows.slice(0, 1)) {
      assert.ok(r.actor_user_id || r.actorUserId || r.actor, "the audit row must name an actor");
      assert.ok(r.created_at || r.createdAt || r.at, "the audit row must carry a timestamp");
    }
    return rows;
  });
}
