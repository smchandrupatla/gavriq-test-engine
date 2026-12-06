// Navigation health for App Assist (apps/app-assist): every screen that moved out of the production console opens, is titled, is highlighted in
// App Assist's own sidebar and throws no uncaught JavaScript error while it loads.
//
// Why a separate file: 76-selenium-navigation-health.sit.ts drives the production console (SIT_WEB_BASE). Business Use Cases, the use-case
// catalogue and its section pages, Feature IDs, Administration, Agent Control Desk, Improvements Log and Attacks left that console for App Assist
// (KAN-2215, IMP-ASSIST001 to IMP-ASSIST003), a different origin with its own, flat menu (apps/app-assist/public/js/sbe-nav.js), so the web tier
// answers "Page not found" for them and they are checked here, against SIT_APP_ASSIST_BASE, with the same checks:
//   1. open the screen the way a person does (App Assist's dashboard, then the sidebar), and again by its address,
//   2. check the real title (.opsc-pagehead-title / h1, see titleInfo in sit/lib/selenium/feeder-nav.mjs),
//   3. check the sidebar highlights the entry, and the "Official console JS did not boot" text is absent,
//   4. read the BROWSER CONSOLE LOG and fail on any uncaught error from the app's own scripts.
// App Assist is a dev-only service (never part of a client release) that this stack may not run: when it does not answer, or no Selenium
// endpoint is reachable, every case skips and says why (the Test Engine counts that as skipped, not passed).
// The Test Engine catalogue lists cases by scanning for calls named test with a quoted name, so every screen is its own literal case.
import vm from "node:vm";
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { saveShot, waitFor } from "../lib/selenium/flow.mjs";
import { clickSidebar, openLoggedSession, readBrowserLog, scriptErrors, sidebarState, sleep, titleInfo, visit, bootFailed } from "../lib/selenium/feeder-nav.mjs";
import { seleniumReady } from "../lib/selenium/webdriver.mjs";

type Handle = Awaited<ReturnType<typeof openLoggedSession>>;
type Visit = Awaited<ReturnType<typeof visit>>;
/** What one case expects: the menu entry (label), the address, and what the person sees. */
interface Spec { id?: string; label?: string; url?: string; title: string; docTitle?: string }

const brief = (entries: Array<{ message?: unknown }>) => entries.map((e) => String(e.message).slice(0, 220));

let reachablePromise: Promise<boolean> | null = null;
/** True when App Assist answers at all (its /health is 503 when it has no service session, which still means the pages are served). */
const appAssistReachable = () => (reachablePromise ||= fetch(`${ENV.appAssistBase}/health`, { signal: AbortSignal.timeout(5000) }).then(() => true, () => false));

let handlePromise: Promise<Handle | null> | null = null;
const handle = () => (handlePromise ||= (async () => ((await seleniumReady()) && (await appAssistReachable()) ? openLoggedSession() : null))());
after(async () => { const h = await handlePromise?.catch(() => null); if (h) await h.close(); });

/** The browser handle, or null after recording why the case is skipped. */
async function ready(t: TestContext): Promise<Handle | null> {
  if (!(await appAssistReachable())) { t.skip(`App Assist is not reachable at ${ENV.appAssistBase} (SIT_APP_ASSIST_BASE)`); return null; }
  const h = await handle();
  if (!h) t.skip("Selenium not reachable");
  return h;
}

function check(t: TestContext, how: string, spec: Spec, r: Visit, opts: { highlight: boolean }) {
  assert.equal(r.boot, false, `${how}: the page shows "Official console JS did not boot"`);
  assert.deepEqual(brief(r.scriptErrors), [], `${how}: uncaught JavaScript errors while the page loaded`);
  assert.equal(r.title, spec.title, `${how}: title (found via ${r.titleSource})`);
  if (spec.docTitle) assert.equal(r.docTitle, spec.docTitle, `${how}: document title`);
  if (opts.highlight) {
    assert.ok(r.sidebar.present, `${how}: the page has no sidebar`);
    assert.ok(r.sidebar.active.includes(spec.label ?? ""), `${how}: sidebar should highlight "${spec.label}", highlighted: ${JSON.stringify(r.sidebar.active)}`);
  }
  for (const line of brief(r.otherSevere)) t.diagnostic(`other console SEVERE (${how}): ${line}`);
}

