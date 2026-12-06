// Scheme Definitions message grid (step 1): Tiles/List toggle, sort, and that per-scheme
// delete still works from both views (Piece 2 of the Scheme Definitions detail-UX plan,
// idempotent-beaming-fern). Registers one distinctively-named scheme (a family of its own, named like it), opens its
// family, confirms List view shows the same scheme the tile does, confirms the sort control
// reorders without error, then deletes the scheme from its list row and confirms it is gone.
// Removes anything left over in the after hook regardless of outcome. Modeled directly on
// sit/cases/74k-selenium-scheme-definitions-family-view.sit.ts, one step deeper.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { apiJson, click, count, pageText, saveShot, sharedBrowser, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 20000, ...o });

const nonce = Date.now().toString(36);
const name = `SIT message view ${nonce}`;

async function cleanupRemaining() {
  const list = (await apiJson("/api/v1/catalog/designer-types?view=summary")).body as { data?: Array<{ id: string; desc?: string; name?: string }> };
  for (const row of list.data || []) {
    if (row.desc === name || row.name === name) {
      await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(row.id)}`, { method: "DELETE" });
    }
  }
}
after(cleanupRemaining);

nodeTest("message grid: List view matches Tiles, sort reorders, and a scheme delete from the list row removes it", async (t: TestContext) => {
  if (!(await browser.available("scheme-definitions-message-view"))) { t.skip(browser.reason); return; }

  const reg = await apiJson("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({
    fileName: `${name}.json`, name, format: "json", confirm: true,
    content: JSON.stringify({ type: "object", title: name, properties: { a: { type: "string" } }, required: ["a"] }),
  }) });
  assert.equal(reg.status, 202, `scheme registration must succeed: ${JSON.stringify(reg.body)}`);

  const sess = await browser.signedIn();
  try {
    await browser.open("/?page=schemeDefinitions");
    await waitFor(async () => (await count(sess, ".opsc-family-card")) > 0, { message: "the family grid" });
    // A scheme's family is the part of its code before the first ".", so this dot-free name is a family of its own.
    await waitFor(() => sess.exec(
      "const el=[...document.querySelectorAll('.opsc-family-card')].find(e=>e.querySelector('.opsc-family-name')?.textContent.trim()===arguments[0]);if(!el)return false;el.click();return true;", [name]
    ), { message: "the scheme's own family tile" });
    await waitFor(async () => (await count(sess, ".opsc-msgtype-card")) > 0, { message: "the message grid (tiles)" });
    const tilesText = await pageText(sess);
    assert.match(tilesText, new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "the registered scheme must show as a tile");

    // Switch to List view: the same scheme, now as a table row.
    await waitFor(() => sess.exec(
      "const el=[...document.querySelectorAll('.opsc-viewtoggle-btn')].find(e=>e.textContent.includes('List'));if(!el)return false;el.click();return true;"
    ), { message: "the message List view toggle button" });
    await waitFor(async () => (await count(sess, ".opsc-msgtype-row")) > 0, { message: "the message list view (table rows)" });
    const listText = await pageText(sess);
    assert.match(listText, new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "the registered scheme must show as a list row");

    // Sort by field count: clicking the control must not error and must keep the row visible.
    await waitFor(() => sess.exec(
      "const el=[...document.querySelectorAll('.opsc-viewtoggle-btn')].find(e=>e.textContent.includes('Field count'));if(!el)return false;el.click();return true;"
    ), { message: "the sort-by-field-count control" });
    await waitFor(async () => (await pageText(sess)).includes(name), { message: "the registered scheme to remain visible after sorting" });

    // Delete the scheme from its list row; it must disappear from the server and the grid.
    await click(sess, ".opsc-msgtype-row .opsc-msgtype-delete");
    await waitFor(async () => { try { return await sess.alertText(); } catch { return null; } }, { message: "the delete confirmation dialog" });
    await sess.acceptAlert();

    await waitFor(async () => {
      const afterDelete = (await apiJson("/api/v1/catalog/designer-types?view=summary")).body as { data?: Array<{ desc?: string; name?: string }> };
      return (afterDelete.data || []).every((r) => r.desc !== name && r.name !== name);
    }, { message: "the scheme to be gone from the server" });
  } catch (error) {
    await saveShot(sess, "scheme-definitions-message-view");
    throw error;
  }
});
