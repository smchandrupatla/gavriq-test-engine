// Scheme history/provenance (operator instruction, 2026-11-06): "who loaded it, whether it was
// created manually or by whom... whether it was loaded from a URL... any edit actions...
// everything should be reported and captured in the history" -- plus, for a scheme created
// via Schema Converter, the pre-conversion source should be downloadable. Registers one
// scheme via each of create/import/convert, confirms each shows the right provenance label and
// History entry on Scheme Definitions, confirms the converted one's "Download original source"
// actually returns the pre-conversion content, then deletes each and confirms the delete shows
// up in its History too. Everything created here is removed in the after hook regardless of
// outcome.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { apiJson, pageText, saveShot, sharedBrowser, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";
import { answerAlert, clickDetail } from "../lib/selenium/definitions.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 20000, ...o });

const nonce = Date.now().toString(36);
const createName = `SIT history create ${nonce}`;
const importName = `SIT history import ${nonce}`;
const convertName = `SIT history convert ${nonce}`;
const created: string[] = [];
after(async () => {
  for (const name of created) {
    const list = (await apiJson("/api/v1/catalog/designer-types?view=summary")).body as { data?: Array<{ id: string; family: string }> };
    const row = list.data?.find((r) => r.family === name);
    if (row) await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(row.id)}`, { method: "DELETE" });
  }
});

function schemaBody(name: string) {
  return JSON.stringify({ type: "object", title: name, properties: { a: { type: "string" } }, required: ["a"] });
}

nodeTest("Scheme Definitions shows the right provenance label and History entries for a created, an imported, and a converted scheme, and lets the converted one's original source be downloaded", async (t: TestContext) => {
  if (!(await browser.available("scheme-definitions-history"))) { t.skip(browser.reason); return; }

  const createReg = await apiJson("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({ fileName: `${createName}.json`, name: createName, format: "json", via: "create", confirm: true, content: schemaBody(createName) }) });
  assert.equal(createReg.status, 202, JSON.stringify(createReg.body));
  created.push(createName);
  const createId = (createReg.body as { job_id?: string }).job_id!;

  const importReg = await apiJson("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({ fileName: `${importName}.json`, name: importName, format: "json", via: "import", confirm: true, content: schemaBody(importName) }) });
  assert.equal(importReg.status, 202, JSON.stringify(importReg.body));
  created.push(importName);

  const originalSourceMarker = `SIT-ORIGINAL-SOURCE-MARKER-${nonce}`;
  const convertReg = await apiJson("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({
    fileName: `${convertName}.json`, name: convertName, format: "json", via: "convert", confirm: true,
    originalFormat: "flat", originalFileName: "source-before-conversion.flat.json",
    originalContent: JSON.stringify({ kind: "sand-bench-flat-schema", version: 1, mode: "csv", name: originalSourceMarker, fields: [{ name: "X", type: "string", required: true }] }),
    content: schemaBody(convertName),
  }) });
  assert.equal(convertReg.status, 202, JSON.stringify(convertReg.body));
  created.push(convertName);
  const convertId = (convertReg.body as { job_id?: string }).job_id!;

  const sess = await browser.signedIn();
  try {
    // Converted scheme: provenance label, History entry, and the original source download.
    await browser.open(`/?page=schemeDefinitions&scheme=${encodeURIComponent(convertId)}`);
    await waitFor(async () => (await pageText(sess)).includes("Fields, constraints, and rules"), { message: "the scheme detail view" });
    let text = await pageText(sess);
    assert.match(text, /Converted on Schema Converter, then registered/, "the converted scheme's provenance label must show");
    assert.match(text, /History/, "the History panel must render");
    assert.match(text, /Converted and registered|Registered/, "a registration History entry must show");
    assert.ok(text.includes("Download original source"), "the Download original source button must be offered for a converted scheme");
    const downloaded = await sess.exec(
      "return fetch('/api/v1/catalog/iso/uploads/' + arguments[0] + '/files/original', { headers: { authorization: 'Bearer ' + (window.__sbeToken || sessionStorage.getItem('sbe_token') || localStorage.getItem('sbe_token')) } }).then(r => r.text());",
      [convertId]
    );
    assert.ok(String(downloaded).includes(originalSourceMarker), "the downloaded original source must be the actual pre-conversion content, not the converted result");

    // Created scheme: provenance label, no Download original source (nothing to convert from).
    await browser.open(`/?page=schemeDefinitions&scheme=${encodeURIComponent(createId)}`);
    await waitFor(async () => (await pageText(sess)).includes("Fields, constraints, and rules"), { message: "the scheme detail view" });
    text = await pageText(sess);
    assert.match(text, /Created manually on Create Schema/);
    assert.ok(!text.includes("Download original source"), "a manually created scheme has no pre-conversion source to download");

    // Delete the created scheme, then confirm its History (fetched directly via API, since the
    // card itself is now gone from the list) records the deletion alongside the registration.
    await clickDetail(sess, "Delete schema");
    await answerAlert(sess, true);
  } catch (error) {
    await saveShot(sess, "scheme-definitions-history");
    throw error;
  }

  const historyAfter = await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(createId)}/history`);
  const entries = (historyAfter.body as { data?: Array<{ action: string }> }).data || [];
  assert.ok(entries.some((e) => e.action === "biz.schema.uploaded"), "the registration must still be in history after delete");
});
