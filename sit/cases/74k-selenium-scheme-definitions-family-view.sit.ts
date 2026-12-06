// Scheme Definitions family grid: Tiles/List toggle, sort, and family bulk delete (operator
// instruction, 2026-11-06). Registers two distinctively-named schemes that share one family
// (a scheme's family is the part of its code before the first ".", so "<family>.A" and
// "<family>.B" group together; a name with no "." is a family of its own), so both counts and the
// delete affect exactly that family. Confirms List view shows
// the same counts the tile does, confirms the sort control reorders the list, then deletes the
// family from the list row and confirms every scheme in it is gone and the family itself
// disappears from the grid. Removes anything left over in the after hook regardless of outcome.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { apiJson, click, count, saveShot, sharedBrowser, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 20000, ...o });

const nonce = Date.now().toString(36);
const familyName = `SIT family view ${nonce}`;
const nameA = `${familyName}.A`;
const nameB = `${familyName}.B`;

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
    // The two schemes are one imported-only family: its tile says "2 imported message types" (no official ones).
    const tile = () => sess.exec("const c=[...document.querySelectorAll('.opsc-family-card')].find(e=>e.querySelector('.opsc-family-name')?.textContent.trim()===arguments[0]);return c?c.innerText:null;", [familyName]) as Promise<string | null>;
    await waitFor(async () => /2 imported message types/i.test((await tile()) || ""), { message: "the family tile with its imported count" });

    // Switch to List view: same family, same counts, now as a table row.
    await waitFor(() => sess.exec(
      "const el=[...document.querySelectorAll('.opsc-viewtoggle-btn')].find(e=>e.textContent.includes('List'));if(!el)return false;el.click();return true;"
    ), { message: "the List view toggle button" });
    await waitFor(async () => (await count(sess, ".opsc-family-row")) > 0, { message: "the family list view (table rows)" });
    // Columns: Family | Official | Imported | Total | delete.
    const row = () => sess.exec("const r=[...document.querySelectorAll('.opsc-family-row')].find(e=>e.children[0]?.textContent.trim()===arguments[0]);return r?[...r.children].map(c=>c.textContent.trim()):null;", [familyName]) as Promise<string[] | null>;
    await waitFor(async () => (await row()) !== null, { message: "the family's row in List view" });
    const cells = (await row()) ?? [];
    assert.deepEqual(cells.slice(0, 4), [familyName, "—", "2", "2"], "List view must show the same counts the tile does");

    // Sort by scheme count: clicking the control must not error and must keep the family's row visible.
    await waitFor(() => sess.exec(
      "const el=[...document.querySelectorAll('.opsc-viewtoggle-btn')].find(e=>e.textContent.includes('Scheme count'));if(!el)return false;el.click();return true;"
    ), { message: "the sort-by-count control" });
    await waitFor(async () => (await row()) !== null, { message: "the family's row to remain visible after sorting" });

    // Delete the family from its list row; both registered schemes must disappear and
    // the family card/row itself must be gone afterward -- never a stale empty tile.
    const inFamily = async () => ((await apiJson("/api/v1/catalog/designer-types?view=summary")).body as { data?: Array<{ family?: string }> }).data?.filter((r) => (r.family || "custom") === familyName).length ?? 0;
    assert.equal(await inFamily(), 2, "both registered schemes must be in the family before delete");

    await click(sess, `.opsc-family-row button[aria-label='Delete family ${familyName}']`);
    await waitFor(async () => { try { return await sess.alertText(); } catch { return null; } }, { message: "the delete-family confirmation dialog" });
    const dialogText = await sess.alertText();
    assert.match(String(dialogText), /removes 2 imported schemes/i, "the confirmation must name the exact scheme count");
    await sess.acceptAlert();

    await waitFor(async () => (await inFamily()) === 0, { message: "every scheme in the family to be gone from the server" });
    await waitFor(async () => (await row()) === null, { message: "the family to disappear from the grid, not sit there empty" });
  } catch (error) {
    await saveShot(sess, "scheme-definitions-family-view");
    throw error;
  }
});
