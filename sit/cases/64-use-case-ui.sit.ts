import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withConsolePage } from '../lib/ui.ts';
import { ENV } from '../lib/env.ts';
import { regressionCases, useCases } from '../lib/use-cases.mjs';

for (const uc of useCases()) {
  const entry = regressionCases().find((row: { useCaseId: string; layer: string }) => row.useCaseId === uc.id && row.layer === 'frontend');
  test(entry!.name, { timeout: 60000 }, async () => {
    await withConsolePage(async page => {
      // The console authenticates browsers with an HttpOnly session cookie (IMP-PM029), set only
      // when the login request itself carries x-sbe-client: browser. Writing a value into
      // sessionStorage (an older approach here) only ever reaches session-cookie.js's own display-
      // token bookkeeping cookie, never the real sbe_sid cookie, so every API call the page made
      // 401'd and #name was never filled. page.request shares this page's cookie jar, so logging
      // in through it before navigating leaves the browser holding the real session exactly as an
      // actual sign-in would.
      //
      // The comparison fetch below also goes through this same page.request (not the module-level
      // cached bearer token from ../lib/client.ts) for the same reason: the server caps concurrent
      // sessions per user, and this file logs in a fresh browser session per use case (164 of
      // them). A separately cached bearer token survives only the first few browser logins, then
      // gets evicted once the cap is hit -- every case after that got a silent 401 whose body still
      // parsed as JSON (no .name field), which looked like a frontend bug, not an auth collision.
      // Using the one session this test already holds for both calls removes the second session
      // entirely, so there is nothing left to evict.
      const login = await page.request.post(`${ENV.webBase}/api/v1/session/login`, {
        headers: { 'content-type': 'application/json', 'x-sbe-client': 'browser' },
        data: { tenantSlug: ENV.tenantSlug, username: ENV.username, password: ENV.password },
      });
      assert.equal(login.status(), 200, 'browser sign-in must succeed for the use-case editor to load');
      const apiRes = await page.request.get(`${ENV.webBase}/api/v1/use-cases/${encodeURIComponent(uc.page)}`, {
        headers: { 'x-sbe-client': 'browser' },
      });
      assert.equal(apiRes.status(), 200, `GET /api/v1/use-cases/${uc.page} must succeed for the comparison fetch`);
      const actual = await apiRes.json();
      for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        await page.goto(`${ENV.webBase}/use-case.html?page=${encodeURIComponent(uc.page)}`, { waitUntil: 'domcontentloaded' });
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
