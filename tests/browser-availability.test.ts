import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium, firefox } from "playwright";
import { browserUnavailableReason } from "../apps/worker/src/runners/playwright.ts";

// A worker that lacks a browser reports the case as skipped with a reason; it does not fail it as an application fault.

test("a browser that Playwright can find is reported as available", () => {
  const installed = existsSync(process.env.CHROME_BIN || chromium.executablePath());
  assert.equal(browserUnavailableReason("chromium") === null, installed);
});

test("an uninstalled browser is named in plain words", () => {
  if (existsSync(firefox.executablePath())) return; // installed here, nothing to prove
  assert.match(browserUnavailableReason("firefox") ?? "", /firefox browser is not installed on this worker/);
});

test("Chrome and Edge are left to Playwright's own channel lookup", () => {
  assert.equal(browserUnavailableReason("chrome"), null);
  assert.equal(browserUnavailableReason("edge"), null);
});

// The worker image ships the distribution's Chromium (CHROME_BIN) and no Playwright download. The check and the launch
// must look at the same file: when they disagreed, every chromium case on the 20 workers was skipped, not run.
test("chromium is judged by CHROME_BIN when it is set, the same file the launch uses", () => {
  const before = process.env.CHROME_BIN;
  try {
    process.env.CHROME_BIN = process.execPath; // any file that exists stands in for the browser
    assert.equal(browserUnavailableReason("chromium"), null);
    process.env.CHROME_BIN = "/no/such/chromium";
    assert.match(browserUnavailableReason("chromium") ?? "", /chromium browser is not installed on this worker/);
  } finally {
    if (before === undefined) delete process.env.CHROME_BIN; else process.env.CHROME_BIN = before;
  }
});
