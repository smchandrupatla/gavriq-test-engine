import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { apiFetch } from "../lib/client.ts";
import { screenFetch } from "../lib/screens.ts";

// Security review follow-up (KAN-2441 headers, KAN-2450 anonymous detail), checked against the deployed stack.
//   - the API and the web console send a Content-Security-Policy and, over HTTPS, Strict-Transport-Security;
//   - the endpoints a probe can reach without a session answer with what a probe needs, and the SIT operator
//     (a tenant administrator) still gets the full answer.
// Cases skip cleanly where they do not apply: HSTS over plain HTTP, and the integration routes on a stack
// whose classification closes them to anonymous callers.

const anonymous = (path: string, base = ENV.apiBase, init: RequestInit = {}) =>
  fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(ENV.requestTimeoutMs) });

const isHttps = (base: string) => base.startsWith("https://");

test("API responses carry a deny-everything CSP, no-store and the clickjacking headers", async () => {
  const res = await anonymous("/health");
  assert.equal(res.status, 200);
  const csp = res.headers.get("content-security-policy") || "";
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
});

test("the API pins HTTPS with Strict-Transport-Security when it is served over HTTPS", async (t) => {
  if (!isHttps(ENV.apiBase)) return t.skip(`${ENV.apiBase} is plain HTTP: browsers ignore HSTS there, so none is sent`);
  const res = await anonymous("/health");
  const hsts = res.headers.get("strict-transport-security") || "";
  assert.match(hsts, /^max-age=\d{7,}/, "at least a year-scale max-age");
  assert.doesNotMatch(hsts, /includeSubDomains|preload/);
});

test("the web console's documents carry the CSP, with no eval and no foreign script origin", async () => {
  const res = await anonymous("/index.html", ENV.webBase);
  assert.equal(res.status, 200);
  const csp = res.headers.get("content-security-policy") || "";
  const directive = (name: string) => (csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) || "").split(/\s+/).slice(1);
  assert.deepEqual(directive("default-src"), ["'self'"]);
  assert.deepEqual(directive("object-src"), ["'none'"]);
  assert.deepEqual(directive("base-uri"), ["'self'"]);
  assert.deepEqual(directive("frame-ancestors"), ["'self'"]);
  assert.ok(!directive("script-src").includes("'unsafe-eval'"));
  assert.deepEqual(directive("script-src").filter((s) => /^(https?:|\*)/.test(s)), []);
  // The clickjacking header the pentest cases pin stays beside it.
  assert.equal(res.headers.get("x-frame-options"), "SAMEORIGIN");
});

test("the console's own scripts and assets are still served without the CSP getting in the way", async () => {
  const js = await anonymous("/js/build-version.js", ENV.webBase);
  assert.equal(js.status, 200);
  // KAN-2769: only a signed-in browser is told a page does not exist; a visitor is sent to sign-in whatever they ask for.
  const branded404 = await screenFetch(`${ENV.webBase}/no-such-page.html`);
  const visitor = await anonymous("/no-such-page.html", ENV.webBase);
  assert.notEqual(visitor.status, 404, "a visitor cannot probe which pages exist");
  assert.equal(branded404.status, 404);
  assert.match(branded404.headers.get("content-security-policy") || "", /default-src 'self'/, "the branded 404 page is a document too");
});

test("the web console pins HTTPS with Strict-Transport-Security when it is served over HTTPS", async (t) => {
  if (!isHttps(ENV.webBase)) return t.skip(`${ENV.webBase} is plain HTTP: HSTS is only sent for HTTPS requests`);
  const res = await anonymous("/index.html", ENV.webBase);
  assert.match(res.headers.get("strict-transport-security") || "", /^max-age=\d{7,}$/);
});

test("anonymous /health keeps the probe contract and leaves out the build commit", async () => {
  const body = (await (await anonymous("/health")).json()) as Record<string, unknown>;
  assert.equal(body.status, "ok");
  assert.equal(body.role, "api");
  assert.ok("classification" in body && "version" in body);
  assert.equal("commit" in body, false);
});

test("a signed-in operator still gets the build commit from /health", async () => {
  const body = (await (await apiFetch("/health")).json()) as { commit?: unknown };
  assert.equal(typeof body.commit, "string");
});

test("anonymous /ready is the status only; the tenant administrator also gets the delivery readiness", async () => {
  const anon = (await (await anonymous("/ready")).json()) as Record<string, unknown>;
  assert.deepEqual(anon, { status: "ready" });
  const admin = (await (await apiFetch("/ready")).json()) as { status: string; delivery?: { configured?: string[] } };
  assert.equal(admin.status, "ready");
  assert.ok(Array.isArray(admin.delivery?.configured));
});

test("anonymous /api/v1/resilience names no internal service URL; the administrator still sees them", async () => {
  const anon = (await (await anonymous("/api/v1/resilience")).json()) as { posture?: string; dora?: { available?: boolean }; core: Array<Record<string, unknown>>; optional: Array<Record<string, unknown>> };
  assert.ok(anon.posture && typeof anon.dora?.available === "boolean");
  for (const probe of [...anon.core, ...anon.optional]) assert.equal("url" in probe, false, `${String(probe.id)} exposes its URL`);
  const admin = (await (await apiFetch("/api/v1/resilience")).json()) as { optional: Array<{ url?: string }> };
  assert.ok(admin.optional.some((p) => typeof p.url === "string"), "the administrator sees where each companion is probed");
});

test("anonymous /api/v1/security/health is the overall state only; a signed-in operator gets the detail", async () => {
  const anon = (await (await anonymous("/api/v1/security/health")).json()) as Record<string, unknown>;
  assert.deepEqual(Object.keys(anon), ["overall"]);
  const signedIn = (await (await apiFetch("/api/v1/security/health")).json()) as Record<string, unknown>;
  assert.equal(signedIn.overall, anon.overall);
  assert.ok("vault" in signedIn && "encryption" in signedIn);
});

test("anonymous /api/v1/integration gives the path layout but not the internal base URLs", async (t) => {
  const res = await anonymous("/api/v1/integration");
  if (res.status === 401) return t.skip("this stack closes the integration routes to anonymous callers");
  const anon = (await res.json()) as Record<string, unknown>;
  assert.equal("testhubBase" in anon, false);
  assert.equal("appBase" in anon, false);
  assert.equal(typeof anon.inboundPath, "string");
  const admin = (await (await apiFetch("/api/v1/integration")).json()) as Record<string, unknown>;
  assert.equal(typeof admin.testhubBase, "string");
  assert.equal(typeof admin.appBase, "string");
});

test("anonymous /api/v1/external-systems/public lists id, channel and family but not the connection names", async (t) => {
  const res = await anonymous("/api/v1/external-systems/public");
  if (res.status === 401) return t.skip("this stack closes the integration routes to anonymous callers");
  const anon = (await res.json()) as { data: Array<Record<string, unknown>> };
  assert.ok(anon.data.length >= 3, "the seeded external systems are still listed");
  for (const row of anon.data) assert.deepEqual(Object.keys(row).sort(), ["channel", "family", "id"]);
  const admin = (await (await apiFetch("/api/v1/external-systems/public")).json()) as { data: Array<{ name?: string }> };
  assert.ok(admin.data.every((row) => typeof row.name === "string" && row.name.length > 0));
});
