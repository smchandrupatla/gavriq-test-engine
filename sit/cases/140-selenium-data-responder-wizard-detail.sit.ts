// Data Responder New stub wizard and stub detail page (Story KAN-2409; KAN-2417 wizard, KAN-2418
// detail page), proved through the deployed GUI as an administrator. Unit-level proof:
// tests/data-responder-wizard-model.test.ts, tests/data-responder-detail-model.test.ts; stubbed-API
// browser proof: tests/gui/data-responder-wizard.spec.ts.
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

test("New stub wizard: cards first, the text follows the technology, Save draft on every step, and the saved draft opens in the detail page", async (t) => {
  if (!(await browser.available("data-responder-wizard"))) { t.skip(browser.reason); return; }
  const named = stubs.name("SIT-DR-wizard");
  const sess = await browser.open("/data-responder-form.html");
  try {
    await waitFor(async () => (await count(sess, ".df-tech-card")) === 4, { message: "the four technology cards" });
    const intro = async () => String(await sess.exec("return document.getElementById('dr-intro').textContent;"));
    assert.ok((await intro()).includes("Kafka"));
    await sess.exec("document.querySelector('.df-tech-card[data-tech=mq] input').click();");
    await waitFor(async () => !(await intro()).includes("Kafka"), { message: "the intro to follow the MQ choice" });
    assert.ok(/queue/i.test(await intro()));
    assert.equal(await sess.exec("return document.getElementById('dr-topic-label').textContent;"), "Input queue");
    await sess.exec("document.querySelector('.df-tech-card[data-tech=api] input').click();");
    await waitFor(async () => Boolean(await sess.exec("return document.getElementById('dr-kafka-fields').hidden;")), { message: "the connection fields to hide for API" });

    // Save draft is visible on every step.
    assert.equal(await sess.exec("return document.getElementById('dr-save').textContent.trim();"), "Save draft");
    for (const step of [2, 3, 4]) {
      await sess.exec("document.getElementById('dr-wizard-tab-" + step + "').click();");
      assert.equal(await sess.exec("return document.getElementById('dr-save').offsetParent!==null;"), true, `Save draft visible on step ${step}`);
    }
    await sess.exec("document.getElementById('dr-wizard-tab-1').click();");
    await sess.exec("const n=document.getElementById('dr-name');n.value=arguments[0];n.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('dr-save').click();", [named]);
    await waitFor(async () => /Draft saved/.test(await pageText(sess)), { message: "the draft to save" });
    const id = String(await sess.exec("return new URLSearchParams(location.search).get('id');"));
    assert.ok(id && id !== "null", "the saved draft has an id in the URL");

    // The detail page: title is the stub name, it opens on "is it working?", Archive is on the page.
    await browser.open("/data-responder-detail.html?id=" + encodeURIComponent(id));
    await waitFor(async () => (await count(sess, "#dr-summary:not([hidden])")) === 1, { message: "the summary" });
    assert.equal(await sess.exec("return document.getElementById('screen-title').textContent;"), named);
    assert.ok(/Not working yet/.test(String(await sess.exec("return document.getElementById('dr-summary-headline').textContent;"))), "a draft with nothing published says so");
    assert.ok(!/Stub detail: Overview/.test(await pageText(sess)), "no repeated tab-name subtitle");
    assert.equal(Number(await count(sess, "#dr-act-archive")), 1, "Archive is on the page");
    await sess.exec("window.confirm=()=>true;document.getElementById('dr-act-archive').click();");
    await waitFor(async () => (await count(sess, "#dr-act-delete")) === 1, { message: "Delete to appear once archived" });
    assert.equal(Number(await count(sess, "#dr-act-archive")), 0);
    // ?tab= opens a tab directly.
    await browser.open("/data-responder-detail.html?id=" + encodeURIComponent(id) + "&tab=rules");
    await waitFor(async () => String(await sess.exec("return document.getElementById('dr-tab-rules').hidden;")) === "false", { message: "the Rules & replies tab" });
    const stillThere = await apiJson<{ status: string }>(`/api/v1/data-responders/${encodeURIComponent(id)}`);
    assert.equal(stillThere.body.status, "archived");
  } catch (error) {
    await saveShot(sess, "data-responder-wizard");
    throw error;
  }
});
