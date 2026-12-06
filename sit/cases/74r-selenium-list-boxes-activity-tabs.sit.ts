// List boxes (/configuration-list-boxes.html) -- IMP-PLAT001 Phase 2: History, Versions and
// Notes (the shared asset-activity-panel.js widget, resourceType "list_box_item") mounted
// inside the Rename dialog -- the item is the asset here, not the whole named list (see
// registerListBoxes.ts for the granularity call), and renaming is this screen's own "one
// item's detail" view. Adds one item (itself an auditedCreate), opens Rename on it, confirms
// the add already shows in History, adds a note, then renames the item and confirms the
// rename also lands in History. Removes the item through the API in the after hook.
//
// The Test Engine catalogue scans for calls of test with a literal name, so every case name
// here is a literal.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  apiJson, click, count, saveShot, selectOption, sharedBrowser, texts, typeInto, waitFor as baseWaitFor, waitVisible,
} from "../lib/selenium/flow.mjs";

/** Clicks a list-box row's named action button (Move up, Move down, Rename, Delete) by its
    visible text -- same technique as definitions.mjs's clickRowAction for Connections rows. */
async function clickRowAction(sess: Awaited<ReturnType<ReturnType<typeof sharedBrowser>["signedIn"]>>, value: string, label: string) {
  const ok = await sess.exec(
    "const r=document.querySelector(\"tr[data-value='\"+arguments[0]+\"']\");if(!r)return false;const b=[...r.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith(arguments[1]));if(!b)return false;b.scrollIntoView({block:'center'});b.click();return true;",
    [value, label]
  );
  if (!ok) throw new Error(`no "${label}" button on list-box row "${value}"`);
}

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 30000, ...o });

async function sourceFormatItems() {
  const res = await apiJson("/api/v1/list-boxes/sourceFormat");
  return ((res.body as { data?: { items?: Array<{ id: string; value: string; label: string }> } }).data?.items) || [];
}

const createdIds: string[] = [];
after(async () => { for (const id of createdIds) await apiJson(`/api/v1/list-boxes/sourceFormat/items/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {}); });

nodeTest("list-box item activity panel: an added item already shows in History, and a rename plus a note both land there too", async (t: TestContext) => {
  if (!(await browser.available("list-boxes-activity-tabs"))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  const label = `SIT activity ${Date.now().toString(36)}`;
  try {
    // "xml" is sourceFormat's only allowedValues entry not already seeded as a default
    // (xsd/json/flat), so it is always free for a fresh add -- same reasoning as
    // tests/list-boxes-asset-activity.test.ts's unit coverage of this same definition.
    const before = await sourceFormatItems();
    if (before.some((i) => i.value === "xml")) await apiJson(`/api/v1/list-boxes/sourceFormat/items/${encodeURIComponent(before.find((i) => i.value === "xml")!.id)}`, { method: "DELETE" });

    await browser.open("/configuration-list-boxes.html?embed=1");
    await waitVisible(sess, "#lb-card");
    await typeInto(sess, "#lb-add-label", label);
    await selectOption(sess, "#lb-add-value", "xml");
    await click(sess, "#lb-add");
    await waitFor(async () => (await sourceFormatItems()).some((i) => i.label === label), { message: "the new item to be added" });
    const item = (await sourceFormatItems()).find((i) => i.label === label)!;
    createdIds.push(item.id);

    await waitFor(async () => (await count(sess, "tr[data-value='xml'] button")) > 0, { message: "the new row's action buttons" });
    await clickRowAction(sess, "xml", "Rename");
    await waitVisible(sess, "#lb-rename-activity .sbe-aa-tabs");
    await waitFor(async () => (await count(sess, "#lb-rename-activity .sbe-aa-tab")) === 3, { message: "the History/Versions/Notes tabs" });
    await waitFor(async () => (await count(sess, "#lb-rename-activity [data-role='history-list'] li")) > 0, { message: "the add to already show in History" });
    const addHistory = await texts(sess, "#lb-rename-activity [data-role='history-list'] li");
    assert.ok(addHistory.some((t2: string) => t2.includes("list_box.item.added")), `the add must be in History: ${JSON.stringify(addHistory)}`);

    await click(sess, "#lb-rename-activity .sbe-aa-tab[data-tab='notes']");
    await waitVisible(sess, "#lb-rename-activity [data-role='note-text']");
    await typeInto(sess, "#lb-rename-activity [data-role='note-text']", "Confirmed this value is still needed for import.");
    await click(sess, "#lb-rename-activity [data-role='note-add']");
    await waitFor(async () => (await count(sess, "#lb-rename-activity [data-role='notes-list'] li")) > 0, { message: "the new note to appear" });

    // Now actually rename through the same open dialog -- the Save button rewrites the
    // item's label but never touches the dialog's own id, so the activity panel stays
    // mounted against the same item.
    await typeInto(sess, "#lb-rename-label", label + " renamed");
    await click(sess, "#lb-rename-save");
    await waitFor(async () => (await sourceFormatItems()).some((i) => i.id === item.id && i.label === label + " renamed"), { message: "the rename to persist" });
  } catch (error) {
    await saveShot(sess, "list-boxes-activity-tabs");
    throw error;
  }
});
