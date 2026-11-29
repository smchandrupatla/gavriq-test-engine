// Client acceptance (UAT), analyst entity chain, part 1 of 3: landing Overview, Patterns and
// Rule Bench.
//
// The client-agent played a bank sanctions/fraud analyst meeting Sand Bench for the first time,
// told only that it is "a tool for testing the sanctions and fraud rules you'd otherwise define in
// your bank's production screening system: define the same kind of rule here, generate realistic
// test data for it (including deliberately-breaching cases), and prove it catches what it should".
// It walked Patterns -> Rule Bench -> Message Designer -> Message Schemes -> Datasets -> Data
// feeder -> Test Cases -> Test Suites -> Test Runs -> Reports in the live console (2026-11-07).
// Every case below is one concrete finding from that walk, written as the behaviour the documented
// use case (or the product's own promise) requires; a red case is the defect report, not a test
// to be adjusted. Parts 2 and 3: 98d-client-uat-analyst-data, 98e-client-uat-analyst-evidence.
//
// Test names start "UC-<id> | " so sit/lib/use-cases.mjs traceFor() links each case to its use
// case. Disposable records carry a uatTag() and are deleted in finally blocks.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { closeUatBrowser, createUatRule, uatApi, uatCleanup, uatFrame, uatNavigate, uatPage, uatTag } from "../lib/client-uat.ts";

after(closeUatBrowser);

// Figures that exist only in the console's built-in preview fixture (ops-console-preview.js);
// help.html's troubleshooting list names "1.28M sample figures" as a symptom, not a feature.
const PREVIEW_FIXTURE_MARKERS = ["1.28M", "Across 14 message types", "14–20 August"];
// The message type Rule Bench validation generates when none is given (detectionRules.ts).
const VALIDATION_MESSAGE_TYPE = "pain.001.001.09";

async function activeRunCount(): Promise<number | null> {
  const res = await uatApi<{ stats?: Array<{ key: string; value: number }> }>("GET", "/api/v1/dashboard/overview");
  const stat = res.json.stats?.find((s) => s.key === "active_runs");
  return res.status === 200 && stat ? Number(stat.value) : null;
}

async function rowText(page: import("playwright").Page, needle: string): Promise<string> {
  const row = page.locator("tr", { hasText: needle }).first();
  await row.waitFor({ timeout: 15000 });
  return (await row.innerText()).replace(/\s+/g, " ");
}

test("UC-overview | AC-02: the landing Overview shows this tenant's own figures, not the built-in preview fixture", async () => {
  const before = await activeRunCount();
  const page = await uatPage("/");
  try {
    await page.waitForSelector("#console-root .opsc-content", { timeout: 20000 });
    await page.waitForTimeout(4000);
    const text = await page.locator("#console-root .opsc-content").innerText();
    for (const marker of PREVIEW_FIXTURE_MARKERS) {
      assert.ok(!text.includes(marker), `the Overview a signed-in analyst lands on shows the preview fixture figure "${marker}" instead of this tenant's data (UC-overview AC-02; the API's /dashboard/overview is never called by the console Overview)`);
    }
    const afterLoad = await activeRunCount();
    const shown = /Active test runs\s+(\d+)/.exec(text);
    if (before !== null && before === afterLoad && shown) {
      assert.equal(Number(shown[1]), before, `the Active test runs card shows ${shown[1]} while this tenant has ${before} active run(s)`);
    }
  } finally {
    await page.close();
  }
});

