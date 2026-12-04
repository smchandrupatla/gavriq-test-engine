import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";

// App Assist (apps/app-assist, AGENTS.md "App Assist" / IMP-ASSIST001): an independently
// deployable, login-free dev-tooling portal hosting the screens that only exist to help build
// and maintain Sand Bench itself (never shipped to a client). This case proves, against the
// live deployed stack: no login prompt is ever required, a proxied API call returns real data
// with no credential supplied by the caller, each migrated screen still renders, and those
// screens are genuinely gone from the production web app rather than merely duplicated.

async function get(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  return { status: res.status, text: await res.text() };
}

test("APPASSIST1 the portal has an established service session with no browser login", async () => {
  const health = await get(`${ENV.appAssistBase}/health`);
  assert.equal(health.status, 200);
  const body = JSON.parse(health.text);
  assert.equal(body.role, "app-assist");
  assert.equal(body.session, true, "app-assist must log in to the main API server-side on its own, without a human");
});

test("APPASSIST2 a proxied API call succeeds with no Authorization header supplied by the caller", async () => {
  const res = await fetch(`${ENV.appAssistBase}/api/v1/business-domain/domains`, { signal: AbortSignal.timeout(15000) });
  assert.equal(res.status, 200, "app-assist injects its own service credential; the caller never authenticates");
  const body = await res.json();
  assert.ok(Array.isArray(body.data) && body.data.length > 0, "the roster is real data from the main API, not a stub");
});

test("APPASSIST3 every migrated screen renders on App Assist's own origin", async () => {
  for (const page of [
    "/index.html",
    "/business-use-cases.html",
    "/use-case.html",
    "/use-case-templates.html",
    "/use-case-review.html",
    "/feature-ids.html",
    "/administration.html",
    "/agent-control-desk.html",
    "/improvements.html",
    "/attacks.html",
    "/ai-authoring-generate.html",
    "/ai-authoring-from-use-case.html",
    "/ai-authoring-drafts.html",
    "/ai-authoring-review.html",
  ]) {
    const res = await get(`${ENV.appAssistBase}${page}`);
    assert.equal(res.status, 200, `${page} should render on App Assist`);
  }
});

test("APPASSIST4 the migrated screens are gone from the production web app", async () => {
  for (const page of [
    "/business-use-cases.html",
    "/agent-control-desk.html",
    "/improvements.html",
    "/attacks.html",
    "/ai-authoring-generate.html",
    "/ai-authoring-from-use-case.html",
    "/ai-authoring-drafts.html",
    "/ai-authoring-review.html",
  ]) {
    const res = await get(`${ENV.webBase}${page}`);
    assert.equal(res.status, 404, `${page} must not still be served by the production app (apps/web) after the move`);
  }
});

