// KAN-2434 (uniform list framework, L1) on the live GUI: the Imported schemas list on /reference.html is the
// framework's first demonstration adoption. Proves, through the DOM a person uses and confirmed through the
// API where something is stored: wildcard search, sort with shift-click for a second key, the column chooser
// (hide, reorder) remembered per user through /api/v1/user-prefs/lists, export of exactly what is shown as CSV
// and JSON, an added filter with Clear all, and a saved view that opens by default. Everything it creates is
// removed at the end, including the user's saved choices for this list.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { captureDownloads, count, pageText, saveShot, sharedBrowser, waitDownload, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";
import { apiJson } from "../lib/client.ts";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 25000, ...o });

const LIST_KEY = "reference-imported-schemas";
const nonce = Date.now().toString(36).replace(/[^a-z0-9]/g, "");
const roots = [`SitList${nonce}Alpha`, `SitList${nonce}Beta`];
const made: string[] = [];
const at = <T>(list: T[], i: number): T => {
  const v = list[i];
  if (v === undefined) throw new Error(`expected an item at ${i}`);
  return v;
};

function xsd(root: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns="urn:sitlist:${nonce}" targetNamespace="urn:sitlist:${nonce}" elementFormDefault="qualified">
  <xs:element name="${root}"><xs:complexType><xs:sequence><xs:element name="Ref" type="xs:string"/></xs:sequence></xs:complexType></xs:element>
</xs:schema>`;
}

async function cleanup() {
  for (const id of made) await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(id)}`, { method: "DELETE" });
  const views = await apiJson<{ data?: Array<{ id: string }> }>(`/api/v1/user-prefs/lists/${LIST_KEY}/views`);
  for (const v of views.body.data || []) await apiJson(`/api/v1/user-prefs/lists/${LIST_KEY}/views/${v.id}`, { method: "DELETE" });
  await apiJson(`/api/v1/user-prefs/lists/${LIST_KEY}`, { method: "DELETE" });
}
after(cleanup);

