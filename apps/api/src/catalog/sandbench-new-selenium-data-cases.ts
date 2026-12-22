/**
 * Test data journeys across several screens, driven by the Selenium runner (long lane).
 *
 * Scope decision (read before adding a case here): these journeys move between the data screens and check what each
 * screen does, but they create nothing. A create-then-remove journey through Selenium cannot clean up after itself on
 * this build:
 *  - every removal on these screens asks a native browser question first (window.confirm): Saved datasets
 *    (datasets.html "Delete this dataset?"), All feeders (js/data-feeders.js "Permanently delete ..."), the feeder form
 *    (js/data-feeder-form.js "Archive this feeder?"), Test stubs (js/data-responders.js "Delete ..."), stub detail
 *    (js/data-responder-detail.js). The Selenium runner (apps/worker/src/runners/selenium.ts) has no step that answers
 *    such a question and leaves Chrome's default, which dismisses it, so the record is never removed;
 *  - the cleanup pass of a browser case knows only environment variables, and none of the list routes
 *    (GET /api/v1/datasets, /data-feeders, /data-responders) can be narrowed to one name, so cleanup cannot find
 *    the record the browser made;
 *  - the Selenium runner has no {{ts}} / {{rand}}, so a record made in the browser cannot carry a name unique to the run.
 * Creating, starting and removing datasets, feeders and stubs therefore stays with http cases.
 *
 * Where each fact was read (Sand Bench build in D:\smchandrupatla\sbe-local-stack\apps\web\public):
 *  - Sign-in form: index.html (#gate, #username, #password, #login).
 *  - Saved datasets: datasets.html (<title>Saved datasets</title>, #new-dataset "Create new dataset").
 *  - Create new dataset: datasets-new.html (<title>Create new dataset</title>, h1#screen-title, radios input[name=mode]
 *    value empty / mix, #source-panel hidden unless mix, #source-count "(0 selected)" with text-transform none,
 *    #source-pick filled by renderPick() once the list has loaded, #screen-action "Create dataset" / "Create mixed dataset"
 *    set by applyMode(), .sticky-actions Cancel link to /datasets.html).
 *  - All feeders: data-feeders.html (<title>All feeders</title>, .df-actions a[href="/data-feeder-form.html"] "New feeder").
 *  - Feeder form: data-feeder-form.html + js/data-feeder-form.js (<title>New feeder</title>, #df-wizard-status
 *    "Step N of 5 · <label>" from WIZARD_LABELS, #df-wizard-back hidden on step 1, #df-datasets select drawn by
 *    renderDatasets() at the end of init(), #df-state and #df-duplicate hidden while the feeder is not saved; the
 *    "Save and continue" button only moves between steps (navigateWizard), it saves nothing until step 5).
 *  - Feeder runs: data-feeder-current-runs.html (<title>Current feeder runs</title>, h1 "Current runs", button to
 *    /data-feeder-past-runs.html) and data-feeder-past-runs.html (<title>Past feeder runs</title>, h1 "Past runs",
 *    buttons to /data-feeder-current-runs.html and /data-feeders.html).
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

export const SB_NEW_SEL_DATA_SUITE: SuiteDef = {
  key: 'sb-new-selenium-data',
  name: 'Test data screens walked through in Selenium',
  description: 'Journeys across the datasets and data feeder screens in a Selenium-driven browser, checking each screen does what a person expects without saving anything.',
  typeKey: 'e2eGui',
  category: 'qa',
};

const WAIT_MS = 45000;
const RULES = { viewport: { width: 1440, height: 1000 } };
const DATA_PROFILE = { profile: 'demo-identity', data: 'Sign-in as the operator the run is given; nothing is typed or saved apart from the sign-in.', source: 'environment identity' };
const PRE = 'The web console and the application are running; the operator can sign in; the worker has Chrome. Nothing needs to exist beforehand: the case saves nothing.';

/** The six form steps every Selenium case in the catalogue uses, then the console menu as the "signed in" signal. */
const SIGN_IN: CaseDef['steps'] = [
  { action: 'navigate', value: '{{web}}/', description: 'open the console', text: 'Open the Sand Bench console', expected_text: 'The sign-in page opens.' },
  { action: 'wait_for', selector: '#gate #login', timeout_ms: WAIT_MS, description: 'the sign-in form is shown', text: 'Wait for the sign-in form', expected_text: 'The sign-in form is shown.' },
  { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'operator user name', text: 'Type the operator user name', testData: 'The operator account lent to this run.' },
  { action: 'type', selector: '#gate #password', value: '{{password}}', description: 'operator password', text: 'Type the operator password', testData: 'The demo password of that account.' },
  { action: 'click', selector: '#gate #login', description: 'press Sign in', text: 'Press "Sign in"' },
  { action: 'wait_for_hidden', selector: '#gate', timeout_ms: WAIT_MS, description: 'the sign-in form goes away', text: 'Wait for the sign-in form to go away', expected_text: 'The console opens: the sign-in was accepted.' },
  { action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: WAIT_MS, description: 'the console menu is drawn', text: 'Wait for the console menu', expected_text: 'The console menu is shown, so the session is confirmed.' },
];

