// Sand Bench Aurora — the per-row controls of the four list screens, live-stack coverage.
// Shares the 97-block Aurora reserves in sit/lib/catalog.mjs (/^97[a-z]?-/ -> app "web-aurora").
// If apps/web-aurora is ever deleted, delete this file with it.
//
// KAN-2243: each screen builds its rows as HTML text and writes the record id into id="..." and
// for="..." attributes (au-edit-<id>, au-delete-<id>, label for="au-edit-name-<id>", ...); the
// handlers then look the controls up by the same id. The security scan had never read these pages
// (it matched app folders by letters only, which left out "web-aurora"), and the ids were written
// unescaped. They are escaped now. This case proves, in a real browser against the deployed
// portal, that every control is still found by its record id and still works, that the two option
// lists rebuilt for the scan (suite filter, injected filter) are unchanged, and that text which
// tries to break out of an attribute stays text.
//
// One browser and one sign-in for the whole file: "admin" is the only account, and every sign-in
// counts against its session cap on the shared stack.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser, type Page } from "playwright";
import { ENV } from "../lib/env.ts";
import { apiJson, correlationId } from "../lib/client.ts";
import { waitForHealth } from "../lib/wait.mjs";
import { openAurora } from "../lib/pentest/browser.ts";

type Row = { id: string; name: string; etag: string };
type RunOutcome = { runId: string; status: string };

let browser: Browser | undefined;
let page: Page;

/** A request to the portal's own origin, the way a browser on an Aurora screen makes it. */
async function throughPortal(path: string): Promise<{ status: number; type: string; text: string }> {
  const res = await fetch(`${ENV.auroraBase}${path}`, { signal: AbortSignal.timeout(10000) });
  return { status: res.status, type: res.headers.get("content-type") || "", text: await res.text() };
}

