// IMP-TED006: right after signing in, the left nav must be COMPLETE on its very first render --
// every workspace/configuration group, every icon, and the "My Account" section -- with no
// second render needed to "fill it in". The operator's report: "My Account" and/or the icon
// beside "Data feeder" sometimes missing right after sign-in, self-healing after any click (a
// later re-render). Root cause (IMP-NAV118): the React console's CONFIG.nav used to be a
// hand-copied literal, patched AFTER mount by js/sbe-nav-console-bind.js once window.SBE_NAV and
// the console bundle were both ready (a `setTimeout(apply, 0)` / promise-resolution race) --
// and that patch's hydrate() rebuilt only {workspace, configuration}, dropping "My Account"
// (SBE_NAV.myAccount) outright whenever it won the race. The fix builds CONFIG.nav from
// window.SBE_NAV synchronously, once, before the console ever renders -- no post-mount patch, so
// there is exactly one render and it is always complete. This case checks the live, deployed
// console for that completeness on the first paint after sign-in, repeated across several fresh
// sign-ins to catch any residual timing race.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { saveShot } from "../lib/selenium/flow.mjs";
import { loggedConsole, readBrowserLog, scriptErrors, sleep } from "../lib/selenium/feeder-nav.mjs";

const brief = (entries: any[]) => entries.map((e) => String(e.message).slice(0, 220));

/** Reads the sidebar exactly as a person would see it at this instant -- no extra wait. */
async function navSnapshot(sess: any) {
  return sess.exec(`
    const sb = document.querySelector('.opsc-sidebar');
    if (!sb) return { present: false };
    const vis = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
    const t = (e) => e.textContent.trim().replace(/\\s+/g, ' ');
    const headers = [...sb.querySelectorAll('.opsc-navitem')].filter(vis);
    const dataFeeder = headers.find((e) => t(e) === 'Data feeder');
    const myAccount = headers.find((e) => t(e) === 'My Account');
    return {
      present: true,
      headerLabels: headers.map(t),
      hasMyAccount: !!myAccount,
      hasDataFeeder: !!dataFeeder,
      dataFeederIconPaths: dataFeeder ? dataFeeder.querySelectorAll('svg path, svg circle, svg polyline, svg polygon, svg rect').length : -1,
      everyHeaderHasIcon: headers.every((e) => e.querySelector('svg') && e.querySelector('svg').children.length > 0),
    };
  `);
}

// The workspace groups of apps/web/public/js/sbe-nav.js. AI Authoring and Business Use Cases left this console for App Assist
// (KAN-2215, IMP-ASSIST001 to IMP-ASSIST003), whose own, flat menu is covered by 76b-selenium-app-assist-navigation-health.sit.ts.
const EXPECTED_WORKSPACE_HEADERS = [
  "Overview", "Patterns", "Rule Bench", "Message Designer", "Message Schemes", "Datasets",
  "Data feeder", "Test stubs", "Test Cases", "Test Suites", "Test Runs",
  "Schedules", "Reports",
];

async function assertFirstPaintComplete(t: any, sess: any, attempt: number) {
  const snap = await navSnapshot(sess);
  assert.ok(snap.present, `attempt ${attempt}: sidebar never appeared`);
  const missingHeaders = EXPECTED_WORKSPACE_HEADERS.filter((h) => !snap.headerLabels.includes(h));
  assert.deepEqual(missingHeaders, [], `attempt ${attempt}: workspace headers missing on first paint: ${JSON.stringify(missingHeaders)}`);
  assert.ok(snap.hasMyAccount, `attempt ${attempt}: "My Account" missing from the sidebar on first paint`);
  assert.ok(snap.hasDataFeeder, `attempt ${attempt}: "Data feeder" missing from the sidebar on first paint`);
  assert.ok(snap.dataFeederIconPaths > 0, `attempt ${attempt}: "Data feeder" has no icon on first paint (0 svg child shapes)`);
  assert.equal(snap.everyHeaderHasIcon, true, `attempt ${attempt}: at least one sidebar group has an empty icon on first paint`);
}

test("TED006-01 the left nav is complete on the very first paint after sign-in (single fresh sign-in)", async (t) => {
  const h = await loggedConsole();
  if (!h) { t.skip("Selenium not reachable"); return; }
  try {
    await assertFirstPaintComplete(t, h.sess, 1);
    assert.deepEqual(brief(scriptErrors(await readBrowserLog(h))), [], "no uncaught JavaScript errors while the console mounted");
  } catch (error) { await saveShot(h.sess, "ted006-01"); throw error; } finally { await h.close(); }
});

test("TED006-02 the left nav stays complete after a later re-render (clicking another item), proving there is nothing left to 'self-heal'", async (t) => {
  const h = await loggedConsole();
  if (!h) { t.skip("Selenium not reachable"); return; }
  try {
    await assertFirstPaintComplete(t, h.sess, 1);
    // A later re-render (clicking Patterns) used to be exactly what made the stale/incomplete
    // first paint "self-heal" (the operator's own description of the bug). It must now show
    // nothing different, because the first paint was already complete.
    const patterns = await h.sess.exec("const t=e=>e.textContent.trim();return [...document.querySelectorAll('.opsc-navitem')].find(e=>t(e)==='Patterns')||null;");
    assert.ok(patterns, "Patterns sidebar entry not found");
    await h.sess.exec("arguments[0].click();", [patterns]);
    await sleep(400);
    await assertFirstPaintComplete(t, h.sess, 2);
  } catch (error) { await saveShot(h.sess, "ted006-02"); throw error; } finally { await h.close(); }
});

test("TED006-03 five independent fresh sign-ins all render the complete nav on first paint (catches a residual timing race)", async (t) => {
  for (let i = 1; i <= 5; i++) {
    const h = await loggedConsole();
    if (!h) { t.skip("Selenium not reachable"); return; }
    try {
      await assertFirstPaintComplete(t, h.sess, i);
    } catch (error) { await saveShot(h.sess, `ted006-03-attempt-${i}`); throw error; } finally { await h.close(); }
  }
});

test("TED006-04 the standalone pages' sidebar (app-nav.js) is also complete on first paint, including My Account", async (t) => {
  const h = await loggedConsole();
  if (!h) { t.skip("Selenium not reachable"); return; }
  try {
    await h.sess.go(`${ENV.webBase}/data-feeders.html`);
    await sleep(500);
    const snap = await navSnapshot(h.sess);
    assert.ok(snap.present, "standalone sidebar never appeared");
    assert.ok(snap.hasMyAccount, "standalone sidebar: My Account missing");
    assert.ok(snap.hasDataFeeder, "standalone sidebar: Data feeder missing");
    assert.ok(snap.dataFeederIconPaths > 0, "standalone sidebar: Data feeder icon missing");
  } catch (error) { await saveShot(h.sess, "ted006-04"); throw error; } finally { await h.close(); }
});
