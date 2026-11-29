// Page object for the Rule Bench "Create new rule" wizard (rule-bench-create.html,
// IMP-RBW001..005): Details -> Select schema -> Build conditions -> Test rule -> Review and
// save. Business-use-case cases (100-104) drive this real 5-step wizard end to end: they pick
// an already-imported scheme from "Existing schemas", paste a condition tree into the
// Conditions step's "Advanced (JSON)" escape hatch (a real, shipped control -- not a shortcut
// around the GUI), skip the optional Test rule step (Next has no gate on it) and save.
//
// The condition tree shape matches rule-condition-model.js exactly. Only four leaf operators
// translate into the legacy, persisted condition shape (rule-condition-legacy-map.js):
// 'equals' (any type) -> field_equals, 'gte' on a number -> amount_gte, 'in_list'/'not_in_list'
// on an array -> country_in/country_not_in. Every business case's own rule descriptions
// (field_equals / amount_gte / country_in) map onto exactly these, so the condition trees
// below are built only from this set.
import { click, selectOption, setValue, text, typeInto, value, visible, waitFor, waitVisible } from "./flow.mjs";

let seq = 0;
function nextId() { seq += 1; return `cn${Date.now().toString(36)}${seq}`; }

/** A leaf comparison: field path (root-relative, e.g. "/InstdAmt"), the fieldType the wizard
 *  infers from the schema (string|number|...), the operator and the value to compare against. */
export function leaf(path, fieldType, operator, val) {
  return { id: nextId(), kind: "compare", path, pathFormat: "xpath", fieldType, operator, value: val };
}
/** ALL/ANY/NOT over child nodes -- the same vocabulary the Rule Canvas uses. */
export function group(kind, conditions) {
  return { id: nextId(), kind, conditions };
}

/** A minimal flat XSD: one root element, direct scalar children -- the same shape
 *  converter-fixtures.mjs's ORDER_XSD uses for its flat fields, just with the business case's
 *  own field names so the imported scheme (and the rule bound to it) reads like the case's
 *  own scenario, not a generic fixture. */
export function buildFlatXsd(root, fields) {
  const els = fields.map((f) => `<xs:element name="${f.name}" type="${f.type}"${f.optional ? ' minOccurs="0"' : ""}/>`).join("\n        ");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">\n  <xs:element name="${root}">\n    <xs:complexType>\n      <xs:sequence>\n        ${els}\n      </xs:sequence>\n    </xs:complexType>\n  </xs:element>\n</xs:schema>\n`;
}

/** Opens the wizard fresh (a reload clears its in-page state; a left-over localStorage draft
 *  from an earlier run in this same browser is also cleared first so it never silently
 *  resumes instead of starting the Details step at 1 of 5). */
export async function openRuleWizard(browser) {
  const sess = await browser.open("/rule-bench-create.html");
  await sess.exec("try{localStorage.removeItem('sbe.ruleWizard.draft.v1');}catch(e){}");
  await browser.open("/rule-bench-create.html");
  await waitVisible(sess, "#rw-name");
  return sess;
}

/** Step 1: Details. */
export async function fillRuleDetails(sess, { name, category, severity, source, description }) {
  await typeInto(sess, "#rw-name", name);
  await selectOption(sess, "#rw-category", category);
  await selectOption(sess, "#rw-severity", severity);
  if (source) await selectOption(sess, "#rw-source", source);
  if (description) await typeInto(sess, "#rw-description", description);
  await click(sess, "#rw-next");
  await waitFor(async () => (await text(sess, "#rw-step-count")) === "Step 2 of 5", { message: "Select schema step" });
}

/** Step 2: Select schema -- searches "Existing schemas" (the scheme just imported through
 *  Import Scheme) by a fragment unique to this run and clicks it. */
export async function selectExistingSchema(sess, fragment) {
  await waitVisible(sess, "#rw-schema-search");
  await typeInto(sess, "#rw-schema-search", fragment);
  await waitFor(async () => (await visible(sess, "#rw-schema-rows tr button")), { message: `a schema row matching "${fragment}"` });
  await click(sess, "#rw-schema-rows tr button");
  await waitFor(async () => (await visible(sess, "#rw-schema-selected")), { message: "the selected-schema panel" });
  await click(sess, "#rw-next");
  await waitFor(async () => (await text(sess, "#rw-step-count")) === "Step 3 of 5", { message: "Build conditions step" });
}

/** Step 3: Build conditions -- pastes the condition tree into the "Advanced (JSON)" box
 *  rather than clicking through the visual field picker; this is a real, shipped escape
 *  hatch on the Conditions step (rw-cond-advanced-toggle / rw-condition-json / rw-cond-json-apply),
 *  not a bypass of the GUI. Skips the optional Test rule step (Next has no gate on step 3). */
export async function applyConditionJson(sess, tree) {
  await click(sess, "#rw-cond-advanced-toggle");
  await waitVisible(sess, "#rw-condition-json");
  await setValue(sess, "#rw-condition-json", JSON.stringify(tree, null, 2));
  await click(sess, "#rw-cond-json-apply");
  await waitFor(async () => /well-formed/i.test(await text(sess, "#rw-condition-status")), {
    message: "the condition to validate as well-formed",
  });
  await click(sess, "#rw-next"); // Conditions -> Test rule
  await waitFor(async () => (await text(sess, "#rw-step-count")) === "Step 4 of 5", { message: "Test rule step" });
  await click(sess, "#rw-next"); // Test rule -> Review and save (no test required)
  await waitFor(async () => (await text(sess, "#rw-step-count")) === "Step 5 of 5", { message: "Review and save step" });
}

/** Step 5: Review and save. Returns { id, name, detail } parsed from the save-success panel,
 *  then confirmed independently through the API by the caller (the same never-trust-a-toast
 *  rule every other journey() step in this suite follows). */
export async function saveRule(sess) {
  await waitFor(async () => !(await sess.exec("return document.getElementById('rw-save-rule').disabled;")), {
    message: "Save rule to enable (the condition must map to the legacy shape)",
  });
  await click(sess, "#rw-save-rule");
  await waitVisible(sess, "#rw-save-success", { timeout: 15000 });
  const detail = await text(sess, "#rw-save-success-detail");
  const m = /reference:\s*([^)]+)\)/.exec(detail);
  if (!m) throw new Error(`could not parse the saved rule's id from: ${detail}`);
  return { id: m[1].trim(), detail };
}
