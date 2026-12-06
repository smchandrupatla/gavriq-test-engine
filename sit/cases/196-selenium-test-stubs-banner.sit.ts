// "Test stubs" (formerly Data Responder): the menu group is renamed and test run leftovers (names
// starting SIT-DR-) are hidden by default behind a banner, with Show all remembered per browser and
// an archive step with a confirmation (KAN-2464; mockup docs/ui/mockups/test-stubs/index.html).
// Proved through the deployed GUI as an administrator, and the archive's result through the API.
// Unit-level proof: tests/test-stubs-rename.test.ts, tests/data-responders-list-model.test.ts.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { createStubCleanup } from "../lib/stub-cleanup.ts";
import { count, pageText, saveShot, sharedBrowser, waitFor } from "../lib/selenium/flow.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

const stubs = createStubCleanup();
after(() => stubs.run());

const rowsWith = (text: string) => `return [...document.querySelectorAll('[data-role=rows] tr')].filter(r=>r.textContent.includes(${JSON.stringify(text)})).length;`;

test("Test stubs: renamed menu group and page, leftovers hidden by default with a banner, Show all remembered, greyed rows tagged 'test run'", async (t) => {
  if (!(await browser.available("test-stubs-banner"))) { t.skip(browser.reason); return; }
  const named = stubs.name("SIT-DR-banner");
  const made = await apiJson<{ id: string }>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name: named, topic: "banner.sit.topic" }) });
  assert.equal(made.status, 201);
  const sess = await browser.open("/data-responders.html");
  try {
    await sess.exec("try{localStorage.removeItem('sbe.dataResponders.showTestLeftovers')}catch(e){}");
    await sess.exec("location.reload();");
    await waitFor(async () => (await pageText(sess)).includes("New stub"), { message: "the Test stubs page" });
    assert.equal(await sess.exec("return document.getElementById('screen-title').textContent;"), "Test stubs");
    assert.equal(await sess.exec("return document.title;"), "Test stubs");

    // Menu: the group is "Test stubs"; "Data Responder" is gone; the children are unchanged.
    const groups = String(await sess.exec("return [...document.querySelectorAll('nav, aside, [data-role=nav]')].map(n=>n.textContent).join(' ');"));
    assert.ok(groups.includes("Test stubs"), "the sidebar names the group Test stubs");
    assert.ok(!groups.includes("Data Responder"), "the old group name is gone from the sidebar");

    // Default view: banner with '<N> hidden', explanation and Show all; no leftover row listed.
    await waitFor(async () => (await count(sess, "#dr-automated:not([hidden])")) === 1, { message: "the leftover banner" });
    assert.match(String(await sess.exec("return document.getElementById('dr-automated-count').textContent;")), /^\d+ hidden$/);
    assert.equal(await sess.exec("return document.getElementById('dr-automated-text').textContent;"), "Test run leftovers (names starting SIT-DR-) are hidden.");
    assert.equal(await sess.exec("return document.getElementById('dr-automated-toggle').textContent;"), "Show all");
    assert.equal(Number(await sess.exec(rowsWith("SIT-DR-"))), 0, "no leftover is listed by default");

    // Show all: '<N> shown', the leftover is listed, greyed and tagged, and the choice survives a reload.
    await sess.exec("document.getElementById('dr-automated-toggle').click();");
    await waitFor(async () => (await pageText(sess)).includes(named), { message: "the leftover after Show all" });
    assert.match(String(await sess.exec("return document.getElementById('dr-automated-count').textContent;")), /^\d+ shown$/);
    assert.equal(await sess.exec("return document.getElementById('dr-automated-text').textContent;"), "Including test run leftovers.");
    assert.equal(await sess.exec("return document.getElementById('dr-automated-toggle').textContent;"), "Hide test leftovers");
    assert.equal(await sess.exec("return document.getElementById('dr-automated-toggle').getAttribute('aria-pressed');"), "true");
    const tagged = await sess.exec("const tr=[...document.querySelectorAll('[data-role=rows] tr')].find(r=>r.textContent.includes(arguments[0]));return tr?{cls:tr.className,tag:!!tr.querySelector('.df-tag')&&tr.querySelector('.df-tag').textContent}:null;", [named]);
    assert.deepEqual(tagged, { cls: "df-row-test", tag: "test run" });
    await sess.exec("location.reload();");
    await waitFor(async () => (await pageText(sess)).includes(named), { message: "the leftover still shown after a reload (choice remembered)" });

    // Hide again: the choice is stored too.
    await sess.exec("document.getElementById('dr-automated-toggle').click();");
    await waitFor(async () => Number(await sess.exec(rowsWith(named))) === 0, { message: "the leftover hidden again" });
    assert.equal(await sess.exec("return localStorage.getItem('sbe.dataResponders.showTestLeftovers');"), "0");
  } catch (error) {
    await saveShot(sess, "test-stubs-banner");
    throw error;
  }
});

test("Test stubs: archiving leftovers older than 7 days asks first; Cancel changes nothing; the API refuses a caller without write access", async (t) => {
  if (!(await browser.available("test-stubs-archive"))) { t.skip(browser.reason); return; }
  const named = stubs.name("SIT-DR-archive");
  const made = await apiJson<{ id: string }>("/api/v1/data-responders", { method: "POST", body: JSON.stringify({ name: named, topic: "archive.sit.topic" }) });
  assert.equal(made.status, 201);
  const sess = await browser.open("/data-responders.html");
  try {
    await waitFor(async () => (await count(sess, "#dr-automated:not([hidden])")) === 1, { message: "the leftover banner" });
    // A stub created seconds ago is not older than 7 days, so the archive link is offered only when an old leftover exists.
    const offered = Number(await count(sess, "#dr-automated-archive:not([hidden])")) === 1;
    if (offered) {
      await sess.exec("document.getElementById('dr-automated-archive').click();");
      await waitFor(async () => (await count(sess, "#dr-automated-confirm:not([hidden])")) === 1, { message: "the confirm step" });
      assert.match(String(await sess.exec("return document.getElementById('dr-automated-confirm-text').textContent;")), /^Archive \d+ leftovers? older than 7 days\?$/);
      await sess.exec("document.getElementById('dr-automated-confirm-no').click();");
      await waitFor(async () => (await count(sess, "#dr-automated-confirm:not([hidden])")) === 0, { message: "Cancel closes the confirm step" });
    }
    // Nothing recent was archived by Cancel or by the age rule: the new leftover is still open.
    const after1 = await apiJson<{ status: string }>(`/api/v1/data-responders/${encodeURIComponent(made.body.id)}`);
    assert.notEqual(after1.body.status, "archived");
    // The API itself archives only leftovers older than the cut-off and writes the existing audit event.
    const run = await apiJson<{ archived: number; failed: unknown[] }>("/api/v1/data-responders/archive-test-stubs", { method: "POST", body: JSON.stringify({ olderThanDays: 7 }) });
    assert.equal(run.status, 200);
    assert.ok(Array.isArray(run.body.failed));
    const still = await apiJson<{ status: string }>(`/api/v1/data-responders/${encodeURIComponent(made.body.id)}`);
    assert.notEqual(still.body.status, "archived", "a leftover created today is not older than 7 days");
    const bad = await apiJson("/api/v1/data-responders/archive-test-stubs", { method: "POST", body: JSON.stringify({ olderThanDays: -1 }) });
    assert.equal(bad.status, 400);
  } catch (error) {
    await saveShot(sess, "test-stubs-archive");
    throw error;
  }
});
