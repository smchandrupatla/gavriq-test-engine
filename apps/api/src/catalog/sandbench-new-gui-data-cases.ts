/**
 * Sand Bench GUI cases for the test-data screens: data feeders (All feeders, New feeder, Current runs, Past runs),
 * test stubs (the data responders: Test stubs, New stub, Stub detail, Audit) and datasets (Saved datasets, Create new
 * dataset). What each screen refuses, what it says when there is nothing to show, and what it holds back until a record
 * has been saved, in a real browser (Playwright runner).
 *
 * Product source every selector, message and label below was read from (Sand Bench build under test,
 * D:\smchandrupatla\sbe-local-stack, apps/web/public unless said otherwise):
 *  - All feeders .............. data-feeders.html + js/data-feeders.js (search box id df-search, "No feeders match these
 *                               filters."), js/sbe-list.js (empty area data-role="empty", no-match versus first-time
 *                               block), js/sbe-empty-state.js (stateFor, the first-time block markup).
 *  - New feeder ............... data-feeder-form.html + js/data-feeder-form.js (validateWizardStep, FIELD_TEXT
 *                               "This is required.", WIZARD_LABELS, loadRuns "Save feeder first", applyMode, init's
 *                               404 text), js/field-errors.js (aria-invalid marking and clearing).
 *                               API: apps/api/src/modules/registerDataFeeders.ts and dataFeeders.ts getFeeder (404
 *                               "Data feeder not found" for an id the tenant does not have).
 *  - Current / Past runs ...... data-feeder-current-runs.html, data-feeder-past-runs.html + js/data-feeder-runs.js
 *                               (search box id df-runs-search, empty texts, status "N past runs shown."); API listRuns in
 *                               apps/api/src/modules/dataFeederRunner.ts answers an empty list for an unknown feeder.
 *  - New stub ................. data-responder-form.html + js/data-responder-form.js (validateWizardStep, a wizard tab
 *                               moves without saving, renderRevisionStatus, loadConsumerStatus) and
 *                               js/data-responder-wizard-model.js (TECH_CARDS, stepStatus).
 *  - Stub detail .............. data-responder-detail.html + js/data-responder-detail.js (no id / 404 texts);
 *                               API getStub in apps/api/src/modules/dataResponders.ts (404 for an unknown id).
 *  - Stub audit ............... data-responder-audit.html + js/data-responder-audit.js and
 *                               js/data-responder-audit-model.js (loadSummary "No events."); API
 *                               apps/api/src/modules/registerAudit.ts (administrator only, dateFrom/dateTo).
 *  - Saved datasets ........... datasets.html (updateSelCount switches the bulk buttons off while nothing is ticked).
 *  - Create new dataset ....... datasets-new.html (submit handler: "Name is required.", "Pick at least one dataset to
 *                               build from.", ?from= "Some linked datasets no longer exist and were left out.").
 * Page titles and headings also agree with apps/api/src/catalog/sandbench-page-baseline.ts.
 *
 * Rules these cases keep:
 *  - Nothing is saved. Every form case stops before its Save / Create button does anything, or the screen refuses
 *    before any request is sent; the other cases only read. So there is nothing to remove afterwards and no name that
 *    could clash between runs (a browser case has no per-run random value).
 *  - The feeder and stub forms ask "leave the page?" once edited, so no case opens another page after editing one.
 *  - Ids that cannot exist ("does-not-exist") are used only as "nothing there" probes.
 *  - Every wait is for something a reader can see or the screen's own "ready" signal; there is no fixed sleep.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

export const SB_NEW_GUI_DATA_SUITE: SuiteDef = {
  key: 'sb-new-gui-data',
  name: 'Test data screens: feeders, test stubs and datasets refuse, explain and wait as they should',
  description:
    'Browser checks of the screens where a person plans data feeders, sets up test stubs and builds datasets: what each form refuses, what each list says when nothing matches, and what is held back until a record is saved. Nothing is saved by these checks.',
  typeKey: 'e2eGui',
  category: 'qa',
};

type Step = Record<string, unknown>;

/** How long a step waits for something to appear before giving up. */
const WAIT_MS = 45000;
/** The console itself (sign-in page, menu, first screen) can take much longer to open on a busy machine. */
const CONSOLE_WAIT_MS = 90000;

const UI_RULES = { browser: 'chromium', viewport: { width: 1440, height: 1000 } };

// ---- step builders: what is done / what should happen / data used --------------------------------------------------
const open = (path: string, screen: string): Step => ({
  action: 'navigate', value: `{{web}}${path}`, description: `open ${path}`,
  text: `Open the ${screen} screen`, expected_text: 'The screen starts to load.',
});
const see = (selector: string, text: string, expected_text: string, description: string, state?: 'attached' | 'detached' | 'hidden', timeout_ms: number = WAIT_MS): Step => ({
  action: 'wait_for', selector, ...(state ? { state } : {}), timeout_ms, description, text, expected_text,
});
const gone = (selector: string, text: string, expected_text: string, description: string): Step => ({
  action: 'wait_for_hidden', selector, timeout_ms: WAIT_MS, description, text, expected_text,
});
/**
 * The first match contains this text (exact case). The wanted text goes in must_contain: the runner reads must_contain
 * before expected, and the Drills screen may rewrite expected into a sentence (apps/worker/src/runners/playwright.ts).
 */
const reads = (selector: string, must_contain: string, text: string, expected_text: string, description: string): Step => ({
  action: 'assert_selector_text', selector, must_contain, description, text, expected_text,
});
const press = (selector: string, text: string, expected_text: string, description: string): Step => ({
  action: 'click', selector, description, text, expected_text,
});
const fill = (selector: string, value: string, text: string, testData: string, description: string): Step => ({
  action: 'type', selector, value, description, text, expected_text: 'The box takes what was typed.', testData,
});
const hasAttr = (selector: string, attribute: string, text: string, expected_text: string, description: string): Step => ({
  action: 'assert_attribute_exists', selector, value: attribute, description, text, expected_text,
});
const attrHas = (selector: string, attribute: string, must_contain: string, text: string, expected_text: string, description: string): Step => ({
  action: 'assert_attribute', selector, value: attribute, must_contain, description, text, expected_text,
});
const pageSays = (words: string, text: string, expected_text: string, description: string): Step => ({
  action: 'assert_text', must_contain: words, description, text, expected_text,
});
/** The browser tab title, so a fallback page that happens to carry a similar heading cannot pass. */
const tabTitle = (title: string): Step => ({
  action: 'assert_title', must_contain: title, description: `the browser tab title contains "${title}"`,
  text: 'Check the title of the browser tab', expected_text: `The tab title contains "${title}".`,
});

