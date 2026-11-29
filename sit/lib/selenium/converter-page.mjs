// Page object for /schema-converter.html. Every method drives the DOM a person uses (the
// selects, the textarea, the field table, the buttons) and reads back what the page shows.
import { apiJson, captureDownloads, click, count, isDisabled, optionTexts, selectOption, setValue, text, texts, visible, waitFor, waitVisible } from "./flow.mjs";

// KAN-1764: only an existing XSD or JSD scheme, picked from Scheme Definitions, is a valid
// source any more -- xml/json-sample-inference, YAML and flat-as-source are gone.
export const SOURCE_LABELS = { jsd: "JSD / JSON Schema", xsd: "XSD" };
export const TARGET_LABELS = { jsd: "JSD / JSON Schema", xsd: "XSD + XML samples", flat: "Flat-file definition + samples" };
export const DELIMITERS = [
  { name: "comma", value: ",", label: "Comma" },
  { name: "semicolon", value: ";", label: "Semicolon" },
  { name: "pipe", value: "|", label: "Pipe" },
  { name: "tab", value: "\t", label: "Tab" },
];
export const DEFINITION_EXTENSION = { jsd: "jsd", xsd: "xsd", flat: "flat.json" };
export const SAMPLE_EXTENSION = { jsd: "json", xsd: "xml" };

export async function openConverter(browser) {
  const sess = await browser.open("/schema-converter.html");
  await waitVisible(sess, "#inspect");
  // apps/web/public/js/draft-autosave.js is a generic, pre-existing, cross-page feature
  // (not specific to this screen) that can leave a "You have a draft for this page" prompt
  // behind in a long-lived browser profile shared across many test runs. That prompt
  // overlaps #converter-next and other controls near the bottom of the form, silently
  // swallowing clicks on them for the rest of a test once it appears -- dismiss whatever is
  // currently shown and clear the stash so neither this nor any later test in this file
  // starts from anything but the same clean slate a real operator gets on first visit.
  await sess.exec(
    "document.querySelectorAll('button').forEach(function (b) { if (/^(Discard|Dismiss)$/.test((b.textContent || '').trim())) b.click(); });" +
    "try { localStorage.removeItem('sbe.draftStash.v1'); } catch (e) {}"
  );
  await captureDownloads(sess);
  return sess;
}

export async function raw(sess, css) {
  return String(await sess.exec("const e=document.querySelector(arguments[0]);return e?e.textContent:null;", [css]) ?? "");
}

// (The keys are not message/error: the driver treats any returned object with an `error` key as a
// protocol failure.) One script reads both fields, so a response landing between two reads cannot pair a message
// with the wrong error flag.
export async function status(sess) {
  const s = await sess.exec("const e=document.getElementById('converter-status');return {text:e.textContent.trim(),isError:e.dataset.error==='true'};");
  return { message: s.text, error: s.isError };
}

// Wizard steps (2026-11-06): 0 Source, 1 Fields, 2 Target, 3 Preview. Every step's own
// controls are hidden while another step is showing -- a real click fails on a hidden
// element the same way it would for a real user, so any page-object function that touches a
// specific step's controls must first make sure that step is actually the one showing.
// Reading currentStep() per call (rather than tracking state locally) keeps this correct
// even when a test or another page-object call navigated outside this module's knowledge.
async function currentStep(sess) {
  const hidden = await sess.exec("return [...document.querySelectorAll('[data-step]')].map(f => f.hidden);");
  const i = hidden.indexOf(false);
  return i === -1 ? 0 : i;
}
/** Clicks Back as many times as needed to reach step n (a no-op if already there or earlier).
 *  Never goes forward -- forward progress is always gated on a real action (inspect/convert)
 *  succeeding, which the functions below that cause it already handle themselves. */
export async function backToStep(sess, n) {
  let step = await currentStep(sess);
  while (step > n) { await click(sess, "#converter-back"); step--; }
}

// Wizard tiles (2026-11-06): source/target format are a radio group now, not a <select> --
// clicking the tile's own radio input checks it and fires "change", same as selectOption()
// used to do for the dropdown it replaced.
export async function selectFormatTile(sess, name, value) {
  await click(sess, `[name="${name}"][value="${value}"]`);
}
/** The checked tile's value, e.g. what #source-format's/#target-format's .value used to read. */
export async function formatTileValue(sess, name) {
  return sess.exec(`const r=document.querySelector('[name="${name}"]:checked');return r?r.value:null;`);
}
/** The checked tile's visible label (its <strong>), e.g. what selectedText("#source-format")
 *  used to read. */
