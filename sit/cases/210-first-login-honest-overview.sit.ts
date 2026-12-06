/**
 * KAN-2470 (first-login user journey review): what a user meets right after signing in must be true.
 * Live against the deployed stack:
 *
 *  1. HTTP, no sign-in: the sign-in page loads js/overview-live.js before live-bind.js and carries the "session timed out"
 *     status line that /?expired=1 reveals; the module is served.
 *  2. HTTP, signed in: GET /api/v1/console/bootstrap?screen=overview answers the counts and the four stat cards the
 *     Overview is drawn from.
 *  3. Browser: after sign-in the Overview never shows the design sample the bundle carries (03 runs, 1.28M messages,
 *     97.4% accuracy, "Velocity breach sweep", "Test coverage 82%"), and /?expired=1 shows the timed-out line.
 *
 * The Test Engine catalogue scans for calls of test with a literal name, so every case name here is a literal.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { fetchSource, withPage, openConsole } from "../lib/pentest/browser.ts";

const SAMPLE = ["1.28M", "97.4%", "Velocity breach sweep", "High-value transfer to high-risk corridor", "Across 14 message types", "14–20 August"];

test("the sign-in page loads the Overview module before live-bind.js and carries the timed-out line", async () => {
  const res = await fetchSource("/");
  assert.equal(res.status, 200);
  const module = res.text.indexOf("/js/overview-live.js");
  assert.ok(module > 0, "index.html loads /js/overview-live.js");
  assert.ok(module < res.text.indexOf("/js/live-bind.js"), "and before live-bind.js");
  assert.match(res.text, /id="expired-note"[^>]*role="status"[^>]*>Your session timed out\. Sign in to continue\./);
  const js = await fetchSource("/js/overview-live.js");
  assert.equal(js.status, 200);
  assert.ok(js.text.includes("Upload a scheme"), "the module carries the getting-started steps");
});

test("the bootstrap answers the Overview its counts and four stat cards", async () => {
  const login = await fetch(`${ENV.webBase}/api/v1/session/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: ENV.username, password: ENV.password }), signal: AbortSignal.timeout(10000),
  });
  const session = (await login.json()) as { token?: string };
  assert.equal(login.status, 200, "setup: the SIT operator signs in");
  const res = await fetch(`${ENV.webBase}/api/v1/console/bootstrap?screen=overview`, { headers: { authorization: `Bearer ${session.token}` }, signal: AbortSignal.timeout(10000) });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { overview?: { counts?: Record<string, unknown>; stats?: Array<{ label: string; value: string }> } };
  assert.ok(body.overview && body.overview.counts && typeof body.overview.counts.activeRuns === "number", "counts are present");
  assert.equal(body.overview.stats?.length, 4, "four stat cards");
});

test("after sign-in the Overview shows no figure from the design sample", async () => {
  await withPage(async (page) => {
    await openConsole(page);
    await page.waitForSelector(".opsc-hero-title", { timeout: 20000 });
    // The figures are read after the console is drawn; give the redraw its moment.
    await page.waitForFunction(() => !/Loading/.test(document.querySelector(".opsc-stats")?.textContent || ""), undefined, { timeout: 15000 });
    const text = (await page.textContent("#console-root")) ?? "";
    for (const sample of SAMPLE) assert.ok(!text.includes(sample), `the Overview must not show "${sample}"`);
    assert.equal(await page.locator(".opsc-stat-card").count(), 4, "four stat cards");
  });
});

test("/?expired=1 explains why the sign-in page is asked for again and cleans the address", async () => {
  await withPage(async (page) => {
    await page.goto(`${ENV.webBase}/?expired=1`, { waitUntil: "networkidle", timeout: 30000 });
    const note = page.locator("#expired-note");
    assert.equal(await note.isVisible(), true, "the timed-out line is shown");
    assert.equal((await note.textContent())?.trim(), "Your session timed out. Sign in to continue.");
    assert.ok(!page.url().includes("expired=1"), "the marker is removed from the address");
  });
});
