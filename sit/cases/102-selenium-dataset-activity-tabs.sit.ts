// Dataset detail drawer (datasets.html): History | Versions | Notes, end to end through the
// deployed GUI (IMP-PLAT001 Phase 1, Jira KAN-1769). Opens a dataset's detail panel, confirms
// its Activity section shows the create, renames the dataset so a real audited update exists,
// confirms a new History entry and a Version snapshot appear, then adds a note on the Notes tab
// and confirms it merges into the drawer's History exactly once. Mirrors
// 74m-selenium-scheme-definitions-activity-tabs.sit.ts's shape for the "scheme" resourceType,
// generalized to "dataset" and to the shared widget (asset-activity-panel.js).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { click, count, pageText, saveShot, sharedBrowser, waitFor } from "../lib/selenium/flow.mjs";
import { deleteDatasetApi, dsListSearch, dsOpenList, makeDataset, uniqueName } from "../lib/selenium/work-items.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

let datasetId: string | null = null;
after(async () => { if (datasetId) await deleteDatasetApi(datasetId); });

test("dataset detail drawer: History shows the create, a rename adds a new History entry and a Version, and a Notes-tab note merges into History once", async (t) => {
  if (!(await browser.available("dataset-activity-tabs"))) { t.skip(browser.reason); return; }

  const name = uniqueName("SitDsActivity");
  const d = await makeDataset(name, 3);
  datasetId = d.id;

  const sess = await browser.signedIn();
  try {
    await dsOpenList(browser, sess);
    await dsListSearch(sess, d.name);
    await click(sess, `#dataset-rows button[data-act=open][data-id="${d.id}"]`);
    await waitFor(async () => (await count(sess, "#d-activity")) === 1 && (await count(sess, "#d-activity .sbe-aa-tabs")) === 1, { message: "the shared History/Versions/Notes widget to mount in the Activity section" });

    // History is the default tab; the create is already in it with no click.
    await waitFor(async () => /dataset\.create/.test(await pageText(sess)), { message: "the create entry in History" });

    // Rename through the drawer's own Rename control: a real audited update now exists.
    await click(sess, "#d-rename");
    await waitFor(async () => (await sess.exec("return document.getElementById('d-rename-form').classList.contains('open');")) === true, { message: "the rename form to open" });
    await sess.exec("document.querySelector('#d-rename-input').value=arguments[0];document.querySelector('#d-rename-input').dispatchEvent(new Event('input',{bubbles:true}));", [`${name} renamed`]);
    await click(sess, "#d-rename-save");
    await waitFor(async () => /dataset\.update/.test(await pageText(sess)), { message: "the update entry in History after a rename" });

    // Versions: switch tabs and confirm at least one real snapshot is listed.
    await sess.exec("[...document.querySelectorAll('#d-activity .sbe-aa-tab')].find(b=>b.dataset.tab==='versions').click();");
    await waitFor(async () => (await count(sess, "#d-activity [data-panel='versions'] .sbe-aa-version")) > 0, { message: "at least one Version row" });

    // Notes: switch tabs, add a note through the real form, confirm it posts and merges into
    // History exactly once.
    await sess.exec("[...document.querySelectorAll('#d-activity .sbe-aa-tab')].find(b=>b.dataset.tab==='notes').click();");
    const noteText = `SIT dataset note ${Date.now().toString(36)}`;
    await waitFor(async () => (await count(sess, "#d-activity [data-role='note-text']")) === 1, { message: "the Add-note form" });
    await sess.exec("document.querySelector(\"#d-activity [data-role='note-text']\").value=arguments[0];", [noteText]);
    await sess.exec("document.querySelector(\"#d-activity [data-role='note-add']\").click();");
    await waitFor(async () => (await pageText(sess)).includes(noteText), { message: "the note to appear" });
    const inHistoryTab = await sess.exec(
      "return [...document.querySelectorAll(\"#d-activity [data-role='history-list'] li\")].filter(li=>li.textContent.includes(arguments[0])).length;",
      [noteText]
    );
    assert.equal(inHistoryTab, 1, "the note must appear exactly once in the History tab's own timeline");
    const inNotesTab = await sess.exec(
      "return [...document.querySelectorAll(\"#d-activity [data-role='notes-list'] li\")].filter(li=>li.textContent.includes(arguments[0])).length;",
      [noteText]
    );
    assert.equal(inNotesTab, 1, "the same note must also show on the Notes tab");
  } catch (error) {
    await saveShot(sess, "dataset-activity-tabs");
    throw error;
  }
});
