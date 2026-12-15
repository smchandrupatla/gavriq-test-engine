// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// UC-ruleCanvas walked through the screen itself: an analyst drags a field and a condition onto the canvas, compiles,
// simulates and saves, and the screen stays usable on a phone. Compiling must never save a rule by itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { ENV } from "../lib/env.ts";
import { apiFetch } from "../lib/client.ts";
import { withConsolePage } from "../lib/ui.ts";

const unique = () => `SIT canvas ${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 6)}`;

/** Signs the browser in through the API (the cookie is what the screen uses) and opens the canvas. */
async function openCanvas(page: Page) {
  const res = await page.context().request.post(`${ENV.webBase}/api/v1/session/login`, {
    headers: { "x-sbe-client": "browser", origin: new URL(ENV.webBase).origin },
    data: { username: ENV.username, password: ENV.password },
    timeout: 90_000,
  });
  assert.equal(res.status(), 200, "sign in");
  await page.goto(`${ENV.webBase}/rule-canvas/`, { waitUntil: "load", timeout: 60_000 });
  await page.locator("#palette .chip").first().waitFor({ timeout: 30_000 });
}

/** Drags the palette entry with this text onto an empty part of the canvas, as a person would. */
async function drop(page: Page, chip: string, at: { x: number; y: number }) {
  await page.locator("#palette .chip", { hasText: chip }).first().dragTo(page.locator("#board"), { targetPosition: at });
}

async function rulesNamed(name: string): Promise<Array<{ id: string; name: string }>> {
  const res = await apiFetch("/api/v1/rules");
  assert.equal(res.status, 200, "list the rules");
  const body = (await res.json()) as { data?: Array<{ id: string; name: string }> } | Array<{ id: string; name: string }>;
  const rows = Array.isArray(body) ? body : (body.data ?? []);
  return rows.filter((r) => r.name === name);
}

async function statusAfter(page: Page, button: string): Promise<string> {
  await page.locator("#status").evaluate((el) => { el.textContent = ""; });
  await page.locator(button).click();
  // A function, not a string: the page's content security policy refuses to evaluate strings.
  await page.waitForFunction(() => Boolean(document.getElementById("status")?.textContent?.trim()), undefined, { timeout: 30_000 });
  return (await page.locator("#status").innerText()).trim();
}

test("CANVAS-01 an analyst sketches a rule, compiles and simulates it, and only Save rule keeps it", { timeout: 240_000 }, async () => {
  const name = unique();
  try {
    await withConsolePage(async (page) => {
      await openCanvas(page);
      await drop(page, "Instructed amount", { x: 200, y: 250 });
      await drop(page, "amount ≥", { x: 360, y: 350 });
      assert.equal(await page.locator("#board .node").count(), 4, "Input, Outcome and the two dropped blocks");
      await page.locator("#name").fill(name);
      await page.locator("#value").fill("10000");
      await page.locator("#payload").fill('{"instdAmt":12000}');

      const compiled = await statusAfter(page, "#compile");
      assert.doesNotMatch(compiled, /failed|required|sign|unauthor/i, `Compile said: ${compiled}`);
      assert.deepEqual(await rulesNamed(name), [], "compiling is not saving");

      const simulated = await statusAfter(page, "#simulate");
      assert.match(simulated, /Fired: true/, `Simulate said: ${simulated}`);
      assert.deepEqual(await rulesNamed(name), [], "simulating is not saving");

      const saved = await statusAfter(page, "#save");
      assert.equal(saved, "Saved", `Save rule said: ${saved}`);
      assert.equal((await rulesNamed(name)).length, 1, "the saved rule is in the rule list once");
    });
  } finally {
    for (const rule of await rulesNamed(name)) await apiFetch(`/api/v1/rules/${encodeURIComponent(rule.id)}`, { method: "DELETE" });
  }
});

test("CANVAS-02 a test message that is not valid JSON is explained, not ignored", { timeout: 120_000 }, async () => {
  await withConsolePage(async (page) => {
    await openCanvas(page);
    await page.locator("#payload").fill("{not json");
    assert.match(await statusAfter(page, "#simulate"), /not valid JSON/i);
  });
});

test("CANVAS-03 on a phone the canvas page does not scroll sideways and the properties stay reachable", { timeout: 120_000 }, async () => {
  await withConsolePage(async (page) => {
    await openCanvas(page);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), true, "no sideways scroll");
    await page.locator("#compile").scrollIntoViewIfNeeded();
    const box = await page.locator("#compile").boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390, "Compile is within the screen");
  });
});
