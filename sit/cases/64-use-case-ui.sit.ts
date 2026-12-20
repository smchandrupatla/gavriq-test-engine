import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withConsolePage } from '../lib/ui.ts';
import { ENV } from '../lib/env.ts';
import { signInToAppAssist } from '../lib/appAssist.ts';
import { regressionCases, useCases } from '../lib/use-cases.mjs';

for (const uc of useCases()) {
  const entry = regressionCases().find((row: { useCaseId: string; layer: string }) => row.useCaseId === uc.id && row.layer === 'frontend');
  test(entry!.name, { timeout: 60000 }, async () => {
    await withConsolePage(async page => {
      // The use-case viewer and its section editors moved from the console to App Assist
      // (IMP-ASSIST001, 8a5ed984); the console answers 404 for /use-case.html now, which is what
      // sit/cases/136 APPASSIST4 holds in place. Until this case followed the screen, every one of
      // its use cases waited out a 30 s timeout on a page that was not there.
      //
      // App Assist has no sign-in. Its server holds one service session and relays it on every
      // proxied call, so this file no longer signs a browser in per use case. That also takes
      // its sign-ins (one per use case) out of the administrator's session cap, which used to end
      // other files' sessions while this one ran.
      await signInToAppAssist(page);
      const apiRes = await page.request.get(`${ENV.appAssistBase}/api/v1/use-cases/${encodeURIComponent(uc.page)}`);
      assert.equal(apiRes.status(), 200, `GET /api/v1/use-cases/${uc.page} through App Assist must succeed for the comparison fetch`);
      const actual = await apiRes.json();
      assert.equal(typeof actual.name, 'string', 'the comparison record is the use case itself, not an error body');
      for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        await page.goto(`${ENV.appAssistBase}/use-case.html?page=${encodeURIComponent(uc.page)}`, { waitUntil: 'domcontentloaded' });
        const identity = page.locator('a.card', { hasText: 'Identity' });
        assert.ok((await identity.getAttribute('href'))?.includes(`page=${encodeURIComponent(uc.page)}`));
        await identity.click();
        await page.waitForFunction(() => Boolean((document.querySelector('#name') as HTMLInputElement)?.value), null, { timeout: 15000 });
        assert.equal(await page.locator('#name').inputValue(), actual.name);
        assert.equal(await page.locator('#goal').inputValue(), actual.goal);
        assert.ok((await page.locator('[data-case-meta]').textContent())?.includes(uc.id));
        assert.equal(await page.locator('#save').count(), 1);
        assert.ok(await page.locator('#save').isVisible());
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal page overflow');
      }
    });
  });
}
