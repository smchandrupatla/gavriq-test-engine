// Shared plumbing for the client-agent's client-acceptance (UAT) cases
// (sit/cases/98*-client-uat-*.sit.ts): a signed-in browser and API access that behave the way
// one real analyst's browser does, without burning a fresh admin session per test.
//
// Why this exists: the stack caps sessions per user (SESSION_MAX_PER_USER, default 5) and is
// shared with other agents, so a file that signs in as admin once per test evicts other people's
// sessions and gets its own evicted mid-run. Here each case file signs in through the real gate
// once (one browser context, reused for every page), keeps one API token, and signs in again only
// when the stack actually answers 401. Every request goes through ENV.webBase, the console's own
// origin and nginx /api/ proxy, which is what the browser itself calls.
import { chromium, type Browser, type BrowserContext, type Frame, type Page } from "playwright";
import { ENV } from "./env.ts";

const REQUEST_TIMEOUT_MS = 15000;
const CHROMIUM_PATH = process.env.SIT_CHROMIUM_PATH || undefined;

let apiToken: string | null = null;
let browser: Browser | null = null;
let context: BrowserContext | null = null;

async function apiLogin(): Promise<string> {
  const res = await fetch(`${ENV.webBase}/api/v1/session/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: ENV.username, password: ENV.password }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => ({}))) as { token?: string };
  if (!res.ok || !body.token) throw new Error(`client-uat setup: sign-in as ${ENV.username} failed (${res.status})`);
  return body.token;
}

/**
 * Calls the console's API as the SIT operator, re-signing in once if the session was evicted.
 * @param method HTTP method.
 * @param path Path under the console origin, e.g. `/api/v1/rules`.
 * @param body Optional JSON body.
 * @returns The status code and parsed JSON (or raw text when the body is not JSON).
 */
export async function uatApi<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const MAX_EVICTION_RETRIES = 2;
  for (let attempt = 0; ; attempt++) {
    if (!apiToken) apiToken = await apiLogin();
    const res = await fetch(`${ENV.webBase}${path}`, {
      method,
      headers: { authorization: `Bearer ${apiToken}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.status === 401 && attempt < MAX_EVICTION_RETRIES) {
      await res.text().catch(() => {});
      apiToken = null;
      continue;
    }
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = text;
    }
    return { status: res.status, json: json as T };
  }
}

/**
 * A unique, readable marker for disposable records, so repeated or parallel runs never collide.
 * @param prefix Leading text, kept short so names stay readable on screen.
 */
export function uatTag(prefix = "UAT"): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/**
 * Creates a disposable detection rule with the same body Rule Bench > Create new rule sends.
 * @param name Rule name (include a {@link uatTag} so cleanup and on-screen lookup are exact).
 * @param condition The rule's condition JSON.
 * @returns The new rule's id.
 */
export async function createUatRule(name: string, condition: Record<string, unknown>): Promise<string> {
  const res = await uatApi<{ id?: string }>("POST", "/api/v1/rules", {
    name,
    category: "sanctions",
    severity: "high",
    source: "Sanctions Core",
    description: "Disposable rule created by a client-acceptance SIT case; deleted when the case ends.",
    condition,
  });
  if (![200, 201].includes(res.status) || !res.json.id) throw new Error(`client-uat setup: rule create failed (${res.status} ${JSON.stringify(res.json).slice(0, 200)})`);
  return res.json.id;
}

/**
 * Best-effort cleanup: runs the delete and never throws, so a cleanup failure can never mask the
 * real assertion failure that ended the test.
 * @param method Usually DELETE.
 * @param path The record's path.
 */
export async function uatCleanup(method: string, path: string): Promise<void> {
  try {
    await uatApi(method, path);
  } catch {
    /* best effort */
  }
}

async function signInOn(page: Page): Promise<void> {
  if (!(await page.locator("#gate").isVisible().catch(() => false))) return;
  await page.locator("#username").fill(ENV.username);
  await page.locator("#password").fill(ENV.password);
  await page.locator("#login").click();
  await page.waitForSelector("#gate", { state: "hidden", timeout: 30000 });
}

/**
 * Opens a page in this file's shared, signed-in browser (signing in through the real gate the
 * first time, and again if the session was evicted), then loads `path` on the console origin.
 * @param path Console path such as `/` or `/rule-bench-existing.html`.
 * @returns The loaded page; the caller closes it.
 */
export async function uatPage(path = "/"): Promise<Page> {
  if (!context) {
    browser = await chromium.launch({ headless: true, executablePath: CHROMIUM_PATH, args: ["--no-sandbox"] });
    context = await browser.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true });
  }
  const page = await context.newPage();
  page.on("dialog", (dialog) => dialog.dismiss().catch(() => {}));
  await page.goto(`${ENV.webBase}${path}`, { waitUntil: "load", timeout: 45000 });
  await page.waitForTimeout(1500);
  if (await page.locator("#gate").isVisible().catch(() => false)) {
    await signInOn(page);
    if (path !== "/") await page.goto(`${ENV.webBase}${path}`, { waitUntil: "load", timeout: 45000 });
    await page.waitForTimeout(1500);
  }
  return page;
}

/**
 * Clicks a sidebar menu item and, optionally, one of its sub-items, exactly as an analyst would.
 * @param page A page from {@link uatPage}.
 * @param menu Visible menu label, e.g. `Rule Bench`.
 * @param subItem Visible sub-item label, e.g. `Validate rules`.
 */
export async function uatNavigate(page: Page, menu: string, subItem?: string): Promise<void> {
  await page.locator(".opsc-navitem", { hasText: menu }).first().click();
  if (subItem) {
    await page.waitForTimeout(400);
    await page.locator(".opsc-subitem", { hasText: subItem }).first().click();
  }
  await page.waitForLoadState("load");
  await page.waitForTimeout(2500);
}

/**
 * Waits for an embedded screen's iframe (the console hosts some screens as `?embed=1` frames).
 * @param page The console page.
 * @param urlPattern Pattern the frame URL must match.
 * @param timeoutMs How long to wait.
 */
export async function uatFrame(page: Page, urlPattern: RegExp, timeoutMs = 20000): Promise<Frame> {
  const start = Date.now();
  for (;;) {
    const frame = page.frames().find((f) => urlPattern.test(f.url()));
    if (frame) return frame;
    if (Date.now() - start > timeoutMs) throw new Error(`no frame matching ${urlPattern} after ${timeoutMs} ms`);
    await page.waitForTimeout(250);
  }
}

/** Closes this file's shared browser; register it with node:test's `after()`. */
export async function closeUatBrowser(): Promise<void> {
  await browser?.close().catch(() => {});
  browser = null;
  context = null;
}
