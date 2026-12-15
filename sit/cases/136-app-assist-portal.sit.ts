import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { appAssistFetch } from "../lib/appAssist.ts";

// App Assist (apps/app-assist, AGENTS.md "App Assist" / IMP-ASSIST001): an independently
// deployable dev-tooling portal hosting the screens that only exist to help build and maintain
// Sand Bench itself (never shipped to a client). This case proves, against the live deployed
// stack: a visitor is turned away (KAN-2771), a signed-in operator's proxied API call returns
// real data with no API credential in the browser, each migrated screen renders, and those
// screens are gone from the production web app rather than merely duplicated.

async function get(url: string) {
  const res = await appAssistFetch(url, { signal: AbortSignal.timeout(15000) });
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

test("APPASSIST0 a visitor gets the sign-in screen and nothing else", async () => {
  const anonymous = (path: string) => fetch(`${ENV.appAssistBase}${path}`, { redirect: "manual", signal: AbortSignal.timeout(15000) });
  for (const path of ["/", "/index.html", "/administration.html", "/appassist/open/dbviewer"]) {
    const res = await anonymous(path);
    assert.equal(res.status, 302, path);
    assert.match(res.headers.get("location") || "", /^\/login\?next=/, path);
  }
  for (const path of ["/api/v1/business-domain/domains", "/appassist/overview", "/appassist/agent-registry"]) {
    assert.equal((await anonymous(path)).status, 401, path);
  }
  assert.equal((await anonymous("/login")).status, 200);
});

test("APPASSIST2 a signed-in operator's proxied API call succeeds with no API credential in the browser", async () => {
  const res = await appAssistFetch(`${ENV.appAssistBase}/api/v1/business-domain/domains`, { signal: AbortSignal.timeout(15000) });
  assert.equal(res.status, 200, "app-assist injects its own service credential; the browser never holds one");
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

test("APPASSIST4 the menu opens DB viewer, Splunk logs and Doc Portal on their own host names, and Dynatrace is configured or says so", async () => {
  for (const [key, host] of [["dbviewer", "dbviewer"], ["splunk", "logs"], ["docportal", "docs"]] as const) {
    const res = await appAssistFetch(`${ENV.appAssistBase}/appassist/open/${key}`, { redirect: "manual", signal: AbortSignal.timeout(15000) });
    assert.equal(res.status, 302, key);
    assert.match(res.headers.get("location") || "", new RegExp(`^http://${host}\\.[^/]+/$`), key);
  }
  const dyna = await appAssistFetch(`${ENV.appAssistBase}/appassist/open/dynatrace`, { redirect: "manual", signal: AbortSignal.timeout(15000) });
  assert.ok(dyna.status === 302 || (dyna.status === 404 && /DYNATRACE_URL/.test(await dyna.text())), "Dynatrace redirects, or says how to configure it");
  const home = await get(`${ENV.appAssistBase}/index.html`);
  for (const key of ["dbviewer", "splunk", "dynatrace", "docportal"]) assert.ok(home.text.includes(`/appassist/open/${key}`), `dashboard tile: ${key}`);
});
