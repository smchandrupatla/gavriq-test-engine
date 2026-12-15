// KAN-2579. One GUI case per ISO 20022 message schema: import the XSD through Import Scheme, confirm the scheme is
// listed (Scheme definitions: its message card, and the Message designer: its tile), create a message definition from it
// in the Message designer and save it, confirm the saved definition is listed in View saved definitions and opens
// (read-only page, Message type and field count), then remove everything the case made: the definition, then the scheme.
//
// The schemas come from SBE_ISO_FILES and SBE_ISO_SHARD exactly as in 74e (sit/lib/iso-xsd-files.mjs): one or more folders,
// searched recursively, default tests/fixtures/iso20022; each *.xsd is its own test named by its message identifier. A scheme
// somebody already imported is never re-imported or deleted; that case is skipped. Everything this file creates is also
// removed in the after hook, also when a step fails.
//
// The offline counterpart is scripts/iso20022-sweep.ts, which runs the same product code for all schemas without a stack and
// found the limit this case also meets: a message of more than 5000 tags cannot be saved with every tag in it, so the case
// saves the Message designer's default selection (the mandatory tags; one optional tag when the message has none), which is
// what a person gets by choosing the message and pressing Save definition.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { apiJson, saveShot, sharedBrowser, text, uniqueName, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";
import { importOutcome, importSchema } from "../lib/selenium/flows.mjs";
import {
  addFirstOptionalTag, chooseMode, chooseTile, definitionFull, filterSaved, nameDefinition, openDefinitionView, openFamily, openSaved,
  openSchemeDefinitions, openStudio, publishState, savedDefinition, tileCodes, uploadByCode, viewMeta, visibleSavedNames, waitPublished,
  mainText, definitionRow,
} from "../lib/selenium/definitions.mjs";
import { isoDirs, isoFilesForShard } from "../lib/iso-xsd-files.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

/** Big messages draw thousands of rows, so every wait here allows a minute. */
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 60000, ...o });

/** What this file stored, removed by exact id/code so a similarly named scheme or definition of someone else is never touched. */
const createdDefinitions: string[] = [];
const createdSchemes: string[] = [];
async function removeDefinition(id: string) {
  await apiJson(`/api/v1/definitions/${encodeURIComponent(id)}`, { method: "DELETE" });
}
async function removeScheme(code: string) {
  const row = await uploadByCode(code);
  if (row) await apiJson(`/api/v1/catalog/designer-types/${encodeURIComponent(row.id)}`, { method: "DELETE" });
}
after(async () => {
  for (const id of createdDefinitions) await removeDefinition(id);
  for (const code of createdSchemes) await removeScheme(code);
});

const files = isoFilesForShard();
if (!files.length) {
  nodeTest("ISO 20022 message definitions: at least one XSD is available", () => {
    assert.fail(`no .xsd files under ${isoDirs().join(", ")}; set SBE_ISO_FILES to the folder holding the ISO 20022 message schemas`);
  });
}

