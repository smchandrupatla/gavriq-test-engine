// Universal History/Notes/Versions (IMP-PLAT001 Phase 2, operator instruction 2026-11-11):
// the "Registered schemas" panel on /reference.html (record-manager.js, PAGE === "reference")
// is this app's only per-record detail affordance for the `schemas` table -- it already
// carries Rename/Delete scoped to one schema's own id -- so this proves the new Activity
// toggle actually mounts apps/web/public/js/asset-activity-panel.js against the right
// basePath/resourceId end to end on the live GUI: History shows the real registration event,
// and a note typed through the Notes tab is really persisted (confirmed independently through
// the API, never from the panel's own rendering alone, per this suite's house style).
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { apiJson, click, pageText, saveShot, sharedBrowser, typeInto, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 20000, ...o });

const nonce = Date.now().toString(36);
const schemaName = `SIT schema activity ${nonce}`;
const noteText = `Reviewed via SIT ${nonce}`;
let createdId: string | null = null;

async function cleanup() {
  if (!createdId) return;
  const detail = await apiJson(`/api/v1/schemas/${encodeURIComponent(createdId)}`);
  const etag = (detail.body as { data?: { etag?: string } }).data?.etag;
  if (etag) await apiJson(`/api/v1/schemas/${encodeURIComponent(createdId)}`, { method: "DELETE", headers: { "if-match": etag } });
}
after(cleanup);

nodeTest("Registered schemas' Activity toggle shows real History and accepts a Note, both confirmed through the API", async (t: TestContext) => {
  if (!(await browser.available("schemas-register-activity"))) { t.skip(browser.reason); return; }

  const reg = await apiJson("/api/v1/schemas", { method: "POST", body: JSON.stringify({
    fileName: `${schemaName}.json`, name: schemaName,
    content: JSON.stringify({ type: "object", title: schemaName, properties: { a: { type: "string" } }, required: ["a"] }),
  }) });
  assert.equal(reg.status, 200, `schema registration must succeed: ${JSON.stringify(reg.body)}`);
  createdId = (reg.body as { id?: string }).id!;
  assert.ok(createdId, "the registration response must carry the new schema's id");

  const sess = await browser.signedIn();
  const activitySel = `[aria-label="Show history, versions and notes for schema ${schemaName}"]`;
  try {
    await browser.open("/reference.html");
    await waitFor(async () => (await pageText(sess)).includes(schemaName), { message: "the new schema to appear in Registered schemas" });

    // Open the row's Activity panel; History must load this schema's own registration event.
    await click(sess, activitySel);
    await waitFor(async () => (await pageText(sess)).includes("schema.create"), { message: "History to show the schema.create event" });

    // Switch to Notes and add one through the real form.
    await click(sess, ".sbe-aa-tab[data-tab='notes']");
    await typeInto(sess, "[data-role='note-text']", noteText);
    await click(sess, "[data-role='note-add']");
    await waitFor(async () => (await pageText(sess)).includes(noteText), { message: "the added note to render in the Notes tab" });

    // Confirmed independently: the note is really in the schema's audited history, not just
    // echoed back by the client.
    const history = await apiJson(`/api/v1/schemas/${encodeURIComponent(createdId!)}/history`);
    const entries = (history.body as { data?: Array<{ action: string; detail?: { text?: string } }> }).data || [];
    assert.ok(
      entries.some((e) => e.action === "note.added" && e.detail?.text === noteText),
      "the note added through the GUI must be in GET /api/v1/schemas/:id/history as a real note.added entry"
    );
    assert.ok(entries.some((e) => e.action === "schema.create"), "the registration itself must also be in History, not just the note");
  } catch (error) {
    await saveShot(sess, "schemas-register-activity");
    throw error;
  }
});
