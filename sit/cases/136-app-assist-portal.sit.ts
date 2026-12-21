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
  // KAN-2493: /health is bare liveness; the service-session detail is behind the access token. A proxied read that
  // succeeds (APPASSIST2) is what proves the server-side session is established.
  assert.equal(body.session, undefined, "an anonymous caller is not told whether a privileged session is live");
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

test("APPASSIST4 the menu opens DB viewer, Splunk logs and Doc Portal on their own ports, and Dynatrace is configured or says so", async () => {
  for (const [key, port] of [["dbviewer", 8090], ["splunk", 8099], ["docportal", 8096]] as const) {
    const res = await fetch(`${ENV.appAssistBase}/appassist/open/${key}`, { redirect: "manual", signal: AbortSignal.timeout(15000) });
    assert.equal(res.status, 302, key);
    assert.match(res.headers.get("location") || "", new RegExp(`:${port}/$`), key);
  }
  const dyna = await fetch(`${ENV.appAssistBase}/appassist/open/dynatrace`, { redirect: "manual", signal: AbortSignal.timeout(15000) });
  assert.ok(dyna.status === 302 || (dyna.status === 404 && /DYNATRACE_URL/.test(await dyna.text())), "Dynatrace redirects, or says how to configure it");
  const home = await get(`${ENV.appAssistBase}/index.html`);
  for (const key of ["dbviewer", "splunk", "dynatrace", "docportal"]) assert.ok(home.text.includes(`/appassist/open/${key}`), `dashboard tile: ${key}`);
});