for (const file of files) {
  const fileName = file.split("/").pop() ?? file;
  const messageId = fileName.replace(/\.xsd$/i, "");
  nodeTest(`ISO ${messageId} imports, is listed, makes a message definition that is saved, listed and opens, and is removed`, { timeout: 30 * 60_000 }, async (t: TestContext) => {
    if (!(await browser.available(`iso-def-${messageId}`))) { t.skip(browser.reason); return; }
    const xsd = readFileSync(file, "utf8").replace(/^﻿/, "");
    const sess = await browser.signedIn();
    const definitionName = uniqueName(`Iso ${messageId}`);
    let code = "";
    let definitionId = "";
    try {
      // 1. Import through the screen. A scheme that is already stored belongs to someone else: leave it.
      await importSchema(sess, browser, { format: "XSD", fileName, content: xsd });
      const outcome = await importOutcome(sess);
      if (!outcome.stored && /already|duplicate/i.test(outcome.text)) { t.skip(`${messageId} is already imported; not touched`); return; }
      assert.equal(outcome.stored, true, outcome.text);
      assert.ok(outcome.code, `the import result names no scheme code: ${outcome.text}`);
      code = outcome.code;
      createdSchemes.push(code);
      const scheme = await uploadByCode(code);
      assert.ok(scheme, `${code} is not in the import list after it was stored`);

      // 2. Listed in Scheme definitions: its message card shows the whole message's field count.
      await openSchemeDefinitions(sess, browser);
      await openFamily(sess, scheme.family || code);
      const card = await waitFor(async () => sess.exec("const c=document.querySelector(\".opsc-msgtype-card[data-scheme-code='\"+arguments[0]+\"']\");return c?c.innerText.replace(/\\n+/g,' | '):null;", [code]), { message: `message card ${code}` }) as string;
      assert.match(card, new RegExp(`FIELDS \\| ${outcome.fieldCount}(?!\\d)`), `the message card should show ${outcome.fieldCount} fields: ${card}`);
      assert.ok((await mainText(sess)).includes(code), "the scheme definitions screen names the scheme");

      // 3. Listed in the Message designer: a tile for the scheme, enabled.
      await openStudio(sess, browser);
      await waitFor(async () => ((await tileCodes(sess)) as string[]).includes(code), { message: `the Message designer tile for ${code}` });
      const disabled = await sess.exec("const b=document.querySelector(\".sbe-studio-msg[data-code='\"+arguments[0]+\"']\");return b?b.disabled:null;", [code]);
      assert.equal(disabled, false, `the ${code} tile must be choosable`);

      // 4. Create the definition from it: choose the tile, one message, name it, wait for the first save, add a tag when the message has no mandatory one, Save definition.
      await chooseTile(sess, code);
      await chooseMode(sess, false);
      await nameDefinition(sess, definitionName);
      const draft = await savedDefinition(definitionName);
      definitionId = String(draft.id);
      createdDefinitions.push(definitionId);
      if (!Number(draft.fieldCount)) {
        await addFirstOptionalTag(sess);
        await waitFor(async () => Number((await definitionRow(definitionName))?.fieldCount) >= 1, { message: "the added tag to be saved" });
      }
      await waitFor(async () => { const p = (await publishState(sess)) as { disabled: boolean } | null; return Boolean(p && !p.disabled); }, { message: "Save definition to enable" });
      await sess.exec("document.querySelector(\"[data-testid='studio-save-button']\").click();");
      await waitPublished(sess, definitionName);

      // 5. The API agrees: an active definition of this message type, linked to the scheme, with fields.
      const saved = await definitionFull(definitionId);
      assert.ok(saved, "the saved definition can be read back");
      assert.equal(saved.msgTypeCode, code, "the definition's message type");
      assert.equal(saved.schemaId, scheme.id, "the definition is linked to the scheme it was made from");
      assert.equal(saved.state, "active", "Save definition makes the definition active");
      assert.ok(saved.fieldCount >= 1 && saved.fields.length === saved.fieldCount, "the definition carries its fields");

      // 6. Listed in View saved definitions.
      await openSaved(sess, browser);
      await filterSaved(sess, definitionName);
      await waitFor(async () => ((await visibleSavedNames(sess)) as string[]).includes(definitionName), { message: "the definition in the saved list" });

      // 7. It opens: the read-only page shows its name, message type and field count.
      await openDefinitionView(sess, browser, definitionId);
      assert.equal(await text(sess, "[data-testid='saved-definition-title']"), definitionName);
      const meta = (await viewMeta(sess)) as Record<string, string>;
      assert.equal(meta["Message type"], code);
      assert.match(meta["Fields"] ?? "", new RegExp(`^${saved.fieldCount} \\(\\d+ mandatory\\)$`));

      // 8. Clean up through the API (the after hook repeats this if a step above failed), then confirm on screen the definition is gone.
      await removeDefinition(definitionId);
      createdDefinitions.splice(createdDefinitions.indexOf(definitionId), 1);
      assert.equal(await definitionFull(definitionId), null, "the definition is deleted");
      await removeScheme(code);
      createdSchemes.splice(createdSchemes.indexOf(code), 1);
      assert.equal(await uploadByCode(code), null, `${code} is deleted`);
      await openSaved(sess, browser);
      await filterSaved(sess, definitionName);
      assert.equal(((await visibleSavedNames(sess)) as string[]).includes(definitionName), false, "the deleted definition is no longer listed");
    } catch (error) {
      await saveShot(sess, `iso-def-${messageId}`);
      throw error;
    }
  });
}
