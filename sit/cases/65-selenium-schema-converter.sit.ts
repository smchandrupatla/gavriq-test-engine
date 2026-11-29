// Schema Converter (Message Schemes → Schema Converter, /schema-converter.html): the whole page,
// driven by Selenium against the deployed web tier and API.
//
// KAN-1764 (2026-11-11): the source side was narrowed to "pick an existing XSD or JSD scheme from
// Scheme Definitions" -- no more free-text paste, local upload, XML/JSON-sample inference,
// YAML or flat-file-as-source. The groups below were updated to match: the old "C. Upload"
// group is now "C. Source scheme picker" (the Scheme Definitions hand-off, both directions);
// the convert matrix (D) drops every removed source/target; groups that only ever used a
// still-valid jsd/xsd source (E, F, H, most of G, most of I, J, K, L, M) are unchanged.
//
// What is covered, and why each group exists:
//   A. Page contract          - controls, option lists, the Convert button's disabled reason.
//   B. Inspect                - each remaining source format (xsd, jsd) lists the right fields.
//   C. Source scheme picker   - Scheme Definitions' "Use this schema for Schema Converter" hand-off,
//                               in both directions, landing on Step 1 with fields already inspected;
//                               a live JSON Schema <-> XSD round trip through that real orchestration.
//   D. Convert matrix         - source x target x flat layout x delimiter. The definition shown
//                               is compared with what the API returns for the same request.
//   E. Selection              - Select all / Mandatory only / Optional only / Deselect all.
//   F. Requiredness policy    - preserve / mandatory / optional.
//   G. Fixed-width columns    - a repeating group used to inherit width 50 and abort the whole
//                               conversion; too-narrow widths must be reported, never truncated.
//   H. Sample options         - sample count, items per repeating field, bounds.
//   I. Errors                 - unreadable, empty, unsupported and oversize input.
//   J. Stale previews         - changing anything invalidates the preview.
//   K. Downloads              - definition and samples ZIP.
//   L. Hand-off to import     - Continue to Import Scheme.
//   M. Access and a11y        - no session, labels, live status region.
import { after, test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { CHOICE_XSD, CUSTOMER_FIELDS, CUSTOMER_JSD, DELIMITED_JSD, ORDER_FIELDS, ORDER_XSD } from "../lib/selenium/converter-fixtures.mjs";
import {
  DEFINITION_EXTENSION, DELIMITERS, SAMPLE_EXTENSION, SOURCE_LABELS, TARGET_LABELS, allSamples, apiConvert, backToStep,
  convertNow, fieldRows, formatTileLabels, formatTileValue, inspectSource, loadSource, openConverter,
  pageRequest, preview, raw, selectFields, setInclude, setOptions, setSource, setWidth, sourcePickerState,
  status, structureSummary,
} from "../lib/selenium/converter-page.mjs";
import { clickDetail, detailButton, dropUploads, mainText, openFamily } from "../lib/selenium/definitions.mjs";
import {
  attribute, click, count, downloads, exists, isDisabled, optionTexts, pageText, saveShot, selectOption,
  setValue, sharedBrowser, sleep, text, uniqueName, value, visible, waitDownload, waitFor, waitHidden, waitVisible,
} from "../lib/selenium/flow.mjs";
// apiJson comes straight from client.ts, not flow.mjs's re-export of it: flow.mjs is typed `any`
// via the project-wide `declare module "*.mjs"` wildcard, which drops apiJson's generic
// signature and broke this file's one `apiJson<T>(...)` call (TS2347); client.ts is a real,
// typed .ts module, the same import every other sit case using apiJson<T>() already uses.
import { apiJson } from "../lib/client.ts";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

type Sess = Awaited<ReturnType<typeof openConverter>>;

/**
 * One GUI case: skipped when no Selenium endpoint is up, screenshotted when it fails. It is called
 * `test` on purpose: the Test Engine's catalogue lists cases by scanning the source for a call named
 * test whose first argument is a double-quoted string, so every case below is written out with a
 * literal name (no names built in loops).
 */
function test(name: string, fn: (sess: Sess, t: TestContext) => Promise<void>) {
  nodeTest(name, async (t) => {
    if (!(await browser.available(`converter-${name}`))) { t.skip(browser.reason); return; }
    const sess = await openConverter(browser);
    try { await fn(sess, t); }
    catch (error) { await saveShot(sess, `converter-${name}`); throw error; }
  });
}

const SOURCES = {
  xsd: { format: "xsd", content: ORDER_XSD, fields: ORDER_FIELDS, root: "Order" },
  jsd: { format: "jsd", content: CUSTOMER_JSD, fields: CUSTOMER_FIELDS, root: "Customer" },
} as const;
type SourceKey = keyof typeof SOURCES;

// ------------------------------------------------------------------------------------------
// A. Page contract
// ------------------------------------------------------------------------------------------
test("UC-msgSchemaConverter | A1 Schema Converter opens with every control and Convert disabled with a reason", async (sess) => {
  assert.match(await text(sess, "h1"), /Schema Converter/);
  for (const id of ["source-format-tiles", "choose-scheme", "source-content", "inspect", "target-format-tiles", "requiredness", "sample-count", "repeat-count", "flat-mode", "delimiter", "convert"]) {
    assert.ok(await exists(sess, `#${id}`), `#${id} missing`);
  }
  assert.equal(await isDisabled(sess, "#convert"), true);
  assert.equal(await isDisabled(sess, "#inspect"), true, "nothing has been picked yet");
  assert.match(await text(sess, "#convert-hint"), /Inspect the source definition first/);
  assert.equal(await visible(sess, "#preview"), false, "the preview must be hidden before any conversion");
  assert.equal(await exists(sess, "#choose-different-scheme:not([hidden])"), false, "no scheme picked yet");
});

test("UC-msgSchemaConverter | A2 option lists offer only the documented source formats and the narrowed target/layout/delimiter/requirement lists", async (sess) => {
  assert.deepEqual(await formatTileLabels(sess, "source-format"), Object.values(SOURCE_LABELS));
  assert.deepEqual(await formatTileLabels(sess, "target-format"), Object.values(TARGET_LABELS));
  assert.deepEqual(await optionTexts(sess, "#flat-mode"), ["Fixed width", "CSV"]);
  assert.deepEqual(await optionTexts(sess, "#delimiter"), DELIMITERS.map((d: any) => d.label));
  assert.deepEqual(await optionTexts(sess, "#requiredness"), ["Preserve source", "Make selected fields mandatory", "Make selected fields optional"]);
  assert.equal(await value(sess, "#sample-count"), "3");
  assert.equal(await value(sess, "#repeat-count"), "1");
});

test("UC-msgSchemaConverter | A3 the sidebar lists Schema Converter under Message Schemes and marks it active", async (sess) => {
  await waitVisible(sess, "[data-app-nav] a, [data-app-nav] .opsc-navitem, [data-app-nav] div");
  const nav = await text(sess, "[data-app-nav]");
  for (const label of ["Message Schemes", "Import Scheme", "Schema Converter", "Scheme Definitions"]) assert.ok(nav.includes(label), `nav lacks ${label}`);
});

test("UC-msgSchemaConverter | A4 the help text documents fixed-width padding, repeated groups and unsupported constructs", async (sess) => {
  const help = await raw(sess, "details");
  assert.match(help, /Ten fields of width 50 make a 500-character record/);
  assert.match(help, /Repeated groups occupy one column encoded as JSON/);
  assert.match(help, /XSD choices/);
});

// ------------------------------------------------------------------------------------------
// B. Inspect: each remaining source format lists its fields
// ------------------------------------------------------------------------------------------
async function inspectCase(sess: Sess, key: SourceKey) {
  const source = SOURCES[key];
  const result = await loadSource(sess, source.format, source.content);
  assert.match(result.message, new RegExp(`Inspected ${source.fields.length} fields`));
  const rows = await fieldRows(sess);
  assert.deepEqual(rows.map((r: any) => ({ path: r.path, required: r.required, type: r.type })), source.fields.map((f: any) => ({ path: f.path, required: f.required, type: f.type })));
  assert.ok(rows.every((r: any) => r.included), "every field starts selected");
  assert.equal(await isDisabled(sess, "#convert"), false, "Convert enables once fields are listed");
  assert.equal(await text(sess, "#convert-hint"), "");
  assert.match(await text(sess, "#field-summary"), new RegExp(`^${source.fields.length} fields\\.`));
}
test("UC-msgSchemaConverter | B1 xsd source: Inspect lists 4 fields with the right requirement", (sess) => inspectCase(sess, "xsd"));
test("UC-msgSchemaConverter | B2 jsd source: Inspect lists 5 fields with the right requirement", (sess) => inspectCase(sess, "jsd"));

test("UC-msgSchemaConverter | B3 a repeating group's default width is estimated from its JSON, not the 50-character scalar default", async (sess) => {
  await loadSource(sess, "xsd", ORDER_XSD);
  const rows = await fieldRows(sess);
  const line = rows.find((r: any) => r.path === "/Line")!;
  const scalar = rows.find((r: any) => r.path === "/OrderId")!;
  assert.equal(scalar.width, 50);
  assert.ok(line.width > 50, `Line width ${line.width} must exceed 50`);
});

// ------------------------------------------------------------------------------------------
// C. Source scheme picker: the Scheme Definitions hand-off, both directions
// ------------------------------------------------------------------------------------------
const prefixes: string[] = [];
after(async () => { for (const p of prefixes) await dropUploads(p); });
function root(prefix: string) { const r = uniqueName(prefix); prefixes.push(r); return r; }
const xsdFor = (r: string) => ORDER_XSD.replace('name="Order"', `name="${r}"`);
const jsdFor = (r: string) => CUSTOMER_JSD.replace('"title": "Customer"', `"title": "${r}"`);

/** Creates the fixture scheme this group picks from Scheme Definitions, through the real
 *  import API (POST /api/v1/catalog/iso/uploads, the same endpoint Import Scheme's own Confirm
 *  upload calls -- see apps/web/public/js/import-schema-fix.js's confirmUpload()) rather than
 *  driving the Import Scheme screen's own upload UI. That UI, and the shared importSchema()
 *  page-object helper, are already covered end-to-end by sit/cases/74d-selenium-schemes-
 *  import.sit.ts; group C's own job is Schema Converter's picker, not Import Scheme's upload
 *  flow, so setting the fixture up directly through the API it ultimately calls is the
 *  correct boundary, not a shortcut around something this group is supposed to prove. Returns
 *  the scheme's code (= its family name in Scheme Definitions, since a fresh import is its
 *  own family). */
async function importScheme(kind: "xsd" | "jsd", prefix: string) {
  const r = root(prefix);
  const file = kind === "xsd" ? { fileName: `${r}.xsd`, content: xsdFor(r) } : { fileName: `${r}.json`, content: jsdFor(r) };
  const res = await apiJson<{ code?: string; error?: { message?: string } }>("/api/v1/catalog/iso/uploads", {
    method: "POST",
    body: JSON.stringify({ schemas: [file], markdowns: [], confirm: true, format: kind === "xsd" ? "xsd" : "json" }),
  });
  assert.equal(res.status, 202, JSON.stringify(res.body));
  assert.ok(res.body.code, `no code in response: ${JSON.stringify(res.body)}`);
  return res.body.code!;
}

/** Waits for the Scheme Definitions page to actually be up (its own family cards, not just
 *  the URL having changed -- a full navigation plus the React mount can take a few seconds
 *  longer than flow.mjs's default 10 s waitFor), opens the given family/message, and clicks
 *  the "Use this schema for Schema Converter" action that only shows in picker mode. */
async function pickSchemeInDefinitions(sess: Sess, code: string) {
  await waitFor(async () => (await count(sess, ".opsc-family-card")) > 0, { timeout: 25000, message: "the scheme families" });
  await openFamily(sess, code);
  await waitFor(async () => sess.exec("const c=document.querySelector(\".opsc-msgtype-card[data-scheme-code='\"+arguments[0]+\"']\");if(!c)return false;c.click();return true;", [code]), { message: `message card ${code}` });
  await waitFor(() => detailButton(sess, "Use this schema for Schema Converter"), { timeout: 20000, message: "the picker action to show" });
  await clickDetail(sess, "Use this schema for Schema Converter");
}

test("UC-msgSchemaConverter | C1 Choose an existing schema navigates to Scheme Definitions with the picker flag", async (sess) => {
  await click(sess, "#choose-scheme");
  const url = await waitFor(async () => {
    const u = String(await sess.url());
    return /page=schemeDefinitions/.test(u) ? u : null;
  }, { message: "navigation to Scheme Definitions" });
  assert.match(url as string, /page=schemeDefinitions/);
  // pickFor itself is a one-shot query param: SchemeDefinitionsPage strips it via
  // replaceState the instant it mounts (the same pattern schemeTarget/startFormat already
  // use), so it can already be gone from the address bar by the time this resolves -- C2/C3's
  // "Use this schema for Schema Converter" action actually appearing is the real proof it
  // was honored, not the URL still carrying it a moment later.
});

test("UC-msgSchemaConverter | C2 picking an XSD scheme in Scheme Definitions returns to Schema Converter with fields already inspected", async (sess) => {
  const r = await importScheme("xsd", "SCC2");
  await click(sess, "#choose-scheme");
  await waitFor(async () => /page=schemeDefinitions/.test(String(await sess.url())), { message: "navigation to Scheme Definitions" });
  await pickSchemeInDefinitions(sess, r);
  // Not a URL check: schema-converter.html answers every plain GET with a 302 to a versioned
  // "/v/<hash>" path (a server-side cache-busting redirect the browser follows silently), so
  // the address bar never shows "schema-converter.html" again once Selenium is there. Not
  // "#inspect" either: a successful pick auto-advances past Step 0 (consumeSchemePick() runs
  // Inspect and calls showStep(1)), which hides Step 0's own fieldset -- and #inspect with it
  // -- before this line can ever observe it. #converter-steps is the one element every step
  // keeps visible, so it is the reliable "navigation landed" signal regardless of which step
  // the picker's auto-advance leaves the wizard on.
  await waitVisible(sess, "#converter-steps", { timeout: 20000 });
  await waitVisible(sess, "#fields tr");
  assert.equal(await formatTileValue(sess, "source-format"), "xsd");
  assert.deepEqual((await fieldRows(sess)).map((row: any) => row.path), ORDER_FIELDS.map((f: any) => f.path));
  assert.match((await sourcePickerState(sess)).picked, new RegExp(`Using ${r}\\.xsd from Scheme Definitions`));
  assert.equal((await sourcePickerState(sess)).chooseVisible, false);
  assert.equal((await sourcePickerState(sess)).chooseDifferentVisible, true);
  assert.equal(await isDisabled(sess, "#convert"), false);
  assert.equal(await sess.exec("return sessionStorage.getItem('sbe_scheme_picked_for_converter');"), null, "the hand-off is consumed once");
});

test("UC-msgSchemaConverter | C3 picking a JSON Schema scheme returns with format jsd and the right field list", async (sess) => {
  const r = await importScheme("jsd", "SCC3");
  await click(sess, "#choose-scheme");
  await waitFor(async () => /page=schemeDefinitions/.test(String(await sess.url())), { message: "navigation to Scheme Definitions" });
  await pickSchemeInDefinitions(sess, r);
  // Not a URL check: schema-converter.html answers every plain GET with a 302 to a versioned
  // "/v/<hash>" path (a server-side cache-busting redirect the browser follows silently), so
  // the address bar never shows "schema-converter.html" again once Selenium is there. Not
  // "#inspect" either: a successful pick auto-advances past Step 0 (consumeSchemePick() runs
  // Inspect and calls showStep(1)), which hides Step 0's own fieldset -- and #inspect with it
  // -- before this line can ever observe it. #converter-steps is the one element every step
  // keeps visible, so it is the reliable "navigation landed" signal regardless of which step
  // the picker's auto-advance leaves the wizard on.
  await waitVisible(sess, "#converter-steps", { timeout: 20000 });
  await waitVisible(sess, "#fields tr");
  assert.equal(await formatTileValue(sess, "source-format"), "jsd");
  assert.deepEqual((await fieldRows(sess)).map((row: any) => row.path), CUSTOMER_FIELDS.map((f: any) => f.path));
});

test("UC-msgSchemaConverter | C4 Choose a different schema re-triggers the same picker flow after one has already been picked", async (sess) => {
  const r = await importScheme("xsd", "SCC4");
  await click(sess, "#choose-scheme");
  await waitFor(async () => /page=schemeDefinitions/.test(String(await sess.url())), { message: "navigation to Scheme Definitions" });
  await pickSchemeInDefinitions(sess, r);
  // Not a URL check: schema-converter.html answers every plain GET with a 302 to a versioned
  // "/v/<hash>" path (a server-side cache-busting redirect the browser follows silently), so
  // the address bar never shows "schema-converter.html" again once Selenium is there. Not
  // "#inspect" either: a successful pick auto-advances past Step 0 (consumeSchemePick() runs
  // Inspect and calls showStep(1)), which hides Step 0's own fieldset -- and #inspect with it
  // -- before this line can ever observe it. #converter-steps is the one element every step
  // keeps visible, so it is the reliable "navigation landed" signal regardless of which step
  // the picker's auto-advance leaves the wizard on.
  await waitVisible(sess, "#converter-steps", { timeout: 20000 });
  await waitVisible(sess, "#fields tr");
  await backToStep(sess, 0);
  await click(sess, "#choose-different-scheme");
  const url = await waitFor(async () => {
    const u = String(await sess.url());
    return /page=schemeDefinitions/.test(u) ? u : null;
  }, { message: "navigation back to Scheme Definitions" });
  // Same one-shot pickFor caveat as C1: checked at the earliest resolvable moment, not
  // asserted to still be in the address bar afterwards.
  assert.match(url as string, /page=schemeDefinitions/);
});

test("UC-msgSchemaConverter | C5 abandoning a pick (navigating back without picking) shows a clear status, not silence", async (sess) => {
  await click(sess, "#choose-scheme");
  await waitFor(async () => /page=schemeDefinitions/.test(String(await sess.url())), { message: "navigation to Scheme Definitions" });
  await sess.go(`${ENV.webBase}/schema-converter.html`);
  await waitVisible(sess, "#inspect");
  assert.match((await status(sess)).message, /No schema was picked\. Choose an existing schema to continue\./);
});

test("UC-msgSchemaConverter | C6 live round trip: an XSD scheme converts to JSON Schema, and a JSON Schema scheme converts to XSD, both through the real picker", async (sess) => {
  const xsdCode = await importScheme("xsd", "SCC6X");
  await click(sess, "#choose-scheme");
  await waitFor(async () => /page=schemeDefinitions/.test(String(await sess.url())), { message: "navigation to Scheme Definitions" });
  await pickSchemeInDefinitions(sess, xsdCode);
  // Not a URL check: schema-converter.html answers every plain GET with a 302 to a versioned
  // "/v/<hash>" path (a server-side cache-busting redirect the browser follows silently), so
  // the address bar never shows "schema-converter.html" again once Selenium is there. Not
  // "#inspect" either: a successful pick auto-advances past Step 0 (consumeSchemePick() runs
  // Inspect and calls showStep(1)), which hides Step 0's own fieldset -- and #inspect with it
  // -- before this line can ever observe it. #converter-steps is the one element every step
  // keeps visible, so it is the reliable "navigation landed" signal regardless of which step
  // the picker's auto-advance leaves the wizard on.
  await waitVisible(sess, "#converter-steps", { timeout: 20000 });
  await waitVisible(sess, "#fields tr");
  assert.equal(await formatTileValue(sess, "source-format"), "xsd");
  await setOptions(sess, { target: "jsd" });
  assert.ok((await convertNow(sess)).ok);
  const toJson = await preview(sess);
  const asJson = JSON.parse(toJson.definition);
  assert.ok(Array.isArray(asJson.required) && asJson.required.length > 0);
  assert.match(await structureSummary(sess), /nodes/);

  const jsdCode = await importScheme("jsd", "SCC6J");
  await click(sess, "#choose-different-scheme");
  await waitFor(async () => /page=schemeDefinitions/.test(String(await sess.url())), { message: "navigation to Scheme Definitions" });
  await pickSchemeInDefinitions(sess, jsdCode);
  // Not a URL check: schema-converter.html answers every plain GET with a 302 to a versioned
  // "/v/<hash>" path (a server-side cache-busting redirect the browser follows silently), so
  // the address bar never shows "schema-converter.html" again once Selenium is there. Not
  // "#inspect" either: a successful pick auto-advances past Step 0 (consumeSchemePick() runs
  // Inspect and calls showStep(1)), which hides Step 0's own fieldset -- and #inspect with it
  // -- before this line can ever observe it. #converter-steps is the one element every step
  // keeps visible, so it is the reliable "navigation landed" signal regardless of which step
  // the picker's auto-advance leaves the wizard on.
  await waitVisible(sess, "#converter-steps", { timeout: 20000 });
  await waitVisible(sess, "#fields tr");
  assert.equal(await formatTileValue(sess, "source-format"), "jsd");
  await setOptions(sess, { target: "xsd" });
  assert.ok((await convertNow(sess)).ok);
  const toXsd = await preview(sess);
  assert.match(toXsd.definition, /<xs:schema/);
  assert.match(await structureSummary(sess), /nodes/);
});

// PEER REVIEW (code-review): pickableForConverter originally checked only selected.format,
// which let the action show for an official ISO 20022 catalogue message too -- one was never
// imported, so GET /api/v1/catalog/iso/uploads/:id/files/xsd 404s and the click always ended
// in a generic "Could not load this scheme's content" toast. Fixed by excluding
// source === "catalogue" the same way deletable() already excludes it from Edit/Delete; this
// proves the fix against a real catalogue message, not a mock.
test("UC-msgSchemaConverter | C7 an official ISO 20022 catalogue message has no Use this schema for Schema Converter action to pick", async (sess) => {
  await click(sess, "#choose-scheme");
  await waitFor(async () => /page=schemeDefinitions/.test(String(await sess.url())), { message: "navigation to Scheme Definitions" });
  await waitFor(async () => (await count(sess, ".opsc-family-card")) > 0, { timeout: 25000, message: "the scheme families" });
  await openFamily(sess, "pacs");
  await waitFor(() => sess.exec("const c=document.querySelector(\".opsc-msgtype-card[data-scheme-code='pacs.008.001.08']\");if(!c)return false;c.click();return true;"), { timeout: 20000, message: "the pacs.008.001.08 message card" });
  await waitFor(() => exists(sess, ".opsc-viewtoggle"), { timeout: 20000, message: "the definition details" });
  assert.equal(await detailButton(sess, "Use this schema for Schema Converter"), false, "an official catalogue message has no uploaded file for the action to fetch");
  assert.match(await mainText(sess), /Only XSD and JSON Schema schemes work in Schema Converter/);
});

// ------------------------------------------------------------------------------------------
// D. Convert matrix: source x target x layout x delimiter (only the formats this screen keeps)
// ------------------------------------------------------------------------------------------
type Target = { id: "jsd" | "xsd" | "flat"; layout?: "fixed" | "csv"; delimiter?: (typeof DELIMITERS)[number] };
const TARGETS: Target[] = [
  { id: "jsd" }, { id: "xsd" },
  { id: "flat", layout: "fixed" },
  { id: "flat", layout: "csv", delimiter: DELIMITERS[0] },
];
const MATRIX_SOURCES: SourceKey[] = ["xsd", "jsd"];

function targetName(t: Target) { return t.id === "flat" ? `flat ${t.layout}${t.delimiter ? ` (${t.delimiter.name})` : ""}` : t.id; }

async function convertAndCheck(sess: Sess, key: SourceKey, target: Target, extra: Record<string, unknown> = {}) {
  const source = SOURCES[key];
  await loadSource(sess, source.format, source.content);
  await setOptions(sess, { target: target.id, flatMode: target.layout, delimiter: target.delimiter?.value, ...extra });
  const result = await convertNow(sess);
  assert.ok(result.ok, `conversion failed: ${result.message}`);
  const shown = await preview(sess);
  assert.equal(shown.visible, true);
  assert.match(shown.validation, /generated samples validated against the portable JSON Schema/);
  assert.ok(shown.fileName.endsWith(`.${DEFINITION_EXTENSION[target.id]}`), `definition file name ${shown.fileName}`);
  if (source.root) assert.ok(shown.fileName.startsWith(`${source.root}.`), `definition named after the root: ${shown.fileName}`);
  // What the page shows must be what the API produces for the same request.
  const body = await pageRequest(sess, { source: source.format, sourceContent: source.content, target: target.id });
  const api = await apiConvert(body);
  assert.equal(api.status, 200, JSON.stringify(api.body).slice(0, 200));
  assert.equal(shown.definition, (api.body as { data: { content: string } }).data.content, "the preview definition equals the API's definition");
  // The full scheme structure view must mount against this exact converted content.
  assert.match(await structureSummary(sess), /nodes/);
  return shown;
}

async function matrixCase(sess: Sess, key: SourceKey, target: Target) {
  const shown = await convertAndCheck(sess, key, target);
  assert.equal(shown.sampleNames.length, 3, "three samples by default");
  const samples = await allSamples(sess);
  const ext = target.id === "flat" ? (target.layout === "csv" ? "csv" : "txt") : SAMPLE_EXTENSION[target.id as "jsd" | "xsd"];
  for (const s of samples) assert.ok(s.fileName.endsWith(`-sample-${samples.indexOf(s) + 1}.${ext}`), `sample file name ${s.fileName}`);
  const first = samples[0]!.content;
  if (target.id === "jsd") assert.equal(typeof JSON.parse(first), "object");
  if (target.id === "xsd") assert.match(first, /^<[A-Za-z_][\w.-]*[ >][\s\S]*<\/[A-Za-z_][\w.-]*>$/);
  if (target.id === "flat" && target.layout === "fixed") {
    const length = Number(/(\d+) characters/.exec(shown.recordLength)?.[1]);
    assert.ok(length > 0, `record length line: ${shown.recordLength}`);
    for (const s of samples) assert.equal(s.content.length, length, "every fixed-width record is exactly the record length");
  }
  if (target.id === "flat" && target.layout === "csv") {
    const [header, row] = first.split("\r\n");
    assert.ok(header!.split(",").every((p: any) => p.startsWith("/")), `CSV header ${header}`);
    assert.ok(row!.length > 0);
    assert.equal(shown.recordLength, "", "no record length for CSV");
  }

}

test("UC-msgSchemaConverter | D1 xsd → jsd: converts, validates, previews, shows the structure and matches the API", (sess) => matrixCase(sess, "xsd", TARGETS[0]!));
test("UC-msgSchemaConverter | D2 xsd → xsd: converts, validates, previews, shows the structure and matches the API", (sess) => matrixCase(sess, "xsd", TARGETS[1]!));
test("UC-msgSchemaConverter | D3 xsd → flat fixed: converts, validates, previews, shows the structure and matches the API", (sess) => matrixCase(sess, "xsd", TARGETS[2]!));
test("UC-msgSchemaConverter | D4 xsd → flat csv (comma): converts, validates, previews, shows the structure and matches the API", (sess) => matrixCase(sess, "xsd", TARGETS[3]!));
test("UC-msgSchemaConverter | D5 jsd → jsd: converts, validates, previews, shows the structure and matches the API", (sess) => matrixCase(sess, "jsd", TARGETS[0]!));
test("UC-msgSchemaConverter | D6 jsd → xsd: converts, validates, previews, shows the structure and matches the API", (sess) => matrixCase(sess, "jsd", TARGETS[1]!));
test("UC-msgSchemaConverter | D7 jsd → flat fixed: converts, validates, previews, shows the structure and matches the API", (sess) => matrixCase(sess, "jsd", TARGETS[2]!));
test("UC-msgSchemaConverter | D8 jsd → flat csv (comma): converts, validates, previews, shows the structure and matches the API", (sess) => matrixCase(sess, "jsd", TARGETS[3]!));

async function delimiterCase(sess: Sess, delimiter: (typeof DELIMITERS)[number]) {
  await loadSource(sess, "jsd", DELIMITED_JSD);
  await setOptions(sess, { target: "flat", flatMode: "csv", delimiter: delimiter.value, samples: 2 });
  assert.ok((await convertNow(sess)).ok);
  const shown = await preview(sess);
  const definition = JSON.parse(shown.definition);
  assert.equal(definition.mode, "csv");
  assert.equal(definition.delimiter, delimiter.value);
  assert.equal(definition.recordLength, undefined, "CSV has no record length");
  const [header, row] = (await allSamples(sess))[0]!.content.split("\r\n");
  assert.equal(header, ["/Text", "/Code"].join(delimiter.value));
  // The Text example contains every delimiter, a quote and a tab, so it must always be quoted.
  assert.ok(row!.startsWith('"a,b;c|d\te ""q"""'), `value not quoted correctly: ${row}`);
  assert.ok(row!.endsWith(`${delimiter.value}K1`), `row: ${row}`);

}
test("UC-msgSchemaConverter | D9a CSV with a comma delimiter: header and rows use it and values containing it are quoted", (sess) => delimiterCase(sess, DELIMITERS[0]!));
test("UC-msgSchemaConverter | D9b CSV with a semicolon delimiter: header and rows use it and values containing it are quoted", (sess) => delimiterCase(sess, DELIMITERS[1]!));
test("UC-msgSchemaConverter | D9c CSV with a pipe delimiter: header and rows use it and values containing it are quoted", (sess) => delimiterCase(sess, DELIMITERS[2]!));
test("UC-msgSchemaConverter | D9d CSV with a tab delimiter: header and rows use it and values containing it are quoted", (sess) => delimiterCase(sess, DELIMITERS[3]!));

test("UC-msgSchemaConverter | D10 CSV delimiter is remembered in the flat definition and in its API twin", async (sess) => {
  const shown = await convertAndCheck(sess, "jsd", { id: "flat", layout: "csv", delimiter: DELIMITERS[2] });
  assert.equal(JSON.parse(shown.definition).delimiter, "|");
});

// ------------------------------------------------------------------------------------------
// E. Field selection
// ------------------------------------------------------------------------------------------
test("UC-msgSchemaConverter | E1 Select all / Mandatory only / Optional only / Deselect all set the checkboxes and the Convert state", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  const included = async () => (await fieldRows(sess)).filter((r: any) => r.included).map((r: any) => r.path);
  await selectFields(sess, "mandatory");
  assert.deepEqual(await included(), ["/Id", "/Orders"]);
  assert.match((await status(sess)).message, /2 of 5 fields selected/);
  assert.equal(await isDisabled(sess, "#convert"), false);
  await selectFields(sess, "optional");
  assert.deepEqual(await included(), ["/Name", "/Address/Country", "/Active"]);
  assert.match((await status(sess)).message, /3 of 5 fields selected/);
  await selectFields(sess, "none");
  assert.deepEqual(await included(), []);
  assert.equal(await isDisabled(sess, "#convert"), true, "Convert is off with nothing selected");
  assert.match(await text(sess, "#convert-hint"), /Select at least one field/);
  await selectFields(sess, "all");
  assert.equal((await included()).length, 5);
  assert.equal(await isDisabled(sess, "#convert"), false);
  assert.equal(await text(sess, "#convert-hint"), "");
});

