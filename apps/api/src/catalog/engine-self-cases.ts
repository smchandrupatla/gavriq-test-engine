/**
 * Test Engine self-tests for behaviour added by this session:
 *
 *   te-unit (unit)        — the settings endpoint's new rolling-fail-cancel
 *                           keys: shape, defaults, bounds and PUT round-trip.
 *                           Each case is a focused HTTP check — a single
 *                           request plus assertions on the response — so a
 *                           failure points at one invariant, not a flow.
 *
 *   te-screen (ui)        — the Overview page's shared action header and
 *                           deploy progress bar: the tabs render, Running now
 *                           and Run by test type carry the Deploy / Schedule /
 *                           Run everything buttons the Summary tab has, and
 *                           the console's compiled client bundles the
 *                           Cancel-rules chip markup + the tile-glow keyframes
 *                           so a running case can glow.
 *
 * All cases are read-only against {{engine}} except the settings PUT round-
 * trip, which snapshots the current value before writing and restores it in
 * cleanupSteps so the engine's live policy is unchanged after a run.
 */
import type { CaseDef } from './types.js';
import { GET, PUT, PRE, suiteFactory } from './engine-case-kit.js';

const BROWSE: CaseDef['dataProfile'] = { profile: 'none (read-only)', data: 'No input data; the console is browsed as an anonymous visitor.', source: 'n/a' };

const unit = suiteFactory({ suiteKey: 'te-unit', testType: 'unit' }, 'unit');
const screen = suiteFactory({ suiteKey: 'te-screen', testType: 'ui', method: 'playwright', preconditions: PRE.browser, timeoutSeconds: 60, dataProfile: BROWSE }, 'screen');