/** App Assist's dashboard, then the flat sidebar entry (every entry navigates directly; there are no groups), the way a person opens a screen. */
async function visitByClick(h: Handle, spec: { label: string; title: string }): Promise<Visit> {
  const sess = h.sess;
  await sess.go(`${ENV.appAssistBase}/index.html`);
  await waitFor(async () => (await sidebarState(sess)).present, { timeout: 30000, message: "the App Assist sidebar" });
  await sleep(500);
  await readBrowserLog(h);
  await clickSidebar(sess, spec.label, spec.label);
  let info = { text: "", source: "" };
  try { info = await waitFor(async () => { const i = await titleInfo(sess); return i.text === spec.title ? i : null; }, { timeout: 20000, message: "the title" }); }
  catch { info = await titleInfo(sess); }
  await sleep(1500);
  const log = await readBrowserLog(h);
  return {
    title: info.text, titleSource: info.source, url: String(await sess.url()), docTitle: String(await sess.title()),
    sidebar: await sidebarState(sess), boot: await bootFailed(sess), scriptErrors: scriptErrors(log), otherSevere: [],
  };
}

/** One sidebar screen: click path, then direct address. */
async function screen(t: TestContext, spec: Spec & { label: string }) {
  const h = await ready(t);
  if (!h) return;
  try {
    check(t, "sidebar click", spec, await visitByClick(h, spec), { highlight: true });
    const d = await visit(h, { via: "url", url: `${ENV.appAssistBase}${spec.url}`, title: spec.title });
    check(t, "direct URL", spec, d, { highlight: true });
  } catch (error) { await saveShot(h.sess, `aanav-${spec.id}`); throw error; }
}

/** A page with no menu entry: direct address only. */
async function staticPage(t: TestContext, spec: Spec) {
  const h = await ready(t);
  if (!h) return;
  try {
    const r = await visit(h, { via: "url", url: `${ENV.appAssistBase}${spec.url}`, title: spec.title });
    check(t, "direct URL", spec, r, { highlight: false });
  } catch (error) { await saveShot(h.sess, `aapg-${spec.id}`); throw error; }
}

// ------------------------------------------------------------------------------------------
// The menu
// ------------------------------------------------------------------------------------------
test("AANAV01 App Assist -> Business Use Cases opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "01", label: "Business Use Cases", url: "/business-use-cases.html", title: "Sand Bench — Business Use Cases" });
});
test("AANAV02 App Assist -> Use Case Catalogue opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "02", label: "Use Case Catalogue", url: "/use-case-review.html", title: "Use Case Catalogue" });
});
test("AANAV03 App Assist -> Use Case Section Templates opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "03", label: "Use Case Section Templates", url: "/use-case.html", title: "Use case" });
});
test("AANAV04 App Assist -> Administration opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "04", label: "Administration", url: "/administration.html", title: "Administration" });
});
test("AANAV05 App Assist -> Agent Control Desk opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "05", label: "Agent Control Desk", url: "/agent-control-desk.html", title: "Agent Control Desk" });
});
test("AANAV06 App Assist -> Improvements Log opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "06", label: "Improvements Log", url: "/improvements.html", title: "Improvements Log" });
});
test("AANAV07 App Assist -> Attacks opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "07", label: "Attacks", url: "/attacks.html", title: "Attack history" });
});

test("AANAV08 Business Use Cases pre-filters by ?industry=government: the Industry filter shows that industry and the menu still highlights Business Use Cases", async (t) => {
  // IMP-BUC003/IMP-BUC004: the industry sub-menu is gone (App Assist's menu is flat), the filter lives in the page; the link still pre-selects it.
  const h = await ready(t);
  if (!h) return;
  try {
    const r = await visit(h, { via: "url", url: `${ENV.appAssistBase}/business-use-cases.html?industry=government`, title: "Sand Bench — Business Use Cases" });
    check(t, "direct URL", { label: "Business Use Cases", title: "Sand Bench — Business Use Cases" }, r, { highlight: true });
    const shown = await waitFor(async () => {
      const v = await h.sess.exec("const s=document.getElementById('buc-industry');return s?s.value:null;");
      return v === "Government & Public Sector" ? v : null;
    }, { timeout: 20000, message: "the Industry filter to show Government & Public Sector" });
    assert.equal(shown, "Government & Public Sector");
  } catch (error) { await saveShot(h.sess, "aanav-08"); throw error; }
});

