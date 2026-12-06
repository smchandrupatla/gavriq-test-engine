/**
 * KAN-2469 slice 1: the help manuals ship no placeholder or misleading content. Live against the deployed
 * web tier, no sign-in and no case-specific data:
 *
 *  1. HTTP: /help.html describes the one-page sign-in (Authentication code, Use a backup code, Forgot password),
 *     carries no stub text or invented shortcuts, and no longer links the stub PDFs; /help/topics.js has no
 *     /help/img/ references and no drafting text; the stub PDFs are no longer served as PDFs.
 *  2. Browser: the Help Center opens the Sign in topic and shows its steps, and renders no broken image.
 *
 * The Test Engine catalogue scans for calls of test with a literal name, so every case name here is a literal.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { fetchSource, withPage } from "../lib/pentest/browser.ts";

const STUB_TEXT = ["Lead line", "Decision A", "Garviq"];

test("help.html describes the single-page sign-in and carries no stub text or invented shortcuts", async () => {
  const res = await fetchSource("/help.html", ENV.webBase);
  assert.equal(res.status, 200);
  for (const wanted of ["Authentication code", "Use a backup code", "Forgot password", "Application Configuration", "User configuration", "Test stubs"]) {
    assert.ok(res.text.includes(wanted), `help.html should mention "${wanted}"`);
  }
  for (const bad of [...STUB_TEXT, "Authenticator login is off until you tick it", "replay last run shape", "Sand-Bench-Help-Manual.pdf", "v1.2"]) {
    assert.ok(!res.text.includes(bad), `help.html must not contain "${bad}"`);
  }
});

test("help topics reference no missing screenshots and no stub PDFs, and the stub PDFs are not served", async () => {
  const topics = await fetchSource("/help/topics.js", ENV.webBase);
  assert.equal(topics.status, 200);
  assert.ok(!topics.text.includes("/help/img/"), "topics.js must not reference /help/img/");
  assert.ok(!topics.text.includes("/help/pdf/"), "topics.js must not reference /help/pdf/");
  for (const bad of STUB_TEXT) assert.ok(!topics.text.includes(bad), `topics.js must not contain "${bad}"`);
  for (const path of ["/Sand-Bench-Help-Manual.pdf", "/help/pdf/sand-bench-help-consolidated.pdf", "/help/pdf/overview.pdf"]) {
    const res = await fetchSource(path, ENV.webBase);
    assert.ok(!(res.headers.get("content-type") || "").includes("application/pdf"), `${path} must not be served as a PDF`);
  }
});

test("the Help Center opens the Sign in topic with its steps and no broken image", async () => {
  await withPage(async (page) => {
    await page.goto(`${ENV.webBase}/help-center.html#/sign-in`, { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForSelector("#page h1");
    assert.equal((await page.textContent("#page h1"))?.trim(), "Sign in");
    const body = (await page.textContent("#page")) ?? "";
    assert.ok(body.includes("Use a backup code"), "the Sign in topic explains the backup code option");
    assert.equal(await page.locator("#page img").count(), 0, "no screenshot is shown until real ones exist");
    assert.equal(await page.locator("a[href$='.pdf']").count(), 0, "no PDF link is offered");
  });
});
