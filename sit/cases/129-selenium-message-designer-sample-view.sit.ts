// IMP-MSG101: Message Designer's view-mode "Sample messages" card (preview-parts/part-04.js's
// SampleMessagesCard) stores/shows the first SAMPLE_LIMIT (100) samples of a "many" definition
// and generates further samples in batches of 50 via "See N more", without persisting past the
// stored 100 or materializing the full count. Drives a real "many" definition (120 messages,
// just above the 100 cap) through the browser and confirms the count live.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { count, saveShot, sharedBrowser, uniqueName, waitFor as baseWaitFor } from "../lib/selenium/flow.mjs";
import { openDefinitionView, publishNew, savedDefinition } from "../lib/selenium/definitions.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const waitFor = (fn: () => unknown, o: { timeout?: number; interval?: number; message?: string } = {}) => baseWaitFor(fn, { timeout: 30000, ...o });

const SAMPLE_SELECTOR = "[data-testid='saved-definition-samples'] pre";

test("Message Designer view mode: 100 stored samples by default, 'See more' grows by batches of 50", async (t) => {
  if (!(await browser.available("msg101-sample-view"))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  const name = uniqueName("SIT MSG101 many");
  try {
    await publishNew(sess, browser, { tile: "camt.053.001.08", name, messages: 120 });
    const row = await savedDefinition(name);
    await openDefinitionView(sess, browser, (row as { id: string }).id);

    await waitFor(async () => (await count(sess, SAMPLE_SELECTOR)) === 100, { message: "exactly 100 samples stored/shown by default" });

    await t.test("See more reveals the next batch of up to 50, capped at the real total (120)", async () => {
      // The view page's own actions are div[role='button'][aria-label=...], not <button>
      // elements -- the same convention definitions.mjs's own clickAria()/ariaExists() already
      // document for this page family. Confirmed live 2026-11-22 by inspecting the real DOM.
      await sess.exec("const b=[...document.querySelectorAll(\"[role='button'][aria-label]\")].find(x=>/^See \\d+ more$/.test(x.getAttribute('aria-label')));if(b)b.click();");
      await waitFor(async () => (await count(sess, SAMPLE_SELECTOR)) === 120, { message: "120 samples shown after one 'See more' click (100 + the remaining 20, capped below a full 50 batch)" });
    });
  } catch (error) {
    await saveShot(sess, "msg101-sample-view");
    throw error;
  }
});
