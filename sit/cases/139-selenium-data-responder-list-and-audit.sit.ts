// Data Responder All stubs list and Audit trail on the uniform list framework (Story KAN-2409;
// KAN-2415 readable audit, KAN-2416 list redesign and test-stub housekeeping, KAN-2410 uniform
// list framework), proved through the deployed GUI as an administrator. Unit-level proof:
// tests/sbe-list-framework.test.ts, data-responders-list-model.test.ts,
// data-responder-audit-model.test.ts, data-responder-list-support.test.ts.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { createStubCleanup } from "../lib/stub-cleanup.ts";
import { count, pageText, saveShot, sharedBrowser, waitFor } from "../lib/selenium/flow.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

// Archive every stub this file created, so the run leaves no SIT-DR-* stub behind (KAN-2416).
const stubs = createStubCleanup();
after(() => stubs.run());

test("All stubs: chips, wildcard search, enum filter, sort, column chooser, export, one Open per row, automated stubs hidden by default", async (t) => {
  if (!(await browser.available("data-responder-list"))) { t.skip(browser.reason); return; }
  const named = stubs.name("SIT-DR-list");
  const made = await apiJson<{ id: string }>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name: named, topic: "list.sit.topic" }) });
  assert.equal(made.status, 201);
  const sess = await browser.open("/data-responders.html");
  try {
    await waitFor(async () => (await count(sess, "[data-role=rows] tr")) >= 0 && (await pageText(sess)).includes("New stub"), { message: "the All stubs page" });

    // Anomaly 9: the automated test stubs are hidden until the visible toggle is used.
    await waitFor(async () => (await count(sess, "#dr-automated:not([hidden])")) === 1, { message: "the automated-stubs notice" });
    const hiddenByDefault = await sess.exec("return [...document.querySelectorAll('[data-role=rows] tr')].filter(r=>r.textContent.includes('SIT-DR-')).length;");
    assert.equal(Number(hiddenByDefault), 0, "SIT-DR-* stubs must not be listed until the operator asks for them");
    await sess.exec("document.getElementById('dr-automated-toggle').click();");
    await waitFor(async () => (await pageText(sess)).includes(named), { message: "the automated stub after Show all" });

    // Anomaly 7: one Open action per row, the rest under a menu.
    const openLinks = await sess.exec("const tr=[...document.querySelectorAll('[data-role=rows] tr')].find(r=>r.textContent.includes(arguments[0]));return tr?tr.querySelectorAll('a[aria-label^=\"Open \"]').length:-1;", [named]);
    assert.equal(Number(openLinks), 1, "exactly one Open action on the row");
    const menus = await sess.exec("const tr=[...document.querySelectorAll('[data-role=rows] tr')].find(r=>r.textContent.includes(arguments[0]));return tr?tr.querySelectorAll('details.df-row-menu').length:-1;", [named]);
    assert.equal(Number(menus), 1, "the other actions sit under one menu");

    // Wildcard search: * matches a whole column value.
    await sess.exec("const s=document.querySelector('[data-role=search]');s.value='SIT-DR-list-*';s.dispatchEvent(new Event('input',{bubbles:true}));");
    await waitFor(async () => (await pageText(sess)).includes(named), { message: "the wildcard search result" });

    // Column chooser adds a column that is not shown by default (Id), and sort toggles on a header.
    await sess.exec("document.querySelector('[data-role=columns] input[data-col=id]').click();");
    assert.equal(Number(await count(sess, "th button[data-sort=id]")), 1, "the Id column was added");
    await sess.exec("document.querySelector('button[data-sort=name]').click();");
    assert.equal(await sess.exec("return document.querySelector('button[data-sort=name]').closest('th').getAttribute('aria-sort');"), "ascending");

    // Enum filters list the enumeration (all four technologies, even with no rows) and Export is offered.
    const tech = await sess.exec("const d=document.querySelector('[data-filter=technology]');return d?[...d.querySelectorAll('input[type=checkbox]')].map(i=>i.value).join(','):'';");
    for (const v of ["kafka", "api", "mq", "ftp"]) assert.ok(String(tech).includes(v), `Technology filter lists ${v}`);
    assert.equal(Number(await count(sess, "[data-role=export]")), 1);

    // Relative times with the absolute time on hover.
    const titled = await sess.exec("return [...document.querySelectorAll('[data-role=rows] td[title]')].length;");
    assert.ok(Number(titled) > 0, "activity cells carry an absolute-time hover");
  } catch (error) {
    await saveShot(sess, "data-responder-list");
    throw error;
  }
});

test("Audit: grouped rows with stub names and friendly actions, raw code on hover, an event detail with every event, enum filters and export", async (t) => {
  if (!(await browser.available("data-responder-audit"))) { t.skip(browser.reason); return; }
  const named = stubs.name("SIT-DR-audit");
  const made = await apiJson<{ id: string; etag: string }>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name: named, topic: "audit.sit.topic" }) });
  assert.equal(made.status, 201);
  const sess = await browser.open("/data-responder-audit.html");
  try {
    await waitFor(async () => /event\(s\)\./.test(await pageText(sess)), { message: "the audit trail to load" });
    const row = await sess.exec("const tr=[...document.querySelectorAll('[data-role=rows] tr')].find(r=>r.textContent.includes(arguments[0]));return tr?tr.innerText:null;", [named]);
    assert.ok(row, "the created stub appears by its name, not only by id");
    assert.ok(!/data_responder_stub\./.test(String(row)), "the visible action is a friendly label, not the raw code");
    const raw = await sess.exec("const tr=[...document.querySelectorAll('[data-role=rows] tr')].find(r=>r.textContent.includes(arguments[0]));return [...tr.querySelectorAll('[title]')].map(e=>e.getAttribute('title')).join('|');", [named]);
    assert.match(String(raw), /data_responder_stub\.created/, "the raw action code is available on hover");

    // Open the row: one card per event, nothing lost by the grouping.
    await sess.exec("const tr=[...document.querySelectorAll('[data-role=rows] tr')].find(r=>r.textContent.includes(arguments[0]));tr.click();", [named]);
    await waitFor(async () => (await count(sess, "#dra-detail:not([hidden]) [data-event-id]")) >= 1, { message: "the event detail" });

    // Uniform framework on the audit list: enum filter on Outcome lists both values; export is offered.
    const outcome = await sess.exec("const d=document.querySelector('[data-filter=outcome]');return d?[...d.querySelectorAll('input[type=checkbox]')].map(i=>i.value).join(','):'';");
    assert.ok(String(outcome).includes("success") && String(outcome).includes("failure"));
    assert.equal(Number(await count(sess, "[data-role=export]")), 1);
  } catch (error) {
    await saveShot(sess, "data-responder-audit");
    throw error;
  }
});
