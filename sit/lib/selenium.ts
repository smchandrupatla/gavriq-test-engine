// Selenium WebDriver helpers for the SIT engine's comprehensive GUI test suite
// (sit/cases/70-ui-pages.sit.ts, 80-ui-workflows.sit.ts and onward). Added alongside —
// not instead of — the existing Playwright-driven UI phase (sit/lib/ui.ts,
// sit/cases/60-ui-eventing.sit.ts): this framework covers per-page navigation,
// multi-field workflows, and the database-integrity checks that follow them, and is
// deliberately its own thing — it does not import from or depend on sit/lib/ui.ts.
//
// Independence from the main application is architectural, not about the choice of
// browser driver: like every other SIT case, this only ever drives the deployed web
// console through the same DOM a real operator clicks (nav items, form fields, buttons
// identified by their visible label/aria-label) and confirms effects through the
// public API or the db viewer. The application has no idea Selenium is involved.
import { Builder, By, Select, until, type WebDriver, type WebElement } from "selenium-webdriver";
import chrome from "selenium-webdriver/chrome.js";
import { ENV } from "./env.ts";

// Unset in the shipped Docker image — sit/Dockerfile installs a version-matched
// chromium/chromium-driver pair from the base image's own package repository and
// points these at it. Overridable for running these cases outside that image (e.g.
// against a manually matched pair during local development).
const CHROME_BINARY = process.env.SIT_CHROME_BINARY || undefined;
const CHROMEDRIVER_PATH = process.env.SIT_CHROMEDRIVER_PATH || undefined;

function buildChromeOptions() {
  const options = new chrome.Options();
  options.addArguments(
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-gpu",
    "--window-size=1280,1000"
  );
  if (CHROME_BINARY) options.setChromeBinaryPath(CHROME_BINARY);
  if (process.env.BASELINE_CONTAINER === '1') options.addArguments('--host-resolver-rules=MAP unpkg.com ~NOTFOUND');
  return options;
}

export async function newDriver(): Promise<WebDriver> {
  let builder = new Builder().forBrowser("chrome").setChromeOptions(buildChromeOptions());
  if (CHROMEDRIVER_PATH) builder = builder.setChromeService(new chrome.ServiceBuilder(CHROMEDRIVER_PATH));
  return builder.build();
}

export async function withDriver<T>(fn: (driver: WebDriver) => Promise<T>): Promise<T> {
  const driver = await newDriver();
  try {
    return await fn(driver);
  } finally {
    await driver.quit();
  }
}

// apps/web/public/config/login.json decides whether the console auto-authenticates
// (loginScreenEnabled: false) or shows the sign-in gate and waits for a click
// (loginScreenEnabled: true — the default since 2d06753's multi-tenancy/sign-in-page
// work). Either way #gate gets the "hidden" class once a session exists (live-bind.js) —
// the same real, user-visible signal sit/lib/ui.ts waits on — so this handles both: click
// Sign in only if the gate is still showing, using the tenant/username it pre-fills itself.
export async function openConsole(driver: WebDriver): Promise<void> {
  await driver.get(`${ENV.webBase}/`);
  // Some stacks sign in on load; others show the sign-in form. Give the automatic path a moment,
  // then use the form with the SIT operator, so the case runs on either.
  await driver.sleep(2000);
  const gates = await driver.findElements(By.css("#gate:not(.hidden) #login"));
  if (gates.length) {
    for (const [id, text] of [["username", ENV.username], ["password", ENV.password]] as const) {
      const fields = await driver.findElements(By.css(`#gate:not(.hidden) #${id}`));
      if (fields.length) { await fields[0]!.clear(); await fields[0]!.sendKeys(text); }
    }
    await gates[0]!.click();
  }
  const gateShown = async (): Promise<boolean> => {
    const gates = await driver.findElements(By.id("gate"));
    if (!gates.length) return false;
    const cls = (await gates[0]!.getAttribute("class")) || "";
    return !cls.split(/\s+/).includes("hidden");
  };
  // KAN-2480: the click above starts an asynchronous sign-in. Checking the gate straight after it and clicking
  // again raced the console mount: the gate was still unhidden for a moment, the second click then landed on the
  // console already drawn over it ("element click intercepted ... opsc-stat-card"). Give the sign-in already in
  // flight time to finish; only when the gate is still showing after that is a second Sign in click needed (a
  // stack that showed the form late), and an interception then means the console mounted meanwhile, which is the goal.
  if (await gateShown()) {
    await driver.wait(async () => !(await gateShown()), 8000).catch(() => undefined);
  }
  if (await gateShown()) {
    const buttons = await driver.findElements(By.id("login"));
    if (buttons.length) {
      try {
        await buttons[0]!.click();
      } catch (error) {
        const name = (error as { name?: string }).name || "";
        if (name !== "ElementClickInterceptedError" && name !== "StaleElementReferenceError") throw error;
      }
    }
  }
  await driver.wait(async () => !(await gateShown()), 60000, "console gate never hid — sign-in/mount did not complete");
  await driver.wait(until.elementLocated(By.css('#console-root .opsc-sidebar')), 60000, 'console sidebar did not mount');
}

async function firstWithText(driver: WebDriver, css: string, text: string): Promise<WebElement> {
  const els: WebElement[] = await driver.findElements(By.css(css));
  for (const el of els) {
    const t = ((await el.getText()) || "").trim();
    if (t.includes(text)) return el;
  }
  throw new Error(`no element matching "${css}" contains text "${text}"`);
}