export async function formatTileLabel(sess, name) {
  return sess.exec(`const r=document.querySelector('[name="${name}"]:checked');return r?r.closest('label').querySelector('strong').textContent:null;`);
}
/** Every tile's label, in DOM order, e.g. what optionTexts("#source-format") used to read. */
export async function formatTileLabels(sess, name) {
  return sess.exec(`return [...document.querySelectorAll('[name="${name}"]')].map(r=>r.closest('label').querySelector('strong').textContent);`);
}

// KAN-1764: Source format tiles are disabled display-only now (the format is carried in by
// the Scheme Definitions picker, never chosen by hand) and there is no more paste box -- a
// real click on the radio or a visible textarea is no longer something a user can do. This
// sets the same internal state consumeSchemePick() would set from a real pick (format,
// content, Inspect enabled), the test-fixture equivalent of "a scheme was just picked", so
// every existing inspect/convert-matrix case below keeps driving the real Inspect/Convert
// buttons for real. The one true end-to-end "pick a scheme through the real UI" path is
// covered separately (see the Source scheme picker group).
export async function setSource(sess, format, content) {
  await backToStep(sess, 0);
  await sess.exec(
    `const radio = document.querySelector('[name="source-format"][value="' + arguments[0] + '"]');
     if (radio && !radio.checked) { radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
     const ta = document.getElementById('source-content');
     const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
     setter.call(ta, arguments[1]);
     document.getElementById('inspect').disabled = false;`,
    [format, content]
  );
}

/** Clicks Inspect fields, waits for either the field table or an error, then (on success)
 *  clicks Next to advance to the Fields step -- the field table sits there, hidden until
 *  then (2026-11-06), so callers (selectFields/setWidth/setInclude) can click it for real.
 *
 *  PEER REVIEW (KAN-1764): a caller that re-inspects from a later step (e.g. J9, re-running
 *  Inspect while still sitting on step 3 Preview from an earlier conversion) left the
 *  trailing "Next" click a no-op -- its handler only advances when `step < 3`, so clicking it
 *  while already on step 3 does nothing and #fields never shows. #inspect itself still fires
 *  from any step (the same hidden-ancestor click()-fallback convertNow() relies on), but
 *  always starting from step 0 keeps the subsequent single "Next" click meaningful regardless
 *  of where the caller began. */
export async function inspectSource(sess) {
  await backToStep(sess, 0);
  await click(sess, "#inspect");
  const result = await waitFor(async () => {
    const s = await status(sess);
    if (s.error) return { ok: false, ...s };
    if (/^Inspected \d+ fields/.test(s.message)) return { ok: true, ...s };
    return null;
  }, { message: "inspection to finish" });
  if (result.ok) {
    await click(sess, "#converter-next");
    await waitVisible(sess, "#fields");
  }
  return result;
}

export async function loadSource(sess, format, content) {
  await setSource(sess, format, content);
  const result = await inspectSource(sess);
  if (!result.ok) throw new Error(`inspect failed: ${result.message}`);
  return result;
}

export async function fieldRows(sess) {
  return sess.exec(`return [...document.querySelectorAll('#fields tr')].map(tr => {
    const c = tr.cells;
    return { path: tr.dataset.path, included: c[0].querySelector('input').checked, type: c[2].textContent.trim(), required: c[3].textContent.trim() === 'Mandatory', width: Number(c[4].querySelector('input').value), description: c[5].textContent.trim() };
  });`);
}

export async function selectFields(sess, mode) {
  await backToStep(sess, 1);
  await click(sess, `[data-select="${mode}"]`);
}

export async function setWidth(sess, path, width) {
  await backToStep(sess, 1);
  const done = await sess.exec(`const tr=[...document.querySelectorAll('#fields tr')].find(r=>r.dataset.path===arguments[0]);if(!tr)return false;const i=tr.querySelector('input[type=number]');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(i,String(arguments[1]));i.dispatchEvent(new Event('input',{bubbles:true}));return true;`, [path, width]);
  if (!done) throw new Error(`no field row for ${path}`);
}

