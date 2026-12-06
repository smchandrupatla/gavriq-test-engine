// Naming conventions (/naming.html) -- IMP-PLAT001 Phase 2: History, Versions and Notes (the
// shared asset-activity-panel.js widget, resourceType "naming_pattern", resourceId = the
// selected Kind) mounted below the Save form, re-scoped whenever a different Kind is picked.
// Saves a pattern for "rule" (an auditedCreate or auditedUpdate, never the dry-run preview),
// confirms the panel shows the save in History, then switches Kind to "dataset" and confirms
// the panel re-mounted against the new kind's own (separate) timeline, then adds a note.
//
// The Test Engine catalogue scans for calls of test with a literal name, so every case name
// here is a literal.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  apiJson, click, count, saveShot, selectOption, sharedBrowser, texts, typeInto, value,
  waitFor as baseWaitFor, waitVisible,
} from "../lib/selenium/flow.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 30000, ...o });

after(async () => {
  // Returns both kinds this case touches back to their built-in default, so a later run of
  // this same case (or another suite reading /api/v1/naming) never sees SIT-run leftovers.
  for (const kind of ["rule", "dataset"]) await apiJson(`/api/v1/naming/${kind}`, { method: "DELETE" }).catch(() => {});
});

nodeTest("naming conventions activity panel: saving a pattern shows in History, and the panel re-scopes when Kind changes", async (t: TestContext) => {
  if (!(await browser.available("naming-activity-tabs"))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  const pattern = `RUL-{category}-{date}-sit${Date.now().toString(36)}`;
  try {
    await browser.open("/naming.html?embed=1");
    await waitVisible(sess, "select[data-field='kind']");
    await selectOption(sess, "select[data-field='kind']", "Rule");
    await typeInto(sess, "#pattern-input", pattern);
    await click(sess, "#screen-action");
    await waitFor(async () => (await value(sess, "#pattern-input")) === pattern, { message: "the save to settle" });

    await waitVisible(sess, "#naming-activity .sbe-aa-tabs");
    await waitFor(async () => (await count(sess, "#naming-activity .sbe-aa-tab")) === 3, { message: "the History/Versions/Notes tabs" });
    await waitFor(async () => (await count(sess, "#naming-activity [data-role='history-list'] li")) > 0, { message: "the save to appear in History" });
    const ruleHistory = await texts(sess, "#naming-activity [data-role='history-list'] li");
    assert.ok(ruleHistory.some((t2: string) => /naming\.(customized|updated)/.test(t2)), `Rule's History must show the save: ${JSON.stringify(ruleHistory)}`);

    // Switch Kind: a different asset (resourceId = "dataset"), so its timeline must not
    // carry Rule's entries over.
    await selectOption(sess, "select[data-field='kind']", "Dataset");
    await waitFor(async () => (await count(sess, "#naming-activity [data-role='history-list'] li")) === 0, { message: "Dataset's own (separate, so far empty) History" });

    await click(sess, "#naming-activity .sbe-aa-tab[data-tab='notes']");
    await waitVisible(sess, "#naming-activity [data-role='note-text']");
    await typeInto(sess, "#naming-activity [data-role='note-text']", "Checked the dataset naming pattern with the data team.");
    await click(sess, "#naming-activity [data-role='note-add']");
    await waitFor(async () => (await count(sess, "#naming-activity [data-role='notes-list'] li")) > 0, { message: "the new note to appear" });
  } catch (error) {
    await saveShot(sess, "naming-activity-tabs");
    throw error;
  }
});
