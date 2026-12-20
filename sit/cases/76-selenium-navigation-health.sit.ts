// Navigation health: every screen of the console opens, is titled, is highlighted in the sidebar and
// throws no uncaught JavaScript error while it loads.
//
// Why: the "page opens" cases missed a page whose script did not even parse (external-systems.html had
// `.replace(/"/g, """)`): the page opened, showed its heading, and did nothing. So each case below
//   1. opens the screen the way a person does (console home, then the sidebar), and again by its address,
//   2. checks the real title (.opsc-pagehead-title / h1, see pageTitle in sit/lib/selenium.ts),
//   3. checks the sidebar highlights the entry,
//   4. checks the "Official console JS did not boot" text is absent, and
//   5. reads the BROWSER CONSOLE LOG (goog:loggingPrefs) and fails on any uncaught error from the app's own scripts.
// KAN-2484: the screens that moved to App Assist (Business Use Cases, the use-case catalogue and section pages, Feature IDs,
// Agent Control Desk, Improvements Log, Attacks) are covered by 76b-selenium-app-assist-navigation-health.sit.ts, which targets the
// App Assist origin. Titles, routes and labels below follow apps/web/public/js/sbe-nav.js and the page titles after the Application
// Configuration consolidation (KAN-2406) and the User configuration merge (KAN-2396, KAN-2466).
// Known noise on this local stack is ignored (unpkg.com CDN loads, /js/sync-button.js and /js/row-identity-bind.js
// which index.html names but are absent); every other SEVERE console line is printed as a diagnostic.
// Each screen is written out as its own case (the Test Engine catalogue lists cases by scanning for calls named test with a quoted name).
import http from "node:http";
import vm from "node:vm";
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { saveShot, typeInto, waitFor, waitVisible } from "../lib/selenium/flow.mjs";
import {
  click, clickSidebar, loggedConsole, openConsoleHome, openLoggedSession, readBrowserLog, scriptErrors, sidebarLists,
  sidebarState, sleep, storedTokens, text, titleInfo, visit,
} from "../lib/selenium/feeder-nav.mjs";
import { enterConsole } from "../lib/selenium/console.mjs";

type Handle = NonNullable<Awaited<ReturnType<typeof loggedConsole>>>;
type Sess = Handle["sess"];
type Visit = Awaited<ReturnType<typeof visit>>;
/** What one navigation case expects: where it is opened from, where it lands and what the person sees. */
interface Spec {
  id: string; label?: string; url?: string; title?: string | RegExp; group?: string; navKey?: string;
  clickTitle?: string; active?: string; clickActive?: string; docTitle?: string; finalUrl?: string; clickFinalUrl?: string;
  header?: string[]; offered?: boolean; sidebar?: boolean; activeDirect?: boolean;
}
interface NavEntry { key?: string; label: string; children?: NavEntry[] }

let handlePromise: Promise<Handle | null> | null = null;
const handle = () => (handlePromise ||= loggedConsole());
after(async () => { const h = await handlePromise?.catch(() => null); if (h) await h.close(); });

const brief = (entries: Array<{ message?: unknown }>) => entries.map((e) => String(e.message).slice(0, 220));

// The labels a person sees come from the deployed nav definition (apps/web/public/js/sbe-nav.js), read from the web tier itself,
// so a relabelled group (for example "Data feeder", not "Data Feeders") is followed rather than hard-coded here.
let navPromise: Promise<{ workspace: NavEntry[]; configuration: NavEntry[]; myAccount?: NavEntry[] }> | null = null;
async function deployedNav() {
  navPromise ||= (async () => {
    const res = await fetch(`${ENV.webBase}/js/sbe-nav.js`, { signal: AbortSignal.timeout(15000) });
    assert.equal(res.status, 200, "the nav definition /js/sbe-nav.js is served");
    const sandbox: { SBE_NAV?: { workspace: NavEntry[]; configuration: NavEntry[]; myAccount?: NavEntry[] } } = {};
    vm.runInNewContext(await res.text(), sandbox);
    assert.ok(sandbox.SBE_NAV, "sbe-nav.js defines SBE_NAV");
    return sandbox.SBE_NAV;
  })();
  return navPromise;
}
/** The label of a top-level nav entry (workspace, configuration or myAccount) by its key. */
async function navGroupLabel(key: string): Promise<string> {
  const nav = await deployedNav();
  const entry = [...nav.workspace, ...nav.configuration, ...(nav.myAccount || [])].find((e) => e.key === key);
  assert.ok(entry, `sbe-nav.js has a top-level entry with key ${key}`);
  return entry.label;
}

function report(t: TestContext, how: string, r: Visit) {
  for (const line of brief(r.otherSevere)) t.diagnostic(`other console SEVERE (${how}): ${line}`);
}

function check(t: TestContext, how: string, spec: Spec, r: Visit, opts: { highlight: boolean }) {
  assert.equal(r.boot, false, `${how}: the page shows "Official console JS did not boot"`);
  assert.deepEqual(brief(r.scriptErrors), [], `${how}: uncaught JavaScript errors while the page loaded`);
  if (spec.title instanceof RegExp) assert.match(r.title, spec.title, `${how}: title`);
  else assert.equal(r.title, spec.title, `${how}: title (found via ${r.titleSource})`);
  if (spec.docTitle) assert.equal(r.docTitle, spec.docTitle, `${how}: document title`);
  if (spec.finalUrl) assert.ok(r.url.includes(spec.finalUrl), `${how}: ends on ${spec.finalUrl}, was ${r.url}`);
  if (opts.highlight) {
    assert.ok(r.sidebar.present, `${how}: the page has no sidebar`);
    const wanted = spec.active || spec.label || "";
    assert.ok(r.sidebar.active.includes(wanted), `${how}: sidebar should highlight "${wanted}", highlighted: ${JSON.stringify(r.sidebar.active)}`);
  }
  report(t, how, r);
}

