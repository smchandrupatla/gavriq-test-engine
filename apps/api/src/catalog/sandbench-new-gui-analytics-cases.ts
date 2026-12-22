/**
 * Sand Bench analytics and reports screens, checked the way a person uses them in a browser.
 *
 * What was already covered (2026-12-22): every analytics-* and reports-* page had only "the page opens and shows its
 * heading" checks (SB-E2E-GUI-PAGE-ANALYTICS-*, SB-E2E-GUI-UC-ANL-*, SB-E2E-GUI-UC-REP-*), and the reports use cases
 * were walked over the programming interface only (sandbench-usecase-flow-cases-batch1.ts). Nothing typed into a
 * form, pressed a button or read a result on these screens. The cases below do.
 *
 * Every selector, text and address is taken from the product source of the build under test:
 *   apps/web/public/analytics-dashboard.html, analytics-suite-compare.html, analytics-env-compare.html,
 *   analytics-pass-fail-heatmap.html, analytics-coverage-drift.html, reports-all.html
 *   apps/web/public/js/analytics-api.js, analytics-list-bind.js, analytics-dashboard-core.js, analytics-dashboard-extra.js,
 *   analytics-dashboard-kpis.js, analytics-rolling-pass-rate.js, analytics-entity-tiles.js, console-screen.js,
 *   field-errors.js, sbe-empty-state.js
 *   apps/api/src/modules/registerAnalytics*.ts, analyticsEntityMetrics.ts, analyticsRateLimit.ts, reportKinds.ts,
 *   liveOps.ts (reports), kernel/policy.ts and modules/accessCatalogue.ts (who is an administrator)
 *
 * Three things shape these cases:
 *
 *   1. Analytics figures are kept per organisation in the application's memory and are filled by other tests, so no
 *      case may assume the organisation's own figures. Each case that needs a known answer asks about a made-up
 *      drill set or environment name that nothing ever records runs for: the answer is then always "no runs".
 *   2. The application allows one organisation 30 analytics look-ups a minute, shared by everyone
 *      (analyticsRateLimit.ts). One opening of the dashboard uses 8 of them. So: no case reloads the dashboard more
 *      than it must, the two dashboard cases that read figures turn on the page's own Auto-refresh so a refused first
 *      attempt repairs itself a minute later, and the other dashboard cases check only what the page draws by itself
 *      or what comes from the separately counted tiles look-up.
 *   3. The browser runner cannot answer a confirmation box and has no value that is unique per run. So no case here
 *      creates, renames or deletes anything: every case is read-only and leaves nothing behind.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

export const SB_NEW_GUI_ANALYTICS_SUITE: SuiteDef = {
  key: 'sb-new-gui-analytics',
  name: 'Analytics and reports screens: filters, comparisons and empty results',
  description:
    'What a signed-in person sees when they use the analytics and reports screens in a browser: comparing drill sets and environments, narrowing the dashboard with filters, the notice shown when nothing matches, the tiles an operator and an administrator get, and the refusal to generate a report without a title.',
  typeKey: 'e2eGui',
  category: 'qa',
};

const SUITE = SB_NEW_GUI_ANALYTICS_SUITE.key;
const BROWSER = { browser: 'chromium', viewport: { width: 1440, height: 1000 } };

/** Names nothing ever records runs under, so every figure asked for them is "no runs". */
const SET_ONE = 'sb-gui-anl-made-up-set-one';
const SET_TWO = 'sb-gui-anl-made-up-set-two';
const ENV_ONE = 'made-up-env-east';
const ENV_TWO = 'made-up-env-west';

const OPERATOR_SIGN_IN = [
  {
    action: 'sign_in', value: '{{username}}', expected: '{{password}}', timeout_ms: 90000,
    description: 'sign in as the operator (uses the worker session cache when possible)',
    text: 'Sign in as the operator', expected_text: 'The sign-in is accepted.',
  },
  {
    action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: 60000,
    description: 'the console menu is shown: the application confirmed the session',
    text: 'Wait until the console menu appears', expected_text: 'The console menu is shown, so the operator is signed in.',
  },
];

const ADMIN_SIGN_IN = [
  {
    action: 'sign_in', value: '{{admin_username}}', expected: '{{admin_password}}', timeout_ms: 90000,
    description: 'sign in as the administrator (uses the worker session cache when possible)',
    text: 'Sign in as the administrator', expected_text: 'The sign-in is accepted.',
  },
  {
    action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: 60000,
    description: 'the console menu is shown: the application confirmed the session',
    text: 'Wait until the console menu appears', expected_text: 'The console menu is shown, so the administrator is signed in.',
  },
];

/** Open a screen by its address and wait for its own heading (first load can take 30 to 45 seconds). */
function openScreen(address: string, heading: string, screen: string, how = '') {
  return [
    {
      action: 'navigate', value: `{{web}}${address}`,
      description: `open the ${screen} screen${how ? ` ${how}` : ''}`,
      text: `Open the ${screen} screen${how ? ` ${how}` : ''}`, expected_text: `The ${screen} screen starts to load.`,
    },
    {
      action: 'wait_for', selector: `h1:visible:has-text(${JSON.stringify(heading)})`, timeout_ms: 60000,
      description: 'the page heading is visible',
      text: `Wait until the page heading "${heading}" is shown`, expected_text: `The heading "${heading}" is on the page.`,
    },
    {
      // Every title used here contains its heading (sandbench-page-baseline.ts and the <title> of each page).
      action: 'assert_title', expected: heading,
      description: 'the browser tab names the requested screen',
      text: 'Read the browser tab title', expected_text: `It names the ${screen} screen.`,
    },
  ];
}

const OPERATOR_DATA: CaseDef['dataProfile'] = {
  profile: 'operator-identity (read-only)',
  data: 'Sign-in as the operator the run is given. Nothing is created, changed or removed.',
  source: 'environment identity',
};

const QUOTA_FLAKINESS =
  'The application allows one organisation 30 analytics look-ups a minute, shared by every worker (apps/api/src/modules/analyticsRateLimit.ts). When many analytics cases run in the same minute the screen shows "Too many analytics queries for this tenant" instead of its figures and this case goes red without anything being broken.';
const QUOTA_WORKAROUND =
  'Run the case again a minute later, on its own or with fewer analytics cases beside it. If it keeps happening on the test stack, raise ANALYTICS_RATE_LIMIT for the application there.';

