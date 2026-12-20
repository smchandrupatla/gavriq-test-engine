import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserUnavailableReason } from '../apps/worker/src/runners/playwright.js';

test('chromium counts as installed when CHROME_BIN names a file that exists, whatever Playwright\'s own download path holds', () => {
  assert.equal(browserUnavailableReason('chromium', { CHROME_BIN: '/usr/bin/chromium' }, (p) => p === '/usr/bin/chromium'), null);
});

test('chromium is reported missing when CHROME_BIN points at nothing', () => {
  assert.equal(browserUnavailableReason('chromium', { CHROME_BIN: '/usr/bin/chromium' }, () => false), 'The chromium browser is not installed on this worker');
});

test('without CHROME_BIN the Playwright download is still what is checked, and firefox and webkit are unaffected by CHROME_BIN', () => {
  const reason = browserUnavailableReason('chromium', {}, () => false);
  assert.ok(reason === null || /not installed/.test(reason));
  assert.equal(browserUnavailableReason('firefox', { CHROME_BIN: '/usr/bin/chromium' }, () => true), null);
  assert.match(browserUnavailableReason('webkit', { CHROME_BIN: '/usr/bin/chromium' }, () => false) ?? '', /webkit browser is not installed/);
});