before(async () => {
  await waitForHealth(`${ENV.auroraBase}/index.html`, { label: "Sand Bench Aurora", timeoutMs: 60000 });
  // Said here, by name, because the sign-in below would otherwise only time out (KAN-2244).
  const health = await throughPortal("/health");
  assert.equal(health.status, 200, `the Aurora portal cannot reach the API through its own proxy (HTTP ${health.status}); nothing on the portal can work until it can`);
  browser = await chromium.launch({ headless: true, executablePath: process.env.SIT_CHROMIUM_PATH || undefined, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await openAurora(page);
});

after(async () => {
  await browser?.close();
});

/** A control addressed by its full id. Record ids are server-made, so the quoting is safe here. */
const control = (prefix: string, id: string) => `[id="${prefix}-${id}"]`;

/** API paths of everything this file created, oldest first. removeAll() deletes them newest first. */
const made: string[] = [];

/**
 * Creates a record through the API. The record is noted for removal before anything is asserted,
 * so a failed assertion can never leave it behind. Suites answer 201 Created (since 0491e95e);
 * test cases, datasets and rules answer 200.
 */
async function create(path: string, body: Record<string, unknown>, expected: 200 | 201 = 200): Promise<Row> {
  const res = await apiJson<Row>(path, { method: "POST", body: JSON.stringify(body) });
  if (res.body?.id) made.push(`${path}/${res.body.id}`);
  assert.equal(res.status, expected, `create ${path} failed: ${JSON.stringify(res.body)}`);
  assert.ok(res.body.id, `create ${path} answered no id`);
  return res.body;
}

async function removeAll(): Promise<void> {
  while (made.length) await remove(made.pop()!, "record");
}

/** Best-effort removal that is never silent about failing (see 97d's cleanupDelete). */
async function remove(path: string, label: string): Promise<void> {
  try {
    const current = await apiJson<{ data?: { etag?: string }; etag?: string }>(path);
    if (current.status === 404) return;
    const etag = current.body?.data?.etag ?? current.body?.etag ?? "";
    const res = await apiJson(path, { method: "DELETE", headers: { "if-match": etag } });
    if (res.status !== 200 && res.status !== 404) console.error(`sit cleanup: could not delete ${label} (${path}): HTTP ${res.status} ${JSON.stringify(res.body)}`);
  } catch (error) {
    console.error(`sit cleanup: delete ${label} (${path}) threw: ${(error as Error).message}`);
  }
}

/** Opens a list screen and narrows it to one record, so paging never hides the row under test. */
async function openList(path: string, searchFor?: string): Promise<void> {
  await page.goto(`${ENV.auroraBase}${path}`, { waitUntil: "networkidle", timeout: 30000 });
  if (searchFor) await page.locator("#au-search").fill(searchFor);
}

/** Every label in the document whose `for` names this record: does it point at a real control? */
async function labelsFor(id: string): Promise<Array<{ target: string; resolves: boolean }>> {
  return page.evaluate((recordId) => Array.from(document.querySelectorAll("label[for]"))
    .map((label) => label.getAttribute("for") || "")
    .filter((target) => target.endsWith(`-${recordId}`))
    .map((target) => ({ target, resolves: document.getElementById(target) !== null })), id);
}

// KAN-2244: the portal's nginx resolved the API host once, at start, so after the API container
// was recreated every request through the portal answered 502 until the portal was restarted. The
// other Aurora cases (97, 97b, 97c, 97d) call the API directly and never saw it. This one goes
// through the portal's own origin, as every Aurora screen does.
test("KAN-2244 Aurora portal: requests through the portal's own origin are answered by the API, not by a gateway error", { timeout: 60000 }, async () => {
  const health = await throughPortal("/health");
  assert.equal(health.status, 200, health.text.slice(0, 200));
  assert.match(health.text, /"status":"ok"/, "the API's own health reply");
  // /ready is the API's too: the portal must answer exactly what the API answers directly.
  const direct = await fetch(`${ENV.apiBase}/ready`, { signal: AbortSignal.timeout(10000) });
  const ready = await throughPortal("/ready");
  assert.equal(ready.status, direct.status, "the portal relays the API's readiness, whatever it is");
  // Without a session the API refuses with its own JSON error. A gateway error is nginx's HTML.
  const me = await throughPortal("/api/v1/session/me");
  assert.equal(me.status, 401, `expected the API's refusal, got HTTP ${me.status}: ${me.text.slice(0, 120)}`);
  assert.match(me.type, /application\/json/, "the reply comes from the API");
  assert.doesNotMatch(me.text, /Bad Gateway|<html/i);
  // And the signed-in browser session set up for this file works through the same proxy.
  const signedIn = await page.evaluate(async () => {
    const res = await fetch("/api/v1/session/me", { credentials: "same-origin" });
    return { status: res.status, body: await res.text() };
  });
  assert.equal(signedIn.status, 200, signedIn.body.slice(0, 200));
  assert.match(signedIn.body, new RegExp(`"username":"${ENV.username}"`), "the session is the one this file signed in with");
});

test("KAN-2243 Aurora test suites and test cases: a row's controls are found by the record id and work (realistic path)", { timeout: 180000 }, async () => {
  const tag = correlationId("sit-aurora-ctl");
  try {
    const testCase = await create("/api/v1/test-cases", { name: `${tag}-case` });
    const suite = await create("/api/v1/test-suites", { name: `${tag}-suite`, caseIds: [testCase.id] }, 201);
    await openList("/test-suites.html", suite.name);
    await page.waitForSelector(control("au-edit", suite.id), { timeout: 20000 });
    for (const prefix of ["au-edit", "au-delete", "au-toggle"]) assert.equal(await page.locator(control(prefix, suite.id)).count(), 1, `${prefix}-<id> is on the suite's row exactly once`);
    // Edit swaps the row's actions for Save and Cancel, each found by the same id; Cancel swaps back.
    await page.locator(control("au-edit", suite.id)).click();
    await page.waitForSelector(control("au-save", suite.id), { timeout: 10000 });
    assert.equal(await page.locator(control("au-cancel", suite.id)).count(), 1);
    assert.equal(await page.locator(control("au-edit", suite.id)).count(), 0, "Edit is replaced while the row is being edited");
    await page.locator(control("au-cancel", suite.id)).click();
    await page.waitForSelector(control("au-edit", suite.id), { timeout: 10000 });
    // The toggle opens the row's case list, which names the bundled case.
    await page.locator(control("au-toggle", suite.id)).click();
    await page.waitForFunction((name) => (document.getElementById("au-tbody")?.textContent || "").includes(name), testCase.name, { timeout: 10000 });

    await openList("/test-cases.html", testCase.name);
    await page.waitForSelector(control("au-delete", testCase.id), { timeout: 20000 });
    for (const prefix of ["au-priority", "au-status"]) {
      const options = await page.locator(`${control(prefix, testCase.id)} option`).count();
      assert.ok(options > 1, `${prefix}-<id> is the row's own select with its options (${options})`);
    }
  } finally {
    await removeAll();
  }
});

test("KAN-2243 Aurora rule bench and test runs: labels, preset buttons and filter lists all resolve for the record id (edge case)", { timeout: 240000 }, async () => {
  const tag = correlationId("sit-aurora-ctl");
  try {
    // instdAmt is the instructed amount on the default message type; a condition must name a field
    // the message type has, or the rule is refused.
    const rule = await create("/api/v1/rules", { name: `${tag}-rule`, category: "fraud", severity: "high", condition: { kind: "amount_gte", field: "instdAmt", value: 10000 } });
    const dataset = await create("/api/v1/datasets", { name: `${tag}-ds`, messageTypeCode: ENV.messageTypeCode });
    const testCase = await create("/api/v1/test-cases", { name: `${tag}-case`, datasetId: dataset.id });
    const suite = await create("/api/v1/test-suites", { name: `${tag}-suite`, caseIds: [testCase.id] }, 201);
    // Rule bench: the transition list keeps a value and a label on every option.
    await openList("/rule-bench.html", rule.name);
    await page.waitForSelector(control("au-edit", rule.id), { timeout: 20000 });
    const transitions = await page.locator(`${control("au-transition-select", rule.id)} option`).evaluateAll((options) => options.map((o) => ({ value: (o as HTMLOptionElement).value, label: o.textContent || "" })));
    assert.ok(transitions.length >= 1, "the row offers at least one lifecycle transition");
    for (const option of transitions) assert.ok(option.value && option.label.trim(), `a transition option has a value and a label: ${JSON.stringify(option)}`);
    for (const prefix of ["au-transition-apply", "au-validate", "au-delete"]) assert.equal(await page.locator(control(prefix, rule.id)).count(), 1, `${prefix}-<id>`);
    // The edit form: every label for this rule points at a control that exists.
    await page.locator(control("au-edit", rule.id)).click();
    await page.waitForSelector(control("au-edit-name", rule.id), { timeout: 10000 });
    const ruleLabels = await labelsFor(rule.id);
    assert.ok(ruleLabels.length >= 6, `the edit form labels its fields (${ruleLabels.map((l) => l.target).join(", ")})`);
    assert.deepEqual(ruleLabels.filter((l) => !l.resolves), [], "a label whose control is missing is a broken form");
    assert.equal(await page.inputValue(control("au-edit-name", rule.id)), rule.name, "the form is this rule's");
    // The page finds the row's four condition presets with its own selector on data-row.
    assert.equal(await page.evaluate((id) => document.querySelectorAll(`.au-preset-btn[data-row="${id}"]`).length, rule.id), 4);
    await page.locator(control("au-cancel", rule.id)).click();
    await page.waitForSelector(control("au-edit", rule.id), { timeout: 10000 });

    // Test runs: a real run, so the row and its deliveries panel exist.
    const triggered = await apiJson<{ accepted: boolean; run: RunOutcome }>(`/api/v1/test-cases/${testCase.id}/run`, { method: "POST", body: JSON.stringify({ environment: "sit", count: 1 }) });
    assert.equal(triggered.status, 200, `trigger failed: ${JSON.stringify(triggered.body)}`);
    const runId = triggered.body.run?.runId;
    if (runId) made.push(`/api/v1/runs/${runId}`);
    assert.ok(runId, "the trigger answered no run id");
    await openList("/test-runs.html");
    await page.waitForSelector(control("au-toggle", runId), { timeout: 30000 });
    // The suite filter: "All suites" first, then one option per suite, by id and name.
    const suiteOptions = await page.locator("#au-filter-suite option").evaluateAll((options) => options.map((o) => ({ value: (o as HTMLOptionElement).value, label: o.textContent || "" })));
    assert.deepEqual(suiteOptions[0], { value: "", label: "All suites" });
    assert.ok(suiteOptions.some((o) => o.value === suite.id && o.label === suite.name), "the suite just created is offered in the filter under its own name");
    // The deliveries panel and its filters, each found by the run id.
    await page.locator(control("au-toggle", runId)).click();
    await page.waitForSelector(control("au-dlv-injected", runId), { timeout: 20000 });
    const injected = await page.locator(`${control("au-dlv-injected", runId)} option`).evaluateAll((options) => options.map((o) => ({ value: (o as HTMLOptionElement).value, label: o.textContent || "", selected: (o as HTMLOptionElement).selected })));
    assert.deepEqual(injected, [
      { value: "", label: "Any", selected: true },
      { value: "true", label: "Injected only", selected: false },
      { value: "false", label: "Not injected", selected: false },
    ]);
    for (const prefix of ["au-dlv-status", "au-dlv-channel", "au-dlv-sort-field", "au-dlv-sort-dir", "au-dlv-apply"]) assert.equal(await page.locator(control(prefix, runId)).count(), 1, `${prefix}-<id>`);
    // Rename opens the run's own form; its labels resolve; Cancel closes it.
    await page.locator(control("au-rename", runId)).click();
    await page.waitForSelector(control("au-edit-name", runId), { timeout: 10000 });
    const runLabels = await labelsFor(runId);
    assert.deepEqual(runLabels.map((l) => l.target).sort(), [`au-edit-name-${runId}`, `au-edit-notes-${runId}`]);
    assert.deepEqual(runLabels.filter((l) => !l.resolves), []);
    await page.locator(control("au-cancel", runId)).click();
    await page.waitForSelector(control("au-rename", runId), { timeout: 10000 });
  } finally {
    await removeAll();
  }
});

test("KAN-2243 Aurora test suites: attribute-breaking text in a row stays text, and the row's own Delete removes it (adversarial case)", { timeout: 180000 }, async () => {
  const tag = correlationId("sit-aurora-ctl");
  // A double quote and a single quote to close an attribute, a handler, and an element.
  const hostile = `${tag} " onmouseover="window.__kan2243=1" data-kan2243='1' <img src=x data-kan2243=2 onerror=alert(1)>`;
  const dialogs: string[] = [];
  const onDialog = async (dialog: import("playwright").Dialog) => {
    dialogs.push(`${dialog.type()}: ${dialog.message()}`);
    await dialog.accept();
  };
  page.on("dialog", onDialog);
  try {
    const suite = await create("/api/v1/test-suites", { name: hostile, caseIds: [] }, 201);
    await openList("/test-suites.html", tag);
    await page.waitForSelector(control("au-edit", suite.id), { timeout: 20000 });
    const seen = await page.evaluate((id) => ({
      injected: document.querySelectorAll("[data-kan2243], #au-tbody img, #au-tbody script").length,
      handlerRan: (window as unknown as Record<string, unknown>).__kan2243 !== undefined,
      rowText: document.getElementById("au-tbody")?.textContent || "",
      buttonAttributes: ["au-edit", "au-delete", "au-toggle"].flatMap((prefix) => document.getElementById(`${prefix}-${id}`)?.getAttributeNames() || ["<missing>"]),
    }), suite.id);
    assert.equal(seen.injected, 0, "nothing from the name is in the table as an element or an attribute");
    assert.equal(seen.handlerRan, false, "no handler from the name ran");
    assert.ok(seen.rowText.includes(`<img src=x data-kan2243=2 onerror=alert(1)>`), "the name is shown as the text it is");
    assert.deepEqual(seen.buttonAttributes.filter((name) => !["class", "id", "type", "title", "disabled"].includes(name)), [], "the row's buttons carry only their own attributes");
    assert.equal(dialogs.length, 0, `nothing opened a dialog while the row was shown: ${JSON.stringify(dialogs)}`);
    // The row's own Delete, found by id, behind the page's confirm.
    await page.locator(control("au-delete", suite.id)).click();
    await page.waitForSelector(control("au-delete", suite.id), { state: "detached", timeout: 20000 });
    assert.equal(dialogs.length, 1, `exactly the delete confirmation was shown: ${JSON.stringify(dialogs)}`);
    assert.match(dialogs[0]!, /^confirm: Delete test suite /);
    assert.ok(dialogs[0]!.includes(suite.id), "the confirmation names the suite's id");
    const gone = await apiJson(`/api/v1/test-suites/${suite.id}`);
    assert.equal(gone.status, 404, "the suite is deleted in the database, not only removed from the page");
  } finally {
    page.off("dialog", onDialog);
    await removeAll();
  }
});