test("UC-msgSchemaConverter | E2 Mandatory only then Convert produces a derived definition of just the mandatory fields", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await selectFields(sess, "mandatory");
  assert.ok((await convertNow(sess)).ok);
  const shown = await preview(sess);
  assert.deepEqual(Object.keys(JSON.parse(shown.definition).properties), ["Id", "Orders"]);
  assert.ok(shown.warnings.some((w: any) => /derived definition containing only the selected fields/.test(w)));
});

test("UC-msgSchemaConverter | E3 Optional only then Convert keeps the nested optional group and drops the mandatory fields", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await selectFields(sess, "optional");
  assert.ok((await convertNow(sess)).ok);
  const definition = JSON.parse((await preview(sess)).definition);
  assert.deepEqual(Object.keys(definition.properties), ["Name", "Address", "Active"]);
  assert.deepEqual(Object.keys(definition.properties.Address.properties), ["Country"]);
});

test("UC-msgSchemaConverter | E4 Mandatory only on a definition with no mandatory field says so and keeps Convert off", async (sess) => {
  const allOptional = JSON.stringify({ title: "Loose", type: "object", additionalProperties: false, properties: { A: { type: "string" }, B: { type: "string" } }, required: [] });
  await loadSource(sess, "jsd", allOptional);
  await selectFields(sess, "mandatory");
  assert.match((await status(sess)).message, /no mandatory fields/);
  assert.equal((await status(sess)).error, true);
  assert.equal(await isDisabled(sess, "#convert"), true);
});

