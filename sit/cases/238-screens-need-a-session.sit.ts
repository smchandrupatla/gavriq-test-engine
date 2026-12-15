// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// KAN-2769 against the deployed stack: a visitor gets the sign-in and legal screens and nothing else, those screens
// work completely, and looking around as a visitor never stops anyone at that address from signing in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { ENV } from "../lib/env.ts";
import { screenFetch } from "../lib/screens.ts";
import { allScreens } from "../lib/pentest/inventory.ts";

const OPEN = ["/", "/legal.html", "/terms.html", "/privacy.html", "/cookies.html"];
// The last row is the desks the web server passes on to other services; they need a sign-in like any screen.
const CLOSED = ["/not-found.html", "/api-keys.html", "/connections.html", "/no-such-screen.html",
  "/kafka-desk/", "/mq-desk/", "/api-desk/", "/swagger/", "/rule-canvas-desk/", "/security-desk/", "/docs-desk/", "/testhub/", "/test-engine/"];
const get = (path: string, headers: Record<string, string> = {}) =>
  fetch(`${ENV.webBase}${path}`, { headers, redirect: "manual", signal: AbortSignal.timeout(ENV.requestTimeoutMs) });

// A screen name is first swapped for its shielded address; follow that hop to reach the answer the visitor gets. A
// refusal whose ?next= names a shielded address is already that answer, so only the address path counts.
const isShieldHop = (location: string) => location.startsWith("/v/");
async function asVisitor(path: string, headers: Record<string, string> = {}) {
  let res = await get(path, headers);
  const shielded = res.headers.get("location") || "";
  if (res.status === 302 && isShieldHop(shielded)) res = await get(new URL(shielded, ENV.webBase).pathname, headers);
  return res;
}

test("PG-01 a visitor who asks for any other screen is sent to sign in", async () => {
  for (const path of CLOSED) {
    const res = await asVisitor(path);
    assert.equal(res.status, 302, `${path} answered ${res.status}`);
    assert.match(res.headers.get("location") || "", /\/\?next=/, path);
  }
});

test("PG-02 the screens a visitor may open load with nothing refused", async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.SIT_CHROMIUM_PATH || undefined, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    for (const path of OPEN) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const refused: string[] = [];
      page.on("response", (r) => {
        const isDocument = r.request().resourceType() === "document";
        if (r.status() >= 400 || (!isDocument && r.status() >= 300 && r.status() < 400)) refused.push(`${r.status()} ${new URL(r.url()).pathname}`);
      });
      await page.goto(`${ENV.webBase}${path}`, { waitUntil: "load", timeout: 30000 });
      await page.waitForTimeout(1500);
      assert.deepEqual(refused, [], `${path} asked for something it may not have`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
});

test("PG-03 looking around as a visitor does not stop that address signing in", async () => {
  // An address of its own (the private proxy range is trusted to name it), so other cases are not disturbed.
  const from = { "x-forwarded-for": `203.0.113.${1 + Math.floor(Math.random() * 253)}` };
  for (let i = 0; i < 90; i++) {
    const res = await asVisitor("/connections.html", from);
    assert.equal(res.status, 302, `visit ${i + 1} answered ${res.status}`);
  }
  const res = await fetch(`${ENV.webBase}/api/v1/session/login`, {
    method: "POST",
    headers: { ...from, "content-type": "application/json", origin: ENV.webBase },
    body: JSON.stringify({ username: ENV.username, password: ENV.password }),
    signal: AbortSignal.timeout(ENV.requestTimeoutMs),
  });
  assert.equal(res.status, 200, `sign-in after browsing answered ${res.status}`);
});

test("PG-04 a signed-in browser is given the screen", async () => {
  const res = await screenFetch(`${ENV.webBase}/connections.html`, { redirect: "follow", signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
  assert.equal(res.status, 200);
  assert.ok(!res.url.includes("next="), `ended on ${res.url}`);
});

// Inventory driven, so a screen added to either portal is covered without a new case.
test("PG-05 no screen of either portal is served to a visitor", { timeout: 600_000 }, async () => {
  const served: string[] = [];
  for (const screen of allScreens()) {
    const onAppAssist = screen.portal === "app-assist";
    if (!onAppAssist && OPEN.includes(screen.path === "/index.html" ? "/" : screen.path)) continue;
    const base = onAppAssist ? ENV.appAssistBase : ENV.webBase;
    let res = await fetch(`${base}${screen.shieldPath ?? screen.path}`, { redirect: "manual", signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
    const next = res.headers.get("location") || "";
    if (isShieldHop(next)) res = await fetch(`${base}${new URL(next, base).pathname}`, { redirect: "manual", signal: AbortSignal.timeout(ENV.requestTimeoutMs) });
    const to = res.headers.get("location") || "";
    if (!(res.status === 302 && /(\/\?next=|\/login\?next=)/.test(to))) served.push(`${screen.portal}${screen.path} -> ${res.status}`);
  }
  assert.deepEqual(served, [], `${served.length} screen(s) answered a visitor`);
});