test("AANAV09 the Improvements Log keeps the sidebar so the person can see where they are, and it is still there after one sidebar click", async (t) => {
  // Moved here from 76's NAVH2 (a todo while the page was a bare document; improvements.html now loads the shared shell, js/sbe-shell.js).
  const h = await ready(t);
  if (!h) return;
  try {
    await h.sess.go(`${ENV.appAssistBase}/improvements.html`);
    await waitFor(async () => (await sidebarState(h.sess)).present, { timeout: 30000, message: "the sidebar on the Improvements Log" });
    await clickSidebar(h.sess, "Attacks", "Attacks");
    await waitFor(async () => (await titleInfo(h.sess)).text === "Attack history", { timeout: 20000, message: "Attack history after the click" });
    assert.equal((await sidebarState(h.sess)).present, true, "the sidebar is still there after one click");
  } catch (error) { await saveShot(h.sess, "aanav-09"); throw error; }
});

test("AANAV10 App Assist's menu lists the screens that moved here from the production console, each as a direct link", async (t) => {
  if (!(await appAssistReachable())) { t.skip(`App Assist is not reachable at ${ENV.appAssistBase} (SIT_APP_ASSIST_BASE)`); return; }
  const res = await fetch(`${ENV.appAssistBase}/js/sbe-nav.js`, { signal: AbortSignal.timeout(15000) });
  assert.equal(res.status, 200);
  const sandbox: { SBE_NAV?: { workspace: Array<{ label: string; href?: string; children?: unknown }> } } = {};
  vm.runInNewContext(await res.text(), sandbox);
  assert.ok(sandbox.SBE_NAV, "sbe-nav.js defines SBE_NAV");
  const entries = sandbox.SBE_NAV.workspace;
  const hrefs = Object.fromEntries(entries.map((e) => [e.label, e.href]));
  for (const [label, href] of Object.entries({
    "Business Use Cases": "/business-use-cases.html", "Use Case Catalogue": "/use-case-review.html", "Use Case Section Templates": "/use-case.html",
    Administration: "/administration.html", "Agent Control Desk": "/agent-control-desk.html", "Improvements Log": "/improvements.html", Attacks: "/attacks.html",
  })) assert.equal(hrefs[label], href, `${label} is a direct link to ${href}`);
  assert.ok(entries.every((e) => !e.children), "every entry navigates directly (a group label would only open a sub-menu)");
});

// ------------------------------------------------------------------------------------------
// Pages without their own menu entry (direct address only)
// ------------------------------------------------------------------------------------------
test("AAPG07 attacks.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "07", url: "/attacks.html", title: "Attack history" });
});
test("AAPG20 feature-ids.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "20", url: "/feature-ids.html", title: "Feature IDs" });
});
test("AAPG41 use-case.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "41", url: "/use-case.html", title: "Use case" });
});
test("AAPG42 use-case-acceptance.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "42", url: "/use-case-acceptance.html", title: "Use case", docTitle: "Use case — Acceptance criteria" });
});
test("AAPG43 use-case-contract.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "43", url: "/use-case-contract.html", title: "Use case", docTitle: "Use case — Action contract" });
});
test("AAPG44 use-case-coverage.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "44", url: "/use-case-coverage.html", title: "Use case", docTitle: "Use case — Coverage" });
});
test("AAPG45 use-case-diagram.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "45", url: "/use-case-diagram.html", title: "Use case", docTitle: "Use case — Diagram" });
});
test("AAPG46 use-case-flow.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "46", url: "/use-case-flow.html", title: "Use case", docTitle: "Use case — Cockburn flow" });
});
test("AAPG47 use-case-history.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "47", url: "/use-case-history.html", title: "Use case", docTitle: "Use case — History" });
});
test("AAPG48 use-case-identity.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "48", url: "/use-case-identity.html", title: "Use case", docTitle: "Use case — Identity" });
});
test("AAPG49 use-case-issues.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "49", url: "/use-case-issues.html", title: "Use case", docTitle: "Use case — Issue log" });
});
test("AAPG50 use-case-markdown.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "50", url: "/use-case-markdown.html", title: "Use case", docTitle: "Use case — Markdown" });
});
test("AAPG51 use-case-notes.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "51", url: "/use-case-notes.html", title: "Use case", docTitle: "Use case — Additional notes" });
});
test("AAPG52 use-case-review.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "52", url: "/use-case-review.html", title: "Use Case Catalogue" });
});
test("AAPG53 use-case-steps.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "53", url: "/use-case-steps.html", title: "Use case", docTitle: "Use case — Steps" });
});
test("AAPG54 use-case-tables.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "54", url: "/use-case-tables.html", title: "Use case", docTitle: "Use case — Structured tables" });
});
test("AAPG55 use-case-templates.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "55", url: "/use-case-templates.html", title: "Use-case templates" });
});
