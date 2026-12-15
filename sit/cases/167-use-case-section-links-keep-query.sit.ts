// KAN-2243: the use-case section pages on App Assist (use-case-steps.html and its eleven
// siblings) build their sidebar as HTML text and write the page's own query string into every
// link. The security scan had never read this file after it moved to apps/app-assist (the scan
// matched app folders by letters only), and the query string went into the href attributes
// unescaped. It is escaped now. A browser percent-encodes quotes and angle brackets in a query
// string, so this was never shown to be exploitable; what this case holds in place is that the
// escaped links still carry the query string exactly, including "&", and that no markup from the
// address ever becomes an element.
//
// Drives the deployed App Assist portal with a real browser. No sign-in: the portal has none.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { withConsolePage } from "../lib/ui.ts";
import { ENV } from "../lib/env.ts";
import { signInToAppAssist } from "../lib/appAssist.ts";

const SECTION = "/use-case-steps.html";
const SECTIONS = [
  "use-case-identity.html", "use-case-flow.html", "use-case-coverage.html", "use-case-acceptance.html",
  "use-case-notes.html", "use-case-contract.html", "use-case-tables.html", "use-case-diagram.html",
  "use-case-steps.html", "use-case-issues.html", "use-case-markdown.html", "use-case-history.html",
];

async function sidebar(page: Page, query: string) {
  await signInToAppAssist(page);
  await page.goto(`${ENV.appAssistBase}${SECTION}${query}`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector('aside.opsc-sidebar a.opsc-navitem[title="Back to the section index"]', { timeout: 20000 });
  return page.evaluate(() => ({
    search: location.search,
    back: Array.from(document.querySelectorAll('aside.opsc-sidebar a.opsc-navitem[title="Back to the section index"]')).map((a) => a.getAttribute("href")),
    sections: Array.from(document.querySelectorAll("aside.opsc-sidebar a.opsc-navitem[data-href]")).map((a) => ({ target: a.getAttribute("data-href"), href: a.getAttribute("href") })),
    anchors: document.querySelectorAll("aside.opsc-sidebar a").length,
    injected: document.querySelectorAll("[data-kan2243], aside.opsc-sidebar img, aside.opsc-sidebar script").length,
    oddAttributes: Array.from(document.querySelectorAll("aside.opsc-sidebar a.opsc-navitem"))
      .flatMap((a) => a.getAttributeNames())
      .filter((name) => !["class", "href", "title", "style", "data-href", "aria-current"].includes(name)),
  }));
}

test("KAN-2243 use-case section: every sidebar link carries the page's query string (realistic path)", { timeout: 120000 }, async () => {
  await withConsolePage(async (page) => {
    const seen = await sidebar(page, "?page=configurationUsers");
    assert.equal(seen.search, "?page=configurationUsers");
    assert.deepEqual(seen.back, ["/use-case.html?page=configurationUsers"], "one link back to the section index, for the same use case");
    assert.deepEqual(seen.sections.map((s) => s.target), SECTIONS, "the twelve section links, in order");
    for (const link of seen.sections) assert.equal(link.href, `/${link.target}?page=configurationUsers`, `${link.target} keeps the use case`);
  });
});

test("KAN-2243 use-case section: a query string with several parameters survives unchanged (edge case)", { timeout: 120000 }, async () => {
  await withConsolePage(async (page) => {
    // "&" is the character the escaping rewrites in the markup; the browser must read it back as "&".
    const seen = await sidebar(page, "?page=configurationUsers&from=a%26b&view=steps&empty=");
    assert.equal(seen.back.length, 1);
    assert.equal(seen.back[0], `/use-case.html${seen.search}`, "the link holds the query string exactly as the address has it");
    assert.match(seen.back[0]!, /\?page=configurationUsers&from=a%26b&view=steps&empty=$/);
    for (const link of seen.sections) assert.equal(link.href, `/${link.target}${seen.search}`);
    // No query string at all: the links are the bare pages.
    const bare = await sidebar(page, "");
    assert.deepEqual(bare.back, ["/use-case.html"]);
    assert.equal(bare.sections[0]!.href, "/use-case-identity.html");
  });
});

test("KAN-2243 use-case section: markup in the address never becomes an element or an attribute (adversarial case)", { timeout: 120000 }, async () => {
  await withConsolePage(async (page) => {
    const plain = await sidebar(page, "?page=configurationUsers");
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    // A double quote and a single quote to close the attribute, then an element and a handler.
    const hostile = `?page=configurationUsers&q="><img src=x data-kan2243=1 onerror=alert(1)>&r=' onmouseover='alert(2)`;
    const seen = await sidebar(page, hostile);
    assert.equal(seen.injected, 0, "nothing from the address is in the document as an element");
    assert.deepEqual(seen.oddAttributes, [], "no attribute was added to a sidebar link");
    assert.equal(seen.anchors, plain.anchors, "the sidebar has the same links as for a plain address");
    assert.deepEqual(seen.sections.map((s) => s.target), SECTIONS);
    assert.equal(seen.back[0], `/use-case.html${seen.search}`, "the hostile text stays inside the href, as the address has it");
    assert.deepEqual(dialogs, [], "no script from the address ran");
  });
});