test("APPASSIST5 App Assist's own navigation is scoped to its own screens, not the full production nav", async () => {
  const nav = await get(`${ENV.appAssistBase}/js/sbe-nav.js`);
  assert.equal(nav.status, 200);
  assert.match(nav.text, /App Assist's own navigation/, "must be app-assist's own trimmed nav, not a proxied copy of apps/web's full one");
  assert.doesNotMatch(nav.text, /"key": "ruleBench"/, "the production-only workspace nav must not leak into App Assist");
});

test("APPASSIST6 the dashboard reports live status for all four standing background loops", async () => {
  const res = await get(`${ENV.appAssistBase}/appassist/loop-status`);
  assert.equal(res.status, 200);
  const body = JSON.parse(res.text);
  const byKey: Record<string, any> = Object.fromEntries((body.loops as any[]).map((l) => [l.key, l]));
  for (const key of ["pr_merger", "business_domain_agents", "improvement_loop", "test_coverage_guardian"]) {
    const loop = byKey[key];
    assert.ok(loop, `${key} must be present in the loop-status response`);
    assert.ok(typeof loop.status === "string" && loop.status.length > 0, `${key} must report a status`);
    assert.ok(typeof loop.summary === "string" && loop.summary.length > 0, `${key} must report a human summary`);
  }
  // business_domain_agents reads the already-live Agent Control Desk API through app-assist's own
  // proxy; a real tenant always has a roster, so this must come back active with a real count.
  assert.equal(byKey.business_domain_agents.status, "active");
  assert.ok(byKey.business_domain_agents.details.activeDomains > 0);
  // KAN-2219: before SBE_API_KEY was provisioned, the engine ran real cycles with "portal: off"
  // and never reported them, so every domain showed active with zero visible activity. At least
  // one domain must now carry a real lastRunAt from a reported cycle.
  const domainsRes = await fetch(`${ENV.appAssistBase}/api/v1/business-domain/domains`, { signal: AbortSignal.timeout(15000) });
  assert.equal(domainsRes.status, 200);
  const domainsBody = await domainsRes.json();
  assert.ok(
    (domainsBody.data || []).some((d: any) => d.lastRunAt),
    "at least one domain must show a reported lastRunAt -- not just an 'active' roster entry with no reported activity"
  );

  const dashboard = await get(`${ENV.appAssistBase}/index.html`);
  assert.match(dashboard.text, /id="aa-loops"/, "the dashboard must render the background-loop-status widget");
});

// KAN-2219: the nav used to point "Use Case Documentation" only at /use-case.html, a generic
// picker of 12 section *types* with no real use-case content without a ?page= key already in
// hand. The actual, working, searchable list of all real use cases (/use-case-review.html,
// backed by GET /api/v1/use-cases) existed on disk and in SBE_DOCUMENTS the whole time but had
// no SBE_NAV.workspace entry, so nothing in the menu ever linked to it.
test("APPASSIST7 the real use-case catalogue is reachable from App Assist's nav, not just the section-template picker", async () => {
  const nav = await get(`${ENV.appAssistBase}/js/sbe-nav.js`);
  assert.equal(nav.status, 200);
  assert.match(nav.text, /"key":\s*"useCaseReview"[\s\S]{0,80}"href":\s*"\/use-case-review\.html"/, "the workspace nav must link to the real use-case catalogue");

  const page = await get(`${ENV.appAssistBase}/use-case-review.html`);
  assert.equal(page.status, 200);

  const catalogue = await fetch(`${ENV.appAssistBase}/api/v1/use-cases`, { signal: AbortSignal.timeout(15000) });
  assert.equal(catalogue.status, 200);
  const body = await catalogue.json();
  assert.ok(Array.isArray(body.data) && body.data.length > 100, "the real catalogue holds the full use-case set, not a stub or an empty list");

  // The home page's own tile grid is the other primary entry point (code review on KAN-2219):
  // the nav fix alone is not enough if the home page's first-stop tile still only points at the
  // generic section-template picker.
  const dashboard = await get(`${ENV.appAssistBase}/index.html`);
  assert.match(dashboard.text, /href="\/use-case-review\.html"/, "the home page's tile grid must also link to the real use-case catalogue");
});

// KAN-2215/IMP-ASSIST003: AI Authoring moved out of the production console entirely. Flat top-
// level entries, not a "children" group (tests/app-nav-active-state.test.ts "App Assist's
// workspace nav is flat" -- a group item's label only toggles a submenu, it does not navigate,
// which is the exact live bug the owner previously reported against App Assist).
test("APPASSIST8 App Assist's nav carries the relocated AI Authoring screens, each a flat navigable entry, and each works through the proxy", async () => {
  const nav = await get(`${ENV.appAssistBase}/js/sbe-nav.js`);
  assert.equal(nav.status, 200);
  assert.doesNotMatch(nav.text, /"key":\s*"aiAuthoring"[^}]*"children"/s, "AI Authoring must not be a group/children item -- its label would not navigate");
  for (const href of ["/ai-authoring-generate.html", "/ai-authoring-from-use-case.html", "/ai-authoring-drafts.html", "/ai-authoring-review.html"]) {
    assert.match(nav.text, new RegExp(`"href":\\s*"${href.replace(/\//g, "\\/")}"`), `${href} must be linked from App Assist's nav`);
  }

  // The unmoved apps/api AI-authoring routes still work end-to-end through App Assist's proxy,
  // with no Authorization header supplied by this caller (same proxy behaviour as APPASSIST2).
  const res = await fetch(`${ENV.appAssistBase}/api/v1/ai-authoring/drafts/from-story`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      storyId: "STORY-APPASSIST8",
      storyText: "As a tester I generate a draft through App Assist's proxy. Acceptance criteria: Given App Assist's proxy when I generate from a story then a draft is created.",
    }),
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(res.status, 200, "generate-from-story must succeed through App Assist with no caller-supplied credential");
  const body = await res.json();
  assert.ok((body.data || [])[0]?.id, "a real draft id must come back");
});

test("APPASSIST9 App Assist health reports degraded when no service session is established", async () => {
  const response = await fetch(`${ENV.appAssistBase}/health`, { signal: AbortSignal.timeout(15000) });
  const health = await response.json();
  assert.equal(health.role, "app-assist");
  assert.equal(health.status, health.session ? "ok" : "degraded");
  assert.equal(response.status, health.session ? 200 : 503);
  assert.equal(typeof health.credentialsConfigured, "boolean");
  if (!health.credentialsConfigured) {
    assert.equal(health.session, false);
    assert.match(health.sessionError, /APP_ASSIST_USERNAME and APP_ASSIST_PASSWORD/);
  }

  const dashboard = await get(`${ENV.appAssistBase}/index.html`);
  assert.match(dashboard.text, /id="aa-service-session"/);
});

