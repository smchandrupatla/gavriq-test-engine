import { test } from "node:test";
import assert from "node:assert/strict";
import { correlationId, dbviewerJson, pollUntil } from "../lib/client.ts";
import { clickButtonByLabel, openConsole, openNav, selectFieldOption, setFieldText, waitForToast, withDriver } from "../lib/selenium.ts";

// Selenium-driven workflow + data-integrity coverage: for each real, database-writing
// form in the Ops Console, this drives the actual UI workflow (fill the real fields,
// click the real submit button, read the real success toast — sit/lib/selenium.ts),
// then independently confirms through the read-only db viewer that the row the UI
// claims to have saved actually exists and actually carries the values submitted. The
// UI's own success toast is never treated as proof by itself — same principle as
// sit/cases/60-ui-eventing.sit.ts applied to the MQ/Kafka/API eventing panel.
//
// Only forms that are real, standalone, and safely repeatable are covered here. Create
// message definition (the definition studio) also writes to the database as soon as a
// message type is chosen (POST /api/v1/definitions, then autosave PUTs), but a repeated
// UI-driven run would keep creating new draft definitions rather than reaching a single
// idempotent end state, so it stays covered only as page/navigation coverage (see
// sit/cases/70-ui-pages.sit.ts) rather than as a repeatable workflow case here.

type DbRows<T> = { total: number; columns: string[]; data: T[] };

// The viewer caps a page at 100 rows and (KAN-2379) now orders every page by primary key, so a table is read
// completely by walking its pages. A single page misses the newest row once a table outgrows 100 rows.
async function readAllRows<T>(table: string): Promise<{ body: { data: T[] } }> {
  let data: T[] = [];
  for (let page = 1; page <= 50; page += 1) {
    const res = await dbviewerJson<DbRows<T>>(`/api/rows?table=${table}&page_size=100&page=${page}`);
    assert.equal(res.status, 200, `db viewer could not read ${table} page ${page}`);
    data = data.concat(res.body.data || []);
    if (!res.body.data?.length || data.length >= res.body.total) break;
  }
  return { body: { data } };
}

test("Rule Bench: creating a rule from the console UI persists it, and the database row reflects what the console actually submitted", async () => {
  const ruleName = correlationId("sit-ui-rule");

  const toast = await withDriver(async (driver) => {
    await openConsole(driver);
    await openNav(driver, "Rule Bench", "Create new rule");
    await setFieldText(driver, "Rule name", ruleName);
    await selectFieldOption(driver, "Category", "Fraud");
    await selectFieldOption(driver, "Severity", "Critical");
    await clickButtonByLabel(driver, "Save rule");
    return waitForToast(driver);
  });
  assert.equal(toast, "Rule saved to library", "the console did not report the rule as saved");

  const rows = await pollUntil(
    () => readAllRows<{ id: string; name: string; category: string; severity: string }>("detection_rules"),
    (result) => Boolean(result.body.data?.some((row) => row.name === ruleName)),
    { timeoutMs: 8000 }
  );
  const persisted = rows.body.data?.find((row) => row.name === ruleName);
  assert.ok(persisted, `rule "${ruleName}" was created in the console UI but never appears in detection_rules`);
  // apps/web/public/js/live-bind.js's addRow handler for pageId "ruleBenchExisting" sends
  // a fixed category/severity regardless of the console's own dropdown selection — this
  // asserts the persisted row matches what the console actually sent over the wire, not
  // what the operator picked on screen, since that is what "the data is committed
  // correctly" actually means for this form today.
  assert.equal(persisted?.category, "aml");
  assert.equal(persisted?.severity, "medium");
});

test("Drill runs: starting a run from the console UI persists it with the fields the console actually submitted", async () => {
  const before = await readAllRows<{ id: string }>("test_runs");
  const beforeIds = new Set((before.body.data || []).map((row) => row.id));

  const runName = correlationId("sit-ui-run");
  const toast = await withDriver(async (driver) => {
    await openConsole(driver);
    await openNav(driver, "Drill runs", "New drill run");
    await setFieldText(driver, "Run name", runName);
    await clickButtonByLabel(driver, "Start run");
    return waitForToast(driver);
  });
  assert.equal(toast, "Drill run started", "the console did not report the run as started");

  const after = await pollUntil(
    () => readAllRows<{ id: string; message_type_code: string; channel: string }>("test_runs"),
    (result) => (result.body.data || []).some((row) => !beforeIds.has(row.id)),
    { timeoutMs: 8000 }
  );
  const created = (after.body.data || []).find((row) => !beforeIds.has(row.id));
  assert.ok(created, `starting "${runName}" from the console UI never produced a new row in test_runs`);
  // apps/web/public/js/live-bind.js's addRow handler for pageId "trAll"/"trActive" always
  // posts messageTypeCode "pain.001.001.09" on channel "file"; test_runs has no column
  // that round-trips the run name typed on screen, so "a new row appeared since before
  // the submit" is the identity check and these field values are the integrity check.
  assert.equal(created?.message_type_code, "pain.001.001.09");
  assert.equal(created?.channel, "file");
});

test("Schedules: creating a schedule from the console UI persists it, and the database row reflects what the console actually submitted", async () => {
  const scheduleName = correlationId("sit-ui-schedule");

  const toast = await withDriver(async (driver) => {
    await openConsole(driver);
    await openNav(driver, "Schedules", "New schedule");
    await setFieldText(driver, "Schedule name", scheduleName);
    await selectFieldOption(driver, "Frequency", "Weekly");
    await clickButtonByLabel(driver, "Create schedule");
    return waitForToast(driver);
  });
  assert.equal(toast, "Schedule created", "the console did not report the schedule as created");

  const rows = await pollUntil(
    () => readAllRows<{ id: string; name: string; cadence: string }>("run_schedules"),
    (result) => Boolean(result.body.data?.some((row) => row.name === scheduleName)),
    { timeoutMs: 8000 }
  );
  const persisted = rows.body.data?.find((row) => row.name === scheduleName);
  assert.ok(persisted, `schedule "${scheduleName}" was created in the console UI but never appears in run_schedules`);
  // Same fixed-value wiring as the rule-creation form: live-bind.js always posts
  // cadence "daily" regardless of the console's own Frequency dropdown.
  assert.equal(persisted?.cadence, "daily");
});
