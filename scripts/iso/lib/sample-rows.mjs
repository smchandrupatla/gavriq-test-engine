// Sample messages for a dataset, made from a scheme the way the Create message definition screen makes them (KAN-2582).
// There is no second generator here: the product's own Definition Studio core (apps/web/public/js/definition-studio-core.js,
// DOM-free, the file the console and its unit tests load) produces the values, keeps the totals in step, checks the
// message against the scheme's rules and renders the XML or JSON. This module only picks the tags, seeds the random
// numbers so a run is repeatable, and shapes what the dataset and validation API calls need.
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const CORE_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../apps/web/public/js/definition-studio-core.js");
let cached = null;

/** The product's Definition Studio core, loaded once the way tests/definition-studio-core-load.test.ts loads it. */
function loadStudioCore() {
  if (cached) return cached;
  const sandbox = { window: {}, globalThis: {} };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(readFileSync(CORE_PATH, "utf8"), sandbox, { filename: CORE_PATH });
  cached = sandbox.window.SbeDefinitionStudio;
  if (!cached || typeof cached.generateValue !== "function") throw new Error("definition-studio-core.js did not expose SbeDefinitionStudio");
  return cached;
}

/** A small deterministic random source (mulberry32) so the same scheme gives the same sample rows on every run. */
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A 32-bit hash of a text, for seeding. */
function hashText(text) {
  let h = 2166136261;
  for (const ch of String(text)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h >>> 0;
}

/** How many tags a scheme with no mandatory tag still gets in its sample messages (so a row is never empty). */
const FALLBACK_TAGS = 5;

/** The tags a sample message holds: the mandatory ones, the designer's own default; the first few when there are none. */
export function sampleFields(fields) {
  const list = Array.isArray(fields) ? fields : [];
  const mandatory = list.filter((field) => field.mandatory || field.required);
  return mandatory.length ? mandatory : list.slice(0, FALLBACK_TAGS);
}

/** What the validation API is told about a tag: its key, data type and whether it is required. */
function validationField(field) {
  return { fieldKey: String(field.id), dataType: String(field.type || "text"), mandatory: Boolean(field.mandatory || field.required) };
}

/** The payload the validation API receives: values keyed by tag id, numbers as numbers for the numeric types it checks. */
function validationPayload(fields, values) {
  const payload = {};
  for (const field of fields) {
    const value = values[field.id];
    const type = String(field.type || "").toLowerCase();
    payload[field.id] = (type === "amount" || type === "number") && value !== "" && Number.isFinite(Number(value)) ? Number(value) : value;
  }
  return payload;
}

/**
 * `count` sample messages for one scheme detail (GET /api/v1/catalog/designer-types/:id). Each row is
 * { name, format, content } (what POST /api/v1/datasets/:id/messages takes) plus `fields` and `payload` for the
 * validation call and `issues` (the studio checker's own findings, errors only). `format` is xml for an XSD scheme and
 * json for a converted one.
 */
export function buildSampleRows(detail, { count = 3, format = "xml", core = loadStudioCore() } = {}) {
  const fields = sampleFields(detail.fields);
  const code = String(detail.code || detail.name || "message");
  const rows = [];
  for (let index = 0; index < count; index++) {
    const rng = seededRandom(hashText(code) + index * 7919);
    let values = {};
    for (const field of fields) values[field.id] = core.generateValue(field, { rng });
    values = core.harmonise(fields, values);
    // Array.from: the core runs in its own vm context, so its arrays are copied into this realm.
    const issues = Array.from(core.checkMessage(fields, values)).filter((issue) => issue.level === "error").map((issue) => ({ code: issue.code, fieldId: issue.fieldId, text: issue.text }));
    const content = core.renderMessage(fields, { format, isIncluded: () => true, valueOf: (field) => values[field.id] ?? "" });
    rows.push({ name: `${code}-sample-${String(index + 1).padStart(3, "0")}`, format, content, fields: fields.map(validationField), payload: validationPayload(fields, values), issues });
  }
  return rows;
}