/** One sidebar screen: click path, then direct address. */
async function screen(t: TestContext, specIn: Spec) {
  const h = await handle();
  if (!h) { t.skip("Selenium not reachable"); return; }
  const spec: Spec = { ...specIn, ...(specIn.navKey ? { group: await navGroupLabel(specIn.navKey) } : {}) };
  try {
    if (spec.offered === false) {
      await openConsoleHome(h.sess);
      assert.equal(await sidebarLists(h.sess, spec.label as string), false, `${spec.label} must not be listed for an operator without that admin right`);
    } else if (spec.header) {
      await openConsoleHome(h.sess);
      await readBrowserLog(h);
      await clickSidebar(h.sess, spec.group, spec.label);
      await sleep(600);
      const s = await sidebarState(h.sess);
      assert.ok(s.expanded.includes(spec.group as string), `clicking ${spec.group} opens the group: ${JSON.stringify(s.expanded)}`);
      for (const child of spec.header) assert.ok(s.items.includes(child), `${child} is listed under ${spec.group}`);
      assert.deepEqual(brief(scriptErrors(await readBrowserLog(h))), [], "uncaught errors after opening the group");
    } else {
      const r = await visit(h, { via: "click", group: spec.group, label: spec.label, url: spec.url, title: spec.clickTitle ?? spec.title });
      // The menu entry of a tabbed Application Configuration screen opens its first tab; the old address (spec.url) opens the tab it names.
      check(t, "sidebar click", { ...spec, title: spec.clickTitle ?? spec.title, active: spec.clickActive ?? spec.active, finalUrl: "clickFinalUrl" in spec ? spec.clickFinalUrl : spec.finalUrl }, r, { highlight: spec.sidebar !== false });
    }
    const d = await visit(h, { via: "url", group: spec.group, label: spec.label, url: spec.url, title: spec.title });
    check(t, "direct URL", spec, d, { highlight: spec.sidebar !== false && spec.activeDirect !== false });
  } catch (error) { await saveShot(h.sess, `nav-${spec.id}`); throw error; }
}

/** A page with no menu entry: direct address only. */
async function staticPage(t: TestContext, spec: Spec) {
  const h = await handle();
  if (!h) { t.skip("Selenium not reachable"); return; }
  try {
    const r = await visit(h, { via: "url", url: spec.url, title: spec.title });
    check(t, "direct URL", spec, r, { highlight: false });
  } catch (error) { await saveShot(h.sess, `nav-${spec.id}`); throw error; }
}