test("UC-msgSchemaConverter | E5 Optional only on a definition with no optional field says so", async (sess) => {
  await loadSource(sess, "xsd", `<?xml version="1.0"?><xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="Tight"><xs:complexType><xs:sequence><xs:element name="A" type="xs:string"/></xs:sequence></xs:complexType></xs:element></xs:schema>`);
  await selectFields(sess, "optional");
  assert.match((await status(sess)).message, /no optional fields/);
  assert.equal(await isDisabled(sess, "#convert"), true);
});

test("UC-msgSchemaConverter | E6 unticking one field converts the rest and warns the definition is derived", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setInclude(sess, "/Name", false);
  assert.equal(await isDisabled(sess, "#convert"), false);
  assert.ok((await convertNow(sess)).ok);
  const shown = await preview(sess);
  assert.ok(!("Name" in JSON.parse(shown.definition).properties));
  assert.ok(shown.warnings.some((w: any) => /derived definition/.test(w)));
});

test("UC-msgSchemaConverter | E7 selecting every field gives a complete definition with no derived-definition warning", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  assert.ok((await convertNow(sess)).ok);
  assert.ok(!(await preview(sess)).warnings.some((w: any) => /derived definition/.test(w)));
});

test("UC-msgSchemaConverter | E8 the selection buttons work again after a conversion and hide the stale preview", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  assert.ok((await convertNow(sess)).ok);
  await selectFields(sess, "mandatory");
  assert.equal(await visible(sess, "#preview"), false, "changing the selection invalidates the preview");
  assert.ok((await convertNow(sess)).ok);
});

