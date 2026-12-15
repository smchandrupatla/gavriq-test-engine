/**
 * Sand Bench — Business Use Cases: NFR/quality-capability enrichment (Test Engine)
 *
 * The screen moved from the console to App Assist (IMP-ASSIST001, 8a5ed984): App Assist is the
 * login-free dev-tooling portal, and the console no longer has a Business Use Cases menu entry
 * (sit/cases/136 APPASSIST4 holds that in place). This case follows the screen there.
 *
 * Proves two things against the deployed stack, not just the generator's own content:
 * 1. The Business Use Cases screen is reachable from App Assist's own dashboard with no sign-in,
 *    keeps the portal's left-hand nav visible, and still lists the full case dataset -- the same
 *    base contract tests/gui/business-use-cases-live.spec.ts covers for the screen as a whole.
 * 2. The 2026-11-08 content enrichment specifically: a research pass found several shipped
 *    capabilities (suite-health/flakiness analytics, Data Feeder peak/soak load rehearsal,
 *    tenant isolation, PII/PHI masking, the platform's own pentest sweep, accessibility) that
 *    existed in the product but were never told in any of the 100 business cases. 22 cases
 *    got a targeted capability row, workflow step and checklist item each. This case checks
 *    that the added content actually renders on the live screen for a representative case
 *    from each enrichment theme, so a future regeneration or markup change that silently
 *    drops it is caught here rather than discovered by a reader.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { withConsolePage } from "../lib/ui.ts";
import { ENV } from "../lib/env.ts";
import { signInToAppAssist } from "../lib/appAssist.ts";

// workflowStep is nullable: the "accessible console UI" theme genuinely has no workflow tab
// step to check (the `if (theme.workflowStep)` guard below skips it for exactly that reason).
type Theme = { case: string; search: string; capability: string; workflowStep: string | null; checklistItem: string };

// One representative case per enrichment theme (IMP: 2026-11-08 business-case NFR pass).
const THEMES: Theme[] = [
  {
    case: "002 — suite analytics / flakiness",
    search: "Card payments fraud rule engineering",
    capability: "Suite analytics",
    workflowStep: "Track suite health over time",
    checklistItem: "catch flaky fraud rules",
  },
  {
    case: "012 — Data Feeder peak-burst load rehearsal",
    search: "checkout fraud",
    capability: "Data Feeders — peak-sale burst pattern",
    workflowStep: "Rehearse peak-sale checkout volume",
    checklistItem: "flash-sale or holiday peak",
  },
  {
    case: "019 — tenant isolation + PII masking",
    search: "payroll SaaS file exchange",
    capability: "Tenant isolation (row-level security)",
    workflowStep: "Verify tenant isolation and masked payroll data",
    checklistItem: "never visible from another employer's session",
  },
  {
    case: "028 — platform pentest coverage",
    search: "open banking PSD2",
    capability: "Platform penetration-test coverage",
    workflowStep: "Attach pentest evidence to the conformance pack",
    checklistItem: "pentest sweep result into the PSD2",
  },
  {
    case: "014 — accessible console UI",
    search: "ISO 20022 sandbox",
    capability: "Accessible console UI",
    workflowStep: null,
    checklistItem: "readable without color",
  },
];

test("Business Use Cases: reachable with full left-hand nav and full dataset", { timeout: 60000 }, async () => {
  await withConsolePage(async (page) => {
    // App Assist's dashboard: one tile per screen, behind its sign-in (KAN-2771).
    await signInToAppAssist(page);
    await page.goto(`${ENV.appAssistBase}/index.html`, { waitUntil: "domcontentloaded", timeout: 30000 });
    assert.equal(await page.locator("#username, #gate").count(), 0, "a signed-in operator is not asked again");
    const tile = page.locator('a.aa-tile[href="/business-use-cases.html"]');
    await tile.waitFor({ state: "visible", timeout: 10000 });
    assert.match((await tile.textContent()) || "", /Business Use Cases/);
    await tile.click();
    await page.waitForURL(/business-use-cases\.html$/, { timeout: 15000 });

    // The portal's own left-hand nav stays on the screen and lists the screen itself.
    const sidebar = page.locator(".opsc-sidebar");
    await sidebar.waitFor({ state: "visible", timeout: 15000 });
    assert.equal(await sidebar.getByText("Business Use Cases", { exact: true }).count(), 1, "the portal's left-hand nav lists Business Use Cases");
    await page.waitForSelector("#buc-list .buc-item", { timeout: 15000 });
    const count = await page.locator("#buc-list .buc-item").count();
    assert.ok(count >= 100, `expected at least 100 use cases, found ${count}`);
  });
});

for (const theme of THEMES) {
  test(`Business Use Cases: ${theme.case} shows its enriched capability/workflow/outcomes content`, { timeout: 60000 }, async () => {
    await withConsolePage(async (page) => {
      await signInToAppAssist(page);
      await page.goto(`${ENV.appAssistBase}/business-use-cases.html`, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForSelector("#buc-list .buc-item", { timeout: 15000 });

      await page.locator("#buc-search").fill(theme.search);
      await page.waitForTimeout(300);
      const items = page.locator("#buc-list .buc-item-btn");
      assert.ok(await items.count() >= 1, `search "${theme.search}" found no case`);
      await items.first().click();

      const detail = page.locator("#buc-detail");
      await page.locator('.buc-tab[data-tab="capabilities"]').click();
      await page.waitForTimeout(200);
      const capText = await detail.innerText();
      assert.ok(capText.includes(theme.capability), `capability tab missing "${theme.capability}" for ${theme.case}`);

      if (theme.workflowStep) {
        await page.locator('.buc-tab[data-tab="workflow"]').click();
        await page.waitForTimeout(200);
        const wfText = await detail.innerText();
        assert.ok(wfText.includes(theme.workflowStep), `workflow tab missing "${theme.workflowStep}" for ${theme.case}`);
      }

      await page.locator('.buc-tab[data-tab="outcomes"]').click();
      await page.waitForTimeout(200);
      const outText = await detail.innerText();
      assert.ok(outText.includes(theme.checklistItem), `outcomes checklist missing "${theme.checklistItem}" for ${theme.case}`);
    });
  });
}