test("APPASSIST10 App Assist lists every governed agent definition without implying execution", async () => {
  const response = await get(`${ENV.appAssistBase}/appassist/agent-registry`);
  assert.equal(response.status, 200);
  const registry = JSON.parse(response.text);
  const expectedAgents = [
    "branding-agent",
    "business-domain-agent",
    "client-agent",
    "code-quality-auditor",
    "defect-fixer",
    "devops-engineer",
    "framework-sync-agent",
    "implementation-manager",
    "improvement-implementer",
    "improvement-reviewer",
    "penetration-tester",
    "pr-merger",
    "product-manager",
    "quality-watch",
    "test-coverage-guardian",
  ];
  assert.equal(registry.count, expectedAgents.length);
  assert.deepEqual(registry.agents.map((agent: any) => agent.name), expectedAgents);
  assert.ok(registry.agents.every((agent: any) => agent.status === "defined" && agent.workstream));

  const dashboard = await get(`${ENV.appAssistBase}/index.html`);
  assert.match(dashboard.text, /id="aa-agent-registry"/);
  assert.match(dashboard.text, /Agent registry/);
});

test("APPASSIST11 background-loop health distinguishes configuration from heartbeat evidence", async () => {
  const response = await get(`${ENV.appAssistBase}/appassist/loop-status`);
  assert.equal(response.status, 200);
  const body = JSON.parse(response.text);
  const byKey: Record<string, any> = Object.fromEntries((body.loops as any[]).map((loop) => [loop.key, loop]));

  for (const key of ["quality_watch", "test_coverage_guardian"]) {
    const loop = byKey[key];
    assert.ok(loop, `${key} must be present in loop status`);
    assert.ok(typeof loop.status === "string" && loop.status.length > 0);
    if (!loop.enabled) assert.equal(loop.status, "disabled");
    if (loop.enabled && loop.details.lockPid === null) assert.equal(loop.status, "not-running");
    if (loop.status === "active") {
      assert.ok(loop.details.lockPid, `${key} must have runner-lock evidence`);
      assert.ok(loop.lastActivityAt, `${key} must have a heartbeat timestamp`);
    }
  }
});

test("APPASSIST11 enabled background loops without runner locks are not presented as active", async () => {
  const response = await get(`${ENV.appAssistBase}/appassist/loop-status`);
  assert.equal(response.status, 200);
  const body = JSON.parse(response.text);
  const byKey: Record<string, any> = Object.fromEntries((body.loops as any[]).map((loop) => [loop.key, loop]));

  for (const key of ["quality_watch", "test_coverage_guardian"]) {
    const loop = byKey[key];
    assert.ok(loop, `${key} must be present in loop status`);
    assert.ok(typeof loop.status === "string" && loop.status.length > 0);
    if (loop.enabled && loop.details.lockPid === null) {
      assert.equal(loop.status, "not-running", `${key} must not infer a live process from configuration alone`);
    }
    if (loop.status === "active") {
      assert.ok(loop.details.lockPid, `${key} must have runner-lock evidence`);
      assert.ok(loop.lastActivityAt, `${key} must have a heartbeat timestamp`);
    }
  }
});