// ------------------------------------------------------------------------------------------
// F. Requiredness policy
// ------------------------------------------------------------------------------------------
test("UC-msgSchemaConverter | F1 Preserve source keeps the definition's own required list", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { requiredness: "preserve" });
  assert.ok((await convertNow(sess)).ok);
  const shown = await preview(sess);
  assert.deepEqual(JSON.parse(shown.definition).required, ["Id", "Orders"]);
  assert.ok(!shown.warnings.some((w: any) => /Requiredness changed/.test(w)));
});

test("UC-msgSchemaConverter | F2 Make selected fields mandatory requires every field at every level and says so", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { requiredness: "mandatory" });
  assert.ok((await convertNow(sess)).ok);
  const shown = await preview(sess);
  const definition = JSON.parse(shown.definition);
  assert.deepEqual(definition.required, ["Id", "Name", "Address", "Orders", "Active"]);
  assert.deepEqual(definition.properties.Address.required, ["Country"]);
  assert.ok(shown.warnings.some((w: any) => /Requiredness changed to mandatory/.test(w)));
});

test("UC-msgSchemaConverter | F3 Make selected fields optional empties every required list and says so", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { requiredness: "optional" });
  assert.ok((await convertNow(sess)).ok);
  const shown = await preview(sess);
  const definition = JSON.parse(shown.definition);
  assert.deepEqual(definition.required, []);
  assert.deepEqual(definition.properties.Address.required, []);
  assert.ok(shown.warnings.some((w: any) => /Requiredness changed to optional/.test(w)));
});

