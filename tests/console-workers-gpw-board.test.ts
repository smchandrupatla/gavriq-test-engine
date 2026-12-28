// @ts-nocheck — static source checks of the browser console, like console-ui-shape.test.ts.
/**
 * Owner decision 2026-12-24: the GPW board moves into the Workers View, as a tab of that screen, not a separate
 * page. team.html (the delivery board) and gpw.html (a run's QA briefing) now only redirect old links there.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(path.join(here, '..', 'apps', 'api', 'public', 'catalog', name), 'utf8');
const APP_JS = read('app.js');
const BOARD_JS = read('gpw-board.js');
const fn = (src, start, end) => { const a = src.indexOf(start); assert.ok(a > -1, `${start} exists`); const b = src.indexOf(end, a + start.length); return src.slice(a, b > -1 ? b : undefined); };

// Runs a redirect page's inline script against a fake location and returns where it sent the browser.
function redirect(page, url) {
  const u = new URL(url, 'http://engine.local');
  const out = { to: null, app: null };
  const script = read(page).match(/<script>([\s\S]*?)<\/script>/)[1];
  vm.runInNewContext(script, {
    URLSearchParams,
    location: { pathname: u.pathname, search: u.search, replace: (to) => { out.to = to; } },
    localStorage: { setItem: (k, v) => { if (k === 'te.app') out.app = v; } },
  });
  return out;
}

describe('GPW board inside the Workers View', () => {
  it('the Workers View has a GPW board tab, routed at #/workers/gpw', () => {
    assert.match(APP_JS, /else if\(v==='workers'\)\{state\.view=v;state\.workersTab=arg==='gpw'\?'gpw':'list';\}/);
    const tabs = fn(APP_JS, 'const workersTabs=', '\n');
    assert.match(tabs, /aria-label="Workers View sections"/);
    assert.match(tabs, /href="#\/workers">Workers<\/a>|href="#\/workers"\$\{[^}]+\}>Workers<\/a>/);
    assert.match(tabs, />GPW board<\/a>/);
    assert.match(tabs, /aria-current="page"/);
    const view = fn(APP_JS, 'function renderWorkersView(){', '\nfunction ');
    assert.match(view, /if\(state\.workersTab==='gpw'\)return renderGpwBoardTab\(\);/);
    assert.match(view, /workersTabs\('list'\)/, 'the workers list shows the tabs too');
    const tab = fn(APP_JS, 'async function renderGpwBoardTab(){', '\nfunction ');
    assert.match(tab, /loadBundle\('\/catalog\/gpw-board\.js'\)/);
    assert.match(tab, /gpwBriefing\(run\)/);
    assert.match(tab, /gpwBoardMount\(app,delivery\)/);
  });

  it('the board carries everything team.html and gpw.html showed', () => {
    for (const text of ['QA issues and recovery evidence', 'Assign work', 'Recent deliveries', 'Delivery progress', 'Team progress',
      'Application knowledge', '01   Scope', '02   Findings', '03   Follow-up', 'Print or save PDF']) {
      assert.ok(BOARD_JS.includes(text), `gpw-board.js shows "${text}"`);
    }
    for (const api of ["'missions?application='", "'portal/'", "'context/'", "'assignments'", "'issues/'", "'/api/v1/gpw/runs/'"]) {
      assert.ok(BOARD_JS.includes(api), `gpw-board.js still calls ${api}`);
    }
  });

  it('every form label points at a field the board renders, and errors are announced', () => {
    const fors = [...BOARD_JS.matchAll(/<label for="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(fors.length >= 7);
    for (const id of fors) assert.ok(BOARD_JS.includes(`id="${id}"`), `label for ${id} has its field`);
    assert.match(BOARD_JS, /id="gpw-error" class="gpw-error" role="alert"/);
  });

  it('loading the board script into the console adds only its two entry points (no clash with app.js globals)', () => {
    const ctx = {};
    vm.runInNewContext(BOARD_JS, ctx);
    assert.deepEqual(Object.keys(ctx).sort(), ['gpwBoardMount', 'gpwBriefing']);
  });

  it('the console no longer links to the old pages, and its menu does not list them', () => {
    assert.doesNotMatch(APP_JS, /gpw\.html|team\.html|href="\/team\//);
    const nav = fn(APP_JS, 'function renderSideNav(){', '\nfunction ');
    assert.doesNotMatch(nav, /gpw|team/i);
    assert.doesNotMatch(BOARD_JS, /['"]\/catalog\/gpw\.html|['"]\/team\//, 'the board links inside the console only');
  });

  it('old /team/<app>/ links open the board for that application', () => {
    assert.deepEqual(redirect('team.html', '/team/sand-bench/?delivery=m-1'), { to: '/#/workers/gpw?delivery=m-1', app: 'sand-bench' });
    assert.deepEqual(redirect('team.html', '/team/sand-bench/'), { to: '/#/workers/gpw', app: 'sand-bench' });
  });

  it('old /catalog/gpw.html?run=<id> links open that run\'s briefing in the board', () => {
    assert.deepEqual(redirect('gpw.html', '/catalog/gpw.html?run=run-a1'), { to: '/#/workers/gpw?run=run-a1', app: null });
  });
});
