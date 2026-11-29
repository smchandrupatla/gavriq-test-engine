// IMP-NAV137: the deployed standalone sidebar must expose External Systems as a top-level
// menu, with each connection family as a separate destination.
import { test } from "node:test";
import assert from "node:assert/strict";
import { withConsolePage } from "../lib/ui.ts";
import { ENV } from "../lib/env.ts";

test("IMP-NAV137: Kafka, MQ, FTP and API are reachable from the deployed External Systems menu", { timeout: 120000 }, async () => {
  await withConsolePage(async (page) => {
    await page.goto(`${ENV.webBase}/rule-canvas.html`, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.evaluate(() => {
      localStorage.setItem("sbe_session", JSON.stringify({ admin: { any: true }, roles: ["admin"] }));
    });
    await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });

    const externalSystems = page.locator(".opsc-navitem").filter({ hasText: /^External Systems$/ });
    if (await externalSystems.getAttribute("aria-expanded") !== "true") await externalSystems.click();

    for (const { label, technology } of [
      { label: "Kafka", technology: "kafka" },
      { label: "MQ", technology: "mq" },
      { label: "FTP", technology: "ftp" },
      { label: "API", technology: "api" },
    ]) {
      if (await externalSystems.getAttribute("aria-expanded") !== "true") await externalSystems.click();
      const link = page.locator(".opsc-subitem").filter({ hasText: new RegExp(`^${label}$`) });
      await link.waitFor({ state: "visible" });
      assert.equal(await link.getAttribute("href"), `/connections.html?tech=${technology}`);
      await link.click();
      await page.waitForURL((url) => url.searchParams.get("tech") === technology, {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
      assert.equal((await page.locator("#screen-title").innerText()).trim(), `Connections · ${label}`);
      assert.equal((await page.locator(".opsc-subitem.active").innerText()).trim(), label);
    }
  });
});
