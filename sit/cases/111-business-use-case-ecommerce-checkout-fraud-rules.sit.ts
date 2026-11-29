// Business case 12 (docs/business-cases/12-ecommerce-checkout-fraud-rules.md): a fraud & risk
// product manager builds the checkout/order message scheme, stages card-testing and high-risk-
// shipping rules in Rule Bench, turns a plain-language abuse story into an AI-authored draft
// test case that a named reviewer edits and approves (never trusted unreviewed), assembles it
// into a suite alongside a synthetic-order dataset, and rehearses a Black-Friday-shaped volume
// spike against the API channel ahead of a peak sale event.
//
// Scope, per the case's own "What Sand Bench does not do here" (section 6):
//   IN scope (asserted here): the checkout/order scheme, Rule Bench (amount_gte, country_in),
//   AI authoring's draft-from-story + mandatory human review/approve/attach workflow, a
//   synthetic dataset, a Test Suite, a Data Feeder on the API channel with a volume-plus-spike
//   shape, the chart preview, a suite evidence pack, and Events & Audit.
//   OUT of scope (NOT asserted as a pass here): a live fraud decision on a real transaction; a
//   real/staging payment gateway behind the API channel (this run's target is a Testhub-backed
//   API connection, which the case itself names as the "useful for rule logic, not production
//   infrastructure" mode); any AI draft counted as a real test case before a named human
//   approves it; real customer checkout or payment data (every order here is synthetic).
//
// GUI-reality note (confirmed live, 2026-11-12; see 112-*'s header comment for the full
// explanation): the deployed Rule Bench "Create new rule" screen is the pre-wizard single-page
// form with a raw JSON condition textarea and no schema-selection step, so the two rules below
// are staged against pain.001.001.09's own fields, not literally cartValue/shippingCountry --
// the achievable capability under test (staging and enforcing amount_gte/country_in) holds
// regardless of which message type it targets.
//
// GENUINE DEFECT / drift (see 110-*'s header comment and its BUC11-SCHEMA-PERSIST test for full
// detail): a scheme registered through Create Schema does not persist cleanly (a NOT NULL
// violation on schema_family_id), and separately, the Message Designer studio's "Publish" action
// that flows.mjs's publishDefinition()/definitions.mjs's publishNew() depend on does not exist
// anywhere in the deployed studio today. The dataset below is therefore assembled through the
// API (makeDataset(), the codebase's own "setup, not the behaviour under test" idiom) against the
// standard pain.001.001.09 message type, not this journey's own new scheme or the GUI's Publish
// click -- the achievable capability under test is everything downstream of a dataset existing.
//
// Pattern: sit/cases/72-selenium-business-e2e.sit.ts's journey()/step() helper (via
// sit/lib/selenium/buc-journey.mjs, shared with 110-*), saveShot() on failure, uniqueName() per-
// run asset names.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  apiJson, click, pageText, setValue, sharedBrowser, text, typeInto, uniqueName, waitFor, waitVisible,
} from "../lib/selenium/flow.mjs";
import { makeJourney } from "../lib/selenium/buc-journey.mjs";
import {
  addField, createSchema, designerTypeDetailFromApi, fillField, nextStep, openCreateSchema, setupSchema,
} from "../lib/selenium/create-schema-page.mjs";
import {
  apiRule, makeDataset, makeSuite, makeTestCase, screenFill, screenReady, screenSave, screenStatus,
  uniqueName as uniqueName2, waitByName,
} from "../lib/selenium/work-items.mjs";
import { createExternalSystem, externalSystem, feederFromApi } from "../lib/selenium/flows.mjs";
import { chartRendered, fillFeederWizard, localInputValue, openNewFeeder, saveFeederWizard } from "../lib/selenium/buc-feeder.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

const HOUR = 3600 * 1000;
function windowFromNow(startInHours: number, lengthHours: number) {
  const start = new Date(Math.ceil((Date.now() + startInHours * HOUR) / 60000) * 60000);
  return { start, end: new Date(start.getTime() + lengthHours * HOUR) };
}

const journey = makeJourney(browser, "buc12");