async function minOccursCase(sess: Sess, policy: "mandatory" | "optional") {
  await loadSource(sess, "xsd", ORDER_XSD);
  await setOptions(sess, { target: "xsd", requiredness: policy });
  const result = await convertNow(sess);
  assert.ok(result.ok, result.message);
  const xsd = (await preview(sess)).definition;
  // Every element is written with the occurrence the policy gives it.
  const wanted = policy === "mandatory" ? "1" : "0";
  for (const name of ["OrderId", "Customer", "Note"]) assert.match(xsd, new RegExp(`<xs:element name="${name}" minOccurs="${wanted}"`), `${name} under ${policy}`);
  assert.match(xsd, new RegExp(`<xs:element name="Line" minOccurs="${wanted}" maxOccurs="unbounded"`));

}
test("UC-msgSchemaConverter | F4a requiredness mandatory on an XSD source becomes minOccurs 1 in the XSD target", (sess) => minOccursCase(sess, "mandatory"));
test("UC-msgSchemaConverter | F4b requiredness optional on an XSD source becomes minOccurs 0 in the XSD target", (sess) => minOccursCase(sess, "optional"));

test("UC-msgSchemaConverter | F5 requiredness on a flat target shows in the Required column of the flat definition", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { target: "flat", requiredness: "mandatory", flatMode: "csv" });
  assert.ok((await convertNow(sess)).ok);
  const flat = JSON.parse((await preview(sess)).definition);
  assert.ok(flat.fields.every((f: { required: boolean }) => f.required));
});

