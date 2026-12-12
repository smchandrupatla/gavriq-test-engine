// @ts-nocheck — checks of the browser console sources, like console-running-now-scope.test.ts.
/**
 * Create a run must only offer the run types the chosen environment can carry out. An "always on" environment
 * (a development stack, a remote site) is never deployed or torn down by the engine, so offering "Clean cycle"
 * there only produced an error after the button was pressed.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(path.join(here, '..', ...p), 'utf8');
const APP_JS = read('apps', 'api', 'public', 'catalog', 'app.js').replace(/\r\n/g, '\n');
const UI_TS = read('apps', 'api', 'src', 'routes', 'ui.ts');

const start = APP_JS.indexOf('function runTypeAllowed');
const runTypeAllowed = start < 0 ? null : new Function(`${APP_JS.slice(start, APP_JS.indexOf('\n}\n', start) + 2)};return runTypeAllowed;`)();

const ALL = ['run_only', 'deploy_run_teardown', 'deploy_run_teardown_loop', 'clean_cycle', 'deploy_and_run', 'deploy_only'];
const allowed = (env) => ALL.filter((t) => runTypeAllowed(env, t));

describe('Create a run offers only the run types the environment supports', () => {
  it('an always-on environment offers Just run only', () => {
    assert.ok(runTypeAllowed, 'runTypeAllowed exists');
    assert.deepEqual(allowed({ infra: null, has_deploy_api: false }), ['run_only']);
    assert.deepEqual(allowed(undefined), ['run_only']);
  });
  it('a managed Docker stack offers every run type', () => {
    assert.deepEqual(allowed({ infra: { driver: 'compose' } }), ALL);
  });
  it('a remote deploy API can deploy but not tear down, so no teardown, loop or clean cycle', () => {
    assert.deepEqual(allowed({ infra: null, has_deploy_api: true }), ['run_only', 'deploy_and_run', 'deploy_only']);
  });
  it('the console is told whether an environment has a remote deploy API', () => {
    assert.match(UI_TS, /has_deploy_api/);
  });
  it('the form disables what is not available and explains why', () => {
    const form = APP_JS.slice(APP_JS.indexOf('function scheduleFormHtml'), APP_JS.indexOf('function createRunResultHtml'));
    assert.match(form, /runTypeAllowed\(env,v\)\?'':' disabled'/);
    assert.match(form, /never deploys or tears it down/);
  });
});