// IMP-TED002 regression, pinned at the API the Overview screen actually calls (deterministic,
// no browser timing involved): the console's landing page loads its stat cards from
// GET /api/v1/console/bootstrap?screen=overview (never /api/v1/dashboard/overview), and that
// bootstrap call is deliberately "shell" mode for the heavy rules/runs/catalogue row lists --
// the bug was that shell mode also zeroed the *counts* those stat cards render, so a tenant
// with real rules always saw "0 Rules under validation" no matter how many it actually has.
test("UC-overview | AC-02: the console/bootstrap call the landing Overview makes for screen=overview reports this tenant's real rule count, not a shell-mode zero", async () => {
  const tag = uatTag();
  const ruleId = await createUatRule(`${tag} overview-count-regression`, { kind: "amount_gte", field: "instdAmt", value: 10000 });
  try {
    const rules = await uatApi<{ data?: Array<{ id: string }> }>("GET", "/api/v1/rules");
    assert.equal(rules.status, 200, "setup: this tenant's rule list must be readable");
    const realRuleCount = (rules.json.data || []).length;
    assert.ok(realRuleCount >= 1, "setup: the disposable rule just created must appear in this tenant's rule list");
    const bootstrap = await uatApi<{ shell?: boolean; rules?: unknown[]; overview?: { counts?: { rulesTotal?: number }; stats?: Array<{ label: string; value: string }> } }>(
      "GET",
      "/api/v1/console/bootstrap?screen=overview&pageSize=5"
    );
    assert.equal(bootstrap.status, 200, "setup: the Overview screen's own bootstrap call must succeed");
    assert.equal(bootstrap.json.shell, true, "overview must stay shell mode -- this regression must not make the landing page fetch heavy row lists");
    assert.deepEqual(bootstrap.json.rules, [], "shell mode's row-list contract is unaffected: only the overview counts are fixed");
    assert.equal(
      bootstrap.json.overview?.counts?.rulesTotal,
      realRuleCount,
      `screen=overview's rulesTotal is ${bootstrap.json.overview?.counts?.rulesTotal} while this tenant actually has ${realRuleCount} rule(s): the Overview page's own data source never reflects the signed-in tenant's real figures`
    );
    const rulesCard = bootstrap.json.overview?.stats?.find((s) => s.label === "Rules under validation");
    assert.equal(
      rulesCard?.value,
      String(realRuleCount),
      `the "Rules under validation" stat card reads "${rulesCard?.value}" instead of this tenant's real count (${realRuleCount})`
    );
  } finally {
    await uatCleanup("DELETE", `/api/v1/rules/${ruleId}`);
  }
});

test("UC-patterns | exception flow 1: with Foundation offline, Patterns says '0 models · Foundation offline' and keeps a usable Status filter", async (t) => {
  const status = await uatApi<{ available?: boolean }>("GET", "/api/v1/foundation/status");
  assert.equal(status.status, 200, "setup: the Foundation status route must answer for a signed-in analyst");
  if (status.json.available) {
    t.skip("Foundation is connected on this stack, so the offline exception flow does not apply");
    return;
  }
  const page = await uatPage("/");
  try {
    await uatNavigate(page, "Patterns");
    const frame = await uatFrame(page, /patterns\.html\?embed=1/);
    await frame.waitForSelector("text=Foundation platform is unavailable", { timeout: 20000 });
    await page.waitForTimeout(3000);
    const idCount = await frame.evaluate(() => document.querySelectorAll("#status").length);
    const caption = ((await frame.locator('p[role="status"]').first().textContent()) || "").trim();
    const options = await frame.locator('select[aria-label="Status"]').first().evaluate((el) => [...(el as HTMLSelectElement).options].map((o) => o.value));
    assert.ok(options.includes("published") && options.includes("all"), `the Status filter must offer published and all (UC-patterns main flow step 5), but it offers ${JSON.stringify(options)}; patterns.html gives both the <select> and the caption id="status" (${idCount} elements), so the offline caption is written into the select`);
    assert.equal(caption, "0 models · Foundation offline", `the result caption must say the catalogue is offline, not keep showing "${caption}" after the status check finished`);
  } finally {
    await page.close();
  }
});

