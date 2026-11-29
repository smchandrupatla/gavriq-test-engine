// Scheme Definitions' ?startFormat=flat|xml|json deep link (operator instruction, 2026-11-06):
// Create Schema's "Existing registered schema" start mode and its "Browse in Scheme
// Definitions" link both land here pre-filtered to one format, so the operator only sees
// schemes they could actually reuse for the thing they're about to build. Registers one JSON
// and one XML scheme with distinctive names, confirms the JSON-filtered view shows only the
// JSON one (plus the filter note and a working "Show every format" link), and removes both in
// the after hook regardless of outcome.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { apiJson, count, exists, pageText, saveShot, sharedBrowser, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 20000, ...o });

const nonce = Date.now().toString(36);
const jsonName = `SIT format filter JSON ${nonce}`;
const xmlName = `SIT format filter XML ${nonce}`;
const created: string[] = [];
after(async () => {
  for (const name of created) {
    const list = (await apiJson("/api/v1/catalog/designer-types?view=summary")).body as { data?: Array<{ id: string; family: string }> };
    const row = list.data?.find((r) => r.family === name);
    if (row) await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(row.id)}`, { method: "DELETE" });
  }
});

nodeTest("Scheme Definitions' ?startFormat=json shows only JSON-format schemes, with a working clear-filter link", async (t: TestContext) => {
  if (!(await browser.available("scheme-definitions-format-filter"))) { t.skip(browser.reason); return; }
  const jsonReg = await apiJson("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({
    fileName: `${jsonName}.json`, name: jsonName, format: "json", confirm: true,
    content: JSON.stringify({ type: "object", title: jsonName, properties: { a: { type: "string" } }, required: ["a"] }),
  }) });
  assert.equal(jsonReg.status, 202, `JSON scheme registration must succeed: ${JSON.stringify(jsonReg.body)}`);
  created.push(jsonName);

  const xmlReg = await apiJson("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({
    fileName: `${xmlName}.xsd`, name: xmlName, format: "xml", confirm: true,
    content: `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="Root"><xs:complexType><xs:sequence><xs:element name="A" type="xs:string"/></xs:sequence></xs:complexType></xs:element></xs:schema>`,
  }) });
  assert.equal(xmlReg.status, 202, `XML scheme registration must succeed: ${JSON.stringify(xmlReg.body)}`);
  created.push(xmlName);

  const sess = await browser.signedIn();
  try {
    await browser.open("/?page=schemeDefinitions&startFormat=json");
    await waitFor(async () => (await count(sess, ".opsc-family-card")) > 0, { message: "the filtered family grid" });
    const text = await pageText(sess);
    assert.match(text, /Showing JSON schemes only/i, "the filter note must be visible");
    assert.match(text, /Show every format/i, "the clear-filter link must be visible");
    assert.ok(await exists(sess, `.opsc-family-name`), "at least one family tile renders");
    assert.ok(text.includes(jsonName), `the JSON scheme (${jsonName}) must be in the filtered list`);
    assert.ok(!text.includes(xmlName), `the XML scheme (${xmlName}) must NOT be in a JSON-only filtered list`);

    await waitFor(() => sess.exec(
      "const el=[...document.querySelectorAll('.opsc-cta-link')].find(e=>e.textContent.includes('every format'));if(!el)return false;el.click();return true;"
    ), { message: `the "Show every format" link` });
    await waitFor(async () => (await pageText(sess)).includes(xmlName), { message: "the XML scheme to reappear once the filter is cleared" });
    const clearedText = await pageText(sess);
    assert.ok(clearedText.includes(jsonName) && clearedText.includes(xmlName), "both schemes must be visible once the filter is cleared");
  } catch (error) {
    await saveShot(sess, "scheme-definitions-format-filter");
    throw error;
  }
});