export async function setInclude(sess, path, included) {
  await backToStep(sess, 1);
  const clicked = await sess.exec(`const tr=[...document.querySelectorAll('#fields tr')].find(r=>r.dataset.path===arguments[0]);if(!tr)return null;const c=tr.querySelector('input[type=checkbox]');if(c.checked!==arguments[1])c.click();return c.checked;`, [path, included]);
  if (clicked === null) throw new Error(`no field row for ${path}`);
}

/** Applies only the options given; anything omitted keeps the page's current value.
 *  requiredness lives on the Fields step; target/flatMode/delimiter/samples/repeats live on
 *  the Target step (2026-11-06) -- if any of the latter are given, this clicks Next once to
 *  advance there first (the caller is assumed to already be on/past the Fields step, i.e.
 *  loadSource()/inspectSource() already ran). Safe to call whichever step the page is
 *  currently on: it only advances, never goes back, and only when actually needed. */
export async function setOptions(sess, o = {}) {
  if (o.requiredness) { await backToStep(sess, 1); await selectOption(sess, "#requiredness", o.requiredness); }
  const needsTargetStep = o.target || o.flatMode || o.delimiter !== undefined || o.samples !== undefined || o.repeats !== undefined;
  if (needsTargetStep) {
    if ((await currentStep(sess)) === 3) await backToStep(sess, 2);
    else if (!(await visible(sess, "#target-format-tiles"))) await click(sess, "#converter-next");
  }
  if (o.target) await selectFormatTile(sess, "target-format", o.target);
  if (o.flatMode) await selectOption(sess, "#flat-mode", o.flatMode);
  if (o.delimiter !== undefined) await selectOption(sess, "#delimiter", o.delimiter);
  if (o.samples !== undefined) await setValue(sess, "#sample-count", o.samples);
  if (o.repeats !== undefined) await setValue(sess, "#repeat-count", o.repeats);
}

/** Clicks Convert, waits for it to finish, then clicks Next to advance to the Preview step
 *  (the wizard no longer reveals #preview automatically -- 2026-11-06).
 *
 *  PEER REVIEW (KAN-1764): #convert lives on step 2 (Target) -- a caller that never touched
 *  setOptions() (no requiredness/target/flatMode/delimiter/samples/repeats to change from
 *  their defaults) was left sitting on step 1 (Fields), one step short. click()'s own
 *  fallback (a synthetic .click() when the native WebDriver click throws "not interactable"
 *  on a hidden-ancestor element) still fired #convert's handler from there -- the conversion
 *  itself succeeded regardless of which step was showing -- but the subsequent #converter-next
 *  click then read the wizard's still-step-1 "step" closure variable and advanced to step 2
 *  (Target) instead of step 3 (Preview), so "the Preview step to show" timed out even though
 *  the conversion had, in fact, gone through. Every caller must reach step 2 first, not just
 *  the ones that happen to call setOptions() with something to change. */
export async function convertNow(sess) {
  let step = await currentStep(sess);
  if (step === 3) { await backToStep(sess, 2); step = 2; }
  while (step < 2) { await click(sess, "#converter-next"); step++; }
  await click(sess, "#convert");
  // A retry (change an option, convert again) can leave #converter-status showing the exact
  // same text as the attempt before it -- a second success for the same source and target
  // legitimately repeats the identical "Conversion ready: <file>." line, so waiting for the
  // status text to merely CHANGE is not reliable (it would hang forever on a genuine repeat
  // success). #convert itself is a reliable proxy instead: runConvert()'s own promise
  // callback disables it the instant the click handler runs and only re-enables it, in the
  // same synchronous block as the setStatus() call that follows, once the response has
  // actually landed -- so waiting for it to read as enabled again guarantees the status line
  // reflects *this* click's own result, not a stale one left over from before.
  await waitFor(async () => !(await isDisabled(sess, "#convert")), { timeout: 15000, message: "the conversion request to finish" });
  const result = await waitFor(async () => {
    const s = await status(sess);
    if (s.error) return { ok: false, ...s };
    if (/^Conversion ready/.test(s.message)) return { ok: true, ...s };
    return null;
  }, { timeout: 15000, message: "conversion to finish" });
  if (result.ok) {
    await click(sess, "#converter-next");
    await waitFor(() => visible(sess, "#preview"), { message: "the Preview step to show" });
  }
  return result;
}