// ------------------------------------------------------------------------------------------
// G. Fixed-width columns (the regression that started this suite)
// ------------------------------------------------------------------------------------------
test("UC-msgSchemaConverter | G1 an XSD with a repeating group converts to fixed width with the default widths", async (sess) => {
  await loadSource(sess, "xsd", ORDER_XSD);
  await setOptions(sess, { target: "flat", flatMode: "fixed", repeats: 2 });
  await selectFields(sess, "mandatory");
  const result = await convertNow(sess);
  assert.ok(result.ok, result.message);
  const shown = await preview(sess);
  const samples = await allSamples(sess);
  assert.equal(samples.length, 3);
  const columns = JSON.parse(shown.definition).fields as Array<{ path: string; width: number }>;
  const total = columns.reduce((sum, c) => sum + c.width, 0);
  assert.match(shown.recordLength, new RegExp(`${total} characters`));
  for (const s of samples) {
    assert.equal(s.content.length, total);
    assert.match(s.content, /\[\{"Sku":".+","Qty":\d+\},\{"Sku"/, "the repeating group is JSON in its column with two items");
  }
});

test("UC-msgSchemaConverter | G2 the same conversion works as CSV, where a JSON column needs no width", async (sess) => {
  await loadSource(sess, "xsd", ORDER_XSD);
  await setOptions(sess, { target: "flat", flatMode: "csv", delimiter: ";", repeats: 2 });
  assert.ok((await convertNow(sess)).ok);
  const [header, row] = (await allSamples(sess))[0]!.content.split("\r\n");
  assert.equal(header, "/OrderId;/Customer;/Line;/Note");
  assert.match(row!, /"\[\{""Sku"":/);
});

test("UC-msgSchemaConverter | G3 a width too small for a repeating group keeps the definition, produces no samples and names the width needed", async (sess) => {
  await loadSource(sess, "xsd", ORDER_XSD);
  await setOptions(sess, { target: "flat", flatMode: "fixed", repeats: 2 });
  await setWidth(sess, "/Line", 20);
  const result = await convertNow(sess);
  assert.ok(result.ok, "the conversion itself succeeds so the definition can be reviewed");
  const shown = await preview(sess);
  assert.match(shown.validation, /\/Line needs \d+ characters but its width is 20; increase the width to at least \d+/);
  assert.match(shown.validation, /No data was truncated/);
  assert.equal(shown.sampleNames.length, 0);
  assert.equal(shown.downloadSamplesDisabled, true, "there are no samples to download");
  assert.match(shown.sample, /No valid samples generated/);
  assert.equal(JSON.parse(shown.definition).fields.find((f: { path: string }) => f.path === "/Line").width, 20);
});

test("UC-msgSchemaConverter | G4 widening the column named in the message makes the samples appear", async (sess) => {
  await loadSource(sess, "xsd", ORDER_XSD);
  await setOptions(sess, { target: "flat", flatMode: "fixed", repeats: 2 });
  await setWidth(sess, "/Line", 20);
  assert.ok((await convertNow(sess)).ok);
  const needed = Number(/needs (\d+) characters/.exec((await preview(sess)).validation)?.[1]);
  assert.ok(needed > 20);
  await setWidth(sess, "/Line", needed + 60);
  assert.equal(await visible(sess, "#preview"), false, "editing a width hides the stale preview");
  assert.ok((await convertNow(sess)).ok);
  const shown = await preview(sess);
  assert.equal(shown.sampleNames.length, 3);
  assert.match(shown.validation, /3 generated samples validated/);
});

test("UC-msgSchemaConverter | G5 a fixed-width value is never truncated: a too-narrow scalar column is reported, not cut", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { target: "flat", flatMode: "fixed" });
  await setWidth(sess, "/Id", 1);
  assert.ok((await convertNow(sess)).ok);
  const shown = await preview(sess);
  assert.match(shown.validation, /\/Id needs \d+ characters but its width is 1/);
  assert.equal(shown.sampleNames.length, 0);
});

test("UC-msgSchemaConverter | G6 a fixed-width record is padded with spaces to exactly its columns' combined width", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { target: "flat", flatMode: "fixed", samples: 1 });
  assert.ok((await convertNow(sess)).ok);
  const shown = await preview(sess);
  const def = JSON.parse(shown.definition) as { fields: Array<{ path: string; width: number }> };
  const total = def.fields.reduce((sum, f) => sum + f.width, 0);
  assert.match(shown.recordLength, new RegExp(`Fixed-width record length: ${total} characters\\. Spaces are preserved in downloads\\.`));
  const sample = (await allSamples(sess))[0]!.content;
  assert.equal(sample.length, total, "the record is exactly the sum of its column widths, every column padded to its width");
  let offset = 0;
  for (const f of def.fields) { assert.equal(sample.slice(offset, offset + f.width).length, f.width); offset += f.width; }
});

test("UC-msgSchemaConverter | G7 the default widths of three scalars add up to the documented 150-character record", async (sess) => {
  await loadSource(sess, "xsd", `<?xml version="1.0"?><xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="Trio"><xs:complexType><xs:sequence><xs:element name="A" type="xs:string"/><xs:element name="B" type="xs:string"/><xs:element name="C" type="xs:string"/></xs:sequence></xs:complexType></xs:element></xs:schema>`);
  await setOptions(sess, { target: "flat", flatMode: "fixed", samples: 1 });
  assert.ok((await convertNow(sess)).ok);
  assert.match((await preview(sess)).recordLength, /150 characters/);
  assert.equal((await allSamples(sess))[0]!.content.length, 150);
});

test("UC-msgSchemaConverter | G8 a width outside 1 to 4096 is refused with a clear message before any request is sent", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { target: "flat", flatMode: "fixed" });
  await setWidth(sess, "/Id", 5000);
  // Width is validated client-side (setConvertState()'s own invalidWidth() gate, the same one
  // G3/G5's narrow-but-valid widths pass through) -- Convert is disabled with the exact reason
  // named in its own hint the moment the field is edited, not merely refused by a server round
  // trip after a real conversion attempt; a disabled button fires no click at all, so
  // convertNow() has nothing to wait for here.
  assert.equal(await isDisabled(sess, "#convert"), true);
  assert.match(await text(sess, "#convert-hint"), /Width of \/Id must be an integer from 1 to 4096/);
});

// ------------------------------------------------------------------------------------------
// H. Sample options
// ------------------------------------------------------------------------------------------
async function sampleCountCase(sess: Sess, samples: number) {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { samples });
  assert.ok((await convertNow(sess)).ok);
  const shown = await preview(sess);
  assert.equal(shown.sampleNames.length, samples);
  assert.match(shown.validation, new RegExp(`^${samples} generated samples validated`));

}
test("UC-msgSchemaConverter | H1a 1 sample instance gives 1 entry in the picker", (sess) => sampleCountCase(sess, 1));
test("UC-msgSchemaConverter | H1b 2 sample instances give 2 entries in the picker", (sess) => sampleCountCase(sess, 2));
test("UC-msgSchemaConverter | H1c 5 sample instances give 5 entries in the picker", (sess) => sampleCountCase(sess, 5));

async function repeatCase(sess: Sess, repeats: number) {
  await loadSource(sess, "xsd", ORDER_XSD);
  await setOptions(sess, { target: "xsd", repeats });
  assert.ok((await convertNow(sess)).ok);
  for (const s of await allSamples(sess)) assert.equal((s.content.match(/<Line>/g) || []).length, repeats);

}
test("UC-msgSchemaConverter | H2a 1 item per repeating field: each XML sample has 1 <Line> element", (sess) => repeatCase(sess, 1));
test("UC-msgSchemaConverter | H2b 2 items per repeating field: each XML sample has 2 <Line> elements", (sess) => repeatCase(sess, 2));
test("UC-msgSchemaConverter | H2c 3 items per repeating field: each XML sample has 3 <Line> elements", (sess) => repeatCase(sess, 3));

test("UC-msgSchemaConverter | H3 repeat counts respect the definition's own maximum occurrences", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { target: "jsd", repeats: 10 });
  assert.ok((await convertNow(sess)).ok);
  for (const s of await allSamples(sess)) assert.ok(JSON.parse(s.content).Orders.length <= 3, "Orders allows at most 3 items");
});

async function boundsCase(sess: Sess, samples: number, repeats: number, message: RegExp) {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { samples, repeats });
  const result = await convertNow(sess);
  assert.equal(result.ok, false);
  assert.match(result.message, message);
  assert.equal(await visible(sess, "#preview"), false);
}
test("UC-msgSchemaConverter | H4a a sample count of 0 is refused and names the field", (sess) => boundsCase(sess, 0, 1, /Sample count/));
test("UC-msgSchemaConverter | H4b a sample count of 101 is refused and names the field", (sess) => boundsCase(sess, 101, 1, /Sample count/));
test("UC-msgSchemaConverter | H4c a repeat count of 0 is refused and names the field", (sess) => boundsCase(sess, 3, 0, /Repeat count/));
test("UC-msgSchemaConverter | H4d a repeat count of 21 is refused and names the field", (sess) => boundsCase(sess, 3, 21, /Repeat count/));