async function subnavElements(driver: WebDriver, text: string): Promise<WebElement[]> {
  const els: WebElement[] = await driver.findElements(By.css(".opsc-subnav div, .opsc-subnav a"));
  const matches: WebElement[] = [];
  for (const el of els) {
    if (((await el.getText()) || "").trim() === text) matches.push(el);
  }
  return matches;
}

// Navigates the mounted console the way a person would: click the sidebar's real nav
// item, and for a nested page, the real sub-item under it. The sidebar is an accordion
// that stays expanded once opened (apps/web/public/js/ops-console-preview.js's
// Sidebar component never auto-collapses a group), so this only clicks the parent when
// the child isn't already visible — clicking an already-expanded parent again would
// toggle it shut and take the child with it.
/**
 * Clicks a sidebar entry after bringing it to the middle of the view. The theme switch is pinned to the bottom of the
 * sidebar and covers whatever entry has scrolled under it, so a plain click was refused as intercepted.
 */
async function clickCentred(driver: WebDriver, el: WebElement): Promise<void> {
  await driver.executeScript("arguments[0].scrollIntoView({ block: 'center' })", el);
  await el.click();
}

export async function openNav(driver: WebDriver, topLabel: string, subLabel?: string): Promise<void> {
  if (!subLabel) {
    const item = await firstWithText(driver, ".opsc-navitem", topLabel);
    await clickCentred(driver, item);
    await driver.sleep(250);
    return;
  }
  let subEls = await subnavElements(driver, subLabel);
  if (!subEls.length) {
    const parent = await firstWithText(driver, ".opsc-navitem", topLabel);
    await clickCentred(driver, parent);
    await driver.sleep(300);
    subEls = await subnavElements(driver, subLabel);
  }
  if (!subEls.length) throw new Error(`sub-nav item "${subLabel}" under "${topLabel}" never appeared`);
  await clickCentred(driver, subEls[0]!);
  await driver.sleep(250);
}

// Every leaf page (list/form/settings templates and the two hero-style pages) renders
// its real title through one of these two classes — see PageHeader and the Overview /
// Message Designer hero markup in ops-console-preview.js.
export async function pageTitle(driver: WebDriver): Promise<string> {
  const els = await driver.findElements(By.css(".opsc-pagehead-title, .opsc-hero-title"));
  if (els.length) return ((await els[0]!.getText()) || "").trim();
  // Screens that moved to their own document (Saved datasets, Drills, ...) title themselves
  // with an <h1>. The console's own <h1> is the brand ("SAND BENCH"), which is not a page title.
  const headings: WebElement[] = await driver.findElements(By.css("h1"));
  for (const heading of headings) {
    const t = ((await heading.getText()) || "").trim();
    if (t && !/^sand bench$/i.test(t)) return t;
  }
  return "";
}

async function fieldContainer(driver: WebDriver, label: string): Promise<WebElement> {
  const fields: WebElement[] = await driver.findElements(By.css(".opsc-field"));
  for (const field of fields) {
    const labelEls = await field.findElements(By.css(".opsc-field-label"));
    if (labelEls.length && ((await labelEls[0]!.getText()) || "").trim() === label) return field;
  }
  throw new Error(`form field not found: "${label}"`);
}

// Sets a text/textarea field by its visible label (FormField in ops-console-preview.js
// renders no id/name/htmlFor to bind to — the label text is the only stable handle).
export async function setFieldText(driver: WebDriver, label: string, value: string): Promise<void> {
  const field = await fieldContainer(driver, label);
  const inputs: WebElement[] = await field.findElements(By.css("input, textarea"));
  if (!inputs.length) throw new Error(`field "${label}" is not a text input or textarea`);
  await inputs[0]!.clear();
  await inputs[0]!.sendKeys(value);
}

export async function selectFieldOption(driver: WebDriver, label: string, optionText: string): Promise<void> {
  const field = await fieldContainer(driver, label);
  const selects: WebElement[] = await field.findElements(By.css("select"));
  if (!selects.length) throw new Error(`field "${label}" is not a select`);
  await new Select(selects[0]!).selectByVisibleText(optionText);
}

// Most buttons in the console (IconButton) render icon-only with no visible text — the
// label only ever lands in aria-label/data-tooltip. Clicking by that attribute is the
// one selector that works for every button, whether or not it happens to also show a
// text span.
export async function clickButtonByLabel(driver: WebDriver, label: string): Promise<void> {
  const el = await driver.wait(
    until.elementLocated(By.css(`[role="button"][aria-label="${label}"]`)),
    8000,
    `button "${label}" never appeared`
  );
  await driver.wait(until.elementIsVisible(el), 4000);
  await el.click();
}

// Clicks the first element matching css whose text contains the given text — used for
// Create message definition's message tiles (.sbe-studio-msg) and other plain clickable
// divs (not IconButtons) identified by their visible name.
export async function clickTileByText(driver: WebDriver, css: string, text: string): Promise<void> {
  const el = await firstWithText(driver, css, text);
  await el.click();
}

// Waits for the console's success toast (rendered on every FormPageTemplate submit, and
// on the definition studio for Publish, Discard changes and dataset/profile saves) and
// returns its text so the caller can assert on it — the toast text is the UI's own claim
// of success, always checked here alongside an independent check that the write landed.
export async function waitForToast(driver: WebDriver, timeoutMs = 8000): Promise<string> {
  const el = await driver.wait(until.elementLocated(By.css(".opsc-toast")), timeoutMs, "no success toast appeared");
  return ((await el.getText()) || "").trim();
}