export async function preview(sess) {
  return {
    visible: await visible(sess, "#preview"),
    // textContent: the heading is upper-cased by CSS, which innerText would return.
    fileName: (await raw(sess, "#definition-name")).trim(),
    definition: await raw(sess, "#definition-preview"),
    validation: (await text(sess, "#validation-summary")).trim(),
    warnings: await texts(sess, "#warnings li"),
    recordLength: (await text(sess, "#record-length")).trim(),
    sampleNames: await optionTexts(sess, "#sample-picker"),
    sample: await raw(sess, "#sample-preview"),
    importNote: (await text(sess, "#import-note")).trim(),
    downloadSamplesDisabled: await isDisabled(sess, "#download-samples"),
    // Full scheme structure view (KAN-1764): mounted by schema-structure-view.js inside
    // #structure-view-host against the just-converted target content. Waited for separately
    // (structureSummary() below) since it loads asynchronously after the preview itself shows.
  };
}

/** Waits for the structure view's own summary row (schema-structure-view.js's
 *  [data-testid="structure-summary"]) to render inside #structure-view-host, then returns its
 *  text -- proof the structure tree actually mounted against the converted content, not just
 *  that the host element exists. */
export async function structureSummary(sess) {
  await waitFor(() => visible(sess, "#structure-view-host [data-testid='structure-summary']"), { message: "the structure view to mount" });
  return text(sess, "#structure-view-host [data-testid='structure-summary']");
}

/** Reads every sample by walking the picker, returning [{ fileName, content }]. */
export async function allSamples(sess) {
  const names = await optionTexts(sess, "#sample-picker");
  const out = [];
  for (let i = 0; i < names.length; i++) {
    await selectOption(sess, "#sample-picker", String(i));
    out.push({ fileName: names[i], content: await raw(sess, "#sample-preview") });
  }
  return out;
}

export async function convertedCount(sess) {
  return count(sess, "#fields tr");
}

/**
 * The request body the page sends for the current state, so the API can be asked the same
 * question. Kept in sync with runConvert() in apps/web/public/js/schema-converter.js (a PEER
 * REVIEW caught this fixture drifting from the real page when runConvert() changed to send
 * flatMode/delimiter only for a flat target, plus an explicit converter: "wizard" field) --
 * this file's own byte-identical-GUI-vs-API comparison would otherwise silently stop proving
 * what the real page actually sends.
 */
export async function pageRequest(sess, { source, sourceContent, target }) {
  const rows = await fieldRows(sess);
  const body = {
    content: sourceContent, sourceFormat: source, targetFormat: target, inspect: false,
    converter: "wizard",
    selected: rows.filter((r) => r.included).map((r) => r.path),
    widths: Object.fromEntries(rows.map((r) => [r.path, r.width])),
    requiredness: await sess.exec("return document.getElementById('requiredness').value;"),
    sampleCount: Number(await sess.exec("return document.getElementById('sample-count').value;")),
    repeatCount: Number(await sess.exec("return document.getElementById('repeat-count').value;")),
  };
  if (target === "flat") {
    const flatMode = await sess.exec("return document.getElementById('flat-mode').value;");
    body.flatMode = flatMode;
    if (flatMode === "csv") body.delimiter = await sess.exec("return document.getElementById('delimiter').value;");
  }
  return body;
}

/** Asks the API the same question the page asked; the definition text must match what the page shows. */
export async function apiConvert(body) {
  const res = await apiJson("/api/v1/catalog/schemas/convert", { method: "POST", body: JSON.stringify(body) });
  return res;
}

/** The Source-definition step's picker state: which button is showing and the confirmation line. */
export async function sourcePickerState(sess) {
  return sess.exec(`return {
    chooseVisible: !document.getElementById('choose-scheme').hidden,
    chooseDifferentVisible: !document.getElementById('choose-different-scheme').hidden,
    picked: document.getElementById('source-picked').textContent.trim(),
    inspectDisabled: document.getElementById('inspect').disabled,
  };`);
}
