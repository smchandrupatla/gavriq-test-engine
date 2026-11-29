// KAN-2236: Message Schemes > Import schema takes one schema file per import. The file inputs are
// single-file, so the native picker cannot select several, but a drag-and-drop can carry several
// files. Until this fix the dropzone put all of them into the input: Validate judged only the
// first, enabled Confirm upload, and the server refused at upload time (422 one_schema_only).
// The screen now refuses the drop itself, before anything is selected or sent.
//
// Drives the deployed console with a real browser and a real drop event on the dropzone.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { openConsole, withConsolePage } from "../lib/ui.ts";
import { ENV } from "../lib/env.ts";

type DroppedFile = { name: string; content: string };

const xsd = (element: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?><xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="${element}" type="xs:string"/></xs:schema>`;

async function openImportSchema(page: Page): Promise<string[]> {
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/api\/v1\/(catalog\/iso|imports?)\b/.test(request.url())) sent.push(new URL(request.url()).pathname);
  });
  await openConsole(page);
  await page.goto(`${ENV.webBase}/?page=msgImportSchema`, { waitUntil: "networkidle", timeout: 30000 });
  await page.waitForSelector("#sbe-schema-drop", { timeout: 20000 });
  await page.waitForSelector("#sbe-confirm-upload", { timeout: 20000 });
  return sent;
}

/** Fires a real drop event carrying the given files at the schema dropzone. */
async function dropOnSchemaZone(page: Page, files: DroppedFile[]): Promise<void> {
  await page.evaluate((list) => {
    const transfer = new DataTransfer();
    for (const file of list) transfer.items.add(new File([file.content], file.name, { type: "application/xml" }));
    const zone = document.getElementById("sbe-schema-drop");
    if (!zone) throw new Error("schema dropzone #sbe-schema-drop is not on the page");
    zone.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
  }, files);
}

async function workbenchState(page: Page) {
  return page.evaluate(() => {
    const input = document.getElementById("sbe-schema-file") as HTMLInputElement | null;
    const result = document.getElementById("sbe-import-result");
    const confirm = document.getElementById("sbe-confirm-upload") as HTMLButtonElement | null;
    const chosen = document.getElementById("sbe-schema-chosen");
    return {
      selected: input?.files ? Array.from(input.files).map((file) => file.name) : [],
      multiple: Boolean(input?.multiple),
      resultText: result?.textContent ?? "",
      rejected: result?.getAttribute("data-sbe-rejected") ?? null,
      confirmDisabled: confirm ? confirm.disabled : null,
      chosenText: chosen?.textContent ?? "",
    };
  });
}

test("KAN-2236 Import schema: one dropped schema file is selected (realistic path)", { timeout: 120000 }, async () => {
  await withConsolePage(async (page) => {
    await openImportSchema(page);
    await dropOnSchemaZone(page, [{ name: "kan2236-single.xsd", content: xsd("SingleDrop") }]);
    await page.waitForFunction(() => (document.getElementById("sbe-schema-file") as HTMLInputElement | null)?.files?.length === 1, null, { timeout: 10000 });
    const state = await workbenchState(page);
    assert.deepEqual(state.selected, ["kan2236-single.xsd"], "a single dropped file must be selected");
    assert.equal(state.multiple, false, "the schema input stays single-file");
    assert.equal(state.rejected, null, "a single file is not a refusal");
    assert.match(state.chosenText, /kan2236-single\.xsd/, "the chosen-file line names the dropped file");
  });
});

test("KAN-2236 Import schema: two dropped schema files are refused on the page and nothing is sent (edge case)", { timeout: 120000 }, async () => {
  await withConsolePage(async (page) => {
    const sent = await openImportSchema(page);
    await dropOnSchemaZone(page, [
      { name: "kan2236-first.xsd", content: xsd("FirstOfTwo") },
      { name: "kan2236-second.xsd", content: xsd("SecondOfTwo") },
    ]);
    await page.waitForFunction(() => Boolean(document.getElementById("sbe-import-result")?.getAttribute("data-sbe-rejected")), null, { timeout: 10000 });
    const state = await workbenchState(page);
    assert.equal(state.rejected, "one_schema_only", "the refusal carries the same code the server uses");
    assert.match(state.resultText, /Choose one schema file\. 2 files were dropped, so nothing was selected\./);
    assert.deepEqual(state.selected, [], "neither dropped file may end up selected");
    assert.doesNotMatch(state.chosenText, /kan2236-(first|second)\.xsd/, "the chosen-file line must not list the refused files");
    assert.equal(state.confirmDisabled, true, "Confirm upload stays disabled");
    assert.deepEqual(sent, [], "the refusal happens before any validate or upload request");
  });
});

test("KAN-2236 Import schema: a multi-file drop cannot replace or add to a file already selected (adversarial case)", { timeout: 120000 }, async () => {
  await withConsolePage(async (page) => {
    const sent = await openImportSchema(page);
    await dropOnSchemaZone(page, [{ name: "kan2236-kept.xsd", content: xsd("KeptSelection") }]);
    await page.waitForFunction(() => (document.getElementById("sbe-schema-file") as HTMLInputElement | null)?.files?.length === 1, null, { timeout: 10000 });
    // Three files this time, one of them named like the selection already in place.
    await dropOnSchemaZone(page, [
      { name: "kan2236-kept.xsd", content: xsd("Impostor") },
      { name: "kan2236-extra-a.xsd", content: xsd("ExtraA") },
      { name: "kan2236-extra-b.xsd", content: xsd("ExtraB") },
    ]);
    await page.waitForFunction(() => Boolean(document.getElementById("sbe-import-result")?.getAttribute("data-sbe-rejected")), null, { timeout: 10000 });
    const state = await workbenchState(page);
    assert.equal(state.rejected, "one_schema_only");
    assert.match(state.resultText, /3 files were dropped, so nothing was selected\./);
    assert.deepEqual(state.selected, ["kan2236-kept.xsd"], "the earlier single selection is left exactly as it was");
    assert.deepEqual(sent, [], "nothing is sent by a refused drop");
  });
});