test("UC-ruleBenchCreate | the 'Amount threshold' and 'Country / corridor list' starting points name fields that exist in the messages rules are validated against", async () => {
  const fields = await uatApi<{ data?: Array<{ id: string }> }>("GET", `/api/v1/message-types/${VALIDATION_MESSAGE_TYPE}/fields`);
  assert.equal(fields.status, 200, `setup: ${VALIDATION_MESSAGE_TYPE}'s fields must be readable`);
  const known = (fields.json.data || []).map((f) => f.id);
  const page = await uatPage("/");
  try {
    await uatNavigate(page, "Rule Bench", "Create new rule");
    const chosen: Array<{ label: string; field: string }> = [];
    for (const [template, label] of [["amount_gte", "Amount threshold"], ["country_in", "Country / corridor list"]] as const) {
      await page.locator(`[data-template="${template}"]`).first().click();
      const condition = JSON.parse(await page.locator('textarea[data-field="condition"]').inputValue());
      chosen.push({ label, field: String(condition.field) });
    }
    for (const { label, field } of chosen) {
      assert.ok(known.includes(field), `the "${label}" starting point writes "field":"${field}", which no ${VALIDATION_MESSAGE_TYPE} message carries (its fields are ${known.join(", ")}), so a rule saved from it can never fire: on 2026-11-07 it triggered 0 of 200 validation messages while the same rule on instdAmt/cdtrCtry triggered 119 and 139`);
    }
  } finally {
    await page.close();
  }
});

test("UC-ruleBenchValidate | main flow steps 4-6: the analyst selects a rule on Validate rules and validates it from the screen", async () => {
  const tag = uatTag();
  const ruleId = await createUatRule(`${tag} validate-from-screen`, { kind: "amount_gte", field: "instdAmt", value: 10000 });
  const page = await uatPage("/");
  try {
    await uatNavigate(page, "Rule Bench", "Validate rules");
    await page.locator("tr", { hasText: tag }).first().click({ timeout: 15000 });
    const validated = page.waitForResponse((r) => r.url().includes(`/api/v1/rules/${ruleId}/validate`), { timeout: 15000 }).catch(() => null);
    await page.locator("button", { hasText: "Validate selected" }).first().click();
    const response = await validated;
    const shown = await page.locator("body").innerText();
    assert.ok(!/requires query parameters/i.test(shown), `Validate selected answers "${(/This action requires[^\n]*/.exec(shown) || [""])[0]}": the screen gives the analyst no way to select a rule, so no rule can be validated from it`);
    assert.ok(response && response.ok(), "selecting a rule and clicking Validate selected must call that rule's validation");
    const rule = await uatApi<{ data?: { last_validated_at?: string | null } }>("GET", `/api/v1/rules/${ruleId}`);
    assert.ok(rule.json.data?.last_validated_at, "the selected rule must show a validation timestamp afterwards");
  } finally {
    await page.close();
    await uatCleanup("DELETE", `/api/v1/rules/${ruleId}`);
  }
});

test("UC-ruleBenchStage | AC-01: a rule that is still in review is listed on Stage rules so the analyst can stage it", async () => {
  const tag = uatTag();
  const ruleId = await createUatRule(`${tag} awaiting-stage`, { kind: "amount_gte", field: "instdAmt", value: 10000 });
  const page = await uatPage("/");
  try {
    await uatNavigate(page, "Rule Bench", "Stage rules");
    await page.waitForTimeout(2000);
    const text = await page.locator("body").innerText();
    assert.ok(text.includes(tag), "an in-review rule must appear on Stage rules; the screen lists only rules that are already staged (data-read /api/v1/rules?status=staged), so nothing can ever be staged from it");
  } finally {
    await page.close();
    await uatCleanup("DELETE", `/api/v1/rules/${ruleId}`);
  }
});

test("UC-ruleBenchValidate | validating a sanctions rule for IR/KP/SY/CU uses data that contains at least one sanctioned-jurisdiction payment", async () => {
  const tag = uatTag();
  const ruleId = await createUatRule(`${tag} comprehensive sanctions jurisdictions`, { kind: "country_in", field: "cdtrCtry", values: ["IR", "KP", "SY", "CU"] });
  try {
    const result = await uatApi<{ cases?: number; triggered?: number; result?: string }>("POST", `/api/v1/rules/${ruleId}/validate`, { count: 200 });
    assert.equal(result.status, 200, `setup: validation must run (${JSON.stringify(result.json).slice(0, 200)})`);
    assert.ok(Number(result.json.triggered) > 0, `validation evaluated ${result.json.cases} generated payments and none was to a sanctioned jurisdiction (triggered ${result.json.triggered}, result "${result.json.result}"): the data never contains the deliberately-breaching cases the product promises, so a sanctions rule can never be shown to catch anything`);
  } finally {
    await uatCleanup("DELETE", `/api/v1/rules/${ruleId}`);
  }
});

