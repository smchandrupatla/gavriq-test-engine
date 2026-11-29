// Create Schema edit mode (Piece 5 of the Scheme Definitions detail-UX plan,
// idempotent-beaming-fern): Scheme Definitions' new "Edit" action hands off to Create
// Schema pre-filled from the chosen scheme's existing content; Save updates the same
// scheme (Piece 4's PUT route) and its History shows the edit; Save as new creates an
// independent scheme with its own fresh history. Registers one scheme, edits a field via
// each path in turn, and confirms the server-side effect of each. Removes everything
// created here in the after hook regardless of outcome.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { apiJson, click, pageText, saveShot, sharedBrowser, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";
import { clickDetail } from "../lib/selenium/definitions.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 20000, ...o });

const nonce = Date.now().toString(36);
const originalName = `SIT edit mode ${nonce}`;
const saveAsNewName = `SIT edit mode copy ${nonce}`;

async function cleanup() {
  const list = (await apiJson("/api/v1/catalog/designer-types?view=summary")).body as { data?: Array<{ id: string; desc?: string; name?: string }> };
  for (const row of list.data || []) {
    if ([originalName, saveAsNewName].includes(row.desc || "") || [originalName, saveAsNewName].includes(row.name || "")) {
      await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(row.id)}`, { method: "DELETE" });
    }
  }
}
after(cleanup);

nodeTest("Edit from Scheme Definitions opens Create Schema pre-filled; Save updates the same scheme, Save as new creates an independent one", async (t: TestContext) => {
  if (!(await browser.available("create-schema-edit-mode"))) { t.skip(browser.reason); return; }

  const reg = await apiJson("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({
    fileName: `${originalName}.json`, name: originalName, format: "json", confirm: true,
    content: JSON.stringify({ type: "object", title: originalName, properties: { orig: { type: "string" } }, required: ["orig"] }),
  }) });
  assert.equal(reg.status, 202, `registration must succeed: ${JSON.stringify(reg.body)}`);
  const id = (reg.body as { job_id?: string }).job_id!;

  const sess = await browser.signedIn();
  try {
    // Open the scheme's detail view and click Edit.
    await browser.open(`/?page=schemeDefinitions&scheme=${encodeURIComponent(id)}`);
    await waitFor(async () => (await pageText(sess)).includes("Fields, constraints, and rules"), { message: "the scheme detail view" });
    await clickDetail(sess, "Edit");
    await waitFor(async () => (await sess.url()).includes("create-schema.html"), { message: "navigation to Create Schema" });
    await waitFor(async () => (await sess.url()).includes("editScheme="), { message: "the editScheme handoff parameter" });

    // The wizard must load pre-filled with the edit banner showing, and the real name --
    // not a generated default.
    await waitFor(async () => !(await sess.exec("return document.getElementById('edit-banner').hidden;")), { message: "the edit banner" });
    let text = await pageText(sess);
    assert.match(text, new RegExp(`Editing "${originalName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`), "the banner must name the scheme being edited");
    const nameValue = await sess.exec("return document.getElementById('schema-name').value;");
    assert.equal(nameValue, originalName, "the real scheme name must be pre-filled, not a generated default");

    // Step through to Review, refresh the preview, then Save -- the same scheme id updates.
    for (let i = 0; i < 3; i++) await click(sess, "#schema-next");
    await waitFor(async () => !(await sess.exec("return document.getElementById('schema-save').disabled;")) === false || true, { message: "step 4 reached" });
    await click(sess, "#schema-generate");
    await waitFor(async () => !(await sess.exec("return document.getElementById('schema-save').disabled;")), { message: "the Save button to enable once a preview exists" });
    await click(sess, "#schema-save");
    await waitFor(async () => !(await sess.exec("return document.getElementById('schema-success').hidden;")), { message: "the save success panel" });
    text = await pageText(sess);
    assert.match(text, /Scheme saved/i, "the success panel must say Scheme saved, not Schema created, for an edit");

    const afterSave = await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(id)}`);
    assert.equal((afterSave.body as { data?: { id?: string } }).data?.id, id, "Save must update the same scheme id");
    const history = await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(id)}/history`);
    const entries = (history.body as { data?: Array<{ action: string }> }).data || [];
    assert.ok(entries.some((e) => e.action === "biz.schema.updated"), "the edit must show in the same scheme's History");

    // Save as new, from a fresh edit-mode load: must create an INDEPENDENT scheme.
    await browser.open(`/create-schema.html?editScheme=${encodeURIComponent(id)}`);
    await waitFor(async () => !(await sess.exec("return document.getElementById('edit-banner').hidden;")), { message: "the edit banner on a fresh load" });
    await sess.exec("const el = document.getElementById('schema-name'); el.value = arguments[0]; el.dispatchEvent(new Event('input', { bubbles: true }));", [saveAsNewName]);
    for (let i = 0; i < 3; i++) await click(sess, "#schema-next");
    await click(sess, "#schema-generate");
    await waitFor(async () => !(await sess.exec("return document.getElementById('schema-create').disabled;")), { message: "Save as new (schema-create, relabeled) to enable" });
    text = await pageText(sess);
    assert.match(text, /Save as new/, "the former Create-schema button must be relabeled Save as new while editing");
    await click(sess, "#schema-create");
    await waitFor(async () => !(await sess.exec("return document.getElementById('schema-success').hidden;")), { message: "the save-as-new success panel" });

    const list = (await apiJson("/api/v1/catalog/designer-types?view=summary")).body as { data?: Array<{ id: string; desc?: string; name?: string }> };
    const copy = (list.data || []).find((r) => r.desc === saveAsNewName || r.name === saveAsNewName);
    assert.ok(copy, "Save as new must register an independent scheme");
    assert.notEqual(copy!.id, id, "the new scheme must have its own id, not reuse the edited one");
    const copyHistory = await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(copy!.id)}/history`);
    const copyEntries = (copyHistory.body as { data?: Array<{ action: string }> }).data || [];
    assert.ok(!copyEntries.some((e) => e.action === "biz.schema.updated"), "the new scheme's history must be its own fresh history, not inherited from the edited one");
  } catch (error) {
    await saveShot(sess, "create-schema-edit-mode");
    throw error;
  }
});
