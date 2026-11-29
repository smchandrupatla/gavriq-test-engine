// Scheme Definitions definition-detail step: History and Versions as tabs. Registers one
// scheme, opens its detail, confirms History is the default tab and shows the registration
// entry, then switches to Versions and confirms the honest empty state (no edit has happened
// yet -- 74n's SIT case proves the edited/updated path separately). Removes the scheme in the
// after hook.
// Updated 2026-11-21 (IMP-HVN001): History/Versions/Notes now mount the shared
// asset-activity-panel.js widget (tab buttons are `.sbe-aa-tab`, text exactly "Versions" --
// no longer `.opsc-viewtoggle-btn` with a "Versions (N)" label, which this screen's
// Tree/Diagram/List field-view toggle also uses, but none of those three buttons' text
// starts with "Versions", so the old selector here would have found zero matches and timed
// out, not crashed).
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { apiJson, count, pageText, saveShot, sharedBrowser, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 20000, ...o });

const nonce = Date.now().toString(36);
const name = `SIT activity tabs ${nonce}`;

async function cleanup() {
  const list = (await apiJson("/api/v1/catalog/designer-types?view=summary")).body as { data?: Array<{ id: string; desc?: string; name?: string }> };
  for (const row of list.data || []) {
    if (row.desc === name || row.name === name) await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(row.id)}`, { method: "DELETE" });
  }
}
after(cleanup);

nodeTest("definition detail: History is the default tab with the registration entry, Versions starts empty until an edit happens", async (t: TestContext) => {
  if (!(await browser.available("scheme-definitions-activity-tabs"))) { t.skip(browser.reason); return; }

  const reg = await apiJson("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({
    fileName: `${name}.json`, name, format: "json", confirm: true,
    content: JSON.stringify({ type: "object", title: name, properties: { a: { type: "string" } }, required: ["a"] }),
  }) });
  assert.equal(reg.status, 202, `registration must succeed: ${JSON.stringify(reg.body)}`);
  const id = (reg.body as { job_id?: string }).job_id!;

  const sess = await browser.signedIn();
  try {
    await browser.open(`/?page=schemeDefinitions&scheme=${encodeURIComponent(id)}`);
    await waitFor(async () => (await count(sess, ".opsc-viewtoggle")) > 0, { message: "the detail view" });

    // History tab is the default: the registration entry is already visible with no click.
    let text = await pageText(sess);
    assert.match(text, /Registered|Converted and registered/, "the registration must show in the default History tab");

    // Switch to Versions: no edit has happened yet, so the empty state is honest, not a
    // fabricated "version 1".
    await waitFor(() => sess.exec(
      "const els=[...document.querySelectorAll('.sbe-aa-tab')].filter(e=>e.textContent.trim()==='Versions');if(!els.length)return false;els[0].click();return true;"
    ), { message: "the Versions tab button" });
    await waitFor(async () => (await pageText(sess)).includes("No versions recorded yet"), { message: "the Versions empty state" });
  } catch (error) {
    await saveShot(sess, "scheme-definitions-activity-tabs");
    throw error;
  }
});