const C: CaseDef[] = [
  // ------------------------------------------------------------------------------------------------------------------
  {
    key: 'SB-SEL-DATA-DATASET-START-FROM-SWITCH-THEN-CANCEL',
    name: 'Choosing how a new dataset starts changes the form, and Cancel goes back to Saved datasets without creating one',
    objective: 'Walk from Saved datasets to Create new dataset, switch "Start from" to existing datasets and back to an empty dataset, and confirm the form follows each choice. Then confirm Cancel takes the person back to Saved datasets without sending the form, so no dataset is made.',
    description: 'Selenium signs in, opens {{web}}/datasets.html (title "Saved datasets") and clicks #new-dataset. On datasets-new.html (title "Create new dataset", h1#screen-title) it waits for load() to finish (renderPick() puts a <p> or <label> into #source-pick), checks the default mode: #screen-action reads "Create dataset" and #source-panel is hidden. Clicking input[name=mode][value=mix] runs applyMode(): #source-panel shows (its #source-count reads "(0 selected)", visible text only when shown) and #screen-action reads "Create mixed dataset". Clicking input[name=mode][value=empty] hides #source-panel again and the button reads "Create dataset". The Cancel link (.sticky-actions a) goes to /datasets.html without any POST. Source: datasets.html, datasets-new.html.',
    suiteKey: 'sb-new-selenium-data', testType: 'ui', method: 'selenium', severity: 'medium', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      { action: 'navigate', value: '{{web}}/datasets.html', description: 'open Saved datasets', text: 'Open the Saved datasets screen', expected_text: 'The Saved datasets screen opens.' },
      { action: 'wait_for', selector: '#new-dataset', timeout_ms: WAIT_MS, description: 'the Create new dataset button is there', text: 'Wait for the "Create new dataset" button', expected_text: 'The button is shown.' },
      { action: 'assert_title', expected: 'Saved datasets', description: 'the tab names Saved datasets', text: 'Check the browser tab', expected_text: 'The tab reads "Saved datasets".' },
      { action: 'click', selector: '#new-dataset', description: 'press Create new dataset', text: 'Press "Create new dataset"' },
      { action: 'wait_for', selector: '#source-pick p, #source-pick label', timeout_ms: WAIT_MS, description: 'the form has finished loading the existing datasets', text: 'Wait until the form has finished loading', expected_text: 'The new dataset form is ready.' },
      { action: 'assert_title', expected: 'Create new dataset', description: 'the tab names Create new dataset', text: 'Check the browser tab', expected_text: 'The tab reads "Create new dataset".' },
      { action: 'assert_selector_text', selector: '#screen-title', expected: 'Create new dataset', description: 'the heading names the screen', text: 'Read the page heading', expected_text: 'It reads "Create new dataset".' },
      { action: 'assert_selector_text', selector: '#screen-action', expected: 'Create dataset', description: 'by default the button creates an empty dataset', text: 'Read the main button', expected_text: 'It reads "Create dataset".' },
      { action: 'wait_for_hidden', selector: '#source-panel', timeout_ms: 10000, description: 'the list of datasets to copy from is not shown yet', text: 'Check the list of datasets to copy from is not shown', expected_text: 'It is not shown while "Empty dataset" is chosen.' },
      { action: 'click', selector: 'input[name="mode"][value="mix"]', description: 'choose Existing datasets', text: 'Choose "Existing datasets" under "Start from"' },
      { action: 'assert_selector_text', selector: '#source-count', expected: '(0 selected)', description: 'the list of datasets to copy from appears with nothing ticked', text: 'Check the list of datasets to copy from now shows', expected_text: 'It is shown and says "(0 selected)".' },
      { action: 'assert_selector_text', selector: '#screen-action', expected: 'Create mixed dataset', description: 'the button now builds a dataset from others', text: 'Read the main button again', expected_text: 'It now reads "Create mixed dataset".' },
      { action: 'click', selector: 'input[name="mode"][value="empty"]', description: 'choose Empty dataset again', text: 'Choose "Empty dataset" under "Start from"' },
      { action: 'wait_for_hidden', selector: '#source-panel', timeout_ms: 10000, description: 'the list of datasets to copy from goes away', text: 'Check the list of datasets to copy from goes away', expected_text: 'It is no longer shown.' },
      { action: 'assert_selector_text', selector: '#screen-action', expected: 'Create dataset', description: 'the button is back to an empty dataset', text: 'Read the main button once more', expected_text: 'It reads "Create dataset" again.' },
      { action: 'click', selector: '.sticky-actions a', description: 'press Cancel', text: 'Press "Cancel"' },
      { action: 'wait_for', selector: '#new-dataset', timeout_ms: WAIT_MS, description: 'Saved datasets is shown again', text: 'Wait for the Saved datasets screen', expected_text: 'The Saved datasets screen is shown again.' },
      { action: 'assert_title', expected: 'Saved datasets', description: 'back on Saved datasets', text: 'Check the browser tab', expected_text: 'The tab reads "Saved datasets": the form was left without being sent.' },
    ],
    timeoutSeconds: 240,
    validationRules: RULES,
    tags: ['e2e-gui', 'sand-bench', 'selenium', 'signed-in', 'auth-required', 'test-data', 'datasets', 'journey'],
    dataProfile: DATA_PROFILE,
    expected: 'The form follows each "Start from" choice, and Cancel returns to Saved datasets with nothing created.',
    commonFailureCauses: 'The first page load on a busy machine is slower than the wait; or the page script did not run, so the list of datasets to copy from is never filled in (even a failed load fills it with a message).',
  },

  // ------------------------------------------------------------------------------------------------------------------
  {
    key: 'SB-SEL-DATA-FEEDER-WIZARD-NEXT-BACK-SAVES-NOTHING',
    name: 'Moving forward and back through a new feeder\'s steps keeps it unsaved',
    objective: 'Walk from All feeders into New feeder, move from the first step to the second and back again, and confirm the screen always says which step it is on. The feeder must stay unsaved: moving between steps is not saving.',
    description: 'Selenium signs in, opens {{web}}/data-feeders.html (title "All feeders") and clicks .df-actions a[href="/data-feeder-form.html"]. On data-feeder-form.html (title "New feeder") it waits for init() to finish (renderDatasets() draws #df-datasets select; defaults() and maybeAutofill() have filled the name, so step 1 is valid). #df-wizard-status reads "Step 1 of 5 · Identify the feed" and #df-wizard-back is hidden. #df-wizard-next ("Save and continue") calls navigateWizard(2), which only validates and switches panels: status "Step 2 of 5 · Choose the data", #df-step-2 shown, #df-step-1 hidden. #df-wizard-back returns to step 1 (status again, Back hidden). #df-state and #df-duplicate stay hidden, as applyMode() shows them only once the feeder has an id. Nothing is typed, so the page is never marked changed and leaving it raises no question. Source: data-feeders.html, data-feeder-form.html, js/data-feeder-form.js.',
    suiteKey: 'sb-new-selenium-data', testType: 'ui', method: 'selenium', severity: 'medium', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      { action: 'navigate', value: '{{web}}/data-feeders.html', description: 'open All feeders', text: 'Open the All feeders screen', expected_text: 'The All feeders screen opens.' },
      { action: 'wait_for', selector: '.df-actions a[href="/data-feeder-form.html"]', timeout_ms: WAIT_MS, description: 'the New feeder button is there', text: 'Wait for the "New feeder" button', expected_text: 'The button is shown.' },
      { action: 'assert_title', expected: 'All feeders', description: 'the tab names All feeders', text: 'Check the browser tab', expected_text: 'The tab reads "All feeders".' },
      { action: 'click', selector: '.df-actions a[href="/data-feeder-form.html"]', description: 'press New feeder', text: 'Press "New feeder"' },
      { action: 'wait_for', selector: '#df-datasets select', timeout_ms: WAIT_MS, description: 'the form has finished loading', text: 'Wait until the new feeder form has finished loading', expected_text: 'The form has finished loading and is ready to use.' },
      { action: 'assert_title', expected: 'New feeder', description: 'the tab names New feeder', text: 'Check the browser tab', expected_text: 'The tab reads "New feeder".' },
      { action: 'assert_selector_text', selector: '#df-wizard-status', expected: 'Step 1 of 5 · Identify the feed', description: 'the form starts on step 1', text: 'Read the step line', expected_text: 'It reads "Step 1 of 5 · Identify the feed".' },
      { action: 'wait_for_hidden', selector: '#df-wizard-back', timeout_ms: 10000, description: 'there is no Back button on the first step', text: 'Check there is no "Back" button', expected_text: 'No "Back" button is shown on the first step.' },
      { action: 'click', selector: '#df-wizard-next', description: 'press Save and continue', text: 'Press "Save and continue"' },
      { action: 'assert_selector_text', selector: '#df-wizard-status', expected: 'Step 2 of 5 · Choose the data', description: 'the form moved to step 2', text: 'Read the step line again', expected_text: 'It reads "Step 2 of 5 · Choose the data".' },
      { action: 'wait_for_hidden', selector: '#df-step-1', timeout_ms: 10000, description: 'the first step is put away', text: 'Check the first step is put away', expected_text: 'The name and description fields are no longer shown.' },
      { action: 'wait_for_hidden', selector: '#df-state', timeout_ms: 10000, description: 'no saved-state badge: the feeder was not saved', text: 'Check the feeder is still not saved', expected_text: 'No "Draft" badge is shown, so nothing was saved.' },
      { action: 'click', selector: '#df-wizard-back', description: 'press Back', text: 'Press "Back"' },
      { action: 'assert_selector_text', selector: '#df-wizard-status', expected: 'Step 1 of 5 · Identify the feed', description: 'back on step 1', text: 'Read the step line once more', expected_text: 'It reads "Step 1 of 5 · Identify the feed" again.' },
      { action: 'wait_for_hidden', selector: '#df-step-2', timeout_ms: 10000, description: 'the second step is put away', text: 'Check the second step is put away', expected_text: 'The dataset choice is no longer shown.' },
      { action: 'wait_for_hidden', selector: '#df-wizard-back', timeout_ms: 10000, description: 'the Back button is gone again', text: 'Check the "Back" button is gone again', expected_text: 'No "Back" button is shown.' },
      { action: 'wait_for_hidden', selector: '#df-duplicate', timeout_ms: 10000, description: 'no Duplicate button: there is still no saved feeder', text: 'Check there is still no saved feeder', expected_text: 'No "Duplicate" button is shown, so the feeder is still unsaved.' },
    ],
    timeoutSeconds: 240,
    validationRules: RULES,
    tags: ['e2e-gui', 'sand-bench', 'selenium', 'signed-in', 'auth-required', 'test-data', 'data-feeders', 'journey', 'wizard'],
    dataProfile: DATA_PROFILE,
    expected: 'The step line follows each move, Back appears only after the first step, and no feeder is saved.',
    commonFailureCauses: 'The first page load on a busy machine is slower than the wait (the form waits for the datasets and external systems lists before it draws itself); or the wording of the step line was changed in js/data-feeder-form.js.',
  },

  // ------------------------------------------------------------------------------------------------------------------
  {
    key: 'SB-SEL-DATA-FEEDER-RUNS-CURRENT-PAST-ROUND-TRIP',
    name: 'Current runs and Past runs of the data feeders link to each other',
    objective: 'Walk from the current feeder runs to the past runs and back, using the buttons at the top of each screen, and confirm each screen is the one named on the button. This is how a person checks whether a feed is still sending or has already finished.',
    description: 'Selenium signs in and opens {{web}}/data-feeder-current-runs.html (title "Current feeder runs", h1#screen-title "Current runs"). It clicks .df-head .df-actions a[href="/data-feeder-past-runs.html"] ("Past runs") and checks the title "Past feeder runs" and the heading "Past runs"; it then clicks .df-head .df-actions a[href="/data-feeder-current-runs.html"] ("Current runs") and checks the current-runs title and heading again. The Past runs screen also offers .df-head .df-actions a[href="/data-feeders.html"] ("All feeders"), checked to be present. Source: data-feeder-current-runs.html, data-feeder-past-runs.html (console-screen.js sets h1#screen-title to the page\'s data-screen-title, which is the same text).',
    suiteKey: 'sb-new-selenium-data', testType: 'ui', method: 'selenium', severity: 'low', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      { action: 'navigate', value: '{{web}}/data-feeder-current-runs.html', description: 'open Current runs', text: 'Open the current feeder runs', expected_text: 'The Current runs screen opens.' },
      { action: 'wait_for', selector: '.df-head .df-actions a[href="/data-feeder-past-runs.html"]', timeout_ms: WAIT_MS, description: 'the Past runs button is there', text: 'Wait for the "Past runs" button', expected_text: 'The button is shown.' },
      { action: 'assert_title', expected: 'Current feeder runs', description: 'the tab names Current feeder runs', text: 'Check the browser tab', expected_text: 'The tab reads "Current feeder runs".' },
      { action: 'assert_selector_text', selector: '#screen-title', expected: 'Current runs', description: 'the heading names Current runs', text: 'Read the page heading', expected_text: 'It reads "Current runs".' },
      { action: 'click', selector: '.df-head .df-actions a[href="/data-feeder-past-runs.html"]', description: 'press Past runs', text: 'Press "Past runs"' },
      { action: 'wait_for', selector: '.df-head .df-actions a[href="/data-feeder-current-runs.html"]', timeout_ms: WAIT_MS, description: 'the Past runs screen shows its Current runs button', text: 'Wait for the Past runs screen', expected_text: 'The Past runs screen is shown with a "Current runs" button.' },
      { action: 'assert_title', expected: 'Past feeder runs', description: 'the tab names Past feeder runs', text: 'Check the browser tab', expected_text: 'The tab reads "Past feeder runs".' },
      { action: 'assert_selector_text', selector: '#screen-title', expected: 'Past runs', description: 'the heading names Past runs', text: 'Read the page heading', expected_text: 'It reads "Past runs".' },
      { action: 'assert_selector_count_min', selector: '.df-head .df-actions a[href="/data-feeders.html"]', value: '1', description: 'Past runs also offers All feeders', text: 'Check there is a way to all feeders', expected_text: 'An "All feeders" button is shown.' },
      { action: 'click', selector: '.df-head .df-actions a[href="/data-feeder-current-runs.html"]', description: 'press Current runs', text: 'Press "Current runs"' },
      { action: 'wait_for', selector: '.df-head .df-actions a[href="/data-feeder-past-runs.html"]', timeout_ms: WAIT_MS, description: 'Current runs is shown again', text: 'Wait for the Current runs screen', expected_text: 'The Current runs screen is shown again.' },
      { action: 'assert_title', expected: 'Current feeder runs', description: 'back on Current feeder runs', text: 'Check the browser tab', expected_text: 'The tab reads "Current feeder runs" again.' },
      { action: 'assert_selector_text', selector: '#screen-title', expected: 'Current runs', description: 'the heading names Current runs again', text: 'Read the page heading', expected_text: 'It reads "Current runs".' },
    ],
    timeoutSeconds: 240,
    validationRules: RULES,
    tags: ['e2e-gui', 'sand-bench', 'selenium', 'signed-in', 'auth-required', 'test-data', 'data-feeders', 'journey', 'navigation'],
    dataProfile: DATA_PROFILE,
    expected: 'Each button opens the screen it names, and the round trip ends back on Current runs.',
    commonFailureCauses: 'The first page load on a busy machine is slower than the wait.',
  },
];

export const SB_NEW_SEL_DATA_CASES: CaseDef[] = tagSource('sandbench-new-selenium-data-cases.ts', C);