// ---- shared openings -----------------------------------------------------------------------------------------------
/** Sign in as the operator this run was given; the worker reuses its saved session when it has one. */
const SIGN_IN: Step[] = [
  {
    action: 'sign_in', value: '{{username}}', expected: '{{password}}', timeout_ms: CONSOLE_WAIT_MS,
    description: 'sign in as the demo operator (uses the worker session cache when possible)',
    text: 'Sign in as the demo operator', expected_text: 'The sign-in is accepted.', testData: 'The demo operator and the demo password.',
  },
  see('.opsc-sidebar', 'Wait until the console menu appears', 'The console menu is shown, so the operator is signed in.', 'the console menu is shown: the application confirmed the session', undefined, CONSOLE_WAIT_MS),
];
/** Sign in as the administrator (the stub audit trail is for administrators only). */
const ADMIN_SIGN_IN: Step[] = [
  {
    action: 'sign_in', value: '{{admin_username}}', expected: '{{admin_password}}', timeout_ms: CONSOLE_WAIT_MS,
    description: 'sign in as the administrator (uses the worker session cache when possible)',
    text: 'Sign in as the administrator', expected_text: 'The sign-in is accepted.', testData: 'The administrator and the administrator password.',
  },
  see('.opsc-sidebar', 'Wait until the console menu appears', 'The console menu is shown, so the administrator is signed in.', 'the console menu is shown: the application confirmed the session', undefined, CONSOLE_WAIT_MS),
];

/**
 * Open New feeder and wait until it is ready. The form's start-up (js/data-feeder-form.js init) fills in a suggested
 * name, then draws the "Save feeder first" button and asks for a preview of the send plan in the same moment; the
 * case then waits until that preview has answered, because a preview that answers later clears every field message.
 */
const OPEN_NEW_FEEDER: Step[] = [
  open('/data-feeder-form.html', 'New feeder'),
  see('h1:visible:has-text("feeder")', 'Wait until the page heading is shown', 'The New feeder screen is on display.', 'the page heading is visible'),
  tabTitle('New feeder'),
  see('#df-send-actions button', 'Wait until the form has finished starting', 'The form is ready to use.', 'init() has run: loadRuns() drew the start button for an unsaved feeder', 'attached'),
  see('#df-plan-status:has-text("Updating plan")', 'Wait until the send plan preview has finished updating', 'The plan preview is no longer updating.', 'the first plan preview has answered (or was never needed because there are no datasets)', 'detached'),
];

/** Open New stub and wait until its four "what to simulate" cards are drawn (the form has finished starting). */
const OPEN_NEW_STUB: Step[] = [
  open('/data-responder-form.html', 'New stub'),
  see('h1:visible:has-text("New stub")', 'Wait until the page heading "New stub" is shown', 'The New stub screen is on display.', 'the page heading is visible'),
  tabTitle('New stub'),
  see('label.df-tech-card[data-tech="kafka"].is-selected', 'Wait until the choice of what to simulate is shown, with "Kafka topic" chosen', 'The four cards are shown and "Kafka topic" is the one chosen.', 'init() has run and drawn the technology cards; Kafka is the default', 'attached'),
];

/** Open Create new dataset and wait until it has loaded the datasets it could build from. */
const OPEN_NEW_DATASET = (path: string = '/datasets-new.html'): Step[] => [
  open(path, 'Create new dataset'),
  see('h1:visible:has-text("Create new dataset")', 'Wait until the page heading "Create new dataset" is shown', 'The Create new dataset screen is on display.', 'the page heading is visible'),
  tabTitle('Create new dataset'),
  see('#source-pick > *', 'Wait until the form has loaded the existing datasets', 'The form is ready to use.', 'load() has finished and renderPick() has filled the source list (rows, "none yet" or a load error)', 'attached'),
];

const PRE = 'The web console and the application are running; the demo operator can sign in and may read the test data screens (feeders, test stubs, datasets). No other test case has to run first.';
const ADMIN_PRE = 'The web console and the application are running; the administrator can sign in. No other test case has to run first.';
const NOTHING_SAVED: CaseDef['dataProfile'] = {
  profile: 'typed-form-input (nothing saved)',
  data: 'Words typed into the form by the test. The form is never saved, so nothing is stored.',
  source: 'Fixed sample words written in the case; no record of the application is used or changed.',
};
const READ_ONLY: CaseDef['dataProfile'] = {
  profile: 'none (read-only)',
  data: 'No input data; the screen is opened and read as the signed-in user.',
  source: 'n/a',
};
const NO_SUCH_RECORD: CaseDef['dataProfile'] = {
  profile: 'none (read-only)',
  data: 'An address that names a record that cannot exist ("does-not-exist").',
  source: 'Fixed text written in the case; no record of the application is used or changed.',
};
const NO_MATCH_WORDS = 'qqzz-no-such-entry-qqzz';

const TAGS = ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'test-data'];