test("APPASSIST12 latest gate and security evidence is read-only and sanitized", async () => {
  // Requirement: IMP-ASSIST009 Acceptance Criteria for a registered, sanitized evidence endpoint.
  // Preconditions: the local App Assist stack is deployed with read-only evidence mounts.
  // This case reads persisted summaries only; it creates no data and triggers no gate or scan.
  const response = await fetch(`${ENV.appAssistBase}/appassist/quality-evidence`, {
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") || "", /no-store/i);
  const body = await response.json();
  assert.ok(Number.isFinite(Date.parse(body.generatedAt)));

  for (const key of ["commitGate", "releaseGate", "securityScan"]) {
    const record = body[key];
    assert.ok(record && typeof record === "object", `${key} must have an explicit record`);
    assert.ok(
      ["available", "missing", "invalid", "unavailable"].includes(record.state),
      `${key} must use a documented evidence state`
    );
    if (record.state === "available") {
      assert.ok(["passed", "failed"].includes(record.result), `${key} must report its persisted outcome`);
      assert.ok(Number.isFinite(Date.parse(record.finishedAt)), `${key} must include its recorded timestamp`);
      if (record.sourceCommit) assert.match(record.sourceCommit, /^[a-f0-9]{7,40}$/i);
    } else {
      assert.ok(typeof record.reason === "string" && record.reason.length > 0, `${key} must explain unavailable evidence`);
    }
  }

  assert.doesNotMatch(JSON.stringify(body), /"log"|"report"|"findings"|"credentials"/i);
});

test("APPASSIST13 autonomy policy is visibility-only and preserves operator boundaries", async () => {
  // Requirement: IMP-ASSIST010; this read-only case invokes no action and changes no state.
  const response = await fetch(`${ENV.appAssistBase}/appassist/action-policy`, {
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") || "", /no-store/i);
  const body = await response.json();
  assert.equal(body.enforcement, "visibility-only");
  assert.equal(body.hostRunnerConfigured, false);

  const actions = body.actions as Array<Record<string, any>>;
  const byId = Object.fromEntries(actions.map((action) => [action.id, action]));
  assert.equal(new Set(actions.map((action) => action.id)).size, actions.length);
  assert.equal(byId["read-agent-registry"].capability, "available");
  assert.equal(byId["run-release-gate"].capability, "not-implemented");
  assert.equal(byId["run-release-gate"].approval, "operator-only");
  assert.equal(byId["merge-to-main"].capability, "delegated");
  assert.equal(byId["merge-to-main"].approval, "independent-pr-merger-only");
  assert.ok(actions.every((action) => action.reason && action.source));
  assert.ok(actions.every((action) =>
    action.risk &&
    action.risk.reversibility &&
    action.risk.blastRadius &&
    action.risk.privilege &&
    action.risk.ambiguity
  ));
  assert.ok(actions
    .filter((action) => ["explicit-operator-request", "operator-only", "independent-pr-merger-only"].includes(action.approval))
    .every((action) => action.capability !== "available"));
  assert.doesNotMatch(JSON.stringify(body), /password|token/i);
});

// KAN-2319: the Improvements Log used to refuse to call the API without a browser token, which
// cannot exist on this login-free origin, so the screen rendered (HTTP 200, as APPASSIST3 checks)
// but never loaded any data. These two cases prove the data path, not just the page.
test("APPASSIST5 the Improvements Log data is reachable through the proxy with no caller credential", async () => {
  const queue = await fetch(`${ENV.appAssistBase}/api/v1/improvements`, { signal: AbortSignal.timeout(30000) });
  // 200 with the queue, or 503 with the API's own message when the GitHub store is not configured.
  // Never 401/403 (service login broken) or 502 (proxy cannot reach the API).
  assert.ok([200, 503].includes(queue.status), `queue answered ${queue.status}`);
  const body = (await queue.json()) as { data?: unknown; error?: { message?: string } };
  if (queue.status === 200) assert.ok(Array.isArray(body.data), "the queue is a list");
  else assert.ok(body.error?.message, "an unconfigured store explains itself");
  const library = await fetch(`${ENV.appAssistBase}/api/v1/improvement-library`, { signal: AbortSignal.timeout(30000) });
  assert.equal(library.status, 200);
  assert.ok(Array.isArray(((await library.json()) as { items?: unknown }).items), "the library lists specifications");
});

test("APPASSIST6 the served Improvements Log script does not wait for a browser token", async () => {
  const js = await get(`${ENV.appAssistBase}/js/improvements.js`);
  assert.equal(js.status, 200);
  assert.doesNotMatch(js.text, /Sign in on the console/, "App Assist has no sign-in; the proxy supplies the credential");
});

// KAN-2320: App Assist pages send no credential of their own (the proxy supplies it), so none of
// the artifacts the deployed portal serves may read a console token or build an Authorization header.
test("APPASSIST7 no served App Assist page or script reads a browser token or builds a bearer header", async () => {
  const assets = [
    "/ai-authoring-drafts.html", "/ai-authoring-from-use-case.html", "/ai-authoring-generate.html", "/ai-authoring-review.html",
    "/attacks.html", "/use-case-review.html",
    "/js/agent-control-desk.js", "/js/improvements.js", "/js/use-case-diagram.js", "/js/use-case-history.js",
    "/js/use-case-issues.js", "/js/use-case-markdown.js", "/js/use-case-section.js", "/js/use-case-tables.js",
  ];
  for (const asset of assets) {
    const res = await get(`${ENV.appAssistBase}${asset}`);
    assert.equal(res.status, 200, `${asset} is served`);
    const code = res.text.replace(/<!--[\s\S]*?-->/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/[^\n]*/g, "$1");
    assert.doesNotMatch(code, /sbe_token|sbe\.token|sbe_admin_token/, `${asset} must not read a console token`);
    assert.doesNotMatch(code, /Bearer|['"`]?authorization['"`]?\s*[:=]/i, `${asset} must not build an Authorization header`);
  }
});
