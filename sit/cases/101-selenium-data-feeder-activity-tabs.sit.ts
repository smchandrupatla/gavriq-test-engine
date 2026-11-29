// Data feeder detail (data-feeder-form.html): History | Versions | Notes, end to end through
// the deployed GUI (IMP-PLAT001 Phase 1, Jira KAN-1769). Creates a feeder, reopens it, confirms
// the Activity section's History tab already shows the create (registerAssetActivityRoutes()
// over assetActivity.ts, wired in registerDataFeeders.ts), edits the feeder so a real audited
// update exists, confirms it shows up as a new History entry and a Versions snapshot, then adds
// a note on the Notes tab and confirms it merges into History exactly once. Mirrors
// 74m-selenium-scheme-definitions-activity-tabs.sit.ts's shape for the "scheme" resourceType,
// generalized to "data_feeder" and to the shared widget (asset-activity-panel.js) rather than
// scheme's own hand-rolled tabs.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, count, pageText, saveShot, sharedBrowser, typeInto, waitFor } from "../lib/selenium/flow.mjs";
import { createDataset, getFeeder, openNewFeeder, openSavedFeeder, saveEdit, saveNew } from "../lib/selenium/feeder-nav.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

let feederId: string | null = null;
after(async () => {
  if (!feederId) return;
  const row = await getFeeder(feederId);
  if (row && row.status !== "archived") await apiJson(`/api/v1/data-feeders/${feederId}/archive`, { method: "POST", headers: { "if-match": row.etag || "" }, body: "{}" });
});

test("data feeder detail: History shows the create, an edit adds a new History entry and a Version, and a Notes-tab note merges into History once", async (t) => {
  if (!(await browser.available("data-feeder-activity-tabs"))) { t.skip(browser.reason); return; }

  const ds = await createDataset("DfxActivity", 5);
  const sess = await browser.signedIn();
  try {
    await openNewFeeder(browser);
    const name = `SIT feeder activity ${Date.now().toString(36)}`;
    await typeInto(sess, "#df-name", name);
    await sess.exec(
      "const sel=document.querySelector('#df-datasets select');if(sel){sel.value=arguments[0];sel.dispatchEvent(new Event('change',{bubbles:true}));}",
      [ds.id]
    );
    const id = await saveNew(sess);
    feederId = id;

    // The Activity section only appears once the feeder has an id (applyMode() in
    // data-feeder-form.js); reopening also proves it survives a fresh page load, not just the
    // in-memory state right after Save.
    await openSavedFeeder(browser, id, name);
    await waitFor(async () => (await count(sess, "#df-activity-card:not([hidden])")) === 1, { message: "the Activity section to appear" });
    await waitFor(async () => (await count(sess, "#df-activity .sbe-aa-tabs")) === 1, { message: "the shared History/Versions/Notes widget to mount" });

    // History is the default tab; the create is already in it with no click.
    await waitFor(async () => /data_feeder\.created/.test(await pageText(sess)), { message: "the create entry in History" });

    // Edit the feeder (rename) and save: a real audited update now exists.
    await typeInto(sess, "#df-name", `${name} renamed`);
    await saveEdit(sess);
    await waitFor(async () => /data_feeder\.updated/.test(await pageText(sess)), { message: "the update entry in History after a save" });

    // Versions: switch tabs and confirm at least one real snapshot is listed (not "No versions
    // recorded yet").
    await sess.exec("[...document.querySelectorAll('#df-activity .sbe-aa-tab')].find(b=>b.dataset.tab==='versions').click();");
    await waitFor(async () => (await count(sess, "#df-activity [data-panel='versions'] .sbe-aa-version")) > 0, { message: "at least one Version row" });

    // Notes: switch tabs, add a note through the real form, confirm it posts and then shows up
    // merged into History exactly once (the shared widget's own addNote() -> loadHistory()).
    await sess.exec("[...document.querySelectorAll('#df-activity .sbe-aa-tab')].find(b=>b.dataset.tab==='notes').click();");
    const noteText = `SIT note ${Date.now().toString(36)}`;
    await waitFor(async () => (await count(sess, "#df-activity [data-role='note-text']")) === 1, { message: "the Add-note form" });
    await sess.exec(
      "document.querySelector(\"#df-activity [data-role='note-text']\").value=arguments[0];",
      [noteText]
    );
    await sess.exec("document.querySelector(\"#df-activity [data-role='note-add']\").click();");
    await waitFor(async () => (await pageText(sess)).includes(noteText), { message: "the note to appear" });
    // The note is one merged-timeline entry server-side (assetActivity.ts skips its own audit
    // row to avoid a double count), but the widget intentionally shows that one entry on both
    // tabs -- the History tab's own list must still carry it exactly once, not twice, which is
    // the behaviour worth proving live rather than just in the unit tests.
    const inHistoryTab = await sess.exec(
      "return [...document.querySelectorAll(\"#df-activity [data-role='history-list'] li\")].filter(li=>li.textContent.includes(arguments[0])).length;",
      [noteText]
    );
    assert.equal(inHistoryTab, 1, "the note must appear exactly once in the History tab's own timeline");
    const inNotesTab = await sess.exec(
      "return [...document.querySelectorAll(\"#df-activity [data-role='notes-list'] li\")].filter(li=>li.textContent.includes(arguments[0])).length;",
      [noteText]
    );
    assert.equal(inNotesTab, 1, "the same note must also show on the Notes tab");
  } catch (error) {
    await saveShot(sess, "data-feeder-activity-tabs");
    throw error;
  }
});