test("UC-ruleBenchExisting | AC-03: a rule that was never validated is not shown with a measured coverage of 0", async () => {
  const tag = uatTag();
  const ruleId = await createUatRule(`${tag} never-validated`, { kind: "amount_gte", field: "instdAmt", value: 10000 });
  const page = await uatPage("/");
  try {
    await uatNavigate(page, "Rule Bench", "Validate rules");
    const headers = (await page.locator("thead th").allTextContents()).map((h) => h.trim().toLowerCase());
    const column = headers.indexOf("coverage");
    assert.ok(column >= 0, `setup: Validate rules must show a coverage column (headers: ${headers.join(", ")})`);
    const cell = ((await page.locator("tr", { hasText: tag }).first().locator("td").nth(column).textContent()) || "").trim();
    assert.notEqual(cell, "0", "a rule with no validation result shows coverage 0, which reads as a measured zero; the absence of a result must be distinguishable (UC-ruleBenchExisting AC-03)");
  } finally {
    await page.close();
    await uatCleanup("DELETE", `/api/v1/rules/${ruleId}`);
  }
});

test("UC-ruleBenchExisting | AC-02: a rule in Existing rules can be opened, so it can be reviewed, edited or deleted from the screen", async () => {
  const tag = uatTag();
  const ruleId = await createUatRule(`${tag} open-me`, { kind: "amount_gte", field: "instdAmt", value: 10000 });
  const page = await uatPage("/");
  try {
    await uatNavigate(page, "Rule Bench", "Existing rules");
    const row = page.locator("tr", { hasText: tag }).first();
    await row.waitFor({ timeout: 15000 });
    const controls = await row.locator("a, button, [role=button], [role=link]").count();
    const before = page.url();
    await row.locator("td").first().click();
    await page.waitForTimeout(2000);
    const opened = controls > 0 || page.url() !== before || (await page.locator(`text=${ruleId}`).count()) > 0;
    assert.ok(opened, "an Existing rules row has no link, button or click action: the analyst cannot open a rule to review its full condition, edit it or delete it from the console (entity lifecycle: update and delete through the UI)");
  } finally {
    await page.close();
    await uatCleanup("DELETE", `/api/v1/rules/${ruleId}`);
  }
});

test("UC-ruleBenchExisting | the Condition column states each rule's real operator, never the ambiguous '≥/='", async () => {
  const tag = uatTag();
  const amountId = await createUatRule(`${tag} amount`, { kind: "amount_gte", field: "instdAmt", value: 10000 });
  const equalsId = await createUatRule(`${tag} purpose`, { kind: "field_equals", field: "purp", value: "CHAR" });
  const page = await uatPage("/");
  try {
    await uatNavigate(page, "Rule Bench", "Existing rules");
    const amount = await rowText(page, `${tag} amount`);
    const equals = await rowText(page, `${tag} purpose`);
    assert.ok(!amount.includes("≥/="), `an amount threshold reads "${amount.slice(-40)}": a reviewer cannot tell whether the rule is >= or =`);
    assert.ok(!equals.includes("≥"), `an exact-match rule reads "${equals.slice(-40)}", which suggests a >= comparison that the rule does not make`);
  } finally {
    await page.close();
    await uatCleanup("DELETE", `/api/v1/rules/${amountId}`);
    await uatCleanup("DELETE", `/api/v1/rules/${equalsId}`);
  }
});

test("UC-ruleBenchExport | Export rules shows which countries a country-list rule screens", async () => {
  const tag = uatTag();
  const ruleId = await createUatRule(`${tag} export-countries`, { kind: "country_in", field: "cdtrCtry", values: ["IR", "KP"] });
  const page = await uatPage("/");
  try {
    await uatNavigate(page, "Rule Bench", "Export rules");
    const text = await rowText(page, tag);
    assert.ok(/\bIR\b/.test(text) && /\bKP\b/.test(text), `the Export rules row reads "${text.slice(-60)}": the jurisdictions the rule screens are not shown, so the export cannot be reviewed before it is downloaded`);
  } finally {
    await page.close();
    await uatCleanup("DELETE", `/api/v1/rules/${ruleId}`);
  }
});