const C: CaseDef[] = [
  // ==================================================================================================================
  // Data feeders
  // ==================================================================================================================
  {
    key: 'SB-GUI-DATA-FEEDER-NAME-REQUIRED',
    name: 'New feeder will not leave its first step without a name, then moves on once one is typed',
    objective:
      'Check that the New feeder form will not let a person leave its first step with the name left empty: it says "This is required.", marks the box and stays on step 1, and moves on to step 2 as soon as a name is typed.',
    description:
      'Sign in, open {{web}}/data-feeder-form.html, wait for init (#df-send-actions button attached) and for the first plan preview to settle (#df-plan-status no longer "Updating plan…"; a later preview reply would clear #err-name). Empty #df-name (it holds the suggested name) and press #df-wizard-next: validateWizardStep(1) shows #err-name "This is required.", #df-name gets aria-invalid="true", #df-wizard-status stays "Step 1 of 5 · Identify the feed" and #df-step-2 stays hidden. Type a name: field-errors.js removes aria-invalid. Press Next again: #df-wizard-status reads "Step 2 of 5 · Choose the data" and the "Messages" section is shown (moving to step 2 checks only the name). The form is never saved. Source: data-feeder-form.html, js/data-feeder-form.js, js/field-errors.js.',
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_NEW_FEEDER,
      reads('#df-wizard-status', 'Step 1 of 5', 'Check the form starts on its first step', 'The step line reads "Step 1 of 5".', 'the wizard starts on step 1'),
      fill('#df-name', '', 'Empty the "Name" box', 'Nothing: the box is cleared.', 'remove the name the form suggested'),
      press('#df-wizard-next', 'Press "Save and continue" with the name left empty', 'The form refuses to move on.', 'try to leave step 1 without a name'),
      see('#err-name:has-text("This is required.")', 'Wait for the form to say why it did not move on', 'The message "This is required." appears under the Name box.', 'the refusal message is shown'),
      reads('#err-name', 'This is required.', 'Read the message under the Name box', 'It reads "This is required."', 'the message is the one the form defines for an empty required box'),
      see('#df-name[aria-invalid="true"]', 'Check the Name box is marked as needing attention', 'The box is flagged as not valid.', 'the offending box is marked', 'attached'),
      reads('#df-wizard-status', 'Step 1 of 5 · Identify the feed', 'Check the form stayed on its first step', 'The step line still reads "Step 1 of 5 · Identify the feed".', 'the wizard did not advance'),
      gone('#df-step-2', 'Check the second step is still not shown', 'The "Choose the data" step stays hidden.', 'step 2 panel is hidden'),
      fill('#df-name', 'Overnight trickle check', 'Type a name into the "Name" box', 'The name "Overnight trickle check".', 'give the feeder a name'),
      see('#df-name[aria-invalid="true"]', 'Check the Name box is no longer marked', 'The "needs attention" mark goes away once something is typed.', 'field-errors.js clears the mark on input', 'detached'),
      press('#df-wizard-next', 'Press "Save and continue" again', 'This time the form moves on.', 'leave step 1 with a name'),
      see('#df-wizard-status:has-text("Step 2 of 5")', 'Wait until the step line reads "Step 2 of 5"', 'The "Choose the data" step is shown.', 'the wizard advanced to step 2'),
      reads('#df-wizard-status', 'Step 2 of 5 · Choose the data', 'Read the step line', 'It reads "Step 2 of 5 · Choose the data".', 'the step label names the data step'),
      see('#df-step-2 h2:visible:has-text("Messages")', 'Check the "Messages" section is on screen', 'The section for choosing datasets is shown.', 'the step 2 panel is visible'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'data-feeders', 'refusal', 'negative'],
    dataProfile: NOTHING_SAVED,
    expected: 'The first step refuses an empty name with "This is required." and moves on once a name is typed.',
    commonFailureCauses: 'The send plan preview answering after the click clears the message; the case waits for it first. A changed message text in js/data-feeder-form.js.',
  },
  {
    key: 'SB-GUI-DATA-FEEDER-NEW-CANNOT-START',
    name: 'A feeder that has not been saved cannot be started, duplicated or archived',
    objective:
      'Check that a brand-new feeder offers no way to send anything before it is saved: its start button reads "Save feeder first" and is switched off, the form explains that runs use the saved settings, and Duplicate, Archive and the activity history are not offered yet.',
    description:
      'Sign in, open {{web}}/data-feeder-form.html and wait for init. loadRuns() for a feeder with no id draws one disabled button "Save feeder first" in #df-send-actions and the hint "Save the feeder first to enable Run now, Immediate or Run later." (both sit on step 4, so the button is read from the page, not clicked). applyMode() for an unsaved feeder sets the heading to "New data feeder" and hides #df-duplicate, #df-archive and #df-activity-card; #df-wizard-back is hidden on step 1. Nothing is typed or saved. Source: data-feeder-form.html, js/data-feeder-form.js (loadRuns, applyMode, setWizardStep).',
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_NEW_FEEDER,
      reads('#screen-title', 'New data feeder', 'Read the page heading', 'It reads "New data feeder".', 'applyMode() names an unsaved feeder (#screen-title is the page h1)'),
      reads('#df-send-actions button', 'Save feeder first', 'Read the start button in the "Start this feeder" area', 'It reads "Save feeder first".', 'the only start control for an unsaved feeder'),
      hasAttr('#df-send-actions button', 'disabled', 'Check the start button is switched off', 'The button cannot be pressed.', 'the start control is disabled'),
      pageSays('Save the feeder first to enable Run now, Immediate or Run later.', 'Check the form explains why nothing can be started yet', 'The form says the feeder must be saved before it can run.', 'the hint under the start button'),
      hasAttr('#df-duplicate', 'hidden', 'Check there is no Duplicate button yet', 'Duplicate is not offered.', 'duplicate is hidden for an unsaved feeder'),
      hasAttr('#df-archive', 'hidden', 'Check there is no Archive button yet', 'Archive is not offered.', 'archive is hidden for an unsaved feeder'),
      hasAttr('#df-activity-card', 'hidden', 'Check the activity history is not shown yet', 'There is no history section, as nothing has happened to this feeder.', 'the activity card is hidden until the feeder has an id'),
      hasAttr('#df-wizard-back', 'hidden', 'Check there is no Back button on the first step', 'Back is not offered on step 1.', 'back is hidden on step 1'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'data-feeders'],
    dataProfile: READ_ONLY,
    expected: 'The unsaved feeder shows a switched-off "Save feeder first" button and offers no Duplicate, Archive or history.',
  },
  {
    key: 'SB-GUI-DATA-FEEDER-UNKNOWN-ID-EXPLAINED',
    name: 'Opening a feeder that does not exist says so instead of showing an empty form',
    objective:
      'Check that following a link to a feeder that does not exist tells the person plainly that the feeder does not exist, and does not pretend it is a feeder by offering Duplicate, Archive or its history.',
    description:
      'Sign in, open {{web}}/data-feeder-form.html?id=does-not-exist. init() asks for the feeder; the application answers not found (registerDataFeeders.ts GET /api/v1/data-feeders/:id, getFeeder throws notFound), so #df-status reads "This feeder does not exist (it may be another tenant’s)." and init stops before applyMode(): #df-duplicate, #df-archive and #df-activity-card keep their hidden attribute. Source: js/data-feeder-form.js init(), apps/api/src/modules/dataFeeders.ts getFeeder.',
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      open('/data-feeder-form.html?id=does-not-exist', 'feeder'),
      see('h1:visible:has-text("feeder")', 'Wait until the page heading is shown', 'The feeder screen is on display.', 'the page heading is visible'),
      tabTitle('feeder'),
      see('#df-status:has-text("This feeder does not exist")', 'Wait for the screen to say what it found', 'A message says the feeder does not exist.', 'init() reported the not-found answer'),
      reads('#df-status', 'This feeder does not exist', 'Read the message at the top of the form', 'It says the feeder does not exist and may belong to another tenant.', 'the status line carries the not-found text'),
      hasAttr('#df-duplicate', 'hidden', 'Check Duplicate is not offered', 'There is no Duplicate button.', 'duplicate stays hidden'),
      hasAttr('#df-archive', 'hidden', 'Check Archive is not offered', 'There is no Archive button.', 'archive stays hidden'),
      hasAttr('#df-activity-card', 'hidden', 'Check no history is shown', 'There is no activity section.', 'the activity card stays hidden'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'data-feeders', 'not-found', 'negative'],
    dataProfile: NO_SUCH_RECORD,
    expected: 'The form says "This feeder does not exist" and offers no actions on it.',
  },
  {
    key: 'SB-GUI-DATA-FEEDER-LIST-SEARCH-NO-MATCH',
    name: 'Searching All feeders for words no feeder has says plainly that nothing matches',
    objective:
      'Check that when a person searches the list of feeders for words that match nothing, the list says "No feeders match these filters." rather than looking broken or empty, whether or not any feeders exist yet.',
    description:
      `Sign in, open {{web}}/data-feeders.html, wait for the list (js/data-feeders.js gives its search box the id df-search once js/sbe-list.js has mounted it). Type "${NO_MATCH_WORDS}": a search is a filter, so js/sbe-empty-state.js stateFor answers "nomatch" and the empty area (#df-list [data-role="empty"], unhidden by renderTable when no row is shown) reads "No feeders match these filters." whether or not the tenant has feeders. Clearing the search is deliberately not checked: when the tenant holds only archived feeders the default "Current" view still shows none, and stateFor then keeps the same no-match text (pool > 0), so that check would depend on what other cases left behind. Source: data-feeders.html, js/data-feeders.js, js/sbe-list.js paintEmpty/renderTable, js/sbe-empty-state.js.`,
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'low', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      open('/data-feeders.html', 'All feeders'),
      see('h1:visible:has-text("All feeders")', 'Wait until the page heading "All feeders" is shown', 'The All feeders screen is on display.', 'the page heading is visible'),
      tabTitle('All feeders'),
      see('#df-search', 'Wait until the search box above the list is shown', 'The list of feeders has loaded.', 'the list framework mounted after the feeders loaded'),
      fill('#df-search', NO_MATCH_WORDS, 'Type words no feeder has into the search box', `The words "${NO_MATCH_WORDS}".`, 'search for something that cannot match'),
      see('#df-list [data-role="empty"]:has-text("No feeders match these filters.")', 'Wait for the list to say nothing matches', 'The list says "No feeders match these filters."', 'the no-match note is shown'),
      reads('#df-list [data-role="empty"]', 'No feeders match these filters.', 'Read the message in place of the list', 'It reads "No feeders match these filters."', 'the note is the list\'s own no-match text'),
      gone('#df-list table', 'Check no table of feeders is shown under the message', 'There is no table, only the message.', 'renderTable hides the table when no row is shown'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'data-feeders', 'search', 'empty-state'],
    dataProfile: { profile: 'typed-search (nothing saved)', data: `The search words "${NO_MATCH_WORDS}".`, source: 'Fixed text written in the case.' },
    expected: 'A search with no hits shows "No feeders match these filters." in place of the table.',
  },
  {
    key: 'SB-GUI-DATA-FEEDER-CURRENT-RUNS-SEARCH-NO-MATCH',
    name: 'Searching Current runs for words no run has says no current runs match',
    objective:
      'Check that the Current runs screen, which lists feeder runs that are sending or waiting to start, tells the person "No current runs match these filters." when their search matches nothing, and that it offers a way across to the Past runs screen.',
    description:
      `Sign in, open {{web}}/data-feeder-current-runs.html, wait for the search box (#df-runs-search, set by js/data-feeder-runs.js) and the status line "N current runs shown.". Type "${NO_MATCH_WORDS}": the empty area (#df-runs-list [data-role="empty"]) reads "No current runs match these filters." with or without runs in the tenant (a search always counts as a filter). The header link to Past runs points at /data-feeder-past-runs.html. Source: data-feeder-current-runs.html, js/data-feeder-runs.js, js/sbe-list.js.`,
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'low', priority: 'p3',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      open('/data-feeder-current-runs.html', 'Current runs'),
      see('h1:visible:has-text("Current runs")', 'Wait until the page heading "Current runs" is shown', 'The Current runs screen is on display.', 'the page heading is visible'),
      tabTitle('Current feeder runs'),
      see('#df-runs-status:has-text("shown.")', 'Wait until the screen says how many current runs it shows', 'A line such as "0 current runs shown." appears.', 'the runs have loaded and render() wrote "N current runs shown." (the page starts with "Loading current runs…", so the wait is on "shown.")'),
      see('#df-runs-search', 'Wait until the search box above the list is shown', 'The search box is ready.', 'the list framework mounted'),
      fill('#df-runs-search', NO_MATCH_WORDS, 'Type words no run has into the search box', `The words "${NO_MATCH_WORDS}".`, 'search for something that cannot match'),
      see('#df-runs-list [data-role="empty"]:has-text("No current runs match these filters.")', 'Wait for the list to say nothing matches', 'The list says "No current runs match these filters."', 'the no-match note is shown'),
      reads('#df-runs-list [data-role="empty"]', 'No current runs match these filters.', 'Read the message in place of the list', 'It reads "No current runs match these filters."', 'the note is the current-runs no-match text'),
      attrHas('a.opsc-btn:has-text("Past runs")', 'href', '/data-feeder-past-runs.html', 'Check the "Past runs" button leads to the Past runs screen', 'The button points at the Past runs screen.', 'the header link goes to past runs'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'data-feeders', 'feeder-runs', 'search', 'empty-state'],
    dataProfile: { profile: 'typed-search (nothing saved)', data: `The search words "${NO_MATCH_WORDS}".`, source: 'Fixed text written in the case.' },
    expected: 'A search with no hits shows "No current runs match these filters."; the Past runs link is offered.',
  },
  {
    key: 'SB-GUI-DATA-FEEDER-PAST-RUNS-UNKNOWN-FEEDER-EMPTY',
    name: 'Past runs for a feeder with no history shows the welcome note, and its button opens All feeders',
    objective:
      'Check that asking for the past runs of a feeder that has never run (here, one that does not exist) shows "0 past runs shown." and a friendly note "No past runs yet" with a button back to All feeders, and that the button really opens the All feeders screen.',
    description:
      'Sign in, open {{web}}/data-feeder-past-runs.html?feederId=does-not-exist. js/data-feeder-runs.js asks for that feeder\'s runs (an empty list: listRuns in dataFeederRunner.ts filters by feeder_id) and the feeder itself (not found, ignored). No search or filter is set, so stateFor answers "first" and the empty area shows the first-time block: data-role="empty-state", data-state="first", heading "No past runs yet" and a link "Open All feeders" to /data-feeders.html; #df-runs-status reads "0 past runs shown.". Press the link: the All feeders screen opens (heading and tab title). Source: data-feeder-past-runs.html, js/data-feeder-runs.js, js/sbe-empty-state.js block().',
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'low', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      open('/data-feeder-past-runs.html?feederId=does-not-exist', 'Past runs'),
      see('h1:visible:has-text("Past runs")', 'Wait until the page heading "Past runs" is shown', 'The Past runs screen is on display.', 'the page heading is visible'),
      tabTitle('Past feeder runs'),
      see('#df-runs-status:has-text("0 past runs shown.")', 'Wait until the screen says how many past runs it found', 'It says "0 past runs shown."', 'the runs have loaded: none'),
      see('#df-runs-list [data-role="empty-state"][data-state="first"]', 'Check the welcome note is shown in place of the list', 'A note is shown instead of an empty table.', 'the first-time block is drawn'),
      reads('#df-runs-list [data-role="empty-state"] h3', 'No past runs yet', 'Read the heading of the note', 'It reads "No past runs yet".', 'the first-time title for past runs'),
      reads('#df-runs-list [data-role="empty-state"] a.gq-empty-cta', 'Open All feeders', 'Read the button in the note', 'It reads "Open All feeders".', 'the first-time action'),
      press('#df-runs-list [data-role="empty-state"] a.gq-empty-cta', 'Press "Open All feeders"', 'The All feeders screen opens.', 'follow the first-time action'),
      see('h1:visible:has-text("All feeders")', 'Wait until the page heading "All feeders" is shown', 'The All feeders screen is on display.', 'the link led to the feeder list'),
      tabTitle('All feeders'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'data-feeders', 'feeder-runs', 'empty-state'],
    dataProfile: NO_SUCH_RECORD,
    expected: 'Past runs says "0 past runs shown." with a "No past runs yet" note whose button opens All feeders.',
  },

  // ==================================================================================================================
  // Test stubs (data responders)
  // ==================================================================================================================
  {
    key: 'SB-GUI-DATA-STUB-NAME-REQUIRED',
    name: 'New stub will not open its second step without a name, and once named it asks for the stub to be saved first',
    objective:
      'Check that the New stub form will not let a person jump to "When it triggers" with the stub name left empty, saying "This is required.", and that once a name is typed the step opens but explains the stub must be saved on step 1 before rules can be added.',
    description:
      'Sign in, open {{web}}/data-responder-form.html and wait for the technology cards (Kafka chosen). With #dr-name empty press the wizard tab #dr-wizard-tab-2: navigateWizard(2) runs validateWizardStep(1), which shows #err-name "This is required.", marks #dr-name aria-invalid="true" and leaves #dr-wizard-status at "Step 1 of 4 · What to simulate (Kafka topic)". A tab moves without saving, so after typing a name the same tab opens step 2: #dr-wizard-status "Step 2 of 4 · When it triggers", #dr-rev-status "Save the stub on step 1 first." and the "Run dry run" button stays hidden (renderRevisionStatus with no id). Nothing is sent to the application. Source: data-responder-form.html, js/data-responder-form.js, js/data-responder-wizard-model.js stepStatus.',
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_NEW_STUB,
      reads('#dr-wizard-status', 'Step 1 of 4 · What to simulate (Kafka topic)', 'Check the form starts on its first step', 'The step line reads "Step 1 of 4 · What to simulate (Kafka topic)".', 'the wizard starts on step 1 with Kafka'),
      press('#dr-wizard-tab-2', 'Press the "When it triggers" tab with the stub name left empty', 'The form refuses to move on.', 'try to reach step 2 without a name'),
      see('#err-name:has-text("This is required.")', 'Wait for the form to say why it did not move on', 'The message "This is required." appears under the Stub name box.', 'the refusal message is shown'),
      reads('#err-name', 'This is required.', 'Read the message under the Stub name box', 'It reads "This is required."', 'the message is the one the form defines for an empty name'),
      see('#dr-name[aria-invalid="true"]', 'Check the Stub name box is marked as needing attention', 'The box is flagged as not valid.', 'the offending box is marked', 'attached'),
      reads('#dr-wizard-status', 'Step 1 of 4', 'Check the form stayed on its first step', 'The step line still reads "Step 1 of 4".', 'the wizard did not advance'),
      fill('#dr-name', 'Screening reply check', 'Type a name into the "Stub name" box', 'The name "Screening reply check".', 'give the stub a name'),
      press('#dr-wizard-tab-2', 'Press the "When it triggers" tab again', 'This time the step opens.', 'reach step 2 with a name (a tab does not save)'),
      see('#dr-wizard-status:has-text("Step 2 of 4")', 'Wait until the step line reads "Step 2 of 4"', 'The "When it triggers" step is shown.', 'the wizard moved to step 2'),
      reads('#dr-wizard-status', 'Step 2 of 4 · When it triggers', 'Read the step line', 'It reads "Step 2 of 4 · When it triggers".', 'the step label'),
      see('#dr-rev-status:has-text("Save the stub on step 1 first.")', 'Check the step asks for the stub to be saved first', 'It says "Save the stub on step 1 first."', 'renderRevisionStatus for an unsaved stub'),
      gone('#dr-dry-run-run', 'Check the "Run dry run" button is not offered', 'There is no dry-run button until the stub is saved.', 'the dry-run button is hidden without an id'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'data-responders', 'test-stubs', 'refusal', 'negative'],
    dataProfile: NOTHING_SAVED,
    expected: 'The empty name is refused with "This is required."; once named, step 2 opens and says "Save the stub on step 1 first."',
  },
  {
    key: 'SB-GUI-DATA-STUB-UNSAVED-ACTIVATE-STEP-WAITS',
    name: 'The "Try it and activate" step of an unsaved stub says to save the stub first and offers no Next button',
    objective:
      'Check that a person who jumps straight to the last step of a new, unsaved stub is told "Save the stub first." instead of being offered to activate something that does not exist yet, and that the last step has a Back button but no Next button.',
    description:
      'Sign in, open {{web}}/data-responder-form.html, wait for the technology cards, type a stub name and press #dr-wizard-tab-4. Only step 1 is checked (a name is present), so the wizard opens step 4 without saving: #dr-wizard-status "Step 4 of 4 · Try it & activate", loadConsumerStatus() with no id writes "Save the stub first." into #dr-consumer-status and empties #dr-activation-actions; setWizardStep hides #dr-wizard-next on step 4 and shows #dr-wizard-back. Nothing is sent to the application. Source: js/data-responder-form.js (navigateWizard, loadConsumerStatus, setWizardStep).',
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_NEW_STUB,
      fill('#dr-name', 'Activation wait check', 'Type a name into the "Stub name" box', 'The name "Activation wait check".', 'give the stub a name so the wizard may move'),
      press('#dr-wizard-tab-4', 'Press the "Try it & activate" tab', 'The last step opens without saving anything.', 'jump to step 4'),
      see('#dr-wizard-status:has-text("Step 4 of 4")', 'Wait until the step line reads "Step 4 of 4"', 'The "Try it & activate" step is shown.', 'the wizard moved to step 4'),
      see('#dr-consumer-status:has-text("Save the stub first.")', 'Check the step asks for the stub to be saved first', 'It says "Save the stub first."', 'loadConsumerStatus for an unsaved stub'),
      reads('#dr-consumer-status', 'Save the stub first.', 'Read the message above the activation buttons', 'It reads "Save the stub first."', 'the consumer status line'),
      gone('#dr-wizard-next', 'Check there is no Next button on the last step', 'Next is not offered.', 'next is hidden on step 4'),
      see('#dr-wizard-back:visible', 'Check the Back button is offered', 'A Back button is shown.', 'back is visible after step 1'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'data-responders', 'test-stubs'],
    dataProfile: NOTHING_SAVED,
    expected: 'Step 4 of an unsaved stub says "Save the stub first." and shows Back but not Next.',
  },
  {
    key: 'SB-GUI-DATA-STUB-TECHNOLOGY-CHOICE-CHANGES-FIELDS',
    name: 'Choosing what a new stub simulates changes the fields it asks for',
    objective:
      'Check that on a new stub, choosing "API endpoint" removes the connection and topic boxes and explains there is nothing to set up there, and that choosing "IBM MQ queue" brings the connection back and asks for an input queue instead of a topic.',
    description:
      'Sign in, open {{web}}/data-responder-form.html, wait for the cards. Press the card label.df-tech-card[data-tech="api"]: its radio change sets #dr-technology to api, applyTechnologyFields() hides #dr-kafka-fields and shows #dr-api-fields-hint, and #dr-wizard-status reads "Step 1 of 4 · What to simulate (API endpoint)"; #dr-intro says the stub answers HTTP calls. Press label.df-tech-card[data-tech="mq"]: #dr-kafka-fields is shown again, #dr-topic-label reads "Input queue" and the status reads "(IBM MQ queue)". Nothing is saved. Source: js/data-responder-form.js (renderTechCards, applyTechnologyFields, the technology change handler), js/data-responder-wizard-model.js TECH_CARDS.',
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'low', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_NEW_STUB,
      see('#dr-kafka-fields:visible', 'Check the connection and topic boxes are shown for Kafka', 'The Connection and Input topic boxes are on screen.', 'kafka shows the connection fields'),
      press('label.df-tech-card[data-tech="api"]', 'Choose the "API endpoint" card', 'API endpoint becomes the chosen card.', 'switch the technology to API'),
      see('#dr-wizard-status:has-text("(API endpoint)")', 'Wait until the step line names the API endpoint', 'The step line reads "Step 1 of 4 · What to simulate (API endpoint)".', 'setWizardStep re-labelled step 1'),
      gone('#dr-kafka-fields', 'Check the connection and topic boxes have gone', 'There is no Connection or topic box for an API stub.', 'applyTechnologyFields hid the kafka fields'),
      see('#dr-api-fields-hint:visible', 'Check the form explains there is nothing to set up here', 'A note says an API stub has nothing to configure on this step.', 'the API hint is shown'),
      reads('#dr-intro', 'This stub answers HTTP calls', 'Read the introduction under the heading', 'It says the stub answers HTTP calls.', 'introFor(api) for an unsaved stub'),
      press('label.df-tech-card[data-tech="mq"]', 'Choose the "IBM MQ queue" card', 'IBM MQ queue becomes the chosen card.', 'switch the technology to MQ'),
      see('#dr-wizard-status:has-text("(IBM MQ queue)")', 'Wait until the step line names the IBM MQ queue', 'The step line reads "Step 1 of 4 · What to simulate (IBM MQ queue)".', 'setWizardStep re-labelled step 1'),
      see('#dr-kafka-fields:visible', 'Check the connection box is back', 'The Connection box is shown again.', 'mq shows the connection fields'),
      reads('#dr-topic-label', 'Input queue', 'Read the label of the box for where it listens', 'It reads "Input queue".', 'the listens-on label follows the technology'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'data-responders', 'test-stubs'],
    dataProfile: NOTHING_SAVED,
    expected: 'API endpoint hides the connection and topic boxes; IBM MQ queue brings them back and asks for an input queue.',
  },
  {
    key: 'SB-GUI-DATA-STUB-DETAIL-WITHOUT-ID',
    name: 'Opening the stub detail screen without choosing a stub explains where to pick one',
    objective:
      'Check that opening the stub detail screen without naming a stub does not show an empty or broken page, but says "No stub id in the URL. Open a stub from All stubs." and keeps the stub tabs hidden.',
    description:
      'Sign in, open {{web}}/data-responder-detail.html with no query. js/data-responder-detail.js finds no id, writes "No stub id in the URL. Open a stub from All stubs." into #dr-status and never loads: #dr-tabs and #dr-summary keep their hidden attribute and the heading stays "Stub detail" (set from data-screen-title by js/console-screen.js). Source: data-responder-detail.html, js/data-responder-detail.js.',
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'low', priority: 'p3',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      open('/data-responder-detail.html', 'Stub detail'),
      see('h1:visible:has-text("Stub detail")', 'Wait until the page heading "Stub detail" is shown', 'The Stub detail screen is on display.', 'the page heading is visible'),
      tabTitle('Stub detail'),
      see('#dr-status:has-text("No stub id in the URL")', 'Wait for the screen to explain what is missing', 'A message says no stub was named.', 'the no-id message is shown'),
      reads('#dr-status', 'No stub id in the URL. Open a stub from All stubs.', 'Read the message', 'It reads "No stub id in the URL. Open a stub from All stubs."', 'the exact no-id text'),
      hasAttr('#dr-tabs', 'hidden', 'Check the stub tabs are not shown', 'There are no Overview, Rules or other tabs.', 'tabs stay hidden'),
      hasAttr('#dr-summary', 'hidden', 'Check the "is it working?" summary is not shown', 'There is no summary box.', 'summary stays hidden'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'data-responders', 'test-stubs', 'negative'],
    dataProfile: READ_ONLY,
    expected: 'The screen says "No stub id in the URL. Open a stub from All stubs." and shows no tabs.',
  },
  {
    key: 'SB-GUI-DATA-STUB-DETAIL-UNKNOWN-ID',
    name: 'Opening a test stub that does not exist says so and shows none of its tabs',
    objective:
      'Check that following a link to a test stub that does not exist tells the person the stub does not exist, and does not show tabs, a summary or buttons for a stub that is not there.',
    description:
      'Sign in, open {{web}}/data-responder-detail.html?id=does-not-exist. load() asks for the stub; the application answers not found (registerDataResponders.ts GET /api/v1/data-responders/:id, getStub throws notFound), so #dr-status reads "This stub does not exist (it may belong to another tenant)." and #dr-tabs, #dr-summary stay hidden; no Edit button is drawn in #dr-header-actions. Source: js/data-responder-detail.js load(), apps/api/src/modules/dataResponders.ts getStub.',
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      open('/data-responder-detail.html?id=does-not-exist', 'Stub detail'),
      see('h1:visible:has-text("Stub detail")', 'Wait until the page heading "Stub detail" is shown', 'The Stub detail screen is on display.', 'the page heading is visible'),
      tabTitle('Stub detail'),
      see('#dr-status:has-text("This stub does not exist")', 'Wait for the screen to say what it found', 'A message says the stub does not exist.', 'load() reported the not-found answer'),
      reads('#dr-status', 'This stub does not exist (it may belong to another tenant).', 'Read the message', 'It says the stub does not exist and may belong to another tenant.', 'the exact not-found text'),
      hasAttr('#dr-tabs', 'hidden', 'Check the stub tabs are not shown', 'There are no Overview, Rules or other tabs.', 'tabs stay hidden'),
      hasAttr('#dr-summary', 'hidden', 'Check the "is it working?" summary is not shown', 'There is no summary box.', 'summary stays hidden'),
      see('#dr-header-actions a:has-text("Edit")', 'Check no Edit button is offered', 'There is no Edit button.', 'renderHeader never ran', 'detached'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'data-responders', 'test-stubs', 'not-found', 'negative'],
    dataProfile: NO_SUCH_RECORD,
    expected: 'The screen says "This stub does not exist" and shows no tabs, summary or Edit button.',
  },
  {
    key: 'SB-GUI-DATA-STUB-AUDIT-EMPTY-DATE-RANGE',
    name: 'The test stub audit trail for a date range with no changes says there are no events',
    objective:
      'Check that when an administrator narrows the test stub audit trail to two days long before anything existed, the screen says "No events." and the list says "No audit events match these filters yet." instead of showing older entries that do not belong to those days.',
    description:
      'Sign in as the administrator (GET /api/v1/audit needs admin:tenant, registerAudit.ts), open {{web}}/data-responder-audit.html and wait for the first load to mount the list (#dra-list .sbe-list-toolbar). Type 2001-01-01 into #dra-from and 2001-01-02 into #dra-to and press #dra-apply: load() asks for each stub resource type with dateFrom/dateTo, gets no rows, so #dra-status reads "No events." (js/data-responder-audit-model.js loadSummary) and the list\'s empty area (#dra-list [data-role="empty"]) reads "No audit events match these filters yet."; the detail panel #dra-detail stays hidden. Source: data-responder-audit.html, js/data-responder-audit.js, js/data-responder-audit-model.js.',
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'low', priority: 'p2',
    preconditions: ADMIN_PRE,
    steps: [
      ...ADMIN_SIGN_IN,
      open('/data-responder-audit.html', 'test stub Audit'),
      see('h1:visible:has-text("Audit")', 'Wait until the page heading "Audit" is shown', 'The Audit screen is on display.', 'the page heading is visible'),
      tabTitle('Audit'),
      see('#dra-list .sbe-list-toolbar', 'Wait until the audit trail has loaded', 'The list of audit events is ready.', 'the first load mounted the list', 'attached'),
      fill('#dra-from', '2001-01-01', 'Set the "From" date', 'The date 1 January 2001.', 'start of a range before any stub existed'),
      fill('#dra-to', '2001-01-02', 'Set the "To" date', 'The date 2 January 2001.', 'end of the range'),
      press('#dra-apply', 'Press "Apply dates"', 'The audit trail is read again for those two days.', 'reload with the date range'),
      see('#dra-status:has-text("No events.")', 'Wait until the screen says what it found', 'It says "No events."', 'loadSummary for an empty answer'),
      reads('#dra-status', 'No events.', 'Read the line above the list', 'It reads "No events."', 'the status line'),
      see('#dra-list [data-role="empty"]:has-text("No audit events match these filters yet.")', 'Check the list says nothing matches', 'The list says "No audit events match these filters yet."', 'the list\'s empty text'),
      gone('#dra-detail', 'Check no event detail is open', 'The event detail panel is not shown.', 'the detail panel stays hidden'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'as-admin', 'test-data', 'data-responders', 'audit', 'empty-state'],
    dataProfile: { profile: 'typed-dates (nothing saved)', data: 'The dates 2001-01-01 and 2001-01-02, long before any record of the application.', source: 'Fixed dates written in the case.' },
    expected: 'The audit trail for those dates says "No events." and "No audit events match these filters yet."',
  },

  // ==================================================================================================================
  // Datasets
  // ==================================================================================================================
  {
    key: 'SB-GUI-DATA-DATASET-NEW-NAME-REQUIRED',
    name: 'Create new dataset refuses to create a dataset without a name',
    objective:
      'Check that pressing "Create dataset" with the name left empty does not create anything but says "Name is required." under the Name box, and that the message goes away as soon as the person starts typing a name.',
    description:
      'Sign in, open {{web}}/datasets-new.html and wait until the source list is filled (#source-pick has content). With #ds-name empty press #screen-action ("Create dataset"): the submit handler stops before any request and writes "Name is required." into #ds-name-error; #status-msg stays empty (it would read "Creating…" had a request been sent). Type a name: the input handler empties #ds-name-error. The form is not submitted again. Source: datasets-new.html (submit and input handlers).',
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_NEW_DATASET(),
      reads('#screen-action', 'Create dataset', 'Read the button at the bottom of the form', 'It reads "Create dataset".', 'empty mode is the default'),
      press('#screen-action', 'Press "Create dataset" with the name left empty', 'Nothing is created; the form complains.', 'submit without a name'),
      see('#ds-name-error:has-text("Name is required.")', 'Wait for the form to say what is missing', 'The message "Name is required." appears under the Name box.', 'the refusal message is shown'),
      reads('#ds-name-error', 'Name is required.', 'Read the message under the Name box', 'It reads "Name is required."', 'the exact refusal text'),
      see('#status-msg:has-text("Creating")', 'Check the form did not start creating a dataset', 'There is no "Creating…" message.', 'no request was sent', 'detached'),
      fill('#ds-name', 'Corridor sample', 'Start typing a name', 'The name "Corridor sample".', 'type a name'),
      see('#ds-name-error:has-text("Name is required.")', 'Check the message goes away', 'The message under the Name box is gone.', 'the input handler cleared the error', 'detached'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'datasets', 'refusal', 'negative'],
    dataProfile: NOTHING_SAVED,
    expected: 'The empty name is refused with "Name is required." and no dataset is created.',
  },
  {
    key: 'SB-GUI-DATA-DATASET-NEW-MIX-NEEDS-A-SOURCE',
    name: 'Building a dataset from existing ones needs at least one of them ticked',
    objective:
      'Check that choosing to build a new dataset from existing datasets shows the list to pick from and renames the button to "Create mixed dataset", that pressing it with none ticked says "Pick at least one dataset to build from.", and that going back to an empty dataset hides the list and the message again.',
    description:
      'Sign in, open {{web}}/datasets-new.html, wait for the source list, type a name and press the "Existing datasets" option (label.mode holding input[value="mix"]). applyMode() shows #source-panel and renames #screen-action to "Create mixed dataset". Press it with nothing ticked: the submit handler writes "Pick at least one dataset to build from." into #source-error and sends nothing. Press the "Empty dataset" option: #source-panel is hidden, #source-error is emptied and the button reads "Create dataset" again. Nothing is created. Source: datasets-new.html (applyMode, submit handler).',
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_NEW_DATASET(),
      fill('#ds-name', 'Mixed corridor sample', 'Type a name into the Name box', 'The name "Mixed corridor sample".', 'give the dataset a name so only the missing source is refused'),
      press('label.mode:has(input[value="mix"])', 'Choose "Existing datasets" under "Start from"', 'The list of datasets to build from appears.', 'switch to mix mode'),
      see('#source-panel:visible', 'Wait until the list of source datasets is shown', 'The "Source datasets" list is on screen.', 'the source panel is shown'),
      reads('#screen-action', 'Create mixed dataset', 'Read the button at the bottom of the form', 'It now reads "Create mixed dataset".', 'applyMode renamed the button'),
      press('#screen-action', 'Press "Create mixed dataset" without ticking any dataset', 'Nothing is created; the form complains.', 'submit mix mode with no source'),
      see('#source-error:has-text("Pick at least one dataset to build from.")', 'Wait for the form to say what is missing', 'The message "Pick at least one dataset to build from." appears.', 'the refusal message is shown'),
      reads('#source-error', 'Pick at least one dataset to build from.', 'Read the message under the list', 'It reads "Pick at least one dataset to build from."', 'the exact refusal text'),
      press('label.mode:has(input[value="empty"])', 'Choose "Empty dataset" again', 'The list of datasets to build from goes away.', 'switch back to empty mode'),
      gone('#source-panel', 'Check the source list is hidden again', 'The "Source datasets" list is no longer shown.', 'the source panel is hidden'),
      reads('#screen-action', 'Create dataset', 'Read the button at the bottom of the form', 'It reads "Create dataset" again.', 'applyMode restored the button'),
      see('#source-error:has-text("Pick at least one dataset")', 'Check the earlier message has gone', 'The message is no longer there.', 'applyMode emptied the source error', 'detached'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'datasets', 'refusal', 'negative'],
    dataProfile: NOTHING_SAVED,
    expected: 'With no source ticked the form says "Pick at least one dataset to build from."; switching back hides the list and the message.',
  },
  {
    key: 'SB-GUI-DATA-DATASET-NEW-MISSING-SOURCE-LINK',
    name: 'A link to build a dataset from one that no longer exists warns that it was left out',
    objective:
      'Check that when Create new dataset is opened from a link naming a source dataset that no longer exists, it warns "Some linked datasets no longer exist and were left out." and starts as an ordinary empty dataset with no name filled in.',
    description:
      'Sign in, open {{web}}/datasets-new.html?from=does-not-exist (the address the Saved datasets screen builds for "Use in new dataset"). After load(), none of the linked ids is found, so order stays empty: #status-msg reads "Some linked datasets no longer exist and were left out.", the mode stays "Empty dataset" (#source-panel hidden, #screen-action "Create dataset") and #ds-name is not prefilled. Nothing is created. Source: datasets-new.html (the ?from= start-up block), datasets.html newDatasetHref.',
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'low', priority: 'p3',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_NEW_DATASET('/datasets-new.html?from=does-not-exist'),
      see('#status-msg:has-text("Some linked datasets no longer exist")', 'Wait for the form to warn about the missing dataset', 'A warning about the missing dataset appears.', 'the start-up block found none of the linked ids'),
      reads('#status-msg', 'Some linked datasets no longer exist and were left out.', 'Read the warning', 'It reads "Some linked datasets no longer exist and were left out."', 'the exact warning text'),
      gone('#source-panel', 'Check the form starts as an empty dataset', 'The list of datasets to build from is not shown.', 'mix mode was not chosen'),
      reads('#screen-action', 'Create dataset', 'Read the button at the bottom of the form', 'It reads "Create dataset".', 'empty mode'),
      see('#ds-name:placeholder-shown', 'Check the Name box was left empty', 'The Name box is empty and shows only its example hint.', 'no name was prefilled (the box shows its placeholder only while empty)', 'attached'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'datasets', 'negative'],
    dataProfile: NO_SUCH_RECORD,
    expected: 'The form warns "Some linked datasets no longer exist and were left out." and starts as an empty dataset.',
  },
  {
    key: 'SB-GUI-DATA-DATASETS-BULK-ACTIONS-OFF-UNTIL-TICKED',
    name: 'On Saved datasets the actions for selected datasets stay switched off while nothing is ticked',
    objective:
      'Check that on the Saved datasets screen, before any dataset is ticked, the buttons that act on selected datasets (mix, create drills, export, archive and delete) are all switched off and the counter reads "00 SELECTED", so nothing can be deleted or changed by accident.',
    description:
      'Sign in, open {{web}}/datasets.html. After the datasets load, renderRows() calls updateSelCount(), which sets disabled on #mix-selected, #drill-selected, #export-selected, #archive-selected and #delete-selected while selectedIds is empty and writes "00 SELECTED" into #sel-count (the buttons have no disabled attribute in the page as delivered, so its presence proves the script ran). The "Create new dataset" link (#new-dataset) points at /datasets-new.html. Nothing is ticked or pressed. Source: datasets.html (updateSelCount, renderRows).',
    suiteKey: 'sb-new-gui-data', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      open('/datasets.html', 'Saved datasets'),
      see('h1:visible:has-text("Saved datasets")', 'Wait until the page heading "Saved datasets" is shown', 'The Saved datasets screen is on display.', 'the page heading is visible'),
      tabTitle('Saved datasets'),
      see('#mix-selected[disabled]', 'Wait until the list has loaded and the "Mix into new dataset" button is switched off', 'The mix button cannot be pressed.', 'updateSelCount ran with nothing selected', 'attached'),
      hasAttr('#drill-selected', 'disabled', 'Check "Create drills from selected" is switched off', 'The button cannot be pressed.', 'drill button disabled'),
      hasAttr('#export-selected', 'disabled', 'Check "Export selected" is switched off', 'The button cannot be pressed.', 'export button disabled'),
      hasAttr('#archive-selected', 'disabled', 'Check "Archive selected" is switched off', 'The button cannot be pressed.', 'archive button disabled'),
      hasAttr('#delete-selected', 'disabled', 'Check "Delete selected" is switched off', 'The button cannot be pressed.', 'delete button disabled'),
      reads('#sel-count', '00 SELECTED', 'Read the selection counter', 'It reads "00 SELECTED".', 'nothing is selected'),
      attrHas('#new-dataset', 'href', '/datasets-new.html', 'Check the "Create new dataset" button leads to the form', 'The button points at the Create new dataset screen.', 'the create link target'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: [...TAGS, 'datasets', 'bulk-actions'],
    dataProfile: READ_ONLY,
    expected: 'With nothing ticked every action for selected datasets is switched off and the counter reads "00 SELECTED".',
  },
];

export const SB_NEW_GUI_DATA_CASES: CaseDef[] = tagSource('sandbench-new-gui-data-cases.ts', C);
