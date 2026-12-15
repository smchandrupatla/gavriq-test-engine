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

/** How a portal signs a browser in, and how to tell that its session has since been ended. */
type Session = { signIn: (context: BrowserContext) => Promise<void>; ended: (context: BrowserContext) => Promise<boolean> };

/** What a screen reports when the session it was opened with is gone. */
const saysSignedOut = (problem: string) => problem === "sent back to sign-in although signed in" || problem.startsWith("request failed: 401 ");

/** Opens one screen and says what is wrong with it and which addresses it links to. */
async function openScreen(context: BrowserContext, url: string, origin: string) {
  const page = await context.newPage();
  const problems: string[] = [];
  let links: string[] = [];
  let loaded = false;
  page.on("pageerror", (error) => problems.push(`script error: ${error.message.split("\n")[0]!.slice(0, 160)}`));
  page.on("response", (res) => {
    const status = res.status();
    // 429 and 503 say the stack is busy, not that the screen is wrong.
    if (status >= 400 && status !== 429 && status !== 503 && res.url().startsWith(origin)) problems.push(`request failed: ${status} ${new URL(res.url()).pathname}`);
  });
  try {
    const response = await page.goto(url, { waitUntil: "load", timeout: 60_000 });
    loaded = Boolean(response && response.status() < 400);
    await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
    if (new URL(page.url()).searchParams.has("next") || new URL(page.url()).pathname === "/login") problems.push("sent back to sign-in although signed in");
    const found = await page.evaluate(readScreen);
    for (const control of found.unnamed) problems.push(`no name: ${control}`);
    links = found.links;
  } catch (error) {
    problems.push(`did not open: ${(error as Error).message.split("\n")[0]!.slice(0, 160)}`);
  } finally {
    await page.close();
  }
  return { problems, links, loaded };
}

async function crawl(browser: Browser, base: string, start: string[], session: Session) {
  const origin = new URL(base).origin;
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  // The TypeScript loader wraps functions in a `__name` helper; the page has to have one for readScreen to run there.
  await context.addInitScript("globalThis.__name = (fn) => fn;");
  await session.signIn(context);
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
    let visit = await openScreen(context, url, origin);
    // A tab can die on a loaded machine; a screen that really crashes the browser does it again and is reported.
    if (visit.problems.some((problem) => problem.includes("Target crashed"))) visit = await openScreen(context, url, origin);
    // Other cases sign in as the same operator, and the application then ends the oldest session (five per user). A screen
    // opened on an ended session says nothing about the screen, so sign in again and reopen it.
    for (let again = 0; again < 3 && visit.problems.some(saysSignedOut) && (await session.ended(context)); again++) {
      if (process.env.SIT_SWEEP_PROGRESS) console.log("  another sign-in ended this session; signing in again");
      await session.signIn(context);
      visit = await openScreen(context, url, origin);
    }
    if (visit.loaded) loaded.add(url);
    for (const problem of visit.problems) findings.push({ screen, problem });
    if (process.env.SIT_SWEEP_PROGRESS) for (const problem of visit.problems) console.log(`  ${problem}`);
    for (const href of visit.links) {
      if (!linked.has(href)) linked.set(href, screen);
      if (isScreen(new URL(href)) && !seen.has(href)) {
        seen.add(href);
        queue.push(href);
      }
    }
  }
  // A signed-out visitor is asked to sign in before being told a page is missing, so check links on a live session.
  if (await session.ended(context)) await session.signIn(context);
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

async function run(portal: "web" | "app-assist", base: string, session: Session) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.SIT_CHROMIUM_PATH || undefined, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const start = allScreens().filter((s) => s.portal === portal).map((s) => s.shieldPath ?? s.path);
    const { opened, findings } = await crawl(browser, base, start, session);
    assert.ok(opened > 0, "no screen was opened");
    const lines = summarise(findings);
    assert.deepEqual(lines, [], `${lines.length} problem(s) on ${opened} ${portal} screen(s):\n${lines.join("\n")}`);
  } finally {
    await browser.close();
  }
}

/** The web console session, as the sign-in screen opens it. */
const webSession: Session = {
  async signIn(context) {
    for (let attempt = 0; ; attempt++) {
      const res = await context.request.post(`${ENV.webBase}/api/v1/session/login`, {
        headers: { "x-sbe-client": "browser", origin: new URL(ENV.webBase).origin },
        data: { username: ENV.username, password: ENV.password },
        timeout: 90_000,
      });
      // The application throttles an address that other cases are flooding with wrong passwords: wait as it asks.
      if (res.status() === 429 && attempt < 3) {
        await new Promise((r) => setTimeout(r, Math.min(Number(res.headers()["retry-after"]) || 30, 60) * 1000));
        continue;
      }
      assert.equal(res.status(), 200, "sign-in to the web console");
      return;
    }
  },
  async ended(context) {
    const res = await context.request.get(`${ENV.webBase}/api/v1/session/page`, { failOnStatusCode: false, timeout: 60_000 });
    return res.status() === 401;
  },
};

test("CTL-01 every control and link on every web console screen is named and leads somewhere", { timeout: 3_600_000 }, async () => {
  await run("web", ENV.webBase, webSession);
});

test("CTL-02 every control and link on every App Assist screen is named and leads somewhere", { timeout: 3_600_000 }, async () => {
  await run("app-assist", ENV.appAssistBase, {
    async signIn(context) {
      const cookie = await appAssistCookie();
      const at = cookie.indexOf("=");
      if (at > 0) await context.addCookies([{ name: cookie.slice(0, at), value: cookie.slice(at + 1), url: ENV.appAssistBase }]);
    },
    // App Assist holds its own session for its service account, which no other case signs in as.
    ended: async () => false,
  });
});
