// Shared page object for /data-feeder-form.html, written for the business-use-case acceptance
// cases (sit/cases/110-114). The wizard was rebuilt (data-feeder-form.js "v=20261014-wizard2")
// into five tabbed steps (Basics, Data, Target, Delivery, Review) -- it no longer matches the
// flat single-page shape sit/lib/selenium/flows.mjs's fillFeeder()/saveFeeder() were written
// against (#df-count, a bare "select" for the dataset, #df-save as the only action). Those
// helpers are kept as-is for the existing 72-75 cases (not this agent's file to rewrite); this
// is a new, separate helper that drives the wizard as it is actually shipped today. Confirmed
// backward-compatible: the GET /api/v1/data-feeders/:id response (dataFeeders.ts) still
// returns messageCount/externalSystemId/datasets[].datasetId/pacing/windowStart/windowEnd, so
// flows.mjs's feederFromApi() stays valid for confirmation.
import {
  click, clickText, count, localInputValue, pageText, setValue, text, typeInto, uniqueName, waitFor, waitVisible,
} from "./flow.mjs";
import { selectOptionContaining } from "./flows.mjs";
import { clearStrayDraftBanner } from "./buc-journey.mjs";

export { localInputValue, uniqueName };

export async function openNewFeeder(browser) {
  const sess = await browser.open("/data-feeder-form.html");
  await waitVisible(sess, "#df-name");
  // Same stray account-wide auto-save draft banner as Rule Bench's Create new rule page (see
  // buc-journey.mjs's clearStrayDraftBanner() comment) -- left over from an earlier incomplete
  // visit on the same admin account, by this agent or a concurrent one, and left uncleared it
  // can sit directly over the wizard tab buttons, silently intercepting clicks meant for them.
  await clearStrayDraftBanner(sess);
  // init() loads the dataset/system catalogues and seeds state.rows with one row before the
  // page is otherwise interactive -- wait for that first real dataset <select> to exist.
  await waitFor(async () => (await count(sess, "#df-datasets select")) > 0, { message: "the feeder wizard to seed its first dataset row" });
  return sess;
}

async function gotoStep(sess, n) {
  await click(sess, `#df-wizard-tab-${n}`);
  await waitVisible(sess, `[data-wizard-panel="${n}"]`);
}

/**
 * Drives the wizard end to end and leaves it on step 5 (Review) with the plan computed.
 * `o`: { name, description, dataset (name fragment), repeat, system (name fragment), start,
 * end, gaps: [seconds...], interval: seconds (switches to fixed pacing), spikeLabel }.
 */
export async function fillFeederWizard(sess, o) {
  // Step 1 -- Basics (visible by default on a fresh load).
  if (o.name !== undefined) await typeInto(sess, "#df-name", o.name);
  if (o.description !== undefined) await typeInto(sess, "#df-description", o.description);

  // Step 2 -- Data.
  await gotoStep(sess, 2);
  if (o.dataset) await selectOptionContaining(sess, "#df-datasets select", o.dataset);
  if (o.repeat !== undefined) await setValue(sess, "#df-repeat", String(o.repeat));

  // Step 3 -- Target.
  await gotoStep(sess, 3);
  if (o.system) await selectOptionContaining(sess, "#df-system", o.system);

  // Step 4 -- Delivery (window, pacing, spikes).
  await gotoStep(sess, 4);
  if (o.start) await setValue(sess, "#df-start", o.start);
  if (o.end) await setValue(sess, "#df-end", o.end);
  if (o.interval !== undefined) {
    await click(sess, 'input[name="pacingMode"][value="fixed"]');
    await setValue(sess, "#df-interval", String(o.interval));
  }
  if (o.gaps) {
    // Gap chips render as "<seconds> s" (data-feeder-form.js renderGaps()); toggling one that
    // is not already selected (the defaults are 1/2/3/5 s) adds it to the random-gap set.
    for (const g of o.gaps) await clickText(sess, ".df-chip", `${g} s`);
  }
  if (o.addSpike) {
    // The Spikes section is a collapsed <details> by default (unlike Pacing's <details open>),
    // so its "+ Add a spike" button is not interactable until its <summary> is opened.
    await sess.exec("const d=document.getElementById('df-spikes'); const det=d&&d.closest('details'); if(det&&!det.open) det.querySelector('summary').click();");
    await waitVisible(sess, "#df-add-spike");
    await click(sess, "#df-add-spike");
    await waitFor(async () => (await count(sess, "#df-spike-rows .df-row")) > 0, { message: "a spike row" });
    if (o.spikeLabel) await setValue(sess, '[aria-label="Spike 1 label"]', o.spikeLabel);
  }

  // Step 5 -- Review: advancing validates steps 1/2/4 and computes the plan.
  await clearStrayDraftBanner(sess);
  await gotoStep(sess, 5);
  await waitFor(async () => {
    const t = await text(sess, "#df-plan-status");
    return t && !/Fill in the settings/.test(t) && !/^Updating plan/.test(t) ? t : null;
  }, { timeout: 15000, message: "the send plan to compute" });
  // renderPlan() sets #df-plan-status's text and calls Chart.render() in the same pass, but the
  // chart's own child nodes can paint a tick after the status text updates under load -- poll
  // briefly rather than a single immediate check.
  await waitFor(() => chartRendered(sess), { timeout: 90000, message: "the chart to render" });
  return text(sess, "#df-plan-status");
}

export async function chartRendered(sess) {
  return count(sess, "#df-chart svg, #df-chart canvas, #df-chart [role], #df-chart *") > 0;
}

export async function saveFeederWizard(sess) {
  await click(sess, "#df-save");
  return waitFor(async () => {
    const m = /[?&]id=(dfd_[A-Za-z0-9]+)/.exec(String(await sess.url()));
    return m ? m[1] : null;
  }, { timeout: 20000, message: "the saved feeder id in the address bar" });
}

export { pageText };