test("UC-msgSchemaConverter | H5 the sample picker switches the sample shown", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { samples: 3 });
  assert.ok((await convertNow(sess)).ok);
  const samples = await allSamples(sess);
  assert.equal(samples.length, 3);
  assert.equal(new Set(samples.map((s: any) => s.fileName)).size, 3, "three distinct sample files");
  await selectOption(sess, "#sample-picker", "2");
  assert.equal(await raw(sess, "#sample-preview"), samples[2]!.content);
});

// ------------------------------------------------------------------------------------------
// I. Errors
// ------------------------------------------------------------------------------------------
const BAD_INPUTS: Array<{ name: string; format: SourceKey; content: string; message: RegExp }> = [
  { name: "empty content", format: "jsd", content: "", message: /Supply a schema or instance/ },
  { name: "whitespace only", format: "jsd", content: "   \n  ", message: /Supply a schema or instance/ },
  { name: "malformed JSON schema", format: "jsd", content: "{ not json", message: /JSON|Unexpected|position/i },
  { name: "XML text while the format says JSD", format: "jsd", content: ORDER_XSD, message: /Unexpected token|JSON/ },
  { name: "JSON text while the format says XSD", format: "xsd", content: CUSTOMER_JSD, message: /.+/ },
  { name: "an XSD with a choice group", format: "xsd", content: CHOICE_XSD, message: /Unsupported XSD construct: choice/ },
];
async function badInputCase(sess: Sess, index: number) {
  const bad = BAD_INPUTS[index]!;
  await setSource(sess, bad.format, bad.content);
  const result = await inspectSource(sess);
  assert.equal(result.ok, false, `expected an error, got: ${result.message}`);
  assert.match(result.message, bad.message);
  assert.equal(await attribute(sess, "#converter-status", "data-error"), "true");
  assert.equal(await count(sess, "#fields tr"), 0);
  assert.equal(await isDisabled(sess, "#convert"), true);

}
test("UC-msgSchemaConverter | I1 inspect refuses empty content with an error, no fields and Convert off", (sess) => badInputCase(sess, 0));
test("UC-msgSchemaConverter | I2 inspect refuses whitespace only with an error, no fields and Convert off", (sess) => badInputCase(sess, 1));
test("UC-msgSchemaConverter | I3 inspect refuses malformed JSON schema with an error, no fields and Convert off", (sess) => badInputCase(sess, 2));
test("UC-msgSchemaConverter | I4 inspect refuses XML text while the format says JSD with an error, no fields and Convert off", (sess) => badInputCase(sess, 3));
test("UC-msgSchemaConverter | I5 inspect refuses JSON text while the format says XSD with an error, no fields and Convert off", (sess) => badInputCase(sess, 4));
test("UC-msgSchemaConverter | I6 inspect refuses an XSD with a choice group with an error, no fields and Convert off", (sess) => badInputCase(sess, 5));

test("UC-msgSchemaConverter | I7 a conversion the target cannot represent (a mandatory array as XML) reports the reason and shows no preview", async (sess) => {
  await loadSource(sess, "jsd", JSON.stringify({ title: "Needs", type: "object", additionalProperties: false, properties: { Items: { type: "array", items: { type: "string" } } }, required: ["Items"] }));
  await setOptions(sess, { target: "xsd" });
  const result = await convertNow(sess);
  assert.equal(result.ok, false);
  assert.match(result.message, /no lossless XML mapping|minItems/);
  assert.equal(await visible(sess, "#preview"), false);
  assert.equal(await isDisabled(sess, "#convert"), false, "the user can change an option and try again");
});

test("UC-msgSchemaConverter | I8 an error message clears when the next conversion succeeds", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { samples: 0 });
  assert.equal((await convertNow(sess)).ok, false);
  await setOptions(sess, { samples: 3 });
  assert.ok((await convertNow(sess)).ok);
  assert.equal((await status(sess)).error, false);
});

// ------------------------------------------------------------------------------------------
// J. Stale previews
// ------------------------------------------------------------------------------------------
const CHANGES: Array<[string, (sess: Sess) => Promise<void>]> = [
  ["the target format", (s) => setOptions(s, { target: "xsd" })],
  ["the requirement policy", (s) => setOptions(s, { requiredness: "mandatory" })],
  ["the sample count", (s) => setOptions(s, { samples: 2 })],
  ["the repeat count", (s) => setOptions(s, { repeats: 2 })],
  ["the flat-file layout", (s) => setOptions(s, { flatMode: "csv" })],
  ["the CSV delimiter", (s) => setOptions(s, { delimiter: "|" })],
  ["a field width", (s) => setWidth(s, "/Id", 20)],
  ["a field's Include tick", (s) => setInclude(s, "/Name", false)],
];
async function staleCase(sess: Sess, index: number) {
  const [what, change] = CHANGES[index]!;
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  assert.ok((await convertNow(sess)).ok);
  assert.equal(await visible(sess, "#preview"), true);
  await change(sess);
  assert.equal(await visible(sess, "#preview"), false, `the preview must not survive a change to ${what}`);
  assert.equal(await isDisabled(sess, "#convert"), false);
  assert.ok((await convertNow(sess)).ok);

}
test("UC-msgSchemaConverter | J1a changing the target format hides the preview, and Convert works again", (sess) => staleCase(sess, 0));
test("UC-msgSchemaConverter | J2a changing the requirement policy hides the preview, and Convert works again", (sess) => staleCase(sess, 1));
test("UC-msgSchemaConverter | J3a changing the sample count hides the preview, and Convert works again", (sess) => staleCase(sess, 2));
test("UC-msgSchemaConverter | J4a changing the repeat count hides the preview, and Convert works again", (sess) => staleCase(sess, 3));
test("UC-msgSchemaConverter | J5a changing the flat-file layout hides the preview, and Convert works again", (sess) => staleCase(sess, 4));
test("UC-msgSchemaConverter | J6a changing the CSV delimiter hides the preview, and Convert works again", (sess) => staleCase(sess, 5));
test("UC-msgSchemaConverter | J7a changing a field width hides the preview, and Convert works again", (sess) => staleCase(sess, 6));
test("UC-msgSchemaConverter | J8a changing a field's Include tick hides the preview, and Convert works again", (sess) => staleCase(sess, 7));

test("UC-msgSchemaConverter | J9 re-inspecting after the hidden source content changes repopulates the field table for real", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  assert.ok((await convertNow(sess)).ok);
  // The source field is picker-driven and hidden now (KAN-1764): a real operator can only
  // replace it by picking a different scheme (C4's "Choose a different schema"), never by
  // editing text in place, so there is no "input" listener left on this field to invalidate a
  // stale preview from a raw value poke the way the old free-text paste box used to. What
  // still matters -- and is what this case actually proves -- is that a genuine re-run of
  // Inspect correctly repopulates the field table from whatever the hidden field now holds,
  // not the field count/paths left over from the previous scheme.
  const renamed = JSON.stringify({ title: "Renamed", type: "object", additionalProperties: false, properties: { Foo: { type: "string" } }, required: ["Foo"] });
  await setValue(sess, "#source-content", renamed);
  await inspectSource(sess);
  assert.deepEqual((await fieldRows(sess)).map((r: any) => r.path), ["/Foo"]);
  assert.equal(await isDisabled(sess, "#convert"), false);
});

test("UC-msgSchemaConverter | J10 two conversions in a row show the second result, not the first", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { target: "jsd" });
  assert.ok((await convertNow(sess)).ok);
  assert.ok((await preview(sess)).fileName.endsWith(".jsd"));
  await setOptions(sess, { target: "xsd" });
  assert.ok((await convertNow(sess)).ok);
  assert.ok((await preview(sess)).fileName.endsWith(".xsd"));
});

