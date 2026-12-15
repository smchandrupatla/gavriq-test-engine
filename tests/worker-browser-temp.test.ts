// A worker leaves a browser profile folder in /tmp for every browser it launches. sweepStaleBrowserTemp removes the ones nothing uses:
// old enough, named like a browser profile, and not on the command line of a running process. Linux only (it reads /proc).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, utimesSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { sweepStaleBrowserTemp } from '../apps/worker/src/runners/playwright.js';

const linux = process.platform === 'linux';
const old = (p: string) => { const t = new Date(Date.now() - 60 * 60_000); utimesSync(p, t, t); };

test('stale browser folders are removed; recent ones, other folders and live profiles are kept', { skip: !linux && 'reads /proc' }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sweep-'));
  const mk = (n: string, aged: boolean) => { const p = path.join(dir, n); mkdirSync(p); writeFileSync(path.join(p, 'x'), 'x'); if (aged) old(p); return p; };
  const stale = mk('playwright_firefoxdev_profile-OLD', true), recent = mk('playwright_firefoxdev_profile-NEW', false);
  const other = mk('gte-evidence', true), live = mk('playwright_firefoxdev_profile-LIVE', true), chromium = mk('org.chromium.Chromium.abc', true);
  const child = spawn('sleep', ['30'], { stdio: 'ignore' });
  // A running process that names the live profile folder on its command line.
  const holder = spawn('sh', ['-c', `sleep 30 # ${live}`], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 200));
  try {
    const removed = sweepStaleBrowserTemp(10, dir);
    assert.equal(removed, 2, 'the old profile and the old Chromium scratch folder');
    assert.equal(existsSync(stale), false); assert.equal(existsSync(chromium), false);
    assert.ok(existsSync(recent), 'a recent folder stays'); assert.ok(existsSync(other), 'a folder that is not a browser profile stays');
    assert.ok(existsSync(live), 'a folder a live process names stays');
  } finally { child.kill(); holder.kill(); }
});
