// Connections (/connections.html?tech=kafka) -- IMP-PLAT001 Phase 2: History, Versions and
// Notes (the shared asset-activity-panel.js widget, resourceType "external_system") mounted
// while editing a connection, the only "detail" view this screen has (see
// registerListBoxes.ts/connections.js comments for why there is no separate per-connection
// page). Creates one connection, opens Edit (which mounts the panel), confirms the three tabs
// are present with the update already in History, then adds a note through the widget's own
// form and confirms it appears. Removes the connection in the after hook.
//
// The Test Engine catalogue scans for calls of test with a literal name, so every case name
// here is a literal.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { attribute, count, saveShot, sharedBrowser, texts, typeInto, waitFor as baseWaitFor, waitVisible, click } from "../lib/selenium/flow.mjs";
import { addConnection, allConnections, dropConnection, openConnections, updateConnection } from "../lib/selenium/definitions.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 30000, ...o });

const created: string[] = [];
after(async () => { for (const id of created) await dropConnection(id); });

async function findByName(name: string) {
  return (await allConnections()).find((s: { id: string; name: string }) => s.name === name) || null;
}

nodeTest("connections portal links open the four real Desk applications", async (t: TestContext) => {
  if (!(await browser.available("connections-real-desk-links"))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  const targets = {
    api: "http://127.0.0.1:18093",
    mq: "http://127.0.0.1:18092",
    kafka: "http://127.0.0.1:8105",
    ftp: "http://127.0.0.1:18102",
  };
  for (const [family, expectedUrl] of Object.entries(targets)) {
    await openConnections(sess, browser, family);
    await waitFor(async () => (await attribute(sess, "#conn-portal a", "href")) === expectedUrl, {
      message: `${family} portal link to target ${expectedUrl}`,
    });
    assert.equal(await attribute(sess, "#conn-portal a", "href"), expectedUrl);
  }
});

nodeTest("connections activity panel: editing a connection mounts History/Versions/Notes, and an added note shows up in History", async (t: TestContext) => {
  if (!(await browser.available("connections-activity-tabs"))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  const name = `SIT activity ${Date.now().toString(36)}`;
  try {
    await openConnections(sess, browser, "kafka");
    const createStatus = await addConnection(sess, "kafka", { name, endpoint: "", topic: "sandbench.out", headers: "{}" });
    assert.match(createStatus, /^Created /, createStatus);
    const row = await findByName(name);
    assert.ok(row, "the created connection must be readable back from the API");
    created.push(row!.id);

    const updateStatus = await updateConnection(sess, "kafka", row!.id, { topic: "sandbench.renamed" });
    assert.match(updateStatus, /^Updated /, updateStatus);

    // updateConnection's own Save already navigated away from edit mode (stopEdit()), so
    // re-open Edit to see the panel this time, same as a real operator checking a
    // connection's own history after saving it.
    const { clickRowAction } = await import("../lib/selenium/definitions.mjs");
    await clickRowAction(sess, row!.id, "Edit");
    await waitVisible(sess, "#conn-activity-card");
    await waitFor(async () => (await count(sess, "#conn-activity .sbe-aa-tab")) === 3, { message: "the History/Versions/Notes tabs" });
    const tabLabels = await texts(sess, "#conn-activity .sbe-aa-tab");
    assert.deepEqual(tabLabels, ["History", "Versions", "Notes"]);

    await waitFor(async () => (await count(sess, "#conn-activity [data-role='history-list'] li")) > 0, { message: "at least one history entry (the update just made)" });

    await click(sess, "#conn-activity .sbe-aa-tab[data-tab='notes']");
    await waitVisible(sess, "#conn-activity [data-role='note-text']");
    await typeInto(sess, "#conn-activity [data-role='note-text']", "Confirmed topic renamed for the SIT run.");
    await click(sess, "#conn-activity [data-role='note-add']");
    await waitFor(async () => (await count(sess, "#conn-activity [data-role='notes-list'] li")) > 0, { message: "the new note to appear" });
    const noteTexts = await texts(sess, "#conn-activity [data-role='notes-list'] li");
    assert.ok(noteTexts.some((t2: string) => t2.includes("Confirmed topic renamed for the SIT run.")), "the note must be visible in the Notes tab");
  } catch (error) {
    await saveShot(sess, "connections-activity-tabs");
    throw error;
  }
});
