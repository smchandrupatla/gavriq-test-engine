/**
 * KAN-2469 slice 2: every help and how-it-works link resolves on the deployed web tier. Live, no sign-in:
 *
 *  1. HTTP: each site-relative link on the help, about, demo, pitch, not-production and Help Center pages serves a file.
 *  2. HTTP: the help pages no longer cite files that do not exist (fixtures, the 013 migration) or developer-only
 *     troubleshooting, and name the company GAVRIQ Labs Global.
 *  3. Browser: the help drawer's "Open in Help Center" link lands on a real topic, never "Topic not found".
 *
 * The Test Engine catalogue scans for calls of test with a literal name, so every case name here is a literal.
 */
import { must } from "../lib/must.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { fetchSource, withPage } from "../lib/pentest/browser.ts";

const PAGES = ["/help.html", "/about.html", "/demo.html", "/pitch.html", "/not-production.html", "/bring-your-own-xsd.html", "/help-center.html"];

test("every site-relative link on the help pages serves a file", async () => {
  const targets = new Set<string>();
  for (const page of PAGES) {
    const res = await fetchSource(page, ENV.webBase);
    assert.equal(res.status, 200, `${page} should be served`);
    for (const m of res.text.matchAll(/(?:href|src)="(\/[^"#?]*)(?:[?#][^"]*)?"/g)) targets.add(must(m[1], "m[1]"));
  }
  assert.ok(targets.size >= 10, "the help pages link to other pages");
  for (const target of targets) {
    const res = await fetchSource(target, ENV.webBase);
    assert.equal(res.status, 200, `${target} should be served`);
  }
});

test("help pages cite no missing fixtures or developer-only troubleshooting and name GAVRIQ Labs Global", async () => {
  for (const page of ["/help.html", "/demo.html", "/bring-your-own-xsd.html"]) {
    const res = await fetchSource(page, ENV.webBase);
    for (const bad of ["tests/fixtures/sben", "013_screen_seed", "OpsConsoleCONFIG", "condition.kind", "amount_gte"]) {
      assert.ok(!res.text.includes(bad), `${page} must not mention "${bad}"`);
    }
    assert.ok(res.text.includes("GAVRIQ Labs Global"), `${page} should name GAVRIQ Labs Global`);
  }
});

test("the help drawer's Open in Help Center link lands on a real topic", async () => {
  await withPage(async (page) => {
    await page.goto(`${ENV.webBase}/help.html`, { waitUntil: "networkidle", timeout: 30000 });
    await page.click("#sbe-help-nav");
    await page.waitForSelector("#sbe-help-drawer a[href^='/help-center.html']");
    await page.click("#sbe-help-drawer a[href^='/help-center.html']");
    await page.waitForSelector("#page h1");
    const heading = ((await page.textContent("#page h1")) ?? "").trim();
    assert.notEqual(heading, "Topic not found", "the drawer must never link to a missing topic");
    assert.ok(heading.length > 0);
  });
});