export const ENGINE_SELF_CASES: CaseDef[] = [
  /* --------------------------------------------------------------------- */
  /* te-unit — settings endpoint and rolling-fail-cancel invariants         */
  /* --------------------------------------------------------------------- */
  unit({
    key: 'TE-UNIT-SETTINGS-ROLLING-SHAPE',
    name: 'Settings endpoint exposes the three rolling-fail-cancel keys',
    objective: 'Confirm the engine\'s settings page carries the keys the console reads for the Cancel rules chip (enabled / window / threshold %).',
    description: 'GET {{engine}}/api/v1/settings returns a payload that contains rolling_fail_cancel_enabled (boolean), rolling_fail_cancel_window (number) and rolling_fail_cancel_threshold_pct (number).',
    severity: 'high', priority: 'p1',
    steps: [
      GET('/api/v1/settings', {
        expected_status: 200,
        expect_json: [
          { path: 'data.rolling_fail_cancel_enabled', exists: true },
          { path: 'data.rolling_fail_cancel_window', exists: true },
          { path: 'data.rolling_fail_cancel_threshold_pct', exists: true },
        ],
        description: 'settings shape includes rolling-fail-cancel keys',
      }),
    ],
    expected: 'Three rolling-fail-cancel keys present in GET /settings.',
  }),
  unit({
    key: 'TE-UNIT-SETTINGS-ROLLING-DEFAULTS',
    name: 'Rolling-fail-cancel defaults match the documented policy',
    objective: 'Confirm the default policy is on, with a 20-result window and a 50% failure threshold — the numbers the Cancel rules chip advertises.',
    description: 'GET {{engine}}/api/v1/settings returns enabled true, window 20 and threshold_pct 50 unless an operator has changed them.',
    severity: 'medium', priority: 'p2',
    steps: [
      GET('/api/v1/settings', {
        expected_status: 200,
        expect_json: [
          { path: 'data.rolling_fail_cancel_enabled', equals: true },
          { path: 'data.rolling_fail_cancel_window', equals: 20 },
          { path: 'data.rolling_fail_cancel_threshold_pct', equals: 50 },
        ],
        description: 'defaults: enabled, window=20, threshold=50%',
      }),
    ],
    expected: 'enabled=true, window=20, threshold_pct=50 by default.',
  }),
  unit({
    key: 'TE-UNIT-SETTINGS-ROLLING-WINDOW-BELOW-MIN',
    name: 'Settings refuses a rolling-fail-cancel window below 5',
    objective: 'Confirm the engine rejects a window too small to be a sensible rolling window, with a clear reason.',
    description: 'PUT {{engine}}/api/v1/settings with rolling_fail_cancel_window=4 returns 400 and names the field.',
    severity: 'medium', priority: 'p2',
    steps: [
      PUT('/api/v1/settings', {
        body: { rolling_fail_cancel_window: 4 },
        expected_status: 400,
        expected_body_contains: 'rolling_fail_cancel_window',
        description: 'window=4 rejected',
      }),
    ],
    expected: '400 with a problem message naming rolling_fail_cancel_window.',
  }),
  unit({
    key: 'TE-UNIT-SETTINGS-ROLLING-WINDOW-ABOVE-MAX',
    name: 'Settings refuses a rolling-fail-cancel window above 500',
    objective: 'Confirm an absurdly large window is rejected so no one can accidentally disable the guard by making it never fire.',
    description: 'PUT {{engine}}/api/v1/settings with rolling_fail_cancel_window=501 returns 400.',
    severity: 'low', priority: 'p3',
    steps: [
      PUT('/api/v1/settings', {
        body: { rolling_fail_cancel_window: 501 },
        expected_status: 400,
        expected_body_contains: 'rolling_fail_cancel_window',
        description: 'window=501 rejected',
      }),
    ],
    expected: '400 with a problem message.',
  }),
  unit({
    key: 'TE-UNIT-SETTINGS-ROLLING-THRESHOLD-BELOW-MIN',
    name: 'Settings refuses a threshold percentage below 10',
    objective: 'Confirm the engine rejects a threshold so low that a single failure trips it.',
    description: 'PUT {{engine}}/api/v1/settings with rolling_fail_cancel_threshold_pct=9 returns 400.',
    severity: 'medium', priority: 'p2',
    steps: [
      PUT('/api/v1/settings', {
        body: { rolling_fail_cancel_threshold_pct: 9 },
        expected_status: 400,
        expected_body_contains: 'rolling_fail_cancel_threshold_pct',
        description: 'threshold=9 rejected',
      }),
    ],
    expected: '400 with a problem message naming rolling_fail_cancel_threshold_pct.',
  }),
  unit({
    key: 'TE-UNIT-SETTINGS-ROLLING-THRESHOLD-ABOVE-MAX',
    name: 'Settings refuses a threshold percentage above 100',
    objective: 'Confirm the engine rejects a threshold that cannot be reached, which would silently disable the guard.',
    description: 'PUT {{engine}}/api/v1/settings with rolling_fail_cancel_threshold_pct=101 returns 400.',
    severity: 'low', priority: 'p3',
    steps: [
      PUT('/api/v1/settings', {
        body: { rolling_fail_cancel_threshold_pct: 101 },
        expected_status: 400,
        expected_body_contains: 'rolling_fail_cancel_threshold_pct',
        description: 'threshold=101 rejected',
      }),
    ],
    expected: '400 with a problem message.',
  }),
  unit({
    key: 'TE-UNIT-SETTINGS-ROLLING-ROUNDTRIP',
    name: 'A valid rolling-fail-cancel PUT round-trips through GET',
    objective: 'Confirm the engine persists a valid threshold change and the next GET reads it back — then restore the original policy.',
    description: 'Snapshot the live value, PUT a legal threshold (37), re-GET to confirm, then restore the saved value in cleanup so the live engine is unchanged.',
    severity: 'high', priority: 'p1',
    preconditions: 'Writable settings endpoint; nobody else must change settings during this case.',
    steps: [
      GET('/api/v1/settings', {
        expected_status: 200,
        save: {
          saved_threshold: 'data.rolling_fail_cancel_threshold_pct',
          saved_window: 'data.rolling_fail_cancel_window',
          saved_enabled: 'data.rolling_fail_cancel_enabled',
        },
        description: 'snapshot the current rolling-fail-cancel policy',
      }),
      PUT('/api/v1/settings', {
        body: { rolling_fail_cancel_threshold_pct: 37 },
        expected_status: 200,
        expect_json: [{ path: 'data.rolling_fail_cancel_threshold_pct', equals: 37 }],
        description: 'write a valid threshold',
      }),
      GET('/api/v1/settings', {
        expected_status: 200,
        expect_json: [{ path: 'data.rolling_fail_cancel_threshold_pct', equals: 37 }],
        description: 'read it back',
      }),
    ],
    cleanupSteps: [
      PUT('/api/v1/settings', {
        body: {
          rolling_fail_cancel_threshold_pct: '{{saved_threshold}}',
          rolling_fail_cancel_window: '{{saved_window}}',
          rolling_fail_cancel_enabled: '{{saved_enabled}}',
        },
        expected_status: 200,
        description: 'restore the pre-case rolling-fail-cancel policy',
      }),
    ],
    cleanupTimeoutSeconds: 10,
    expected: 'The PUT value is persisted and visible on the next GET; the cleanup restores the original.',
  }),
  unit({
    key: 'TE-UNIT-SETTINGS-ROLLING-TOGGLE',
    name: 'Rolling-fail-cancel can be turned off and back on',
    objective: 'Confirm the enabled flag flips with a boolean and the engine answers with the new value — important because the console shows "disabled" when it is off.',
    description: 'Snapshot, PUT enabled=false, re-GET to confirm, then PUT it back to the saved value in cleanup.',
    severity: 'medium', priority: 'p2',
    steps: [
      GET('/api/v1/settings', {
        expected_status: 200,
        save: { saved_enabled: 'data.rolling_fail_cancel_enabled' },
        description: 'snapshot current enabled flag',
      }),
      PUT('/api/v1/settings', {
        body: { rolling_fail_cancel_enabled: false },
        expected_status: 200,
        expect_json: [{ path: 'data.rolling_fail_cancel_enabled', equals: false }],
        description: 'disable the guard',
      }),
      GET('/api/v1/settings', {
        expected_status: 200,
        expect_json: [{ path: 'data.rolling_fail_cancel_enabled', equals: false }],
        description: 'confirm it reads back disabled',
      }),
    ],
    cleanupSteps: [
      PUT('/api/v1/settings', {
        body: { rolling_fail_cancel_enabled: '{{saved_enabled}}' },
        expected_status: 200,
        description: 'restore the pre-case enabled flag',
      }),
    ],
    cleanupTimeoutSeconds: 10,
    expected: 'enabled toggles cleanly; cleanup restores it.',
  }),
  unit({
    key: 'TE-UNIT-CATALOG-APP-JS-CARRIES-RULE-CHIP',
    name: 'Console bundle carries the Cancel-rules chip markup',
    objective: 'Confirm the compiled client script the console serves still contains the rolling-fail chip template — so clicking the Run stage shows the live rule status, not an empty panel.',
    description: 'GET {{engine}}/catalog/app.js and confirm the response body contains "rollingFailRuleHtml" and "rule-chip" — the function and class name the console uses.',
    severity: 'medium', priority: 'p2',
    steps: [
      GET('/catalog/app.js', {
        expected_status: 200,
        expected_body_contains: 'rollingFailRuleHtml',
        description: 'bundle has the rule renderer',
      }),
      GET('/catalog/app.js', {
        expected_status: 200,
        expected_body_contains: 'rule-chip',
        description: 'bundle has the chip markup',
      }),
    ],
    expected: 'Both strings present in /catalog/app.js.',
  }),
  unit({
    key: 'TE-UNIT-CATALOG-CSS-CARRIES-TILE-GLOW',
    name: 'Console stylesheet carries the tile-glow keyframes',
    objective: 'Confirm the stylesheet still defines the pulsing cyan halo on a tile the user is watching run — so the "currently running" tile is easy to spot.',
    description: 'GET {{engine}}/catalog/index.html (the console shell) and confirm it contains "tile-glow" and ".stile.is-running" — the keyframe name and the selector the glow attaches to.',
    severity: 'medium', priority: 'p2',
    steps: [
      GET('/catalog/index.html', {
        expected_status: 200,
        expected_body_contains: 'tile-glow',
        description: 'stylesheet declares the keyframes',
      }),
      GET('/catalog/index.html', {
        expected_status: 200,
        expected_body_contains: 'is-running',
        description: 'stylesheet targets a running tile',
      }),
    ],
    expected: 'Both tokens present in /catalog/index.html.',
  }),

  /* --------------------------------------------------------------------- */
  /* te-screen — Playwright GUI tests for the new Overview behaviour        */
  /* --------------------------------------------------------------------- */
  // The Overview tabs (Summary / Running now / Run by test type) and the deploy
  // bar's mode selector were removed in October 2026 (commit e99dd76): Running
  // now is its own page, starting a run moved to "+ Create run" and the deploy
  // modes became that form's Run type. The three tab cases were retired with
  // them (TE-SCR-OVERVIEW-NO-TABS, TE-SCR-NAV-CREATE-RUN and
  // TE-CG-CREATE-RUN-TYPES-SCOPE cover what replaced them); the deploy-mode case
  // now reads the Run type list.
  screen({
    key: 'TE-SCR-DEPLOY-MODE-SELECTOR-OPTIONS',
    name: 'Create run offers every run type, the five deploy modes included',
    objective: 'Confirm the Run type list on the Create run page offers "Just run" and every deploy mode the engine supports: deploy, run and tear down; the loop; the clean cycle; deploy and run; deploy only.',
    description: 'Open {{engine}}/#/create-run and confirm the Run type list (#schedRunType) has six options with the documented values: run_only plus the five deploy modes deploy_run_teardown, deploy_run_teardown_loop, clean_cycle, deploy_and_run and deploy_only. The list used to sit on the Overview as the deploy mode selector.',
    severity: 'medium', priority: 'p2',
    steps: [
      { action: 'navigate', value: '{{engine}}/#/create-run', description: 'open Create run' },
      { action: 'wait_for', selector: '#schedRunType', timeout_ms: 20000, description: 'run type list shown' },
      { action: 'assert_selector_count_min', selector: '#schedRunType option', value: '6', description: 'at least six options' },
      { action: 'assert_selector_count_min', selector: '#schedRunType option[value="run_only"]', value: '1', description: 'just run' },
      { action: 'assert_selector_count_min', selector: '#schedRunType option[value="deploy_run_teardown"]', value: '1', description: 'deploy, run, tear down' },
      { action: 'assert_selector_count_min', selector: '#schedRunType option[value="deploy_run_teardown_loop"]', value: '1', description: 'loop' },
      { action: 'assert_selector_count_min', selector: '#schedRunType option[value="clean_cycle"]', value: '1', description: 'clean cycle' },
      { action: 'assert_selector_count_min', selector: '#schedRunType option[value="deploy_and_run"]', value: '1', description: 'deploy and run' },
      { action: 'assert_selector_count_min', selector: '#schedRunType option[value="deploy_only"]', value: '1', description: 'deploy only' },
    ],
    tags: ['playwright', 'console', 'deploy-modes', 'create-run'],
    expected: 'All six run type values present as options.',
  }),
];
