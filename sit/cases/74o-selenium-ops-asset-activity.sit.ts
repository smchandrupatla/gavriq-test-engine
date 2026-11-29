// IMP-PLAT001 (Universal History, Notes & Versioning, Jira KAN-1769): proves the shared
// asset-activity-panel.js widget actually works end to end, through the real deployed GUI,
// for the three asset types this rollout wires onto registerAssetActivityRoutes() without a
// dedicated per-record detail page -- runs, schedules and reports. Each of their list screens
// (test-runs-all.html, schedules-all.html, reports-all.html) gets asset-activity-launcher.js's
// own per-row "History & notes" toggle instead (see that file's header comment for why).
// Mirrors 74m's (Scheme Definitions) and 73's (Test Runs / Rule Bench) pattern: drive the
// real page through Selenium, then confirm the outcome independently through the API.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { apiJson, saveShot, sharedBrowser, uniqueName, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 20000, ...o });

const TYPE = "pain.001.001.09";

/**
 * Opens `page`, waits for asset-activity-launcher.js's own list panel to have rendered a row
 * for `id`, clicks that row's "History & notes" toggle, switches the mounted panel to its
 * Notes tab, submits `noteText`, and waits for the panel's own "Note added." confirmation.
 */
async function addNoteThroughLauncher(sess: any, page: string, id: string, noteText: string) {
  await browser.open(page);
  await waitFor(() => sess.exec(
    "return !!document.querySelector(`#asset-activity-launcher tr[data-record-id=\"${arguments[0]}\"]`);", [id]
  ), { message: `a row for ${id} in the asset-activity-launcher panel` });
  await sess.exec(
    "document.querySelector(`#asset-activity-launcher tr[data-record-id=\"${arguments[0]}\"] button`).click();", [id]
  );
  await waitFor(() => sess.exec(
    "return !!document.querySelector(`#asset-activity-launcher tr[data-record-id=\"${arguments[0]}\"] + tr .sbe-aa-tabs`);", [id]
  ), { message: "the SbeAssetActivity widget to mount for that row" });
  await sess.exec(
    "document.querySelector(`#asset-activity-launcher tr[data-record-id=\"${arguments[0]}\"] + tr [data-tab=\"notes\"]`).click();", [id]
  );
  await sess.exec(
    "document.querySelector(`#asset-activity-launcher tr[data-record-id=\"${arguments[0]}\"] + tr [data-role=\"note-text\"]`).value = arguments[1];", [id, noteText]
  );
  await sess.exec(
    "document.querySelector(`#asset-activity-launcher tr[data-record-id=\"${arguments[0]}\"] + tr [data-role=\"note-add\"]`).click();", [id]
  );
  await waitFor(() => sess.exec(
    "return (document.querySelector(`#asset-activity-launcher tr[data-record-id=\"${arguments[0]}\"] + tr [data-role=\"notes-status\"]`)||{}).textContent;", [id]
  ).then((t: unknown) => t === "Note added."), { message: "the panel's own 'Note added.' confirmation" });
}

async function historyIncludesNote(basePath: string, id: string, noteText: string) {
  const res = await apiJson(`${basePath}/${encodeURIComponent(id)}/history`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const entries = (res.body as { data?: Array<{ action: string; detail?: { text?: string } }> }).data || [];
  return entries.some((e) => e.action === "note.added" && e.detail?.text === noteText);
}

nodeTest("OA1 a note added through All test runs' History & notes toggle reaches GET /api/v1/runs/:id/history", async (t: TestContext) => {
  if (!(await browser.available("ops-asset-activity-runs"))) { t.skip(browser.reason); return; }

  const created = await apiJson("/api/v1/runs", { method: "POST", body: JSON.stringify({ messageTypeCode: TYPE, count: 1, channel: "file" }) });
  assert.equal(created.status, 202, JSON.stringify(created.body));
  const runId = (created.body as { runId: string }).runId;
  const note = `SIT note ${uniqueName("run")}`;

  const sess = await browser.signedIn();
  try {
    await addNoteThroughLauncher(sess, "/test-runs-all.html", runId, note);
    assert.ok(await historyIncludesNote("/api/v1/runs", runId, note), "the note must be readable back from the run's own history");
  } catch (error) {
    await saveShot(sess, "ops-asset-activity-runs");
    throw error;
  }
});

nodeTest("OA2 a note added through All schedules' History & notes toggle reaches GET /api/v1/schedules/:id/history", async (t: TestContext) => {
  if (!(await browser.available("ops-asset-activity-schedules"))) { t.skip(browser.reason); return; }

  const testCase = await apiJson("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: uniqueName("OaScheduleCase") }) });
  assert.equal(testCase.status, 200, JSON.stringify(testCase.body));
  const caseId = (testCase.body as { id: string }).id;
  const created = await apiJson("/api/v1/schedules", { method: "POST", body: JSON.stringify({ name: uniqueName("OaSchedule"), cadence: "weekly", targetType: "test_case", targetId: caseId }) });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const scheduleId = (created.body as { id: string }).id;
  const note = `SIT note ${uniqueName("sch")}`;

  const sess = await browser.signedIn();
  try {
    await addNoteThroughLauncher(sess, "/schedules-all.html", scheduleId, note);
    assert.ok(await historyIncludesNote("/api/v1/schedules", scheduleId, note), "the note must be readable back from the schedule's own history");
  } catch (error) {
    await saveShot(sess, "ops-asset-activity-schedules");
    throw error;
  } finally {
    await apiJson(`/api/v1/schedules/${encodeURIComponent(scheduleId)}`, { method: "DELETE" });
  }
});

nodeTest("OA3 a note added through All reports' History & notes toggle reaches GET /api/v1/reports/:id/history", async (t: TestContext) => {
  if (!(await browser.available("ops-asset-activity-reports"))) { t.skip(browser.reason); return; }

  const created = await apiJson("/api/v1/reports", { method: "POST", body: JSON.stringify({ title: uniqueName("OaReport"), kind: "functional" }) });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const reportId = (created.body as { id: string }).id;
  const note = `SIT note ${uniqueName("rep")}`;

  const sess = await browser.signedIn();
  try {
    await addNoteThroughLauncher(sess, "/reports-all.html", reportId, note);
    assert.ok(await historyIncludesNote("/api/v1/reports", reportId, note), "the note must be readable back from the report's own history");
  } catch (error) {
    await saveShot(sess, "ops-asset-activity-reports");
    throw error;
  }
});
