// KAN-2550 (slice 7 of KAN-2525) on the live GUI: console-screen list pages draw their list through the
// uniform list framework. Naming conventions (/naming.html, list key naming-conventions) is the proof page:
// the API always returns one row per naming kind, so the list is never empty. Proves, through the DOM a
// person uses and confirmed through the API where something is stored: the shared toolbar is there and the
// older find box and sort menu are gone, search narrows the rows, a header click sorts (aria-sort), the
// column chooser hides a column and the choice is saved for the user through /api/v1/user-prefs/lists, and
// export writes exactly the visible columns. The user's saved choices for the list are removed at the end.
// Not covered here: the row-selection behaviour of pages with a write action (tests/console-screen-sbelist-adapter.test.ts)
// and the column derivation (same file).
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { captureDownloads, count, pageText, saveShot, sharedBrowser, waitDownload, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";
import { apiJson } from "../lib/client.ts";
import { must } from "../lib/must.ts";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 25000, ...o });

const LIST_KEY = "naming-conventions";
const PAGE = "/naming.html";

async function cleanup() {
  const views = await apiJson<{ data?: Array<{ id: string }> }>(`/api/v1/user-prefs/lists/${LIST_KEY}/views`);
  for (const v of views.body.data || []) await apiJson(`/api/v1/user-prefs/lists/${LIST_KEY}/views/${v.id}`, { method: "DELETE" });
  await apiJson(`/api/v1/user-prefs/lists/${LIST_KEY}`, { method: "DELETE" });
}
after(cleanup);

nodeTest("CL-GUI1 Naming conventions: toolbar, search, sort, saved columns and export on a console-screen list", async (t: TestContext) => {
  if (!(await browser.available("console-list-framework"))) { t.skip(browser.reason); return; }

  await cleanup(); // start from the list's defaults
  const api = await apiJson<{ data?: unknown[] } | unknown[]>("/api/v1/naming");
  const apiRows = Array.isArray(api.body) ? api.body : (api.body as { data?: unknown[] }).data || [];
  assert.ok(apiRows.length >= 2, `the naming API returns one row per kind, got ${apiRows.length}`);

  const sess = await browser.open(PAGE);
  try {
    await captureDownloads(sess);
    await waitFor(async () => Number(await count(sess, "#screen-view [data-role=rows] tr")) === apiRows.length, { message: "the framework list to show every naming kind" });

    // One toolbar: the framework's, not the older find box and sort menu.
    assert.equal(Number(await count(sess, "#screen-view [data-role=search]")), 1, "the framework search box is there");
    assert.equal(Number(await count(sess, ".bento-findsort")), 0, "the older find and sort tiles are gone");
    assert.equal(Number(await count(sess, ".opsc-list-search")), 0, "the older filter box is gone");

    // Search narrows the rows; clearing it brings them back.
    const firstCell = String(await sess.exec("return document.querySelector('#screen-view [data-role=rows] tr td').textContent;")).trim();
    assert.ok(firstCell.length > 0, "the first cell has text to search for");
    await sess.exec("const s=document.querySelector('#screen-view [data-role=search]');s.value=arguments[0];s.dispatchEvent(new Event('input',{bubbles:true}));", [firstCell]);
    await waitFor(async () => {
      const n = Number(await count(sess, "#screen-view [data-role=rows] tr"));
      return n >= 1 && n < apiRows.length;
    }, { message: "the search to narrow the rows" });
    await sess.exec("const s=document.querySelector('#screen-view [data-role=search]');s.value='';s.dispatchEvent(new Event('input',{bubbles:true}));");
    await waitFor(async () => Number(await count(sess, "#screen-view [data-role=rows] tr")) === apiRows.length, { message: "the rows to come back when the search is cleared" });

    // A header click sorts (aria-sort on the header).
    const sortKeys = (await sess.exec("return [...document.querySelectorAll('#screen-view thead button[data-sort]')].map(b=>b.getAttribute('data-sort'));")) as string[];
    assert.ok(sortKeys.length >= 2, `at least two sortable columns, got ${JSON.stringify(sortKeys)}`);
    await sess.exec("document.querySelector('#screen-view thead button[data-sort]').click();");
    assert.equal(
      await sess.exec("return document.querySelector('#screen-view thead button[data-sort]').closest('th').getAttribute('aria-sort');"),
      "ascending",
      "the first click sorts ascending"
    );

    // Column chooser: hide the last visible column; the choice is saved for this user.
    const hide = must(sortKeys[sortKeys.length - 1], "the last sort key");
    await sess.exec("document.querySelector('#screen-view [data-role=columns] input[data-col=' + arguments[0] + ']').click();", [hide]);
    assert.equal(Number(await count(sess, `#screen-view th button[data-sort=${hide}]`)), 0, "the column was hidden");
    await waitFor(async () => {
      const saved = await apiJson<{ data: { columns?: string[] } | null }>(`/api/v1/user-prefs/lists/${LIST_KEY}`);
      const cols = saved.body.data?.columns || [];
      return cols.length > 0 && !cols.includes(hide);
    }, { message: "the column choice to be saved for the user" });

    // Export is exactly what is shown: the visible columns, one line per row.
    await sess.exec("document.querySelector('#screen-view [data-role=export]').click();");
    const csv = (await waitDownload(sess)) as { name: string; text: string };
    assert.match(csv.name, new RegExp(`${LIST_KEY}\\.csv$`));
    const lines = csv.text.replace(/^﻿/, "").trim().split(/\r?\n/);
    assert.equal(lines.length, apiRows.length + 1, "a header line and one line per row");
    const visibleHeads = (await sess.exec("return [...document.querySelectorAll('#screen-view thead th')].map(t=>t.textContent.replace(/[▲▼\\d ]+$/,'').trim());")) as string[];
    assert.equal(must(lines[0], "the export header line").split(",").length, visibleHeads.length, "the export has the visible columns only");

    // The saved choice comes back after a reload with no click.
    await browser.open(PAGE);
    await waitFor(async () => (await pageText(sess)).length > 0 && Number(await count(sess, "#screen-view [data-role=rows] tr")) === apiRows.length, { message: "the list to reload" });
    assert.equal(Number(await count(sess, `#screen-view th button[data-sort=${hide}]`)), 0, "the hidden column stayed hidden after a reload");
  } catch (error) {
    await saveShot(sess, "console-list-framework");
    throw error;
  }
});
