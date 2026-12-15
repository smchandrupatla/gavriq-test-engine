// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// Every screen of both portals, opened by a signed-in operator in a real browser: each button, field, image and link
// has a name, each link leads to a page that exists, and opening the screen raises no script error or failed request.
// Inventory driven, and it follows the menu links it finds, so a new screen is covered without a new case.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser, type BrowserContext } from "playwright";
import { ENV } from "../lib/env.ts";
import { allScreens } from "../lib/pentest/inventory.ts";
import { appAssistCookie } from "../lib/appAssist.ts";

/** Most screens one portal is crawled to; a runaway link pattern stops here instead of looping. */
const MOST_SCREENS = 320;
const ONLY = process.env.SIT_SCREEN_FILTER ? new RegExp(process.env.SIT_SCREEN_FILTER) : null;

type Finding = { screen: string; problem: string };

/** Runs in the page: the visible controls with no accessible name, and the addresses the screen links to. */
function readScreen() {
  const visible = (el: Element) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  };
  const text = (el: Element | null) => (el?.textContent || "").replace(/\s+/g, " ").trim();
  const named = (el: Element): boolean => {
    const attr = (name: string) => (el.getAttribute(name) || "").trim();
    if (attr("aria-label") || attr("title")) return true;
    if (attr("aria-labelledby").split(/\s+/).some((id) => id && text(document.getElementById(id)))) return true;
    if (el instanceof HTMLImageElement) return el.hasAttribute("alt");
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
      if (el instanceof HTMLInputElement && ["button", "submit", "reset"].includes(el.type)) return Boolean(el.value);
      return Array.from(el.labels || []).some((label) => text(label)) || Boolean(attr("placeholder"));
    }
    if (text(el)) return true;
    return Array.from(el.querySelectorAll("img[alt], svg title, [aria-label]")).some((child) => Boolean((child.getAttribute("alt") || child.getAttribute("aria-label") || text(child)).trim()));
  };
  const describe = (el: Element) => {
    const id = el.id ? `#${el.id}` : "";
    const cls = typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/)[0]}` : "";
    return `${el.tagName.toLowerCase()}${id}${cls}`;
  };
  const controls = Array.from(document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], img'));
  const unnamed = controls.filter((el) => visible(el) && !el.closest('[aria-hidden="true"]') && !named(el)).map(describe);
  const links = Array.from(document.querySelectorAll("a[href]"))
    .map((a) => (a as HTMLAnchorElement).href)
    .filter((href) => href.startsWith(location.origin))
    .map((href) => href.split("#")[0]!);
  return { unnamed: [...new Set(unnamed)], links: [...new Set(links)] };
}

/** True when a same-origin address is another screen worth opening, not a file, an API call or a way to sign out. */
function isScreen(url: URL): boolean {
  if (/^\/(api|v|help\/.*\.pdf|logout|login)(\/|$)/.test(url.pathname)) return false;
  return url.pathname === "/" || url.pathname.endsWith(".html");
}

async function crawl(browser: Browser, base: string, start: string[], signIn: (context: BrowserContext) => Promise<void>) {
  const origin = new URL(base).origin;
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  // The TypeScript loader wraps functions in a `__name` helper; the page has to have one for readScreen to run there.
  await context.addInitScript("globalThis.__name = (fn) => fn;");
  await signIn(context);
  const queue = [...new Set(start.map((path) => new URL(path, origin).href))];
  const seen = new Set(queue);
  const linked = new Map<string, string>();
  const findings: Finding[] = [];
  const loaded = new Set<string>();
  let opened = 0;
  while (queue.length && opened < MOST_SCREENS) {
    const url = queue.shift()!;
    const screen = url.slice(origin.length);
    if (ONLY && !ONLY.test(screen)) continue;
    opened += 1;
    // A whole portal takes a long time; SIT_SWEEP_PROGRESS=1 says where it is and what it has found.
    if (process.env.SIT_SWEEP_PROGRESS) console.log(`screen ${opened}/${opened + queue.length} ${screen} (${findings.length} finding(s) so far)`);
    const page = await context.newPage();
    const add = (problem: string) => findings.push({ screen, problem });
    page.on("pageerror", (error) => add(`script error: ${error.message.split("\n")[0]!.slice(0, 160)}`));
    page.on("response", (res) => {
      const status = res.status();
      // 429 and 503 say the stack is busy, not that the screen is wrong.
      if (status >= 400 && status !== 429 && status !== 503 && res.url().startsWith(origin)) add(`request failed: ${status} ${new URL(res.url()).pathname}`);
    });
    try {
      const response = await page.goto(url, { waitUntil: "load", timeout: 60_000 });
      if (response && response.status() < 400) loaded.add(url);
      await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
      if (new URL(page.url()).searchParams.has("next") || new URL(page.url()).pathname === "/login") add("sent back to sign-in although signed in");
      const found = await page.evaluate(readScreen);
      for (const control of found.unnamed) add(`no name: ${control}`);
      for (const href of found.links) {
        if (!linked.has(href)) linked.set(href, screen);
        const next = new URL(href);
        if (isScreen(next) && !seen.has(href)) {
          seen.add(href);
          queue.push(href);
        }
      }
    } catch (error) {
      add(`did not open: ${(error as Error).message.split("\n")[0]!.slice(0, 160)}`);
    } finally {
      if (process.env.SIT_SWEEP_PROGRESS) for (const f of findings.filter((f) => f.screen === screen)) console.log(`  ${f.problem}`);
      await page.close();
    }
  }
  // Every link a screen offers must lead to something: a missing page is a dead link wherever it is clicked.
  for (const [href, from] of linked) {
    if (loaded.has(href)) continue; // already opened as a screen above
    const path = new URL(href).pathname;
    if (/^\/(logout|login)(\/|$)/.test(path)) continue;
    const res = await context.request.get(href, { timeout: 60_000, failOnStatusCode: false }).catch(() => null);
    if (!res || res.status() !== 404) continue;
    // An App Assist tool that is optional and not configured answers 404 with a page saying how to set it up.
    if (path.startsWith("/appassist/open/") && /is not configured/.test(await res.text())) continue;
    findings.push({ screen: from, problem: `dead link: ${path}` });
  }
  await context.close();
  return { opened, findings };
}

/** One line per distinct problem with the screens it is on, so one shared header control is one line, not two hundred. */
function summarise(findings: Finding[]): string[] {
  const where = new Map<string, Set<string>>();
  for (const f of findings) (where.get(f.problem) ?? where.set(f.problem, new Set()).get(f.problem)!).add(f.screen);
  return [...where.entries()].sort((a, b) => b[1].size - a[1].size)
    .map(([problem, screens]) => `${problem} [${screens.size} screen(s), e.g. ${[...screens].slice(0, 3).join(", ")}]`);
}

async function run(portal: "web" | "app-assist", base: string, signIn: (context: BrowserContext) => Promise<void>) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.SIT_CHROMIUM_PATH || undefined, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const start = allScreens().filter((s) => s.portal === portal).map((s) => s.shieldPath ?? s.path);
    const { opened, findings } = await crawl(browser, base, start, signIn);
    assert.ok(opened > 0, "no screen was opened");
    const lines = summarise(findings);
    assert.deepEqual(lines, [], `${lines.length} problem(s) on ${opened} ${portal} screen(s):\n${lines.join("\n")}`);
  } finally {
    await browser.close();
  }
}

test("CTL-01 every control and link on every web console screen is named and leads somewhere", { timeout: 3_600_000 }, async () => {
  await run("web", ENV.webBase, async (context) => {
    const res = await context.request.post(`${ENV.webBase}/api/v1/session/login`, {
      headers: { "x-sbe-client": "browser", origin: new URL(ENV.webBase).origin },
      data: { username: ENV.username, password: ENV.password },
      timeout: 90_000,
    });
    assert.equal(res.status(), 200, "sign-in to the web console");
  });
});

test("CTL-02 every control and link on every App Assist screen is named and leads somewhere", { timeout: 3_600_000 }, async () => {
  await run("app-assist", ENV.appAssistBase, async (context) => {
    const cookie = await appAssistCookie();
    const at = cookie.indexOf("=");
    if (at > 0) await context.addCookies([{ name: cookie.slice(0, at), value: cookie.slice(at + 1), url: ENV.appAssistBase }]);
  });
});