nodeTest("LF-GUI1 Imported schemas: search, sort, columns kept per user, export, filter and saved view", async (t: TestContext) => {
  if (!(await browser.available("list-framework-demo"))) { t.skip(browser.reason); return; }

  await cleanup(); // start from the list's defaults
  for (const root of roots) {
    const up = await apiJson<{ job_id: string }>("/api/v1/catalog/iso/uploads", { method: "POST", body: JSON.stringify({ schemas: [{ fileName: `${root}.xsd`, content: xsd(root) }], confirm: true, proceed: "xsd-only" }) });
    assert.equal(up.status, 202, `import ${root}: ${JSON.stringify(up.body)}`);
    made.push(up.body.job_id);
  }
  await waitFor(async () => {
    const list = await apiJson<{ data?: Array<{ code?: string }> }>("/api/v1/catalog/iso/uploads");
    return roots.every((r) => (list.body.data || []).some((u) => (u.code || "").includes(r)));
  }, { message: "both imports to be listed by the API" });

  const sess = await browser.open("/reference.html");
  try {
    await captureDownloads(sess);
    await waitFor(async () => (await pageText(sess)).includes(at(roots, 0)), { message: "the imported schemas list to show this run's schemas" });
    assert.equal(Number(await count(sess, "#uploads [data-role=rows]")), 1, "the list framework mounted in Imported schemas");

    // Wildcard search through the page's own box: * matches a whole value, so only this run's two schemas remain.
    await sess.exec("const s=document.getElementById('uploads-search');s.value=arguments[0];s.dispatchEvent(new Event('input',{bubbles:true}));", [`SitList${nonce}*`]);
    await waitFor(async () => Number(await count(sess, "#uploads [data-role=rows] tr")) === 2, { message: "the wildcard search to leave this run's two schemas" });

    // Sort: one click sorts by Schema, descending on the second; shift-click on Status adds a second key (aria-sort on both).
    await sess.exec("document.querySelector('#uploads button[data-sort=code]').click();");
    await sess.exec("document.querySelector('#uploads button[data-sort=code]').click();");
    assert.equal(await sess.exec("return document.querySelector('#uploads button[data-sort=code]').closest('th').getAttribute('aria-sort');"), "descending");
    const firstCode = await sess.exec("return document.querySelector('#uploads [data-role=rows] tr td').textContent;");
    assert.ok(String(firstCode).includes("Beta"), `descending puts Beta first, got ${firstCode}`);
    await sess.exec("document.querySelector('#uploads button[data-sort=status]').dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}));");
    assert.equal(await sess.exec("return document.querySelector('#uploads button[data-sort=status]').closest('th').getAttribute('aria-sort');"), "ascending", "shift-click added a second sort key");
    assert.equal(await sess.exec("return document.querySelector('#uploads button[data-sort=code]').closest('th').getAttribute('aria-sort');"), "descending", "the first key is kept");

    // Column chooser: hide Family, move Status first; the choice is saved for this user (checked through the API).
    await sess.exec("document.querySelector('#uploads [data-role=columns] input[data-col=family]').click();");
    assert.equal(Number(await count(sess, "#uploads th button[data-sort=family]")), 0, "the Family column was hidden");
    await sess.exec("for(let i=0;i<5;i++){const b=document.querySelector('#uploads [data-col-row=status] [data-move=up]');if(b&&!b.disabled)b.click();}");
    const heads = await sess.exec("return [...document.querySelectorAll('#uploads thead th')].map(t=>t.textContent.replace(/[▲▼\\d ]+$/,'').trim());");
    assert.equal(String((heads as string[])[0]), "Status", `Status moved first, got ${JSON.stringify(heads)}`);
    await waitFor(async () => {
      const saved = await apiJson<{ data: { columns?: string[] } | null }>(`/api/v1/user-prefs/lists/${LIST_KEY}`);
      return (saved.body.data?.columns || [])[0] === "status" && !(saved.body.data?.columns || []).includes("family");
    }, { message: "the column choice to be saved for the user" });

    // Export is exactly what is shown: visible columns in order, filtered and sorted rows. CSV, then JSON.
    await sess.exec("document.querySelector('#uploads [data-role=export]').click();");
    const csv = (await waitDownload(sess)) as { name: string; text: string };
    assert.match(csv.name, /imported-schemas\.csv$/);
    const csvLines = csv.text.replace(/^﻿/, "").trim().split(/\r?\n/);
    assert.equal(csvLines[0], "Status,Schema,Version", "headers are the visible columns, in the shown order");
    assert.equal(csvLines.length, 3, "only the two rows that are shown");
    assert.ok(at(csvLines, 1).includes("Beta") && at(csvLines, 2).includes("Alpha"), "rows in the shown sort order");
    await sess.exec("document.querySelector('#uploads [data-role=export-json]').click();");
    const json = (await waitDownload(sess, { after: 1 })) as { name: string; text: string };
    assert.match(json.name, /imported-schemas\.json$/);
    const parsed = JSON.parse(json.text) as Array<Record<string, unknown>>;
    assert.equal(parsed.length, 2);
    assert.deepEqual(Object.keys(at(parsed, 0)), ["status", "code", "version"], "JSON carries the same visible columns in the same order");

    // + Add filter, then Clear all brings back what the search hid.
    await sess.exec("document.querySelector('#uploads [data-role=filter-column]').value='code';document.querySelector('#uploads [data-role=filter-column]').dispatchEvent(new Event('change',{bubbles:true}));");
    await sess.exec("document.querySelector('#uploads [data-role=filter-op]').value='contains';document.querySelector('#uploads [data-role=filter-value]').value='Alpha';document.querySelector('#uploads [data-role=filter-add]').click();");
    await waitFor(async () => Number(await count(sess, "#uploads [data-role=rows] tr")) === 1, { message: "the added filter to leave one row" });
    assert.equal(Number(await count(sess, "#uploads [data-applied=code]")), 1, "the filter is shown as a removable chip");

    // Save this view (opens by default), confirm through the API, then Clear all.
    await sess.exec("document.querySelector('#uploads [data-role=save-view]').click();");
    await sess.exec("document.querySelector('#uploads [data-role=view-name]').value='Alpha only';document.querySelector('#uploads [data-role=view-make-default]').click();document.querySelector('#uploads [data-role=view-save]').click();");
    await waitFor(async () => {
      const views = await apiJson<{ data?: Array<{ name: string; isDefault: boolean; definition: { filters?: Array<{ col: string; value: string }>; q?: string } }> }>(`/api/v1/user-prefs/lists/${LIST_KEY}/views`);
      const v = (views.body.data || []).find((x) => x.name === "Alpha only");
      return !!v && v.isDefault && (v.definition.filters || []).some((f) => f.col === "code" && f.value === "Alpha") && v.definition.q === `SitList${nonce}*`;
    }, { message: "the saved view with its filter model and search text" });
    await sess.exec("document.querySelector('#uploads [data-role=clear-all]').click();");
    await waitFor(async () => Number(await count(sess, "#uploads [data-role=rows] tr")) >= 2 && (await pageText(sess)).includes(at(roots, 1)), { message: "Clear all to bring the rows back" });
    assert.equal(String(await sess.exec("return document.getElementById('uploads-search').value;")), "", "Clear all emptied the search box too");

    // Reload: the saved columns and the default view are back without any click.
    await browser.open("/reference.html");
    await waitFor(async () => Number(await count(sess, "#uploads [data-role=rows] tr")) === 1, { message: "the default view to apply on load (one row)" });
    const headsAfter = await sess.exec("return [...document.querySelectorAll('#uploads thead th')].map(t=>t.textContent.replace(/[▲▼\\d ]+$/,'').trim());");
    assert.equal(String((headsAfter as string[])[0]), "Status", "the saved column order survived the reload");
  } catch (error) {
    await saveShot(sess, "list-framework-demo");
    throw error;
  }
});
