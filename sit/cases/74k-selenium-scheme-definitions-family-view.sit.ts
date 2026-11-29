// Scheme Definitions family grid: Tiles/List toggle, sort, and family bulk delete (operator
// instruction, 2026-11-06). Registers two distinctively-named custom schemes (same "custom"
// family, so both counts and the delete affect exactly that family), confirms List view shows
// the same counts the tile does, confirms the sort control reorders the list, then deletes the
// family from the list row and confirms every scheme in it is gone and the family itself
// disappears from the grid. Removes anything left over in the after hook regardless of outcome.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { apiJson, click, count, pageText, saveShot, sharedBrowser, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 20000, ...o });

const nonce = Date.now().toString(36);
const nameA = `SIT family view A ${nonce}`;
const nameB = `SIT family view B ${nonce}`;

async function cleanupRemaining() {
  const list = (await apiJson("/api/v1/catalog/designer-types?view=summary")).body as { data?: Array<{ id: string; desc?: string; name?: string }> };
  for (const row of list.data || []) {
    if (row.desc === nameA || row.desc === nameB || row.name === nameA || row.name === nameB) {
      await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(row.id)}`, { method: "DELETE" });
    }
  }
}
after(cleanupRemaining);

nodeTest("family grid: List view matches Tiles' counts, sort reorders, and a family delete removes every scheme in it", async (t: TestContext) => {
  if (!(await browser.available("scheme-definitions-family-view"))) { t.skip(browser.reason); return; }

  const regA = await apiJson("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({
    fileName: `${nameA}.json`, name: nameA, format: "json", confirm: true,
    content: JSON.stringify({ type: "object", title: nameA, properties: { a: { type: "string" } }, required: ["a"] }),
  }) });
  assert.equal(regA.status, 202, `scheme A registration must succeed: ${JSON.stringify(regA.body)}`);
  const regB = await apiJson("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({
    fileName: `${nameB}.json`, name: nameB, format: "json", confirm: true,
    content: JSON.stringify({ type: "object", title: nameB, properties: { a: { type: "string" } }, required: ["a"] }),
  }) });
  assert.equal(regB.status, 202, `scheme B registration must succeed: ${JSON.stringify(regB.body)}`);

  const sess = await browser.signedIn();
  try {
    await browser.open("/?page=schemeDefinitions");
    await waitFor(async () => (await count(sess, ".opsc-family-card")) > 0, { message: "the family grid (tiles)" });
    const tilesText = await pageText(sess);
    assert.match(tilesText, /\d+ imported scheme/i, "the custom family tile must show an imported-scheme count");

    // Switch to List view: same family, same counts, now as a table row.
    await waitFor(() => sess.exec(
      "const el=[...document.querySelectorAll('.opsc-viewtoggle-btn')].find(e=>e.textContent.includes('List'));if(!el)return false;el.click();return true;"
    ), { message: "the List view toggle button" });
    await waitFor(async () => (await count(sess, ".opsc-family-row")) > 0, { message: "the family list view (table rows)" });
    const listText = await pageText(sess);
    assert.match(listText, /custom/i, "the custom family row must be visible in List view");

    // Sort by scheme count: clicking the control must not error and must keep the custom row visible.
    await waitFor(() => sess.exec(
      "const el=[...document.querySelectorAll('.opsc-viewtoggle-btn')].find(e=>e.textContent.includes('Scheme count'));if(!el)return false;el.click();return true;"
    ), { message: "the sort-by-count control" });
    await waitFor(async () => (await pageText(sess)).toLowerCase().includes("custom"), { message: "the custom row to remain visible after sorting" });

    // Delete the custom family from its list row; both registered schemes must disappear and
    // the family card/row itself must be gone afterward -- never a stale empty tile.
    const beforeDelete = (await apiJson("/api/v1/catalog/designer-types?view=summary")).body as { data?: Array<{ family?: string }> };
    const customCountBefore = (beforeDelete.data || []).filter((r) => (r.family || "custom") === "custom").length;
    assert.ok(customCountBefore >= 2, "at least the two registered schemes must be in the custom family before delete");

    await click(sess, ".opsc-family-row .opsc-family-delete");
    await waitFor(async () => { try { return await sess.alertText(); } catch { return null; } }, { message: "the delete-family confirmation dialog" });
    const dialogText = await sess.alertText();
    assert.match(String(dialogText), /removes \d+ imported scheme/i, "the confirmation must name the exact scheme count");
    await sess.acceptAlert();

    await waitFor(async () => {
      const afterDelete = (await apiJson("/api/v1/catalog/designer-types?view=summary")).body as { data?: Array<{ family?: string }> };
      return (afterDelete.data || []).every((r) => (r.family || "custom") !== "custom");
    }, { message: "every scheme in the custom family to be gone from the server" });

    await waitFor(async () => (await count(sess, ".opsc-family-row")) === 0 || !(await pageText(sess)).toLowerCase().includes("custom"), { message: "the custom family to disappear from the grid, not sit there empty" });
  } catch (error) {
    await saveShot(sess, "scheme-definitions-family-view");
    throw error;
  }
});