test("NAV01 Overview opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav01", group: "Overview", label: "Overview", url: "/?page=overview", title: "Good rules survive bad data." });
});
test("NAV02 Patterns opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav02", group: "Patterns", label: "Patterns", url: "/?page=patterns", title: "Patterns" });
});
test("NAV03 Rule Bench -> Existing rules opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav03", group: "Rule Bench", label: "Existing rules", url: "/rule-bench-existing.html", title: "Existing rules" });
});
test("NAV04 Rule Bench -> Create new rule opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav04", group: "Rule Bench", label: "Create new rule", url: "/rule-bench-create.html", title: "Create new rule" });
});
test("NAV05 Rule Bench -> Stage rules opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav05", group: "Rule Bench", label: "Stage rules", url: "/rule-bench-stage.html", title: "Stage rules" });
});
test("NAV06 Rule Bench -> Validate rules opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav06", group: "Rule Bench", label: "Validate rules", url: "/rule-bench-validate.html", title: "Validate rules" });
});
test("NAV07 Rule Bench -> Export rules opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav07", group: "Rule Bench", label: "Export rules", url: "/rule-bench-export.html", title: "Export rules" });
});
test("NAV08 Message Designer -> Create message definition opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav08", group: "Message Designer", label: "Create message definition", url: "/?page=messageDesigner", title: "Build a schema-ready message" });
});
test("NAV09 Message Designer -> View saved definitions opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav09", group: "Message Designer", label: "View saved definitions", url: "/message-designer-saved.html", title: "Saved message definitions" });
});
test("NAV10 Message Designer -> Export message definition opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav10", group: "Message Designer", label: "Export message definition", url: "/message-designer-export-template.html", title: "Export message definition" });
});
test("NAV11 Message Schemes -> Import Scheme opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav11", group: "Message Schemes", label: "Import Scheme", url: "/?page=msgImportSchema", title: "Import schema" });
});
test("NAV12 Message Schemes -> Schema Converter opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav12", group: "Message Schemes", label: "Schema Converter", url: "/schema-converter.html", title: "Schema Converter" });
});
test("NAV13 Message Schemes -> Scheme Definitions opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav13", group: "Message Schemes", label: "Scheme Definitions", url: "/?page=schemeDefinitions", title: "Scheme definitions" });
});
test("NAV14 Datasets header opens its group, and its page opens with its title and no script errors", async (t) => {
  await screen(t, { id: "nav14", group: "Datasets", label: "Datasets", url: "/datasets.html", title: "Saved datasets", header: ["Saved datasets", "Create new dataset"], active: "Saved datasets" });
});
test("NAV15 Datasets -> Saved datasets opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav15", group: "Datasets", label: "Saved datasets", url: "/datasets.html", title: "Saved datasets" });
});
test("NAV16 Datasets -> Create new dataset opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav16", group: "Datasets", label: "Create new dataset", url: "/datasets-new.html", title: "Create new dataset" });
});
test("NAV17 Data Feeders -> New feeder opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav17", navKey: "dataFeeders", label: "New feeder", url: "/data-feeder-form.html", title: "New data feeder" });
});
test("NAV18 Data Feeders -> All feeders opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav18", navKey: "dataFeeders", label: "All feeders", url: "/data-feeders.html", title: "All feeders" });
});
test("NAV19 Drills header opens its group, and its page opens with its title and no script errors", async (t) => {
  await screen(t, { id: "nav19", group: "Drills", label: "Drills", url: "/?page=testCases", title: "Drills", header: ["Browse drills", "New drill"], active: "Browse drills", finalUrl: "/test-cases.html" });
});
test("NAV20 Drills -> Browse drills opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav20", group: "Drills", label: "Browse drills", url: "/test-cases.html", title: "Drills" });
});
test("NAV21 Drills -> New drill opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav21", group: "Drills", label: "New drill", url: "/test-case-form.html", title: "New drill" });
});
test("NAV22 Drill sets header opens its group, and its page opens with its title and no script errors", async (t) => {
  await screen(t, { id: "nav22", group: "Drill sets", label: "Drill sets", url: "/?page=testSuites", title: "Drill sets", header: ["All drill sets", "New drill set"], active: "All drill sets", finalUrl: "/test-suites.html" });
});
test("NAV23 Drill sets -> All drill sets opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav23", group: "Drill sets", label: "All drill sets", url: "/test-suites.html", title: "Drill sets" });
});
test("NAV24 Drill sets -> New drill set opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav24", group: "Drill sets", label: "New drill set", url: "/test-suite-form.html", title: "New drill set" });
});
// NAV25-28 (AI Authoring -> Generate from story/use case/Drafts/Review queue) removed: the group
// no longer exists in this console (KAN-2215, IMP-ASSIST003, 2026-11-25 -- relocated apps/web ->
// apps/app-assist). App Assist's equivalent sidebar coverage is
// tests/gui/ai-authoring-menu-live.spec.ts; live proxy coverage is sit/cases/136-app-assist-
// portal.sit.ts's APPASSIST8.
test("NAV29 Drill runs -> Active runs opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav29", group: "Drill runs", label: "Active runs", url: "/test-runs-active.html", title: "Active runs" });
});
test("NAV30 Drill runs -> All drill runs opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav30", group: "Drill runs", label: "All drill runs", url: "/test-runs-all.html", title: "All drill runs" });
});
test("NAV31 Drill runs -> Run history opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav31", group: "Drill runs", label: "Run history", url: "/?page=trHistory", title: "Run history", clickTitle: "All drill runs", clickActive: "All drill runs" });
});
test("NAV32 Drill runs -> New drill run opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav32", group: "Drill runs", label: "New drill run", url: "/test-runs-new.html", title: "New drill run" });
});
test("NAV33 Schedules -> Upcoming schedules opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav33", group: "Schedules", label: "Upcoming schedules", url: "/schedules-upcoming.html", title: "Upcoming schedules" });
});
test("NAV34 Schedules -> All schedules opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav34", group: "Schedules", label: "All schedules", url: "/schedules-all.html", title: "All schedules" });
});
test("NAV35 Schedules -> New schedule opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav35", group: "Schedules", label: "New schedule", url: "/schedules-new.html", title: "New schedule" });
});
test("NAV36 Reports -> All reports opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav36", group: "Reports", label: "All reports", url: "/reports-all.html", title: "All reports" });
});
test("NAV37 Reports -> Coverage reports opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav37", group: "Reports", label: "Coverage reports", url: "/reports-coverage.html", title: "Coverage reports" });
});
test("NAV38 Reports -> Compliance reports opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav38", group: "Reports", label: "Compliance reports", url: "/reports-compliance.html", title: "Compliance reports" });
});
test("NAV39 Reports -> Scheduled exports opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav39", group: "Reports", label: "Scheduled exports", url: "/reports-scheduled.html", title: "Scheduled exports" });
});
// IMP-NAV135 split the single "Configuration" master menu into six independent,
// independently-expandable top-level master menus: User Management, Application
// Configuration, Testing Configuration, Analytics (all-standalone, so consoleHidden in the
// console -- see app-nav-parity.test.ts), Use Cases & Documentation, and Administration.
// Every item below keeps its page/href/title; only its `group` (the sidebar header that must
// be clicked to reach it) changed. IMP-NAV136 moved Cryptography from the old "Security" item
// (now removed) into Application Configuration. IMP-NAV137 relabeled Connections so it is
// discoverable by searching "external systems" -- see the dedicated Connections NAV test
// (ops-console-connections-nav.test.ts / connections-page.test.ts) for that item itself.
test("NAV40 Application Configuration header opens its group, and its page opens with its title and no script errors", async (t) => {
  await screen(t, { id: "nav40", group: "Application Configuration", label: "Application Configuration", url: "/app-config-defaults.html", title: "Defaults & limits", header: ["Defaults & limits", "Lists & naming", "Events", "Notifications", "Security & access"], activeDirect: false });
});
test("NAV40B The old Functional access address opens User configuration with no script errors", async (t) => {
  // KAN-2466: Functional access is the third tab of User configuration; "/?page=functionalAccess" redirects there.
  // This operator lacks "viewUsers", so the page is the same guarded User configuration page NAV46C opens.
  await staticPage(t, { id: "nav40b", url: "/?page=functionalAccess", title: "User configuration" });
});
test("NAV40C Testing Configuration header opens its group and has no script errors", async (t) => {
  await screen(t, { id: "nav40c", group: "Testing Configuration", label: "Testing Configuration", url: "/test-coverage.html", title: "Test coverage", header: ["Test coverage"], activeDirect: false });
});
// NAV40D (Use Cases & Documentation header) removed: that group is hidden in the console (consoleHidden in sbe-nav.js) and its use-case
// screens live in App Assist, covered by 76b-selenium-app-assist-navigation-health.sit.ts (AANAV01 to AANAV08).
test("NAV40E Administration header opens its group and has no script errors", async (t) => {
  // The console's Administration group holds one entry, "Onboarding Journey", which needs the "admin:tenant" capability (the SIT
  // sign-in is the built-in administrator). Agent Control Desk and Improvements Log moved to App Assist (KAN-2215): 76b covers them.
  await screen(t, { id: "nav40e", group: "Administration", label: "Administration", url: "/configuration-onboarding-journey.html", title: "Onboarding Journey", header: ["Onboarding Journey"], activeDirect: false });
});
test("NAV41 Application Configuration -> Environment defaults opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav41", group: "Application Configuration", label: "Defaults & limits", url: "/app-config-defaults.html", title: "Defaults & limits" });
});
test("NAV42 Application Configuration -> Notifications opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav42", group: "Application Configuration", label: "Notifications", url: "/?page=configurationNotifications", title: "Notifications", activeDirect: false });
});
test("NAV43 Application Configuration -> API access opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav43", group: "Application Configuration", label: "Security & access", url: "/app-config-security.html", title: "Security & access" });
});
test("NAV44 Application Configuration -> Data retention opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav44", group: "Application Configuration", label: "Defaults & limits", url: "/configuration-data-retention.html", title: "Defaults & limits", finalUrl: "#data-retention", clickFinalUrl: "/app-config-defaults.html" });
});
test("NAV45 User Management -> Users is not offered to this operator, and its direct URL opens with its title and no script errors", async (t) => {
  // KAN-2396 (2026-12-04): User management was split into separate screens (Users, User roles,
  // Active connections, User configuration); "Users" needs the "viewUsers" capability.
  await screen(t, { id: "nav45", group: "User Management", label: "Users", url: "/user-management.html", title: "Users", offered: false, sidebar: false });
});
test("NAV46 User Management -> User roles is not offered to this operator, and its direct URL opens with its title and no script errors", async (t) => {
  // configuration-user-roles.html and user-management.html#roles both redirect to /user-roles.html.
  await screen(t, { id: "nav46", group: "User Management", label: "User roles", url: "/user-roles.html", title: "User roles", offered: false, sidebar: false });
});
test("NAV46B User Management -> Active connections is not offered to this operator, and its direct URL opens with its title and no script errors", async (t) => {
  await screen(t, { id: "nav46b", group: "User Management", label: "Active connections", url: "/active-connections.html", title: "Active connections", offered: false, sidebar: false });
});
test("NAV46C User Management -> User configuration (tabs Users, Roles, Functional access) is not offered to this operator, and its direct URL opens with its title and no script errors", async (t) => {
  await screen(t, { id: "nav46c", group: "User Management", label: "User configuration", url: "/user-configuration.html", title: "User configuration", offered: false, sidebar: false });
});
test("NAV47 Application Configuration -> Eventing opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav47", group: "Application Configuration", label: "Events", url: "/app-config-events.html", title: "Events" });
});
test("NAV48 Application Configuration -> App configs opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav48", group: "Application Configuration", label: "Lists & naming", url: "/app-config-lists.html", title: "Lists & naming" });
});
test("NAV49 Application Configuration -> List boxes opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav49", group: "Application Configuration", label: "Lists & naming", url: "/configuration-list-boxes.html", title: "Lists & naming", finalUrl: "#list-boxes", clickFinalUrl: "/app-config-lists.html" });
});
// NAV50 (Administration -> Improvements Log) moved to App Assist: AANAV06 in 76b-selenium-app-assist-navigation-health.sit.ts.
test("NAV51 User Management does not list Functional access (a tab of User configuration since KAN-2466), and the previous address user-roles.html#functional-access opens User configuration with no script errors", async (t) => {
  await screen(t, { id: "nav51", group: "User Management", label: "Functional access", url: "/user-roles.html#functional-access", title: "User configuration", offered: false, sidebar: false });
});
test("NAV52 Application Configuration -> Naming conventions opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav52", group: "Application Configuration", label: "Lists & naming", url: "/?page=naming", title: "Lists & naming", finalUrl: "#naming-conventions", clickFinalUrl: "/app-config-lists.html", activeDirect: false });
});
test("NAV53 Application Configuration -> Connections opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  // IMP-NAV137: the console nests the External Systems menu under Application Configuration as "Connections"; clicking it opens its first
  // child, Connections > Kafka. The old "External systems" entry and its ?page=externalSystems address no longer exist.
  await screen(t, { id: "nav53", group: "Application Configuration", label: "Connections", url: "/connections.html?tech=kafka", title: "Connections · Kafka", active: "Kafka", activeDirect: false });
});
test("NAV54 Application Configuration -> Event Catalog opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav54", group: "Application Configuration", label: "Events", url: "/?page=eventCatalog", title: "Events", finalUrl: "#event-catalog", clickFinalUrl: "/app-config-events.html", activeDirect: false });
});
test("NAV55 Application Configuration -> Application events opens with its title, highlights its sidebar entry and has no script errors", async (t) => {
  await screen(t, { id: "nav55", group: "Application Configuration", label: "Events", url: "/?page=applicationEvents", title: "Events", finalUrl: "#application-events", clickFinalUrl: "/app-config-events.html", activeDirect: false });
});
// NAV56 to NAV61 (Use Cases & Documentation and Business Use Cases menus) moved to App Assist: AANAV01 to AANAV08 in
// 76b-selenium-app-assist-navigation-health.sit.ts. App Assist's own menu is flat (no industry sub-menu), so the industry pre-filter
// (NAV61, IMP-BUC004) is now checked there as the page's own Industry filter (AANAV08).
test("PG01 about.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg01", url: "/about.html", title: "Good rules survive bad data.", docTitle: "About — GAVRIQ Labs Global" });
});
test("PG03 analytics-coverage-drift.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg03", url: "/analytics-coverage-drift.html", title: "Coverage drift" });
});
test("PG04 analytics-dashboard.html opens with its title and no script errors", { todo: "analytics-dashboard.html line ~101 uses slowestHost but never declares it: Uncaught ReferenceError: slowestHost is not defined (the slowest-cases list never loads)" }, async (t) => {
  await staticPage(t, { id: "pg04", url: "/analytics-dashboard.html", title: "Analytics dashboard" });
});
test("PG05 analytics-suite-compare.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg05", url: "/analytics-suite-compare.html", title: "Suite pass-rate comparison" });
});
test("PG06 analytics-suite-health.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg06", url: "/analytics-suite-health.html", title: "Suite health" });
});
// PG07 (attacks.html) moved to App Assist: AAPG07 in 76b-selenium-app-assist-navigation-health.sit.ts.
test("PG08 authenticator.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg08", url: "/authenticator.html", title: "Security & access" });
});
test("PG09 bring-your-own-xsd.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg09", url: "/bring-your-own-xsd.html", title: "Bring your own XSD" });
});
test("PG10 configuration-api-access.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg10", url: "/configuration-api-access.html", title: "Security & access" });
});
test("PG11 configuration-app-configs.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg11", url: "/configuration-app-configs.html", title: "Lists & naming" });
});
test("PG12 configuration-data-retention.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg12", url: "/configuration-data-retention.html", title: "Defaults & limits" });
});
test("PG13 configuration-environment-defaults.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg13", url: "/configuration-environment-defaults.html", title: "Defaults & limits" });
});
test("PG14 configuration-eventing.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg14", url: "/configuration-eventing.html", title: "Events" });
});
test("PG15 configuration-notifications.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg15", url: "/configuration-notifications.html", title: "Notifications" });
});
test("PG16 create-schema.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg16", url: "/create-schema.html", title: "Create schema" });
});
test("PG17 demo.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg17", url: "/demo.html", title: "Good rules survive bad data.", docTitle: "90-second demo — Sand Bench" });
});
test("PG18 event-framework.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg18", url: "/event-framework.html", title: "Events" });
});
test("PG19 external-systems.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg19", url: "/external-systems.html", title: "Connections · Kafka" });
});
// PG20 (feature-ids.html) moved to App Assist: AAPG20 in 76b-selenium-app-assist-navigation-health.sit.ts.
test("PG21 field-rules.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg21", url: "/field-rules.html", title: "Field rules" });
});
test("PG22 help-center.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg22", url: "/help-center.html", title: "Help Center" });
});
test("PG23 help.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg23", url: "/help.html", title: "Help" });
});
test("PG24 logging.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg24", url: "/logging.html", title: "System logging" });
});
test("PG25 mask-demo.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg25", url: "/mask-demo.html", title: "Same run, two tenants" });
});
test("PG26 message-data-files.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg26", url: "/message-data-files.html", title: "Saved test data files" });
});
test("PG27 message-designer-schema-register.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg27", url: "/message-designer-schema-register.html", title: "Schema register" });
});
test("PG28 naming.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg28", url: "/naming.html", title: "Lists & naming" });
});
test("PG29 not-production.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg29", url: "/not-production.html", title: "Sand Bench is the bench" });
});
test("PG30 pitch.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg30", url: "/pitch.html", title: "Good rules survive bad data.", docTitle: "Sand Bench — public URLs" });
});
test("PG31 postgres-inventory.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg31", url: "/postgres-inventory.html", title: "Postgres inventory" });
});
test("PG32 reference.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg32", url: "/reference.html", title: "ISO 20022 family reference" });
});
test("PG33 reports-runs.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg33", url: "/reports-runs.html", title: "Drill run reports" });
});
test("PG34 reports-suites.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg34", url: "/reports-suites.html", title: "Drill set reports" });
});
test("PG35 rule-canvas.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg35", url: "/rule-canvas.html", title: "Rule Canvas" });
});
test("PG36 schema-canvas.html opens with its title and no script errors", { todo: "schema-canvas.html loads vendor/schema-canvas-flow.js, which needs a global React, but the page includes no React script at all: Uncaught ReferenceError: React is not defined" }, async (t) => {
  await staticPage(t, { id: "pg36", url: "/schema-canvas.html", title: "Schema canvas" });
});
test("PG37 schema-tree.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg37", url: "/schema-tree.html", title: "Import schema" });
});
test("PG38 security.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg38", url: "/security.html", title: "Security & access" });
});
test("PG39 suite-evidence.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg39", url: "/suite-evidence.html", title: "Suite evidence pack" });
});
test("PG40 test-suite-new.html opens with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg40", url: "/test-suite-new.html", title: "New drill set" });
});
// PG41 to PG55 (use-case.html and the use-case-*.html section pages) moved to App Assist: AAPG41 to AAPG55 in
// 76b-selenium-app-assist-navigation-health.sit.ts.
test("PG56 application-events.html hands over to the Application events tab of the Events screen with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg56", url: "/application-events.html", title: "Events", finalUrl: "/app-config-events.html#application-events" });
});
test("PG57 configuration.html hands over to the Tenant quotas tab of the Defaults & limits screen with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg57", url: "/configuration.html", title: "Defaults & limits", finalUrl: "/app-config-defaults.html#tenant-quotas" });
});
test("PG58 imported-schemes.html hands over to the console screen /?page=schemeDefinitions with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg58", url: "/imported-schemes.html", title: "Scheme definitions", finalUrl: "/?page=schemeDefinitions" });
});
test("PG59 message-designer.html hands over to the console screen /?page=messageDesigner with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg59", url: "/message-designer.html", title: "Build a schema-ready message", finalUrl: "/?page=messageDesigner" });
});
test("PG60 overview.html hands over to the console screen /?page=overview with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg60", url: "/overview.html", title: "Good rules survive bad data.", finalUrl: "/?page=overview" });
});
test("PG61 patterns.html hands over to the console screen /?page=patterns with its title and no script errors", async (t) => {
  await staticPage(t, { id: "pg61", url: "/patterns.html", title: "Patterns", finalUrl: "/?page=patterns" });
});