const C: CaseDef[] = [
  /* ---------------------------------------------------------------------- */
  /* Drill set comparison                                                    */
  /* ---------------------------------------------------------------------- */
  {
    key: 'SB-GUI-ANL-SUITE-COMPARE-UNKNOWN-SETS-ZERO',
    name: 'Comparing two drill sets that have no runs shows zero for both, not an error',
    objective:
      'Compare two drill sets that have never been run and confirm the screen answers calmly: one card for each set under the name that was typed, a pass rate of zero with "0 / 0 completed", and a difference of zero. A person must be able to tell "nothing has run yet" apart from "something is broken".',
    description:
      `Sign in, open {{web}}/analytics-suite-compare.html, type "${SET_ONE}" and "${SET_TWO}" into the two required boxes and press Compare. The page (inline script of analytics-suite-compare.html) calls GET /api/v1/analytics/suite-compare, which for names with no samples answers passRate 0, completed 0 and delta 0 (apps/api/src/modules/analyticsSuiteCompare.ts), and draws three .card blocks inside #compare-result: left name, right name and "Delta", each rate printed as 0.00%. One analytics look-up is used.`,
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running and the operator can sign in. No runs are recorded under the two made-up drill set names (nothing ever records any).',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...openScreen('/analytics-suite-compare.html', 'Drill set pass-rate comparison', 'Drill set comparison'),
      { action: 'type', selector: '#compare-form input[name="leftSuiteId"]', value: SET_ONE,
        description: 'name the left drill set', text: 'Type a made-up drill set name into "Left drill set"', expected_text: 'The box holds the name.', testData: SET_ONE },
      { action: 'type', selector: '#compare-form input[name="rightSuiteId"]', value: SET_TWO,
        description: 'name the right drill set', text: 'Type a second made-up drill set name into "Right drill set"', expected_text: 'The box holds the name.', testData: SET_TWO },
      { action: 'click', selector: '#compare-form button[type="submit"]',
        description: 'press Compare', text: 'Press Compare', expected_text: 'The comparison is requested.' },
      { action: 'wait_for', selector: '#compare-result .row .card:has-text("Delta")', timeout_ms: 60000,
        description: 'the result cards are drawn', text: 'Wait until the result appears', expected_text: 'Three cards are shown; the last one is headed "Delta".' },
      { action: 'assert_selector_count_min', selector: '#compare-result .row .card', value: '3',
        description: 'three cards: left, right and the difference', text: 'Count the result cards', expected_text: 'There are three: one for each drill set and one for the difference.' },
      { action: 'assert_selector_text', selector: '#compare-result .row .card:nth-child(1)', must_contain: SET_ONE,
        description: 'the left card carries the left name', text: 'Read the heading of the first card', expected_text: 'It is the first name that was typed.' },
      { action: 'assert_selector_text', selector: '#compare-result .row .card:nth-child(1) .rate', must_contain: '0.00%',
        description: 'the left pass rate is zero', text: 'Read the pass rate on the first card', expected_text: 'It reads 0.00%.' },
      { action: 'assert_selector_text', selector: '#compare-result .row .card:nth-child(1)', must_contain: '0 / 0 completed',
        description: 'the left card says nothing has completed', text: 'Read the count under the first pass rate', expected_text: 'It reads "0 / 0 completed".' },
      { action: 'assert_selector_text', selector: '#compare-result .row .card:nth-child(2)', must_contain: SET_TWO,
        description: 'the right card carries the right name', text: 'Read the heading of the second card', expected_text: 'It is the second name that was typed.' },
      { action: 'assert_selector_text', selector: '#compare-result .row .card:nth-child(2)', must_contain: '0 / 0 completed',
        description: 'the right card says nothing has completed', text: 'Read the count on the second card', expected_text: 'It reads "0 / 0 completed".' },
      { action: 'assert_selector_text', selector: '#compare-result .row .card:nth-child(3) .rate', must_contain: '0.00%',
        description: 'the difference is zero', text: 'Read the difference on the third card', expected_text: 'It reads 0.00%.' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'analytics', 'comparison', 'empty-state'],
    dataProfile: { profile: 'made-up names (read-only)', data: `Two drill set names that nothing records runs under: "${SET_ONE}" and "${SET_TWO}".`, source: 'Literals in the catalogue.' },
    expected: 'Three cards appear: each drill set under its typed name with 0.00% and "0 / 0 completed", and a difference of 0.00%. No error is shown.',
    owner: 'Sand Bench team', component: 'Analytics: drill set comparison', estimatedDuration: '1-5m',
    flakinessNotes: QUOTA_FLAKINESS, knownWorkarounds: QUOTA_WORKAROUND,
    commonFailureCauses: 'The analytics look-up allowance for the minute was used up by other cases; the comparison page lost one of its two name boxes or its Compare button; the application no longer answers zero for a drill set it has no runs for.',
  },
  {
    key: 'SB-GUI-ANL-SUITE-COMPARE-MISSING-SET-NOT-SENT',
    name: 'A drill set comparison with only one set named is not sent',
    objective:
      'Name only the left drill set, press Compare and confirm nothing is compared: the browser points at the empty "Right drill set" box, and the result area stays empty, with no figures and no error. Half a comparison must never produce a result that looks real.',
    description:
      'Sign in, open {{web}}/analytics-suite-compare.html, fill only input[name="leftSuiteId"] and press Compare. Both inputs are marked required in analytics-suite-compare.html, so the browser stops the form before the page script runs: focus moves to input[name="rightSuiteId"] (standard behaviour for a required box), that box matches :invalid, and #compare-result stays empty (the script fills it only after a look-up, with cards or with an error). No analytics look-up is used.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'low', priority: 'p3',
    preconditions: 'The web console and the application are running and the operator can sign in.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...openScreen('/analytics-suite-compare.html', 'Drill set pass-rate comparison', 'Drill set comparison'),
      { action: 'type', selector: '#compare-form input[name="leftSuiteId"]', value: SET_ONE,
        description: 'name only the left drill set', text: 'Type a drill set name into "Left drill set" and leave "Right drill set" empty', expected_text: 'Only the left box holds a name.', testData: SET_ONE },
      { action: 'click', selector: '#compare-form button[type="submit"]',
        description: 'press Compare with the right box empty', text: 'Press Compare', expected_text: 'The browser stops the comparison and points at the empty box.' },
      { action: 'wait_for', selector: '#compare-form input[name="rightSuiteId"]:focus', timeout_ms: 15000,
        description: 'the browser moved to the empty required box', text: 'Check the cursor has moved to the empty "Right drill set" box', expected_text: 'The empty box is the one now selected.' },
      { action: 'assert_selector_count_min', selector: '#compare-form input[name="rightSuiteId"]:invalid', value: '1',
        description: 'the right box is the one that still needs a value', text: 'Check "Right drill set" is still marked as needing a value', expected_text: 'The box is still waiting for a name.' },
      { action: 'wait_for', selector: '#compare-result:empty', state: 'attached', timeout_ms: 5000,
        description: 'nothing was drawn in the result area: no cards and no error', text: 'Check the result area is still empty', expected_text: 'No figures and no error message are shown.' },
      { action: 'wait_for', selector: '#compare-result .card', state: 'detached', timeout_ms: 5000,
        description: 'no result card exists', text: 'Check no result card has appeared', expected_text: 'There is no result card on the page.' },
      { action: 'assert_selector_text', selector: '#compare-form', must_contain: 'Right drill set',
        description: 'the form is still there to be completed', text: 'Check the form is still shown', expected_text: 'The form still asks for the right drill set.' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'analytics', 'comparison', 'validation', 'negative'],
    dataProfile: { profile: 'incomplete form (read-only)', data: `One made-up drill set name, "${SET_ONE}", typed into the left box; the right box left empty.`, source: 'Literal in the catalogue.' },
    expected: 'Nothing is compared: the empty "Right drill set" box is selected and still needs a value, and the result area shows neither figures nor an error.',
    owner: 'Sand Bench team', component: 'Analytics: drill set comparison', estimatedDuration: '1-5m',
    commonFailureCauses: 'The "Right drill set" box is no longer required, so half a comparison is sent and the page shows the refusal from the application instead; the form or its Compare button was renamed.',
  },

  /* ---------------------------------------------------------------------- */
  /* Environment comparison                                                  */
  /* ---------------------------------------------------------------------- */
  {
    key: 'SB-GUI-ANL-ENV-COMPARE-UNKNOWN-SET-ZERO',
    name: 'Comparing two environments for a drill set with no runs shows zero for both',
    objective:
      'Compare the same drill set across two environments when it has never been run in either, and confirm the screen shows a card for each environment under the name that was typed, zero pass rate with "0 / 0 completed", and a difference of zero, instead of an error or an empty page.',
    description:
      `Sign in, open {{web}}/analytics-env-compare.html, type "${SET_ONE}", "${ENV_ONE}" and "${ENV_TWO}" into the three required boxes and press Compare. The page calls GET /api/v1/analytics/env-compare with suiteId, leftEnv and rightEnv; with no samples each side answers passRate 0, completed 0 and delta 0 (apps/api/src/modules/analyticsEnvCompare.ts). The page draws three .card blocks in #compare-result headed by the two environment names and "Delta". One analytics look-up is used.`,
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running and the operator can sign in. No runs are recorded under the made-up drill set name.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...openScreen('/analytics-env-compare.html', 'Environment pass-rate comparison', 'Environment comparison'),
      { action: 'type', selector: '#compare-form input[name="suiteId"]', value: SET_ONE,
        description: 'name the drill set', text: 'Type a made-up drill set name into "Drill set"', expected_text: 'The box holds the name.', testData: SET_ONE },
      { action: 'type', selector: '#compare-form input[name="leftEnv"]', value: ENV_ONE,
        description: 'name the left environment', text: 'Type a made-up environment name into "Left environment"', expected_text: 'The box holds the name.', testData: ENV_ONE },
      { action: 'type', selector: '#compare-form input[name="rightEnv"]', value: ENV_TWO,
        description: 'name the right environment', text: 'Type a second made-up environment name into "Right environment"', expected_text: 'The box holds the name.', testData: ENV_TWO },
      { action: 'click', selector: '#compare-form button[type="submit"]',
        description: 'press Compare', text: 'Press Compare', expected_text: 'The comparison is requested.' },
      { action: 'wait_for', selector: '#compare-result .row .card:has-text("Delta")', timeout_ms: 60000,
        description: 'the result cards are drawn', text: 'Wait until the result appears', expected_text: 'Three cards are shown; the last one is headed "Delta".' },
      { action: 'assert_selector_count_min', selector: '#compare-result .row .card', value: '3',
        description: 'three cards: left, right and the difference', text: 'Count the result cards', expected_text: 'There are three: one for each environment and one for the difference.' },
      { action: 'assert_selector_text', selector: '#compare-result .row .card:nth-child(1)', must_contain: ENV_ONE,
        description: 'the first card is headed by the left environment', text: 'Read the heading of the first card', expected_text: 'It is the first environment name that was typed.' },
      { action: 'assert_selector_text', selector: '#compare-result .row .card:nth-child(1) .rate', must_contain: '0.00%',
        description: 'the left pass rate is zero', text: 'Read the pass rate on the first card', expected_text: 'It reads 0.00%.' },
      { action: 'assert_selector_text', selector: '#compare-result .row .card:nth-child(1)', must_contain: '0 / 0 completed',
        description: 'nothing has completed in the left environment', text: 'Read the count under the first pass rate', expected_text: 'It reads "0 / 0 completed".' },
      { action: 'assert_selector_text', selector: '#compare-result .row .card:nth-child(2)', must_contain: ENV_TWO,
        description: 'the second card is headed by the right environment', text: 'Read the heading of the second card', expected_text: 'It is the second environment name that was typed.' },
      { action: 'assert_selector_text', selector: '#compare-result .row .card:nth-child(2)', must_contain: '0 / 0 completed',
        description: 'nothing has completed in the right environment', text: 'Read the count on the second card', expected_text: 'It reads "0 / 0 completed".' },
      { action: 'assert_selector_text', selector: '#compare-result .row .card:nth-child(3) .rate', must_contain: '0.00%',
        description: 'the difference is zero', text: 'Read the difference on the third card', expected_text: 'It reads 0.00%.' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'analytics', 'comparison', 'environments', 'empty-state'],
    dataProfile: { profile: 'made-up names (read-only)', data: `One drill set name nothing records runs under ("${SET_ONE}") and two environment names ("${ENV_ONE}", "${ENV_TWO}").`, source: 'Literals in the catalogue.' },
    expected: 'Three cards appear: each environment under its typed name with 0.00% and "0 / 0 completed", and a difference of 0.00%. No error is shown.',
    owner: 'Sand Bench team', component: 'Analytics: environment comparison', estimatedDuration: '1-5m',
    flakinessNotes: QUOTA_FLAKINESS, knownWorkarounds: QUOTA_WORKAROUND,
    commonFailureCauses: 'The analytics look-up allowance for the minute was used up by other cases; the page lost one of its three boxes or its Compare button; the application no longer answers zero for an environment it has no runs for.',
  },

  /* ---------------------------------------------------------------------- */
  /* Heatmap and coverage drift                                              */
  /* ---------------------------------------------------------------------- */
  {
    key: 'SB-GUI-ANL-HEATMAP-SEVEN-DAYS-IN-ORDER',
    name: 'The pass/fail heatmap lists all seven days of the week, Sunday to Saturday',
    objective:
      'Open the pass/fail heatmap and confirm it shows one row for every day of the week, in order from Sunday to Saturday, each with its own pass-rate figure, even for days on which nothing ran. A day must never be missing from the picture just because it was quiet.',
    description:
      'Sign in and open {{web}}/analytics-pass-fail-heatmap.html. The page calls GET /api/v1/analytics/pass-fail-heatmap once; buildPassFailHeatmap (apps/api/src/modules/analyticsPassFailHeatmap.ts) always answers seven buckets named Sunday to Saturday, with passRate 0 for a day with no completed runs. The page draws one row per bucket in #heatmap-table tbody with a td.heatmap-cell holding the rate as a percentage. On a failed look-up the table is replaced by the error text and #heatmap-host carries data-state="error". One analytics look-up is used.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running and the operator can sign in.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...openScreen('/analytics-pass-fail-heatmap.html', 'Pass/fail heatmap by day of week', 'Pass/fail heatmap'),
      { action: 'wait_for', selector: '#heatmap-table tbody tr:has-text("Saturday")', timeout_ms: 60000,
        description: 'the last day row is drawn', text: 'Wait until the table has filled in', expected_text: 'The row for Saturday, the last day, is shown.' },
      { action: 'assert_selector_count_min', selector: '#heatmap-table tbody tr', value: '7',
        description: 'seven day rows', text: 'Count the day rows', expected_text: 'There are seven, one for each day of the week.' },
      { action: 'assert_selector_text', selector: '#heatmap-table tbody tr:nth-child(1)', must_contain: 'Sunday',
        description: 'the week starts on Sunday', text: 'Read the first row', expected_text: 'It is Sunday.' },
      { action: 'assert_selector_text', selector: '#heatmap-table tbody tr:nth-child(4)', must_contain: 'Wednesday',
        description: 'the middle of the week is in place', text: 'Read the fourth row', expected_text: 'It is Wednesday.' },
      { action: 'assert_selector_text', selector: '#heatmap-table tbody tr:nth-child(7)', must_contain: 'Saturday',
        description: 'the week ends on Saturday', text: 'Read the seventh row', expected_text: 'It is Saturday.' },
      { action: 'assert_selector_count_min', selector: '#heatmap-table tbody td.heatmap-cell', value: '7',
        description: 'every day has a pass-rate cell', text: 'Count the pass-rate figures', expected_text: 'Every one of the seven days has one.' },
      { action: 'assert_selector_text', selector: '#heatmap-table tbody tr:nth-child(1) td.heatmap-cell', must_contain: '%',
        description: 'the rate is written as a percentage', text: 'Read the pass rate for Sunday', expected_text: 'It is written as a percentage.' },
      { action: 'assert_selector_text', selector: '#heatmap-table thead', must_contain: 'Pass rate',
        description: 'the column headings are kept', text: 'Read the column headings', expected_text: 'They include "Pass rate".' },
      { action: 'wait_for', selector: '#heatmap-host[data-state="error"]', state: 'detached', timeout_ms: 5000,
        description: 'the table is not in its error state', text: 'Check the table is not showing an error', expected_text: 'No error is shown in place of the table.' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'analytics', 'heatmap'],
    dataProfile: OPERATOR_DATA,
    expected: 'The table holds seven rows, Sunday first and Saturday last, each with a pass rate written as a percentage, and no error.',
    owner: 'Sand Bench team', component: 'Analytics: pass/fail heatmap', estimatedDuration: '1-5m',
    flakinessNotes: QUOTA_FLAKINESS, knownWorkarounds: QUOTA_WORKAROUND,
    commonFailureCauses: 'The analytics look-up allowance for the minute was used up by other cases, so the table is replaced by "Too many analytics queries for this tenant"; the application stopped answering quiet days; the table lost its pass-rate column.',
  },
  {
    key: 'SB-GUI-ANL-COVERAGE-DRIFT-TREND-SHOWN',
    name: 'The coverage drift screen fills in its three figures and a trend word, with no error',
    objective:
      'Open the coverage drift screen and confirm it finishes loading: the three boxes "Latest", "Prior" and "Drift" are shown, the trend under them reads one of the four words the application uses (up, down, flat or n/a), and no error message appears. A person must get an answer, even when it is "nothing to compare yet".',
    description:
      'Sign in and open {{web}}/analytics-coverage-drift.html. Its inline script calls GET /api/v1/analytics/coverage-drift once and writes #latestPct, #priorPct, #driftPct and #trend; the trend is "up", "down", "flat" or "n/a" (apps/api/src/modules/analyticsCoverageDrift.ts) and #trend is empty until the answer arrives. On failure the message goes into #drift-status, which is otherwise empty. The organisation\'s own coverage figures are not asserted: other tests may have added some. One analytics look-up is used.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'low', priority: 'p3',
    preconditions: 'The web console and the application are running and the operator can sign in.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...openScreen('/analytics-coverage-drift.html', 'Coverage drift', 'Coverage drift'),
      { action: 'wait_for', selector: '#trend:not(:empty)', timeout_ms: 60000,
        description: 'the trend word has been written: the answer arrived', text: 'Wait until a trend word appears under "Drift"', expected_text: 'A trend word is shown.' },
      { action: 'assert_selector_count_min', selector: '#trend:has-text("n/a"), #trend:has-text("up"), #trend:has-text("down"), #trend:has-text("flat")', value: '1',
        description: 'the trend is one of the four documented words', text: 'Read the trend word', expected_text: 'It is one of: up, down, flat or n/a.' },
      { action: 'assert_selector_count_min', selector: '.drift-grid h3', value: '3',
        description: 'three labelled boxes', text: 'Count the figure boxes', expected_text: 'There are three.' },
      { action: 'assert_selector_text', selector: '.drift-grid', must_contain: 'Latest',
        description: 'the Latest box is labelled', text: 'Check the first box is labelled "Latest"', expected_text: 'The label "Latest" is shown.' },
      { action: 'assert_selector_text', selector: '.drift-grid', must_contain: 'Prior',
        description: 'the Prior box is labelled', text: 'Check the second box is labelled "Prior"', expected_text: 'The label "Prior" is shown.' },
      { action: 'wait_for', selector: '#drift-status:empty', state: 'attached', timeout_ms: 5000,
        description: 'the status line holds no error', text: 'Check no error message is shown under the boxes', expected_text: 'The line under the boxes is empty.' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'analytics', 'coverage'],
    dataProfile: OPERATOR_DATA,
    expected: 'The three boxes are shown, the trend reads up, down, flat or n/a, and no error message appears.',
    owner: 'Sand Bench team', component: 'Analytics: coverage drift', estimatedDuration: '1-5m',
    flakinessNotes: QUOTA_FLAKINESS, knownWorkarounds: QUOTA_WORKAROUND,
    commonFailureCauses: 'The analytics look-up allowance for the minute was used up by other cases, so the line under the boxes reads "Too many analytics queries for this tenant" and no trend word is written; the trend vocabulary changed.',
  },

  /* ---------------------------------------------------------------------- */
  /* Analytics dashboard: filters                                            */
  /* ---------------------------------------------------------------------- */
  {
    key: 'SB-GUI-ANL-DASHBOARD-LINK-FILTER-EMPTY-STATE',
    name: 'A dashboard link narrowed to a drill set with no runs shows the "no runs" notice and a way forward',
    objective:
      'Open the analytics dashboard from a link that narrows it to one drill set which has never been run. Confirm the filter is visibly applied, the figures area says "No runs in the selected range." instead of showing zeros that look like results, and the "Run a drill set" shortcut offered there really opens the Drill sets screen.',
    description:
      `Sign in and open {{web}}/analytics-dashboard.html?suiteId=${SET_ONE}. The page reads the filter from the address (analyticsFiltersFromUrl in analytics-list-bind.js), shows a chip "Drill set: ${SET_ONE}" in #analytics-filter-chips and pre-fills input[name="suiteId"] in #analytics-filters. GET /api/v1/analytics/dashboard-kpis for a drill set with no samples answers volume 0 and completedRuns 0, so renderDashboardKpis (analytics-dashboard-kpis.js) draws .analytics-empty[data-empty="no-runs"] with the text "No runs in the selected range." and the link "Run a drill set" to /test-suites.html. Auto-refresh (#dashboard-auto-refresh, 60 s) is ticked first so that a first attempt refused by the shared 30-a-minute analytics allowance is retried by the page itself. One dashboard load uses 8 analytics look-ups.`,
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: 'The web console and the application are running and the operator can sign in. No runs are recorded under the made-up drill set name.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...openScreen(`/analytics-dashboard.html?suiteId=${SET_ONE}`, 'Analytics dashboard', 'Analytics dashboard', 'from a link that narrows it to one drill set'),
      { action: 'wait_for', selector: `#analytics-filter-chips .filter-chip:has-text("Drill set: ${SET_ONE}")`, timeout_ms: 30000,
        description: 'the filter from the link is shown as a chip', text: 'Check the active filter is shown above the figures', expected_text: 'A label reads "Drill set:" followed by the name from the link.' },
      { action: 'assert_attribute', selector: '#analytics-filters input[name="suiteId"]', value: 'value', must_contain: SET_ONE,
        description: 'the Drill set box is pre-filled from the link', text: 'Read the "Drill set" filter box', expected_text: 'It already holds the name from the link.' },
      { action: 'click', selector: '#dashboard-auto-refresh',
        description: 'turn on Auto-refresh so a refused first load is retried by the page', text: 'Tick "Auto-refresh (60 s)"', expected_text: 'The page will reload its figures by itself every minute.' },
      { action: 'wait_for', selector: '#dashboard-kpis .analytics-empty[data-empty="no-runs"]', timeout_ms: 120000,
        description: 'the figures area shows the no-runs notice', text: 'Wait until the figures area has loaded', expected_text: 'A notice is shown in place of the four figure cards.' },
      { action: 'assert_selector_text', selector: '#dashboard-kpis .analytics-empty', must_contain: 'No runs in the selected range.',
        description: 'the notice says there are no runs', text: 'Read the notice', expected_text: 'It reads "No runs in the selected range."' },
      { action: 'assert_selector_text', selector: '#dashboard-kpis .analytics-empty a', must_contain: 'Run a drill set',
        description: 'the notice offers a shortcut', text: 'Read the shortcut under the notice', expected_text: 'It reads "Run a drill set".' },
      { action: 'assert_attribute', selector: '#dashboard-kpis .analytics-empty a', value: 'href', must_contain: '/test-suites.html',
        description: 'the shortcut points at the Drill sets screen', text: 'Check where the shortcut leads', expected_text: 'It leads to the Drill sets screen.' },
      { action: 'click', selector: '#dashboard-kpis .analytics-empty a',
        description: 'follow the shortcut', text: 'Press "Run a drill set"', expected_text: 'The Drill sets screen opens.' },
      { action: 'wait_for', selector: 'h1:visible:has-text("Drill sets")', timeout_ms: 60000,
        description: 'the Drill sets heading is visible', text: 'Wait until the page heading "Drill sets" is shown', expected_text: 'The heading "Drill sets" is on the page.' },
      { action: 'assert_title', must_contain: 'Drill sets',
        description: 'the browser tab names the Drill sets screen', text: 'Read the browser tab title', expected_text: 'It names the Drill sets screen.' },
    ],
    timeoutSeconds: 420,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'analytics', 'dashboard', 'filters', 'empty-state', 'drill-down'],
    dataProfile: { profile: 'made-up name (read-only)', data: `A drill set name nothing records runs under ("${SET_ONE}"), carried in the page address.`, source: 'Literal in the catalogue.' },
    expected: 'The filter is shown and pre-filled, the figures area reads "No runs in the selected range.", and its "Run a drill set" shortcut opens the Drill sets screen.',
    owner: 'Sand Bench team', component: 'Analytics dashboard', estimatedDuration: '1-5m',
    flakinessNotes: `${QUOTA_FLAKINESS} This case ticks Auto-refresh, so a refused first load is retried by the page after a minute and the case then takes about a minute longer instead of failing.`,
    knownWorkarounds: QUOTA_WORKAROUND,
    commonFailureCauses: 'The analytics look-up allowance stayed used up for more than two minutes; the dashboard no longer reads its filters from the address; the no-runs notice or its shortcut was reworded; the Drill sets screen was renamed.',
  },
  {
    key: 'SB-GUI-ANL-DASHBOARD-FILTER-CHIP-REMOVED',
    name: 'Removing one dashboard filter label clears that filter and keeps the other',
    objective:
      'Open the analytics dashboard narrowed to a drill set and an environment, remove the environment filter with the small cross on its label, and confirm only that filter goes: its label disappears and its box is emptied, while the drill set filter stays shown and filled in.',
    description:
      `Sign in and open {{web}}/analytics-dashboard.html?suiteId=${SET_ONE}&environment=${ENV_ONE}. The page draws one .filter-chip per active filter in #analytics-filter-chips (analyticsFilterChipsHtml in analytics-dashboard-extra.js) with a button[data-chip-remove]. Clicking the environment one calls applyFilters with environment "" (inline script of analytics-dashboard.html), which redraws the chips and the filter form in #analytics-filters. Only what the page draws by itself is asserted, so the result does not depend on the analytics look-ups succeeding. The load uses 8 look-ups and the filter change 7 more.`,
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running and the operator can sign in.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...openScreen(`/analytics-dashboard.html?suiteId=${SET_ONE}&environment=${ENV_ONE}`, 'Analytics dashboard', 'Analytics dashboard', 'from a link that narrows it to one drill set and one environment'),
      { action: 'wait_for', selector: `#analytics-filter-chips .filter-chip:has-text("Drill set: ${SET_ONE}")`, timeout_ms: 30000,
        description: 'the drill set chip is shown', text: 'Check the drill set filter is shown above the figures', expected_text: 'A label reads "Drill set:" followed by the name from the link.' },
      { action: 'wait_for', selector: `#analytics-filter-chips .filter-chip:has-text("Environment: ${ENV_ONE}")`, timeout_ms: 30000,
        description: 'the environment chip is shown', text: 'Check the environment filter is shown beside it', expected_text: 'A label reads "Environment:" followed by the name from the link.' },
      { action: 'assert_selector_count_min', selector: '#analytics-filter-chips .filter-chip', value: '2',
        description: 'two active filters', text: 'Count the active filter labels', expected_text: 'There are two.' },
      { action: 'click', selector: '#analytics-filter-chips button[data-chip-remove="environment"]',
        description: 'remove the environment filter', text: 'Press the small cross on the "Environment" label', expected_text: 'The environment filter is removed.' },
      { action: 'wait_for', selector: '#analytics-filter-chips .filter-chip:has-text("Environment:")', state: 'detached', timeout_ms: 30000,
        description: 'the environment chip is gone', text: 'Check the "Environment" label has gone', expected_text: 'It is no longer shown.' },
      { action: 'wait_for', selector: '#analytics-filters input[name="environment"][value=""]', timeout_ms: 30000,
        description: 'the Environment box was emptied', text: 'Check the "Environment" filter box is empty', expected_text: 'The box holds nothing.' },
      { action: 'wait_for', selector: `#analytics-filter-chips .filter-chip:has-text("Drill set: ${SET_ONE}")`, timeout_ms: 30000,
        description: 'the drill set chip is still shown', text: 'Check the "Drill set" label is still shown', expected_text: 'The drill set filter is still active.' },
      { action: 'assert_attribute', selector: '#analytics-filters input[name="suiteId"]', value: 'value', must_contain: SET_ONE,
        description: 'the Drill set box still holds its name', text: 'Read the "Drill set" filter box', expected_text: 'It still holds the drill set name.' },
    ],
    timeoutSeconds: 300,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'analytics', 'dashboard', 'filters'],
    dataProfile: { profile: 'made-up names (read-only)', data: `A drill set name ("${SET_ONE}") and an environment name ("${ENV_ONE}") carried in the page address.`, source: 'Literals in the catalogue.' },
    expected: 'After the cross is pressed only the environment filter is gone: its label has disappeared and its box is empty, while the drill set label and box are unchanged.',
    owner: 'Sand Bench team', component: 'Analytics dashboard', estimatedDuration: '1-5m',
    flakinessNotes: 'None expected: the case reads only what the page draws by itself, so it passes even when the analytics look-up allowance is used up. It does use 15 of the 30 look-ups the organisation is allowed in a minute, which can make other analytics cases running beside it go red.',
    knownWorkarounds: 'If analytics cases beside this one fail with "Too many analytics queries for this tenant", run them apart from it.',
    commonFailureCauses: 'The dashboard no longer reads its filters from the address; the cross on a filter label was removed or no longer clears the filter; the filter form is not redrawn after a filter is removed.',
  },
  {
    key: 'SB-GUI-ANL-DASHBOARD-ROLLING-WINDOW-SWITCH',
    name: 'Switching the rolling pass-rate window from 7 to 14 days redraws the card for 14 days',
    objective:
      'On the analytics dashboard, narrowed to a drill set with no runs so the answer is known, switch the rolling pass-rate card from 7 days to 14 days. Confirm the card is redrawn under the heading for 14 days, the "14 days" button is the one marked as chosen, and the card still says there are no completed runs in that window.',
    description:
      `Sign in and open {{web}}/analytics-dashboard.html?suiteId=${SET_ONE}. renderRollingPassRate (analytics-rolling-pass-rate.js) draws three .rolling-window-btn buttons (7, 14 and 30 days) with aria-pressed on the active one, and a card headed "Rolling N-day pass rate"; with no completed runs the card reads "No completed runs in window". Clicking a button reloads only that card from GET /api/v1/analytics/rolling-pass-rate?windowDays=N. Auto-refresh is ticked first so a look-up refused by the shared 30-a-minute analytics allowance is retried by the page itself. The load uses 8 look-ups and the switch 1 more.`,
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running and the operator can sign in. No runs are recorded under the made-up drill set name.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...openScreen(`/analytics-dashboard.html?suiteId=${SET_ONE}`, 'Analytics dashboard', 'Analytics dashboard', 'from a link that narrows it to one drill set'),
      { action: 'click', selector: '#dashboard-auto-refresh',
        description: 'turn on Auto-refresh so a refused look-up is retried by the page', text: 'Tick "Auto-refresh (60 s)"', expected_text: 'The page will reload its figures by itself every minute.' },
      { action: 'wait_for', selector: '#rolling-pass-rate-widget .rolling-window-btn[data-window="7"][aria-pressed="true"]', timeout_ms: 120000,
        description: 'the card has loaded with 7 days chosen', text: 'Wait until the rolling pass-rate card has loaded', expected_text: 'The "7 days" button is marked as chosen.' },
      { action: 'assert_selector_text', selector: '#rolling-pass-rate-widget .kpi-card h2', must_contain: 'Rolling 7-day pass rate',
        description: 'the card is headed for 7 days', text: 'Read the heading of the card', expected_text: 'It reads "Rolling 7-day pass rate".' },
      { action: 'assert_selector_text', selector: '#rolling-pass-rate-widget .kpi-card', must_contain: 'No completed runs in window',
        description: 'the card says nothing completed in the window', text: 'Read the card', expected_text: 'It reads "No completed runs in window".' },
      { action: 'click', selector: '#rolling-pass-rate-widget .rolling-window-btn[data-window="14"]',
        description: 'choose 14 days', text: 'Press "14 days"', expected_text: 'The card reloads for the last 14 days.' },
      { action: 'wait_for', selector: '#rolling-pass-rate-widget .rolling-window-btn[data-window="14"][aria-pressed="true"]', timeout_ms: 120000,
        description: 'the card has reloaded with 14 days chosen', text: 'Wait until the card has reloaded', expected_text: 'The "14 days" button is now the one marked as chosen.' },
      { action: 'assert_selector_text', selector: '#rolling-pass-rate-widget .kpi-card h2', must_contain: 'Rolling 14-day pass rate',
        description: 'the card is headed for 14 days', text: 'Read the heading of the card again', expected_text: 'It reads "Rolling 14-day pass rate".' },
      { action: 'assert_attribute', selector: '#rolling-pass-rate-widget .rolling-window-btn[data-window="7"]', value: 'aria-pressed', must_contain: 'false',
        description: 'the 7 days button is no longer chosen', text: 'Check the "7 days" button is no longer marked as chosen', expected_text: 'Only one window is chosen at a time.' },
      { action: 'assert_selector_text', selector: '#rolling-pass-rate-widget .kpi-card', must_contain: 'No completed runs in window',
        description: 'the 14-day card also says nothing completed', text: 'Read the card again', expected_text: 'It still reads "No completed runs in window".' },
    ],
    timeoutSeconds: 480,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'analytics', 'dashboard', 'rolling-window'],
    dataProfile: { profile: 'made-up name (read-only)', data: `A drill set name nothing records runs under ("${SET_ONE}"), carried in the page address.`, source: 'Literal in the catalogue.' },
    expected: 'The card is first headed "Rolling 7-day pass rate"; after "14 days" is pressed it is headed "Rolling 14-day pass rate", that button alone is marked as chosen, and the card reads "No completed runs in window" both times.',
    owner: 'Sand Bench team', component: 'Analytics dashboard', estimatedDuration: '1-5m',
    flakinessNotes: `${QUOTA_FLAKINESS} This case ticks Auto-refresh, so a refused look-up is retried by the page after a minute and the case then takes about a minute longer instead of failing.`,
    knownWorkarounds: QUOTA_WORKAROUND,
    commonFailureCauses: 'The analytics look-up allowance stayed used up for more than two minutes; the window buttons were renamed or no longer mark the chosen one; the card heading no longer names the number of days.',
  },

  /* ---------------------------------------------------------------------- */
  /* Analytics dashboard: what an operator and an administrator see          */
  /* ---------------------------------------------------------------------- */
  {
    key: 'SB-GUI-ANL-DASHBOARD-TILES-OPERATOR-NO-USERS',
    name: 'An operator sees the dashboard tiles for their own work and no Users tile',
    objective:
      'Open the analytics dashboard as an ordinary operator and confirm the "Entity health" section shows tiles for the things an operator works with (drills, drill sets and drill runs, with a shortcut to start a run) but no tile counting the users of the organisation, which is for administrators only.',
    description:
      'Sign in as the lane operator and open {{web}}/analytics-dashboard.html. The tiles come from GET /api/v1/analytics/entity-metrics, which returns only the tiles the caller may see (apps/api/src/modules/analyticsEntityMetrics.ts): "Drills" (test-cases), "Drill sets" (suites) and "Drill runs" (runs) need ordinary permissions every active account holds, while "Users" needs admin:tenant, which kernel/policy.ts grants to administrators only. renderEntityTiles (analytics-entity-tiles.js) draws one article[data-entity-tile] per tile with its quick links. This look-up is counted apart from the other analytics look-ups, so the tiles load even when those are used up.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: 'The web console and the application are running and the operator can sign in. The operator is an ordinary member, not an administrator.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...openScreen('/analytics-dashboard.html', 'Analytics dashboard', 'Analytics dashboard'),
      { action: 'wait_for', selector: '#entity-tiles [data-entity-tile="runs"]', timeout_ms: 90000,
        description: 'the tiles have loaded', text: 'Wait until the "Entity health" tiles appear', expected_text: 'The tile for drill runs is shown.' },
      { action: 'assert_selector_text', selector: '#entity-tiles [data-entity-tile="runs"] h3', must_contain: 'Drill runs',
        description: 'the runs tile is named', text: 'Read the name of that tile', expected_text: 'It reads "Drill runs".' },
      { action: 'assert_selector_text', selector: '#entity-tiles [data-entity-tile="test-cases"] h3', must_contain: 'Drills',
        description: 'the drills tile is shown', text: 'Check there is a tile for drills', expected_text: 'A tile named "Drills" is shown.' },
      { action: 'assert_selector_text', selector: '#entity-tiles [data-entity-tile="suites"] h3', must_contain: 'Drill sets',
        description: 'the drill sets tile is shown', text: 'Check there is a tile for drill sets', expected_text: 'A tile named "Drill sets" is shown.' },
      { action: 'assert_selector_text', selector: '#entity-tiles [data-entity-tile="runs"] a.entity-action:has-text("Start a run")', must_contain: 'Start a run',
        description: 'the runs tile offers a shortcut to start a run', text: 'Read the shortcuts on the "Drill runs" tile', expected_text: 'One of them reads "Start a run".' },
      { action: 'assert_attribute', selector: '#entity-tiles [data-entity-tile="runs"] a.entity-action:has-text("Start a run")', value: 'href', must_contain: '/test-runs-new.html',
        description: 'the shortcut points at the New drill run screen', text: 'Check where "Start a run" leads', expected_text: 'It leads to the New drill run screen.' },
      { action: 'wait_for', selector: '#entity-tiles [data-entity-tile="users"]', state: 'detached', timeout_ms: 5000,
        description: 'no Users tile for an operator', text: 'Check there is no tile named "Users"', expected_text: 'The operator is not shown a count of the organisation\'s users.' },
    ],
    timeoutSeconds: 300,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'analytics', 'dashboard', 'permissions'],
    dataProfile: OPERATOR_DATA,
    expected: 'The operator sees tiles named "Drills", "Drill sets" and "Drill runs", the last with a "Start a run" shortcut, and no "Users" tile.',
    owner: 'Sand Bench team', component: 'Analytics dashboard', estimatedDuration: '1-5m',
    flakinessNotes: 'None expected for this case: the tiles have their own allowance of look-ups. Opening the dashboard still uses 8 of the 30 analytics look-ups the organisation is allowed in a minute, which can make other analytics cases running beside it go red.',
    knownWorkarounds: 'If analytics cases beside this one fail with "Too many analytics queries for this tenant", run them apart from it.',
    commonFailureCauses: 'The operator account was given the administrator role; a tile was renamed; one of the counts behind a tile fails on this database, so the tile is left out and the page says a tile could not be loaded.',
  },
  {
    key: 'SB-GUI-ANL-DASHBOARD-TILES-ADMIN-USERS',
    name: 'An administrator also sees the Users tile on the dashboard, with counts and no shortcuts',
    objective:
      'Open the analytics dashboard as the administrator and confirm the "Entity health" section also shows a "Users" tile with how many users are active and suspended, alongside the tiles everyone gets. The tile only counts: it offers no shortcut buttons, so nobody can change a user from the dashboard.',
    description:
      'Sign in as the administrator and open {{web}}/analytics-dashboard.html. GET /api/v1/analytics/entity-metrics adds the "users" tile for a caller who holds admin:tenant (apps/api/src/modules/analyticsEntityMetrics.ts; kernel/policy.ts grants it to administrators only). Its breakdown columns are active and suspended, drawn by analytics-entity-tiles.js as list items "Active: n" and "Suspended: n" in ul.entity-breakdown; its actions list is empty, so no div.entity-actions is drawn inside the tile. Nothing is changed and the administrator is never signed out.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: 'The web console and the application are running and the administrator can sign in.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openScreen('/analytics-dashboard.html', 'Analytics dashboard', 'Analytics dashboard'),
      { action: 'wait_for', selector: '#entity-tiles [data-entity-tile="users"]', timeout_ms: 90000,
        description: 'the Users tile is shown to the administrator', text: 'Wait until the "Entity health" tiles appear', expected_text: 'A tile for users is among them.' },
      { action: 'assert_selector_text', selector: '#entity-tiles [data-entity-tile="users"] h3', must_contain: 'Users',
        description: 'the tile is named Users', text: 'Read the name of that tile', expected_text: 'It reads "Users".' },
      { action: 'assert_selector_text', selector: '#entity-tiles [data-entity-tile="users"] .entity-breakdown', must_contain: 'Active:',
        description: 'the tile counts active users', text: 'Read the counts on the "Users" tile', expected_text: 'One line counts the active users.' },
      { action: 'assert_selector_text', selector: '#entity-tiles [data-entity-tile="users"] .entity-breakdown', must_contain: 'Suspended:',
        description: 'the tile counts suspended users', text: 'Read the counts on the "Users" tile again', expected_text: 'Another line counts the suspended users.' },
      { action: 'wait_for', selector: '#entity-tiles [data-entity-tile="users"] .entity-actions', state: 'detached', timeout_ms: 5000,
        description: 'the Users tile offers no shortcuts', text: 'Check the "Users" tile has no shortcut buttons', expected_text: 'The tile only shows counts.' },
      { action: 'assert_selector_text', selector: '#entity-tiles [data-entity-tile="runs"] h3', must_contain: 'Drill runs',
        description: 'the everyday tiles are there too', text: 'Check the "Drill runs" tile is also shown', expected_text: 'The administrator sees the everyday tiles as well.' },
    ],
    timeoutSeconds: 300,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'as-admin', 'analytics', 'dashboard', 'permissions'],
    dataProfile: {
      profile: 'administrator-identity (read-only)',
      data: 'Sign-in as the administrator the environment provides. Nothing is changed and the administrator is never signed out.',
      source: 'environment identity',
    },
    expected: 'The administrator sees a "Users" tile with "Active:" and "Suspended:" counts and no shortcut buttons, next to the tiles every member gets.',
    owner: 'Sand Bench team', component: 'Analytics dashboard', estimatedDuration: '1-5m',
    flakinessNotes: 'None expected for this case: the tiles have their own allowance of look-ups. Opening the dashboard still uses 8 of the 30 analytics look-ups the organisation is allowed in a minute, which can make other analytics cases running beside it go red.',
    knownWorkarounds: 'If analytics cases beside this one fail with "Too many analytics queries for this tenant", run them apart from it.',
    commonFailureCauses: 'The administrator session was ended by another case; the count of users fails on this database, so the tile is left out and the page says a tile could not be loaded; the tile was renamed or given shortcut buttons.',
  },

  /* ---------------------------------------------------------------------- */
  /* Reports                                                                 */
  /* ---------------------------------------------------------------------- */
  {
    key: 'SB-GUI-ANL-REPORT-GENERATE-NEEDS-TITLE',
    name: 'Generating a report without a title is refused on the page and nothing is saved',
    objective:
      'On the All reports screen, press "Generate report" while the title box is empty. Confirm the page refuses on the spot: it says one field needs attention, marks the "Report title" box, and clears that mark as soon as a title is typed. No report is created by this check.',
    description:
      'Sign in and open {{web}}/reports-all.html. Wait for the list to finish loading (#screen-status reads "Up to date"), then click #screen-action with input[data-field="title"] empty. console-screen.js runs the browser\'s own required check before sending anything (validateBeforeSubmit): the title input gets aria-invalid="true" and an error line after it (field-errors.js), and #screen-status reads "1 field needs attention below before this can be saved." with data-state="error". Typing into the box removes aria-invalid. The Generate button is not pressed again, so nothing is sent to the application and nothing needs removing.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running and the operator can sign in.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...openScreen('/reports-all.html', 'All reports', 'All reports'),
      { action: 'wait_for', selector: '#screen-status:has-text("Up to date")', timeout_ms: 60000,
        description: 'the report list has finished loading', text: 'Wait until the status line reads "Up to date"', expected_text: 'The list of reports has finished loading.' },
      { action: 'click', selector: '#screen-action',
        description: 'press Generate report with the title box empty', text: 'Press "Generate report" without typing a title', expected_text: 'The page refuses and says what is missing.' },
      { action: 'wait_for', selector: '#screen-status[data-state="error"]:has-text("1 field needs attention below before this can be saved.")', timeout_ms: 30000,
        description: 'the status line explains the refusal', text: 'Wait for the message on the status line', expected_text: 'A message says one field needs attention.' },
      { action: 'assert_selector_text', selector: '#screen-status', must_contain: '1 field needs attention below before this can be saved.',
        description: 'the message is the documented one', text: 'Read the status line', expected_text: 'It reads "1 field needs attention below before this can be saved."' },
      { action: 'assert_attribute', selector: 'input[data-field="title"]', value: 'aria-invalid', must_contain: 'true',
        description: 'the title box is marked as needing a value', text: 'Check the "Report title" box is marked', expected_text: 'The box is flagged as needing a value.' },
      { action: 'wait_for', selector: 'input[data-field="title"] + .sbe-field-error:not(:empty)', timeout_ms: 15000,
        description: 'a line under the box says what is wrong', text: 'Check a line of explanation appears under the box', expected_text: 'A short explanation is shown under the box.' },
      { action: 'type', selector: 'input[data-field="title"]', value: 'Weekly detection accuracy',
        description: 'type a title (it is never sent)', text: 'Type a title into "Report title"', expected_text: 'The mark on the box is cleared.', testData: 'Weekly detection accuracy' },
      { action: 'wait_for', selector: 'input[data-field="title"]:not([aria-invalid])', timeout_ms: 15000,
        description: 'the mark is cleared once a title is typed', text: 'Check the "Report title" box is no longer marked', expected_text: 'The box is no longer flagged.' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'reports', 'validation', 'negative'],
    dataProfile: { profile: 'incomplete form (read-only)', data: 'An empty title, then the words "Weekly detection accuracy" typed but never sent.', source: 'Literal in the catalogue.' },
    expected: 'The page says "1 field needs attention below before this can be saved.", marks the title box, and clears the mark when a title is typed. No report is created.',
    owner: 'Sand Bench team', component: 'Reports: All reports', estimatedDuration: '1-5m',
    commonFailureCauses: 'The list of reports could not be loaded, so the status line never reads "Up to date"; the title box is no longer required; the wording of the refusal changed.',
  },
  {
    key: 'SB-GUI-ANL-REPORTS-NARROWED-LINK-NOTHING-MATCHES',
    name: 'All reports opened from a link that matches nothing says so, instead of "No reports yet"',
    objective:
      'Open the All reports screen from a link narrowed to a kind of report that does not exist. Confirm the screen says "Nothing matches this selection" and explains how to see the full list. The list area must not show the first-time message "No reports yet", which would wrongly tell a person the organisation has no reports at all.',
    description:
      'Sign in and open {{web}}/reports-all.html?kind=sb-gui-anl-no-such-kind. console-screen.js adds the address-bar query to its read, so it asks GET /api/v1/reports?kind=sb-gui-anl-no-such-kind; filterReportsByKind (apps/api/src/modules/reportKinds.ts) keeps only reports whose kind equals that word, so the list is empty. Because the empty list came from a filter on the address (isFilteredRead), renderView draws the EMPTY_FILTERED block (sbe-empty-state.js, .gq-empty-state inside #screen-view): heading "Nothing matches this selection" and the sentence beginning "Nothing was found for the filter you opened this page with." The status line still ends as "Up to date". The "No reports yet" check is scoped to #screen-view: the separate Manage reports panel below it (record-manager.js) reads the unfiltered list and may legitimately say "No reports yet." on an organisation with none.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running and the operator can sign in.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...openScreen('/reports-all.html?kind=sb-gui-anl-no-such-kind', 'All reports', 'All reports', 'from a link that asks only for a kind of report that does not exist'),
      { action: 'wait_for', selector: '#screen-view .gq-empty-state:has-text("Nothing matches this selection")', timeout_ms: 60000,
        description: 'the nothing-matches notice is drawn', text: 'Wait until the list area has loaded', expected_text: 'A notice is shown in place of the list.' },
      { action: 'assert_selector_text', selector: '#screen-view .gq-empty-state h3', must_contain: 'Nothing matches this selection',
        description: 'the notice is headed as a filter result', text: 'Read the heading of the notice', expected_text: 'It reads "Nothing matches this selection".' },
      { action: 'assert_selector_text', selector: '#screen-view .gq-empty-state p', must_contain: 'Nothing was found for the filter you opened this page with.',
        description: 'the notice explains why', text: 'Read the sentence under the heading', expected_text: 'It says nothing was found for the filter the page was opened with.' },
      { action: 'assert_selector_text', selector: '#screen-view .gq-empty-state p', must_contain: 'Open the full list from the menu to see everything.',
        description: 'the notice says what to do next', text: 'Read the rest of the sentence', expected_text: 'It says to open the full list from the menu.' },
      { action: 'wait_for', selector: '#screen-view .gq-empty-state:has-text("No reports yet")', state: 'detached', timeout_ms: 5000,
        description: 'the first-time message is not shown', text: 'Check the list area does not say "No reports yet"', expected_text: 'The first-time message is not shown.' },
      { action: 'assert_selector_text', selector: '#screen-status', must_contain: 'Up to date',
        description: 'the status line reports a finished load, not an error', text: 'Read the status line', expected_text: 'It reads "Up to date".' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'reports', 'filters', 'empty-state'],
    dataProfile: { profile: 'made-up filter (read-only)', data: 'A report kind that does not exist ("sb-gui-anl-no-such-kind"), carried in the page address.', source: 'Literal in the catalogue.' },
    expected: 'The list area reads "Nothing matches this selection" with the advice to open the full list from the menu; the list area does not read "No reports yet"; the status line reads "Up to date".',
    owner: 'Sand Bench team', component: 'Reports: All reports', estimatedDuration: '1-5m',
    commonFailureCauses: 'The screen no longer passes the filter in its address to the application; the application returns reports for a kind it does not know; the wording of the notice changed; the list of reports could not be loaded.',
  },
];

export const SB_NEW_GUI_ANALYTICS_CASES: CaseDef[] = tagSource('sandbench-new-gui-analytics-cases.ts', C);