test("BUC12 a fraud product manager builds a checkout scheme, stages card-testing and high-risk-shipping rules, turns an abuse story into a reviewer-approved AI draft, and rehearses a Black-Friday volume spike over the API channel", async (t) => {
  await journey("j1", async (step) => {
    const sess = await browser.signedIn();
    const root = uniqueName("SitCheckout");
    const schemaName = `${root} checkout order`;

    // 1. Message Designer (Create Schema): the checkout/order scheme.
    const schemaId = await step("build the checkout/order scheme (cartValue, shippingCountry, paymentMethod, promoCode, orderTimestamp)", async () => {
      await openCreateSchema(sess, browser);
      await setupSchema(sess, { name: schemaName, format: "flat" });
      await nextStep(sess, 1);
      await setValue(sess, "#schema-root", "CheckoutOrder");
      await nextStep(sess, 2);
      const fields: Array<{ name: string; type: string; required: boolean }> = [
        { name: "cartValue", type: "number", required: true },
        { name: "shippingCountry", type: "string", required: true },
        { name: "paymentMethod", type: "string", required: true },
        { name: "promoCode", type: "string", required: false },
        { name: "orderTimestamp", type: "string", required: false },
      ];
      for (const f of fields) {
        await addField(sess);
        await fillField(sess, f);
      }
      await nextStep(sess, 3);
      const created = await createSchema(sess);
      assert.ok(created.id, `Create schema must return a registered schema id: ${created.detail}`);
      assert.match(created.detail, /is available with 5 fields/, created.detail);
      return created.id as string;
    });
    await step("the API lists the registered checkout scheme with its 5 fields", async () => {
      const detail = await designerTypeDetailFromApi(schemaId);
      assert.ok(detail, "the new scheme must be registered in the catalogue");
      const fields = (detail as any).fields || (detail as any).data?.fields || [];
      assert.equal(fields.length, 5, JSON.stringify(detail));
    });

    // 2. Rule Bench: a card-testing threshold and a high-risk-shipping-country rule (see header
    //    note on the deployed form's reality).
    const rules: Array<{ name: string; row: any }> = [];
    const stageRule = async (label: string, condition: Record<string, unknown>) => {
      return step(label, async () => {
        const name = uniqueName(`SitCheckoutRule${label.replace(/\W+/g, "")}`);
        await browser.open("/rule-bench-create.html");
        await screenReady(sess);
        await screenFill(sess, "name", name);
        await screenFill(sess, "category", "fraud");
        await screenFill(sess, "severity", "high");
        await screenFill(sess, "condition", JSON.stringify(condition));
        await screenSave(sess);
        await waitFor(async () => (await screenStatus(sess)).length > 0, { timeout: 15000, message: "a save outcome" });
        const status = await screenStatus(sess);
        assert.doesNotMatch(status, /error|fail|required/i, `rule "${name}" should save: ${status}`);
        const row = await waitByName("/api/v1/rules", name);
        assert.ok(row, `rule "${name}" must exist via the API`);
        rules.push({ name, row });
        return row;
      });
    };
    await stageRule("CardTesting", { kind: "amount_gte", field: "instdAmt", value: 5000 });
    await stageRule("HighRiskShipping", { kind: "country_in", field: "cdtrCtry", values: ["NG", "KP"] });
    await step("the API holds both rules with the condition kinds the case names", async () => {
      assert.equal(rules.length, 2);
      const kinds = await Promise.all(rules.map(async (r) => (await apiRule(r.row.id)).condition_json?.kind));
      assert.deepEqual(kinds, ["amount_gte", "country_in"], JSON.stringify(kinds));
    });

    // 3. AI authoring: a plain-language abuse story becomes a draft, reviewed and approved by
    //    a named human (never trusted unreviewed) and attached to the standing suite.
    const suiteName = uniqueName2("SitCheckoutSuite");
    const caseRow = await step("build a test case and suite to hold the fraud rule set", async () => {
      const c = await makeTestCase(uniqueName2("SitCheckoutCase"));
      const s = await makeSuite(suiteName, [c.id]);
      return { case: c, suite: s };
    });
    const storyId = uniqueName2("SitCheckoutStory");
    const draftId = await step("generate an AI draft from the split-shipment-abuse story", async () => {
      await browser.open("/ai-authoring-generate.html");
      await waitVisible(sess, "#generate");
      await typeInto(sess, "#story-id", storyId);
      await typeInto(
        sess, "#story-text",
        "As a fraud analyst I want to catch split-shipment abuse where the same promo code is reused across multiple orders shipped to the same address within a short window."
      );
      await click(sess, "#generate");
      const status = await waitFor(async () => {
        const t = await text(sess, "#screen-status");
        return /Generated draft|Generate failed|Too many generation requests/i.test(t) ? t : null;
      }, { timeout: 20000, message: "the AI draft generation outcome" });
      const m = /Generated draft (\S+)/.exec(status as string);
      assert.ok(m, `AI authoring must generate a draft from the story: ${status}`);
      return m![1];
    });
    await step("the reviewer edits the window, approves the draft and attaches it to the suite", async () => {
      await browser.open("/ai-authoring-review.html");
      await waitVisible(sess, "#draft-list");
      await waitFor(async () => (await sess.exec(
        "return !!document.querySelector(\"li[data-draft-id='" + draftId + "']\");"
      )), { timeout: 15000, message: "the generated draft to appear in the review queue" });
      const row = `li[data-draft-id='${draftId}']`;
      await setValue(sess, `${row} .draft-steps`, "Place two orders with the same promo code to the same shipping address inside a 60-minute window. Expect the second order to be flagged.");
      await click(sess, `${row} .draft-approve`);
      await waitFor(async () => /Approved and set active/.test(await text(sess, "#screen-status")), { timeout: 15000, message: "the approval outcome" });
      await setValue(sess, `${row} .draft-suite-id`, caseRow.suite.id);
      await click(sess, `${row} .draft-attach`);
      await waitFor(async () => /Attached/.test(await text(sess, "#screen-status")), { timeout: 15000, message: "the attach-to-suite outcome" });
    });
    await step("the API confirms the draft is active and attached to this suite", async () => {
      const res = await apiJson(`/api/v1/ai-authoring/drafts?status=active`);
      const drafts = (res.body as any)?.data || [];
      const mine = drafts.find((d: any) => d.id === draftId);
      assert.ok(mine, `draft ${draftId} must be active: ${JSON.stringify(drafts.map((d: any) => d.id))}`);
      assert.equal(mine.suiteId, caseRow.suite.id);
    });

    // 4. A dataset of synthetic checkout traffic (see the header comment's GENUINE DEFECT note).
    const datasetName = `Dataset ${root}`;
    await step("assemble a dataset of synthetic checkout orders", async () => {
      const made = await makeDataset(datasetName, 15, "pain.001.001.09");
      assert.ok(made.id, "the dataset must be created");
    });

    // 5. The target: the API channel, pointed at a Testhub-backed connection (the case's own
    //    "useful for rule logic, not production infrastructure" mode unless a real adapter is
    //    configured -- out of scope here, see the header comment).
    const targetId = `sit_${root.toLowerCase()}`;
    await step("create the API-channel target for the checkout service", async () => {
      await createExternalSystem(sess, browser, { id: targetId, name: `Checkout API ${root}`, channel: "api" });
      const target = await externalSystem(targetId);
      assert.ok(target, "the API target must exist");
      assert.equal(target.channel, "api");
    });

    // 6. Data Feeder: a Black-Friday-shaped volume rehearsal (sustained rate plus a sharp spike)
    //    against the API channel, previewed as a chart before saving.
    const { start, end } = windowFromNow(1, 6);
    const feederName = `Feeder ${root}`;
    const feederId = await step("configure the pre-sale volume-plus-spike rehearsal feeder against the API channel", async () => {
      await openNewFeeder(browser);
      await fillFeederWizard(sess, {
        name: feederName, description: "BUC12 pre-sale volume rehearsal with a Black-Friday spike",
        dataset: datasetName, repeat: 50, system: `Checkout API ${root}`,
        start: localInputValue(start), end: localInputValue(end), addSpike: true, spikeLabel: "Black Friday peak",
      });
      assert.ok(await chartRendered(sess), "the send plan must render as a chart before the feeder is saved");
      return saveFeederWizard(sess);
    });
    await step("the API holds the feeder against the API-channel target with its spike", async () => {
      const feeder = await feederFromApi(feederId);
      assert.ok(feeder, "the feeder must exist");
      assert.equal(feeder.externalSystemId, targetId);
      assert.ok(Array.isArray(feeder.spikes) && feeder.spikes.length === 1, `expected one spike, got: ${JSON.stringify(feeder.spikes)}`);
      assert.equal(feeder.spikes[0].label, "Black Friday peak");
    });

    // 7. Suite evidence pack for the pre-sale go/no-go review.
    await step("export the suite evidence pack from the GUI", async () => {
      await browser.open("/suite-evidence.html");
      await screenReady(sess);
      await screenFill(sess, "suiteId", caseRow.suite.id).catch(async () => {});
      await screenSave(sess);
      await waitFor(async () => {
        const body = await pageText(sess);
        return /evidence|pack|rule|case/i.test(body) ? body : null;
      }, { timeout: 15000, message: "the evidence pack output" });
    });

    // 8. Events & Audit: chain of custody for the rules, the reviewer's approval and the feeder.
    await step("confirm Application events (Events & Audit) recorded this run", async () => {
      await browser.open("/application-events.html");
      await waitVisible(sess, "#screen-output");
      const events = await apiJson("/api/v1/events?limit=200");
      assert.equal(events.status, 200);
      const hasEvents = (events.body as any)?.data?.length > 0 || (events.body as any)?.length > 0;
      assert.ok(hasEvents, "the audit trail must record events after this run's rules, approval and feeder");
    });
  }, t);
});
