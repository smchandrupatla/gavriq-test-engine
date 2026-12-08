import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium, firefox } from "playwright";
import { browserUnavailableReason } from "../apps/worker/src/runners/playwright.ts";

// A worker that lacks a browser reports the case as skipped with a reason; it does not fail it as an application fault.

test("a browser that Playwright can find is reported as available", () => {
  const installed = existsSync(chromium.executablePath());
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
