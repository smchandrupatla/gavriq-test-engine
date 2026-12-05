// @ts-nocheck — static source checks of the browser console, like console-ui-shape.test.ts.
/**
 * KAN-2462: "Running now" must not say nothing is in progress while runs are active in another environment.
 * KAN-2463: the Overview and Dashboard refresh regularly, on demand and once a run finishes.
 * The console runs in the browser, so these check the shipped sources.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(path.join(here, '..', ...p), 'utf8');
const APP_JS = read('apps', 'api', 'public', 'catalog', 'app.js');
const UI_TS = read('apps', 'api', 'src', 'routes', 'ui.ts');
const fn = (src, start, end) => { const a = src.indexOf(start); assert.ok(a > -1, `${start} exists`); const b = src.indexOf(end, a + start.length); return src.slice(a, b > -1 ? b : undefined); };

describe('KAN-2462 Running now across environments', () => {
  const live = fn(UI_TS, "app.get('/api/v1/ui/live'", "app.get<{ Params: { id: string } }>('/api/v1/ui/executions/:id'");
  it('/ui/live returns active_elsewhere: this application\'s active runs in the other environments', () => {
    assert.match(live, /active_elsewhere/);
    assert.match(live, /e\.environment_id IS DISTINCT FROM \$2::uuid/);
    assert.match(live, /e\.status IN \$\{ACTIVE\}/);
    assert.match(live, /environment_name/);
  });
  it('the elsewhere answer is one summary row per environment, with no case id list (the poll stays cheap and the count is exact)', () => {
    const q = fn(live, 'KAN-2462: this application', ': Promise.resolve');
    assert.match(q, /GROUP BY e\.environment_id/, 'one row per environment, so the count is exact');
    assert.doesNotMatch(q, /LIMIT/);
    assert.doesNotMatch(q, /\bcase_ids\b/, "a case id list is not selected, only the count");
  });
  it('applyLive keeps them in state.activeElsewhere', () => {
    assert.match(fn(APP_JS, 'async function applyLive', '\nasync function '), /state\.activeElsewhere\s*=\s*d\.active_elsewhere\s*\|\|\s*\[\]/);
  });
  it('Running now lists them with the environment name and a switch action, and never claims nothing is running', () => {
    const view = fn(APP_JS, "if(V==='runs-running'){", "}else if(V==='history'");
    assert.match(view, /state\.activeElsewhere/);
    assert.match(view, /other environments/i);
    assert.match(view, /data-action="switch-env"/);
  });
  it('the sidebar count includes them', () => {
    assert.match(fn(APP_JS, 'function renderSideNav', "navItem('runs-running'"), /state\.activeElsewhere/);
  });
  it('switch-env switches the console to that environment', () => {
    assert.match(fn(APP_JS, 'function handleAction', '\nfunction '), /action==='switch-env'[\s\S]{0,240}switchEnvironment\(/);
  });
});

describe('KAN-2463 the Overview and Dashboard stay current', () => {
  it('the Overview reloads its numbers every 30 seconds while visible', () => {
    assert.match(APP_JS, /OVERVIEW_REFRESH_MS\s*=\s*30000/);
    const apply = fn(APP_JS, 'async function applyLive', '\nasync function ');
    assert.match(apply, /OVERVIEW_REFRESH_MS/);
    assert.match(apply, /document\.hidden/);
  });
  it('a run that just finished reloads the Overview and the Dashboard once', () => {
    const apply = fn(APP_JS, 'async function applyLive', '\nasync function ');
    const finished = apply.slice(apply.indexOf('TERMINAL.has'), apply.indexOf('TERMINAL.has') + 500);
    assert.match(finished, /refreshSummaryViews\(/);
    const helper = fn(APP_JS, 'function refreshSummaryViews', '\nfunction ');
    assert.match(helper, /loadOverviewStats\(true\)/);
    assert.match(helper, /dbLoad\(true\)/);
  });
  it('the Overview has a Refresh button with the time of the last update', () => {
    const ov = fn(APP_JS, 'function renderOverview()', '\nfunction ');
    assert.match(ov, /data-action="overview-refresh"/);
    assert.match(ov, /_at/);
    assert.match(fn(APP_JS, 'function handleAction', '\nfunction '), /action==='overview-refresh'[\s\S]{0,160}loadOverviewStats\(true\)/);
  });
  it('a failed load keeps the last numbers and loads never overlap', () => {
    const load = fn(APP_JS, 'async function loadOverviewStats', '\nlet polling');
    assert.match(load, /_loading/);
    assert.match(load, /\.\.\.\(state\.overviewStats\|\|\{\}\)/);
  });
});
