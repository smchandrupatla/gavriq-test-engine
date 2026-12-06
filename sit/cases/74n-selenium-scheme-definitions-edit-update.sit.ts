// PUT /api/v1/catalog/designer-types/:id: the first real in-place scheme update against the
// live deployed stack. Registers a scheme, updates it in place via the API, confirms the
// Scheme Definitions detail view (Tree/List field views, and the Versions tab) reflects the
// new content with the SAME scheme id -- not a second, independent scheme -- and that its
// Versions tab now shows the edit with a before/after field-change summary. Removes the
// scheme in the after hook regardless of outcome.
// Updated 2026-11-21 (IMP-HVN001): Versions now mounts the shared asset-activity-panel.js
// widget (tab buttons are `.sbe-aa-tab`, not `.opsc-viewtoggle-btn`); the "Changed: ..."
// summary itself is unchanged behaviour, now produced by this screen's versionSummary hook
// into the shared widget instead of its own bespoke rendering.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { apiJson, pageText, saveShot, sharedBrowser, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 20000, ...o });

const nonce = Date.now().toString(36);
const name = `SIT edit update ${nonce}`;

async function cleanup() {
  const list = (await apiJson("/api/v1/catalog/designer-types?view=summary")).body as { data?: Array<{ id: string; desc?: string; name?: string }> };
  for (const row of list.data || []) {
    if (row.desc === name || row.name === name) await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(row.id)}`, { method: "DELETE" });
  }
}
after(cleanup);

nodeTest("PUT /designer-types/:id updates the same scheme in place, visible on Scheme Definitions with a new Versions entry", async (t: TestContext) => {
  if (!(await browser.available("scheme-definitions-edit-update"))) { t.skip(browser.reason); return; }

  const reg = await apiJson("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({
    fileName: `${name}.json`, name, format: "json", confirm: true,
    content: JSON.stringify({ type: "object", title: name, properties: { before1: { type: "string" } }, required: ["before1"] }),
  }) });
  assert.equal(reg.status, 202, `registration must succeed: ${JSON.stringify(reg.body)}`);
  const id = (reg.body as { job_id?: string }).job_id!;

  const put = await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({
    fileName: `${name}.json`, format: "json",
    content: JSON.stringify({ type: "object", title: name, properties: { after1: { type: "string" }, after2: { type: "string" } }, required: ["after1", "after2"] }),
  }) });
  assert.equal(put.status, 200, `the update must succeed: ${JSON.stringify(put.body)}`);
  const putBody = put.body as { data?: { id?: string; fieldCount?: number; updated?: boolean } };
  assert.equal(putBody.data?.id, id, "the update must keep the same scheme id -- it is not a second, independent scheme");
  assert.equal(putBody.data?.updated, true);
  assert.equal(putBody.data?.fieldCount, 2);

  const sess = await browser.signedIn();
  try {
    await browser.open(`/?page=schemeDefinitions&scheme=${encodeURIComponent(id)}`);
    await waitFor(async () => (await pageText(sess)).includes("Fields, constraints, and rules"), { message: "the scheme detail view" });
    // The field views are the .sbe-ftree region. The page also carries the History panel, whose change diff
    // (KAN-2419) legitimately names the removed field, so the whole page text cannot say "gone".
    const fieldViews = () => sess.exec("const e=document.querySelector('.sbe-ftree');return e?e.innerText:'';") as Promise<string>;
    await waitFor(async () => /after1/.test(await fieldViews()), { message: "the field views to show the field added by the update" });
    const views = await fieldViews();
    assert.match(views, /after2/, "the detail view must show every field the update added");
    assert.ok(!views.includes("before1"), "the pre-edit field must be gone from the field views, not merged alongside the new ones");
    let text = await pageText(sess);

    await waitFor(() => sess.exec(
      "const els=[...document.querySelectorAll('.sbe-aa-tab')].filter(e=>e.textContent.trim()==='Versions');if(!els.length)return false;els[0].click();return true;"
    ), { message: "the Versions tab button" });
    await waitFor(async () => (await pageText(sess)).includes("Edited and saved"), { message: "the new version entry" });
    text = await pageText(sess);
    assert.match(text, /Changed:/, "the version entry must summarize which fields changed");
  } catch (error) {
    await saveShot(sess, "scheme-definitions-edit-update");
    throw error;
  }
});