// ------------------------------------------------------------------------------------------
// Proof that the error check bites: serve a broken copy of a page from a tiny proxy in front of
// the web tier (no repository file is touched) and see the very same check fail.
// ------------------------------------------------------------------------------------------
async function withProxy(mutate: (path: string, body: string) => string, fn: (base: string) => Promise<void>) {
  const server = http.createServer(async (req, res) => {
    try {
      const upstream = await fetch(`${ENV.webBase}${req.url}`, { headers: { accept: String(req.headers.accept || "*/*") } });
      let body = Buffer.from(await upstream.arrayBuffer());
      const type = upstream.headers.get("content-type") || "";
      if (/html/.test(type)) body = Buffer.from(mutate(String(req.url).split("?")[0]!, body.toString("utf8")));
      res.writeHead(upstream.status, { "content-type": type });
      res.end(body);
    } catch (error) { res.writeHead(502); res.end(String(error)); }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  try { await fn(`http://127.0.0.1:${(server.address() as any).port}`); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

test("NAVX1 the error check bites: a page whose script has the old `.replace(/\"/g, \"\"\")` bug is reported as an uncaught SyntaxError, the unmodified page is not", async (t) => {
  // The page this case was first written against, external-systems.html, no longer holds that script (it only redirects to Connections,
  // KAN-2406 and ADR-0009), so the same unparseable line is injected into a public page that runs no sign-in-only code.
  const h = await handle();
  if (!h) { t.skip("Selenium not reachable"); return; }
  const broken = (path: string, body: string) => (path === "/about.html" ? body.replace("</body>", '<script>var s = "x".replace(/"/g, """);</script></body>') : body);
  await withProxy(broken, async (base) => {
    const bad = await visit(h, { via: "url", url: `${base}/about.html`, title: "Good rules survive bad data." });
    assert.equal(bad.title, "Good rules survive bad data.", "the broken page still shows its heading, which is why 'page opens' cases missed it");
    assert.ok(bad.scriptErrors.some((e: { message: string }) => /SyntaxError/.test(e.message)), `the console log must show the SyntaxError, got ${JSON.stringify(brief(bad.otherSevere))}`);
  });
  await withProxy((_p, body) => body, async (base) => {
    const good = await visit(h, { via: "url", url: `${base}/about.html`, title: "Good rules survive bad data." });
    assert.deepEqual(brief(good.scriptErrors), [], "the unmodified page through the same proxy has no script error");
  });
});

test("NAVX2 the error check bites: a runtime exception thrown while a page loads (ReferenceError) is caught too", async (t) => {
  const h = await handle();
  if (!h) { t.skip("Selenium not reachable"); return; }
  const injected = (path: string, body: string) => (path === "/naming.html" ? body.replace("</body>", "<script>doesNotExistAnywhere.value = 1;</script></body>") : body);
  await withProxy(injected, async (base) => {
    const bad = await visit(h, { via: "url", url: `${base}/naming.html`, title: "Naming conventions" });
    assert.ok(bad.scriptErrors.some((e: any) => /ReferenceError/.test(e.message) && /doesNotExistAnywhere/.test(e.message)), "the ReferenceError must be reported");
  });
});

test("NAVX3 the boot check bites: a page that says 'Official console JS did not boot' is flagged", async (t) => {
  const h = await handle();
  if (!h) { t.skip("Selenium not reachable"); return; }
  const injected = (path: string, body: string) => (path === "/about.html" ? body.replace("</body>", "<p>Official console JS did not boot.</p></body>") : body);
  await withProxy(injected, async (base) => {
    const bad = await visit(h, { via: "url", url: `${base}/about.html`, title: "Good rules survive bad data." });
    assert.equal(bad.boot, true);
    const good = await visit(h, { via: "url", url: `${ENV.webBase}/about.html`, title: "Good rules survive bad data." });
    assert.equal(good.boot, false);
  });
});

// ------------------------------------------------------------------------------------------
// Sign in / sign out
// ------------------------------------------------------------------------------------------
async function freshSession() {
  const { seleniumReady } = await import("../lib/selenium/webdriver.mjs");
  if (!(await seleniumReady())) return null;
  return openLoggedSession();
}
const gateShown = (sess: Sess) => sess.exec("const g=document.getElementById('gate'),r=document.getElementById('console-root');return !!g&&!g.classList.contains('hidden')&&(!r||r.classList.contains('hidden'));");

// Since KAN-2451 the gate is one page with three stacked fields (Username, Password, Authentication code) and no tenant field, and the
// real session is an HttpOnly cookie (sbe_sid, path /api): what the browser's scripts and storage hold is a display token the API ignores
// (apps/api/src/modules/sessionCookie.ts). So these cases type into the current fields, call the API the way the page does (with the
// cookie, from inside the browser) and replay the real session cookie from this process to prove the server ended the session.
async function gateSignIn(sess: Sess, { user = ENV.username, password = ENV.password }: { user?: string; password?: string } = {}) {
  await waitVisible(sess, "#gate:not(.hidden) #login", { timeout: 30000 });
  await waitFor(async () => !(await sess.exec("return document.getElementById('login').disabled;")), { message: "the Sign in button to be enabled" });
  await typeInto(sess, "#username", user);
  await typeInto(sess, "#password", password);
  await click(sess, "#login");
}
const GENERIC_SIGN_IN_ERROR = "Username, password or code is incorrect.";
const signInError = async (sess: Sess) => {
  await waitFor(async () => (await text(sess, "#login-err")) === GENERIC_SIGN_IN_ERROR, { message: "the sign-in error" });
  return text(sess, "#login-err");
};
/** The status the API gives a call the page itself would make (cookie session, same origin), or -1 when the call could not be made. */
const browserApiStatus = (sess: Sess, path: string) => sess.execAsync(
  "const done=arguments[arguments.length-1];fetch(arguments[0],{credentials:'include',headers:{'x-sbe-client':'browser'}}).then((r)=>done(r.status)).catch(()=>done(-1));", [path]);
/** The value of the HttpOnly session cookie. WebDriver lists a cookie only for an address inside its path (/api), so it opens one first. */
async function realSessionCookie(h: Handle): Promise<string> {
  await h.sess.go(`${ENV.webBase}/api/v1/session/me`);
  const cookies: Array<{ name: string; value: string; httpOnly?: boolean }> = await h.wd("GET", "/cookie");
  const sid = cookies.find((c) => c.name === "sbe_sid");
  assert.ok(sid && sid.value, `the browser holds the HttpOnly session cookie sbe_sid, got ${JSON.stringify(cookies.map((c) => c.name))}`);
  assert.equal(sid.httpOnly, true, "sbe_sid is HttpOnly, so scripts cannot read it");
  return sid.value;
}
const replayStatus = async (cookie: string, path: string) => (await fetch(`${ENV.webBase}${path}`, { headers: { cookie: `sbe_sid=${cookie}`, "x-sbe-client": "browser" } })).status;

test("AUTH1 Sign out returns to the sign-in gate, removes the session from the browser, and the API rejects the old session with 401", async (t) => {
  const s = await freshSession();
  if (!s) { t.skip("Selenium not reachable"); return; }
  try {
    await enterConsole(s.sess);
    const display = (await storedTokens(s.sess)).session;
    assert.ok(display, "signed in: the browser holds the display token");
    assert.equal(await browserApiStatus(s.sess, "/api/v1/datasets"), 200, "the session works before sign-out");
    const cookie = await realSessionCookie(s);
    assert.equal(await replayStatus(cookie, "/api/v1/datasets"), 200, "the real session cookie works before sign-out");
    await enterConsole(s.sess);
    // The account switcher next to it shares the .opsc-signout style class and comes first.
    await click(s.sess, "button.opsc-signout:not(.opsc-switch)");
    await waitFor(() => gateShown(s.sess), { timeout: 20000, message: "the sign-in gate" });
    assert.deepEqual(await storedTokens(s.sess), { session: null, local: null });
    assert.equal(await s.sess.exec("return !document.getElementById('signed-out-note').classList.contains('hidden');"), true, "the 'You have been signed out' note is shown");
    assert.equal(await browserApiStatus(s.sess, "/api/v1/datasets"), 401, "the browser's own API call after sign-out");
    for (const path of ["/api/v1/datasets", "/api/v1/session/me"]) {
      assert.equal(await replayStatus(cookie, path), 401, `${path} with the old session cookie`);
      assert.equal((await fetch(`${ENV.apiBase}${path}`, { headers: { authorization: `Bearer ${display}` } })).status, 401, `${path} with the old display token`);
    }
    await s.sess.go(`${ENV.webBase}/?page=msgImportSchema`);
    await sleep(1500);
    assert.equal(await gateShown(s.sess), true, "a deep link after sign-out shows the gate, not the page");
  } catch (error) { await saveShot(s.sess, "auth1"); throw error; } finally { await s.close(); }
});

test("AUTH2 Sign out on a standalone page (All feeders) also ends the session and returns to the gate", async (t) => {
  const s = await freshSession();
  if (!s) { t.skip("Selenium not reachable"); return; }
  try {
    await enterConsole(s.sess);
    const token = (await storedTokens(s.sess)).session;
    await s.sess.go(`${ENV.webBase}/data-feeders.html`);
    await waitFor(async () => (await text(s.sess, "h1")) === "All feeders", { message: "All feeders" });
    await click(s.sess, "[data-sbe-signout]");
    await waitFor(() => gateShown(s.sess), { timeout: 20000, message: "the sign-in gate" });
    assert.deepEqual(await storedTokens(s.sess), { session: null, local: null });
    assert.equal((await fetch(`${ENV.apiBase}/api/v1/data-feeders`, { headers: { authorization: `Bearer ${token}` } })).status, 401);
  } catch (error) { await saveShot(s.sess, "auth2"); throw error; } finally { await s.close(); }
});

test("AUTH3 a wrong password shows the generic sign-in message, stays on the gate with no session, and the right password then signs in", async (t) => {
  const s = await freshSession();
  if (!s) { t.skip("Selenium not reachable"); return; }
  try {
    await s.sess.go(`${ENV.webBase}/`);
    await gateSignIn(s.sess, { password: "not-the-password" });
    assert.equal(await signInError(s.sess), GENERIC_SIGN_IN_ERROR);
    assert.equal(await gateShown(s.sess), true);
    assert.deepEqual(await storedTokens(s.sess), { session: null, local: null });
    await gateSignIn(s.sess);
    await waitFor(() => s.sess.find("css selector", "#console-root:not(.hidden) .opsc-sidebar"), { timeout: 30000, message: "the console" });
    assert.ok((await storedTokens(s.sess)).session);
  } catch (error) { await saveShot(s.sess, "auth3"); throw error; } finally { await s.close(); }
});

test("AUTH4 an unknown user gets the same error as a wrong password (nothing tells which part was wrong)", async (t) => {
  // There is no tenant field any more (one hidden tenant since 2026-10-02), so the unknown tenant of the old case has nothing to type into.
  const s = await freshSession();
  if (!s) { t.skip("Selenium not reachable"); return; }
  try {
    await s.sess.go(`${ENV.webBase}/`);
    const messages: string[] = [];
    for (const who of [{ user: "no.such.user" }, { password: "wrong" }]) {
      await s.sess.exec("document.getElementById('login-err').textContent='';");
      await gateSignIn(s.sess, who);
      messages.push(await signInError(s.sess));
    }
    assert.deepEqual([...new Set(messages)], [GENERIC_SIGN_IN_ERROR]);
    assert.deepEqual(await storedTokens(s.sess), { session: null, local: null });
    const api = await fetch(`${ENV.apiBase}/api/v1/session/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: ENV.username, password: "wrong" }) });
    assert.equal(api.status, 401);
  } catch (error) { await saveShot(s.sess, "auth4"); throw error; } finally { await s.close(); }
});

test("AUTH5 the API is deny-by-default: no token and a garbage token both get 401 on a data route", async () => {
  for (const headers of [{}, { authorization: "Bearer not.a.token" }] as Array<Record<string, string>>) {
    const res = await fetch(`${ENV.apiBase}/api/v1/data-feeders`, { headers });
    assert.equal(res.status, 401, JSON.stringify(headers));
  }
});

test("AUTH6 the session survives a reload: the console comes back with the same token and no gate", async (t) => {
  const s = await freshSession();
  if (!s) { t.skip("Selenium not reachable"); return; }
  try {
    await enterConsole(s.sess);
    const token = (await storedTokens(s.sess)).session;
    await s.sess.refresh();
    await waitFor(() => s.sess.find("css selector", "#console-root:not(.hidden) .opsc-sidebar"), { timeout: 30000, message: "the console after reload" });
    assert.equal((await storedTokens(s.sess)).session, token);
  } catch (error) { await saveShot(s.sess, "auth6"); throw error; } finally { await s.close(); }
});

test("AUTH7 signing in on a deep link (/?page=msgImportSchema) lands on that screen", async (t) => {
  const s = await freshSession();
  if (!s) { t.skip("Selenium not reachable"); return; }
  try {
    await s.sess.go(`${ENV.webBase}/?page=msgImportSchema`);
    await gateSignIn(s.sess);
    await waitFor(async () => (await titleInfo(s.sess)).text === "Import schema", { timeout: 30000, message: "Import schema after sign-in" });
  } catch (error) { await saveShot(s.sess, "auth7"); throw error; } finally { await s.close(); }
});

// ------------------------------------------------------------------------------------------
// Deep links: /?page=<id> reloads into the right screen
// ------------------------------------------------------------------------------------------
// `keeps` is what the address holds after the screen opens and again after a reload: "?page=<id>" for a console screen, or the tab address
// ("/app-config-events.html#eventing") for a former Application Configuration page key, which opens its tab (KAN-2406).
async function deepLink(t: any, id: string, title: string, keeps = `page=${id}`) {
  const h = await handle();
  if (!h) { t.skip("Selenium not reachable"); return; }
  try {
    const first = await visit(h, { via: "url", url: `/?page=${id}`, title });
    assert.equal(first.title, title, "opens on the wanted screen");
    await readBrowserLog(h);
    await h.sess.refresh();
    await waitFor(async () => (await titleInfo(h.sess)).text === title, { timeout: 20000, message: `${title} after a reload` });
    assert.ok(String(await h.sess.url()).includes(keeps), `the address keeps ${keeps}`);
    await sleep(1000);
    assert.deepEqual(brief(scriptErrors(await readBrowserLog(h))), [], "uncaught errors after the reload");
  } catch (error) { await saveShot(h.sess, `deep-${id}`); throw error; }
}

test("DEEP1 /?page=msgImportSchema opens Import schema and a reload stays there", async (t) => { await deepLink(t, "msgImportSchema", "Import schema"); });
test("DEEP2 /?page=schemeDefinitions opens Scheme definitions and a reload stays there", async (t) => { await deepLink(t, "schemeDefinitions", "Scheme definitions"); });
test("DEEP3 /?page=trHistory opens Run history and a reload stays there", async (t) => { await deepLink(t, "trHistory", "Run history"); });
test("DEEP4 /?page=configurationEventing opens the Eventing tab of the Events screen and a reload stays there", async (t) => { await deepLink(t, "configurationEventing", "Events", "/app-config-events.html#eventing"); });
// /?page=externalSystems (the old DEEP5 subject) is a retired page id: Connections replaced External systems (ADR-0009) and the console no longer
// opens anything for it, so the Configuration-family deep link checked here is Notifications.
test("DEEP5 /?page=configurationNotifications opens Notifications and a reload stays there", async (t) => { await deepLink(t, "configurationNotifications", "Notifications"); });
test("DEEP6 /?page=patterns opens Patterns and a reload stays there", async (t) => { await deepLink(t, "patterns", "Patterns"); });

test("DEEP7 a sidebar click puts ?page=<id> in the address, and reloading reopens that screen instead of Overview", async (t) => {
  const h = await handle();
  if (!h) { t.skip("Selenium not reachable"); return; }
  try {
    await openConsoleHome(h.sess);
    await clickSidebar(h.sess, "Message Schemes", "Scheme Definitions");
    await waitFor(async () => (await titleInfo(h.sess)).text === "Scheme definitions", { message: "Scheme definitions" });
    assert.ok(String(await h.sess.url()).includes("page=schemeDefinitions"), String(await h.sess.url()));
    await h.sess.refresh();
    await waitFor(async () => (await titleInfo(h.sess)).text === "Scheme definitions", { timeout: 20000, message: "Scheme definitions after reload" });
  } catch (error) { await saveShot(h.sess, "deep7"); throw error; }
});

test("DEEP8 an unknown page id (/?page=doesNotExist) does not break the console: no script errors, and the shell and sidebar still work", async (t) => {
  const h = await handle();
  if (!h) { t.skip("Selenium not reachable"); return; }
  try {
    await readBrowserLog(h);
    await h.sess.go(`${ENV.webBase}/?page=doesNotExist`);
    await waitFor(() => h.sess.find("css selector", "#console-root:not(.hidden) .opsc-sidebar"), { timeout: 30000, message: "the console shell" });
    await sleep(1500);
    assert.deepEqual(brief(scriptErrors(await readBrowserLog(h))), []);
    await clickSidebar(h.sess, "Patterns", "Patterns");
    await waitFor(async () => (await titleInfo(h.sess)).text === "Patterns", { message: "Patterns after the unknown page" });
  } catch (error) { await saveShot(h.sess, "deep8"); throw error; }
});

// ------------------------------------------------------------------------------------------
// Known gaps, kept truthful (todo: they run, show in the engine, and do not fail the gate)
// ------------------------------------------------------------------------------------------
// IMP-NAV135 split the single "Configuration" master menu into six independent ones, each
// now carrying only the item(s) that moved to it. KAN-2406: the Application Configuration screens that
// became tabs (Environment defaults ... Application events) redirect to their tab from a deep link, so they
// are covered by NAV41 to NAV55 above and tests/app-config-tabs.test.ts, not by this sidebar-position list. "configuration" and "externalSystems" (dead
// page ids with no sidebar entry of their own even before the split) are dropped.
const CONFIG_CONSOLE_PAGES: Array<[string, string, string]> = [
  ["configurationNotifications", "Application Configuration", "Notifications"],
];

test("NAVH1 a deep link or reload on any Configuration-family screen keeps its master menu open and its entry highlighted", { todo: "part-02.js Sidebar.findParentKey() only searches CONFIG.nav.workspace, so /?page=<configuration-family page> loads with nothing expanded or highlighted (clicking the entry does highlight it)" }, async (t) => {
  const h = await handle();
  if (!h) { t.skip("Selenium not reachable"); return; }
  const lost: string[] = [];
  for (const [id, group, label] of CONFIG_CONSOLE_PAGES) {
    await h.sess.go(`${ENV.webBase}/?page=${id}`);
    await waitFor(() => h.sess.find("css selector", "#console-root:not(.hidden) .opsc-sidebar"), { timeout: 30000, message: "the console" });
    await sleep(1200);
    const s = await sidebarState(h.sess);
    if (!(s.expanded.includes(group) && s.active.includes(label))) lost.push(label);
  }
  assert.deepEqual(lost, [], "these Configuration-family screens lose their sidebar position on a deep link");
});

// NAVH2 (the Improvements Log keeps the sidebar) moved to App Assist, where improvements.html now lives: AANAV09 in
// 76b-selenium-app-assist-navigation-health.sit.ts. The ai-authoring-*.html entries this test used to check moved with it
// (KAN-2215, 2026-11-25).