// ------------------------------------------------------------------------------------------
// K. Downloads
// ------------------------------------------------------------------------------------------
async function downloadDefinitionCase(sess: Sess, target: "jsd" | "xsd" | "flat") {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { target });
  if (target === "xsd") await setOptions(sess, { requiredness: "optional" });
  assert.ok((await convertNow(sess)).ok);
  const shown = await preview(sess);
  await click(sess, "#download-schema");
  const file = await waitDownload(sess);
  assert.equal(file.name, shown.fileName);
  assert.equal(file.text, shown.definition);

}
test("UC-msgSchemaConverter | K1a Download definition (jsd) saves exactly the text in the preview under the shown name", (sess) => downloadDefinitionCase(sess, "jsd"));
test("UC-msgSchemaConverter | K1b Download definition (xsd) saves exactly the text in the preview under the shown name", (sess) => downloadDefinitionCase(sess, "xsd"));
test("UC-msgSchemaConverter | K1c Download definition (flat) saves exactly the text in the preview under the shown name", (sess) => downloadDefinitionCase(sess, "flat"));

test("UC-msgSchemaConverter | K2 Download samples (ZIP) saves a valid ZIP that holds every sample by name and content", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { samples: 3 });
  assert.ok((await convertNow(sess)).ok);
  const samples = await allSamples(sess);
  await click(sess, "#download-samples");
  const file = await waitDownload(sess);
  assert.equal(file.name, "schema-samples.zip");
  assert.equal(file.magic.slice(0, 2), "PK", "a ZIP starts with PK");
  assert.match(file.text, /PK\u0005\u0006/, "the end-of-central-directory record is present");
  for (const s of samples) {
    assert.ok(file.text.includes(s.fileName), `the ZIP lists ${s.fileName}`);
    assert.ok(file.text.includes(s.content), `the ZIP holds the content of ${s.fileName}`);
  }
});

test("UC-msgSchemaConverter | K3 a fixed-width ZIP keeps every record's trailing spaces (no trimming)", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { target: "flat", flatMode: "fixed", samples: 2 });
  assert.ok((await convertNow(sess)).ok);
  const total = (JSON.parse((await preview(sess)).definition).fields as Array<{ width: number }>).reduce((sum, f) => sum + f.width, 0);
  const samples = await allSamples(sess);
  await click(sess, "#download-samples");
  const file = await waitDownload(sess);
  for (const s of samples) assert.ok(file.text.includes(s.content) && s.content.length === total);
});

test("UC-msgSchemaConverter | K4 the download buttons do nothing before a conversion exists", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  const before = (await downloads(sess)).length;
  await sess.exec("document.getElementById('download-schema').click();document.getElementById('download-samples').click();");
  await sleep(300);
  assert.equal((await downloads(sess)).length, before);
});

// ------------------------------------------------------------------------------------------
// L. Hand-off to Import Scheme
// ------------------------------------------------------------------------------------------
test("UC-msgSchemaConverter | L1 the import note explains what Import Scheme will receive for each target", async (sess) => {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { target: "jsd" });
  assert.ok((await convertNow(sess)).ok);
  assert.match((await preview(sess)).importNote, /Import opens with this generated definition selected/);
  await setOptions(sess, { target: "flat" });
  assert.ok((await convertNow(sess)).ok);
  assert.match((await preview(sess)).importNote, /equivalent JSON Schema companion/);
});

async function handoffCase(sess: Sess, target: "jsd" | "xsd" | "flat") {
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  await setOptions(sess, { target, ...(target === "xsd" ? { requiredness: "optional" as const } : {}) });
  assert.ok((await convertNow(sess)).ok);
  await click(sess, "#open-import");
  await waitFor(async () => /page=msgImportSchema/.test(String(await sess.url())), { message: "navigation to Import Scheme" });
  await waitVisible(sess, "#sbe-confirm-upload", { timeout: 20000 });
  const chosen = await waitFor(async () => {
    const t = await text(sess, "#sbe-import-chosen, [data-sbe-chosen]").catch(() => "");
    return t || (await pageText(sess)).match(/Chosen: [^\n]+/)?.[0] || "";
  }, { timeout: 15000, message: "the converted file to be chosen on the import screen" });
  const expected = target === "xsd" ? "Customer.xsd" : "Customer.json";
  assert.ok(chosen.includes(expected), `import screen shows ${chosen}, expected ${expected}`);
  assert.equal(await sess.exec("return sessionStorage.getItem('sbe_converter_import');"), null, "the hand-off is consumed once");

}
test("UC-msgSchemaConverter | L2a Continue to Import Scheme (jsd) opens the import screen with the converted file chosen", (sess) => handoffCase(sess, "jsd"));
test("UC-msgSchemaConverter | L2b Continue to Import Scheme (xsd) opens the import screen with the converted file chosen", (sess) => handoffCase(sess, "xsd"));
test("UC-msgSchemaConverter | L2c Continue to Import Scheme (flat) opens the import screen with the converted file chosen", (sess) => handoffCase(sess, "flat"));

// ------------------------------------------------------------------------------------------
// M. Access and accessibility
// ------------------------------------------------------------------------------------------
test("UC-msgSchemaConverter | M1 without a session the API refuses the conversion and the page says so", async () => {
  const anon = await browser.fresh();
  try {
    await anon.sess.go(`${ENV.webBase}/schema-converter.html`);
    await waitVisible(anon.sess, "#inspect");
    await setSource(anon.sess, "jsd", CUSTOMER_JSD);
    const result = await inspectSource(anon.sess);
    assert.equal(result.ok, false);
    assert.match(result.message, /Authentication required|unauthori|Conversion failed \(401\)/i);
    assert.equal(await count(anon.sess, "#fields tr"), 0);
    assert.equal(await isDisabled(anon.sess, "#convert"), true);
  } finally { await anon.close(); }
});

test("UC-msgSchemaConverter | M2 every visible input and select has a visible label, and every field checkbox and width has an accessible name", async (sess) => {
  // The internal source-content field is hidden/aria-hidden (picker-driven, not a paste box
  // any more -- KAN-1764) and is excluded from the "needs a visible label" sweep below, the
  // same way a hidden control is correctly never expected to carry one.
  const unlabeled = await sess.exec(`return [...document.querySelectorAll('.converter-main input:not([hidden]), .converter-main select:not([hidden]), .converter-main textarea:not([hidden])')]
    .filter(e => !e.closest('#fields') && !(e.labels && e.labels.length) && !e.getAttribute('aria-label')).map(e => e.id || e.name || e.tagName);`);
  assert.deepEqual(unlabeled, [], `unlabeled controls: ${unlabeled}`);
  await loadSource(sess, "jsd", CUSTOMER_JSD);
  const names = await sess.exec("return [...document.querySelectorAll('#fields input')].map(e=>e.getAttribute('aria-label'));");
  assert.equal(names.length, 10);
  assert.ok(names.every((n: string) => /^(Include|Width) \//.test(n)), `unnamed row control in ${names}`);
});

test("UC-msgSchemaConverter | M3 the status line is a polite live region and the field table has column headers", async (sess) => {
  assert.equal(await attribute(sess, "#converter-status", "role"), "status");
  assert.equal(await attribute(sess, "#converter-status", "aria-live"), "polite");
  const heads = await sess.exec("return [...document.querySelectorAll('.converter-table th')].map(h=>h.textContent.trim()+':'+h.getAttribute('scope'));");
  assert.deepEqual(heads, ["Include:col", "Field path:col", "Type:col", "Required:col", "Width:col", "Description:col"]);
});

test("UC-msgSchemaConverter | M4 the console never reports a boot failure on this page", async (sess) => {
  assert.doesNotMatch(await sess.source(), /Official console JS did not boot|JSX console CONFIG was not exposed/);
  assert.equal(await waitHidden(sess, "#preview").then(() => true), true);
});
