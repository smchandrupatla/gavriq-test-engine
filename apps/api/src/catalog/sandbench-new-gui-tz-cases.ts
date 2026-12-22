/**
 * Sand Bench browser checks for the pages whose file names start with t to z: Drills (test-cases.html), the
 * drill form (test-case-form.html), Drill sets (test-suites.html), the drill set form (test-suite-form.html),
 * New drill run (test-runs-new.html), Users (user-management.html) and User roles (user-roles.html).
 *
 * Written 2026-12-23 from the product source of the build under test (read-only copy sbe-local-stack). Every
 * selector, visible text and address below was read in that source; each case's description names the file and
 * the function it came from. Nothing here was observed on a running stack (it was being rebuilt), so a first run
 * is the proof.
 *
 * What is already covered elsewhere and NOT repeated here: every one of these pages opening for a signed-in user
 * and being refused to a visitor (sandbench-e2e-gui-cases.ts, generated), and the create / change / remove flows
 * of drills, drill sets, runs, users and roles through the application's API (sandbench-usecase-flow-cases-*.ts).
 * These cases cover what a person sees when they press a button on those pages: the refusals, the checklists and
 * the empty states.
 *
 * Why every case here only clicks, never types or picks from a list on the form pages:
 *   - A browser case cannot make a name unique to its run, so none of them creates a record.
 *   - The drill form, the drill set form and the New drill run form are watched by the page's auto-save
 *     (apps/web/public/js/draft-autosave.js, start() / onEdit): the first typed character or changed choice
 *     marks the form as edited and, 1.5 seconds later, stores a personal "Auto-save" draft on the server that
 *     no cleanup could find again. A click on a button does not count as an edit, so pressing Save, Validate,
 *     Preview or Start run on an untouched form leaves nothing behind.
 *   - On the Drills and Drill sets lists the buttons refuse before any request is sent when nothing is ticked,
 *     and the New user and New role dialogs refuse a blank form in the page itself (no user seat is used).
 *
 * Each page's own script attaches its buttons at the end of the page and then loads its data; before a button
 * is pressed the case waits for something only that load draws (the summary figures, the list, the "Up to date"
 * line, the member count), so a click never lands before the page is ready and no message is overwritten by the
 * page finishing its load.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

const FILE = 'sandbench-new-gui-tz-cases.ts';

export const SB_NEW_GUI_TZ_SUITE: SuiteDef = {
  key: 'sb-new-gui-tz',
  name: 'Drills, drill sets, drill runs, users and roles: what the buttons do',
  description:
    'What a person sees when they press the buttons on the Drills, Drill sets, New drill run, Users and User roles pages: the refusals when something is missing, the checklists, previews and empty states, without anything being created.',
  typeKey: 'e2eGui',
  category: 'qa',
};

type Step = Record<string, unknown>;

const BROWSER = { browser: 'chromium', viewport: { width: 1440, height: 1000 } };

/** Sign in as the operator this run was given, and wait until the application has confirmed the session. */
const OPERATOR_SIGN_IN: Step[] = [
  { action: 'sign_in', value: '{{username}}', expected: '{{password}}', timeout_ms: 90000,
    description: 'sign in as the operator this run was given (the worker reuses its saved session when it can)',
    text: 'Sign in as the operator', expected_text: 'The sign-in is accepted.' },
  { action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: 45000,
    description: 'the console menu is shown: the application confirmed the session',
    text: 'Wait until the console menu appears', expected_text: 'The console menu is shown, so the operator is inside.' },
];

/** The same as the administrator. The worker keeps one administrator session and reuses it; no case signs it out. */
const ADMIN_SIGN_IN: Step[] = [
  { action: 'sign_in', value: '{{admin_username}}', expected: '{{admin_password}}', timeout_ms: 90000,
    description: 'sign in as the administrator (the worker reuses its saved session when it can)',
    text: 'Sign in as the administrator', expected_text: 'The sign-in is accepted.' },
  { action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: 45000,
    description: 'the console menu is shown: the application confirmed the session',
    text: 'Wait until the console menu appears', expected_text: 'The console menu is shown, so the administrator is inside.' },
];

/**
 * Open a page by its address and prove it is that page: its heading (waited for by its own words, so a page that
 * is still being drawn is waited for, not read half-finished) and its browser tab title.
 */
function openPage(path: string, pageName: string, heading: string, headingSelector: string, title: string): Step[] {
  const sel = `${headingSelector}:has-text(${JSON.stringify(heading)})`;
  return [
    { action: 'navigate', value: `{{web}}${path}`, description: `open the ${pageName} page by its address`,
      text: `Open the ${pageName} page`, expected_text: 'The page starts to load.' },
    { action: 'wait_for', selector: sel, timeout_ms: 45000, description: `the ${pageName} heading is shown`,
      text: `Wait until the heading "${heading}" is shown`, expected_text: `The heading "${heading}" is shown.` },
    { action: 'assert_title', must_contain: title, description: 'the browser tab names the page',
      text: 'Check the name on the browser tab', expected_text: `The tab is called "${title}".` },
    { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'the sign-in form is not shown',
      text: 'Check the sign-in form is not shown', expected_text: 'The page is shown, not the sign-in form.' },
  ];
}

const DRILL_FORM = (): Step[] => openPage('/test-case-form.html', 'New drill', 'New drill', 'h1:visible', 'Drill form');
const DRILLS = (): Step[] => openPage('/test-cases.html', 'Drills', 'Drills', 'h1:visible', 'Drills');
const DRILL_SETS = (): Step[] => openPage('/test-suites.html', 'Drill sets', 'Drill sets', 'h1:visible', 'Drill sets');

/** The drill form's own script has run: it draws "No steps yet" into the empty step list when it starts (init → renderSteps). */
const DRILL_FORM_READY: Step = {
  action: 'wait_for', selector: '#steps-list .hint:has-text("No steps yet")', timeout_ms: 45000,
  description: 'the form has finished starting: its empty step list says "No steps yet"',
  text: 'Wait until the form shows its empty list of steps', expected_text: 'The steps area says "No steps yet — add at least one."',
};

/** The Drills page has loaded its drills and summary (renderSummaryBar writes the Passing figure with its share in brackets). */
const DRILLS_READY: Step = {
  action: 'wait_for', selector: '#stat-passing small', state: 'attached', timeout_ms: 45000,
  description: 'the summary figures are filled in: the page has loaded its drills',
  text: 'Wait until the summary figures at the top are filled in', expected_text: 'The Passing figure shows a number and its share.',
};

/** The Drill sets page has loaded: its list is drawn (the list framework's table is given the page's table look). */
const DRILL_SETS_READY: Step = {
  action: 'wait_for', selector: '#suite-list table.suite-table', state: 'attached', timeout_ms: 45000,
  description: 'the list of drill sets is drawn: the page has loaded and cleared its "Loading…" line',
  text: 'Wait until the list of drill sets has been drawn', expected_text: 'The list is drawn (it may be empty).',
};

const OPERATOR_DATA: CaseDef['dataProfile'] = {
  profile: 'demo-identity',
  data: 'Sign-in as the operator this run was given. Nothing is typed and nothing is created, changed or removed.',
  source: 'The identity the engine hands each run (environment identity).',
};

const ADMIN_DATA: CaseDef['dataProfile'] = {
  profile: 'administrator-identity',
  data: 'Sign-in as the administrator. Nothing is typed and nothing is created; the administrator is never signed out.',
  source: 'The environment administrator identity.',
};

const COMMON = {
  suiteKey: SB_NEW_GUI_TZ_SUITE.key,
  testType: 'ui',
  method: 'playwright' as const,
  timeoutSeconds: 180,
  validationRules: BROWSER,
  estimatedDuration: '1-5m' as const,
};

const C: CaseDef[] = [
  /* ------------------------------------------------------------------ New drill form (test-case-form.html) */
  {
    ...COMMON,
    key: 'SB-GUI-TZ-DRILL-FORM-SAVE-NEEDS-A-TITLE',
    component: 'Drills · New drill form',
    name: 'Saving a new drill with no title is refused and the form stays open',
    objective:
      'Confirm that pressing "Save and close" on a new drill that has no title does not save it: the form lists "Title is required." under "Fix these before saving:", says to fix the errors first, and stays open instead of going back to the list.',
    description:
      'Source: apps/web/public/test-case-form.html, save() → computeValidation() → showValidation(). Sign in as the lane operator, open {{web}}/test-case-form.html, wait for init() to draw "No steps yet" in #steps-list, click #btn-save-close. computeValidation() returns the error "Title is required." for an empty #f-title, so save() shows #validation-panel with classes "show has-errors", #validation-title "Fix these before saving:", an li.err-item "Title is required.", sets #status-msg to "Fix the errors above before saving." with class err and returns before any request: no POST /api/v1/test-cases and no move to /test-cases.html. Nothing is typed, so draft-autosave.js never marks the form edited.',
    severity: 'high',
    priority: 'p1',
    preconditions: 'The web console and the application are running; the operator this run was given can sign in and may open the drill form.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...DRILL_FORM(),
      DRILL_FORM_READY,
      { action: 'click', selector: '#btn-save-close', description: 'press Save and close on the untouched form',
        text: 'Press "Save and close" without filling anything in', expected_text: 'The form checks itself instead of saving.' },
      { action: 'wait_for', selector: '#validation-panel.show.has-errors', timeout_ms: 20000, description: 'the list of problems is shown, marked as errors',
        text: 'Wait until the list of problems appears', expected_text: 'A list of problems is shown.' },
      { action: 'assert_selector_text', selector: '#validation-title', must_contain: 'Fix these before saving:', description: 'the list is headed as blocking',
        text: 'Read the heading of the list', expected_text: 'It reads "Fix these before saving:".' },
      { action: 'assert_selector_text', selector: '#validation-list li.err-item', must_contain: 'Title is required.', description: 'the missing title is named',
        text: 'Read the first problem', expected_text: 'It reads "Title is required."' },
      { action: 'assert_selector_text', selector: '#status-msg', must_contain: 'Fix the errors above before saving.', description: 'the status line says nothing was saved',
        text: 'Read the status line below the form', expected_text: 'It reads "Fix the errors above before saving."' },
      { action: 'assert_attribute', selector: '#status-msg', value: 'class', must_contain: 'err', description: 'the status line is shown as an error',
        text: 'Check the status line is shown as a warning', expected_text: 'The status line is shown as a warning, not as a success message.' },
      { action: 'assert_selector_text', selector: 'h1#page-title', must_contain: 'New drill', description: 'still on the new drill form, not sent back to the list',
        text: 'Check the page is still the new drill form', expected_text: 'The heading still reads "New drill".' },
      { action: 'assert_title', must_contain: 'Drill form', description: 'the browser did not move to the Drills list',
        text: 'Check the browser tab', expected_text: 'The tab is still called "Drill form".' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'auth-required', 'drills', 'drill-form', 'validation', 'negative'],
    dataProfile: OPERATOR_DATA,
    expected: 'The drill is not saved: "Title is required." is listed under "Fix these before saving:", the status line asks for the errors to be fixed, and the form stays open.',
    commonFailureCauses: 'The page did not finish starting before the click (slow first load); the form wording changed in the build under test.',
  },
  {
    ...COMMON,
    key: 'SB-GUI-TZ-DRILL-FORM-CHECKLIST-ON-A-BLANK-DRILL',
    component: 'Drills · New drill form',
    name: 'Checking a blank drill lists the missing title and the three things worth adding',
    objective:
      'Confirm that pressing "Validate" on a blank new drill gives a useful checklist: the missing title as the one thing that blocks saving, and three gentle reminders that there are no steps, no overall test data and no automation link yet.',
    description:
      'Source: apps/web/public/test-case-form.html, #btn-validate → showValidation(computeValidation()). On an untouched form computeValidation() returns errors ["Title is required."] and warnings ["No steps defined yet — the test can\'t be replayed without at least one step.", "No overall test data specified.", "No automation link set — this drill can only be run manually."]; showValidation() renders them as li.err-item / li.warn-item in #validation-list under #validation-title "Fix these before saving:". Validate never sends a request and never navigates. Nothing is typed (draft-autosave.js stays idle).',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'The web console and the application are running; the operator this run was given can sign in and may open the drill form.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...DRILL_FORM(),
      DRILL_FORM_READY,
      { action: 'click', selector: '#btn-validate', description: 'press Validate on the blank form',
        text: 'Press "Validate" without filling anything in', expected_text: 'The form checks what is missing.' },
      { action: 'wait_for', selector: '#validation-panel.show', timeout_ms: 20000, description: 'the checklist is shown',
        text: 'Wait until the checklist appears', expected_text: 'A checklist is shown below the form.' },
      { action: 'assert_selector_text', selector: '#validation-title', must_contain: 'Fix these before saving:', description: 'a missing title blocks saving, so the checklist is headed as blocking',
        text: 'Read the heading of the checklist', expected_text: 'It reads "Fix these before saving:".' },
      { action: 'assert_selector_text', selector: '#validation-list li.err-item', must_contain: 'Title is required.', description: 'the one blocking problem is the missing title',
        text: 'Read the blocking problem', expected_text: 'It reads "Title is required."' },
      { action: 'wait_for', selector: '#validation-list li.warn-item:has-text("No steps defined yet")', timeout_ms: 10000, description: 'reminder: no steps yet',
        text: 'Look for the reminder about steps', expected_text: 'A reminder says no steps are defined yet.' },
      { action: 'wait_for', selector: '#validation-list li.warn-item:has-text("No overall test data specified.")', timeout_ms: 10000, description: 'reminder: no overall test data',
        text: 'Look for the reminder about test data', expected_text: 'A reminder reads "No overall test data specified."' },
      { action: 'wait_for', selector: '#validation-list li.warn-item:has-text("No automation link set")', timeout_ms: 10000, description: 'reminder: no automation link',
        text: 'Look for the reminder about the automation link', expected_text: 'A reminder says no automation link is set, so the drill can only be run by hand.' },
      { action: 'assert_selector_count_min', selector: '#validation-list li', value: '4', description: 'one blocking problem and three reminders',
        text: 'Count the lines of the checklist', expected_text: 'There are at least four lines.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'auth-required', 'drills', 'drill-form', 'validation'],
    dataProfile: OPERATOR_DATA,
    expected: 'The checklist names the missing title as blocking and reminds about steps, overall test data and the automation link; nothing is saved.',
    commonFailureCauses: 'The page did not finish starting before the click; the checklist wording changed in the build under test.',
  },
  {
    ...COMMON,
    key: 'SB-GUI-TZ-DRILL-FORM-PREVIEW-OF-A-BLANK-DRILL',
    component: 'Drills · New drill form',
    name: 'The preview of a blank drill shows how it would look in the Drills list, and hides again',
    objective:
      'Confirm that "Preview" on a blank new drill shows how it would appear in the Drills list, with honest stand-ins ("Untitled", an automatic ID, "Not run", "No preconditions set." and the default Medium priority), and that pressing it again hides the preview. Nothing is saved.',
    description:
      'Source: apps/web/public/test-case-form.html, #btn-preview handler. The first click shows #preview-panel and fills #preview-card: strong "Untitled" (empty #f-title), .hint "(auto)" (empty #f-id), .badge "Not run", .obj "No preconditions set." (empty #f-preconditions), and a .meta-line that starts with the checked priority "Medium" (the default radio). The owner is NOT asserted: in create mode init() fetches GET /api/v1/session/me and copies the signed-in username into #f-owner, so the preview shows that name, not "Unassigned", depending on when that answer arrives. The second click hides #preview-panel again (style display none). No request is sent by the preview; nothing is typed.',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'The web console and the application are running; the operator this run was given can sign in and may open the drill form.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...DRILL_FORM(),
      DRILL_FORM_READY,
      { action: 'click', selector: '#btn-preview', description: 'press Preview on the blank form',
        text: 'Press "Preview"', expected_text: 'A preview of the drill appears.' },
      { action: 'wait_for', selector: '#preview-panel', timeout_ms: 20000, description: 'the preview is shown',
        text: 'Wait until the preview appears', expected_text: 'The preview "how this appears in Drills" is shown.' },
      { action: 'assert_selector_text', selector: '#preview-card strong', must_contain: 'Untitled', description: 'no title yet: shown as Untitled',
        text: 'Read the title in the preview', expected_text: 'It reads "Untitled".' },
      { action: 'assert_selector_text', selector: '#preview-card .hint', must_contain: '(auto)', description: 'no ID yet: it will be chosen automatically',
        text: 'Read the ID in the preview', expected_text: 'It reads "(auto)".' },
      { action: 'assert_selector_text', selector: '#preview-card .badge', must_contain: 'Not run', description: 'a new drill has never run',
        text: 'Read the status in the preview', expected_text: 'It reads "Not run".' },
      { action: 'assert_selector_text', selector: '#preview-card .obj', must_contain: 'No preconditions set.', description: 'no preconditions yet',
        text: 'Read the description line in the preview', expected_text: 'It reads "No preconditions set."' },
      { action: 'assert_selector_text', selector: '#preview-card .meta-line', must_contain: 'Medium', description: 'the default priority',
        text: 'Read the priority in the preview', expected_text: 'It reads "Medium", the priority chosen by default.' },
      { action: 'click', selector: '#btn-preview', description: 'press Preview again',
        text: 'Press "Preview" again', expected_text: 'The preview goes away.' },
      { action: 'wait_for_hidden', selector: '#preview-panel', timeout_ms: 20000, description: 'the preview is hidden again',
        text: 'Check the preview is hidden', expected_text: 'The preview is no longer shown.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'auth-required', 'drills', 'drill-form', 'preview'],
    dataProfile: OPERATOR_DATA,
    expected: 'The preview shows "Untitled", "(auto)", "Not run", "No preconditions set." and Medium, and hides again on the second press.',
    commonFailureCauses: 'The page did not finish starting before the click; the default priority of a new drill changed.',
  },
  {
    ...COMMON,
    key: 'SB-GUI-TZ-DRILL-FORM-LINK-CHECK-NEEDS-SOMETHING-TO-CHECK',
    component: 'Drills · New drill form',
    name: 'Checking an empty automation link asks for a link or command first',
    objective:
      'Confirm that pressing "Validate format" next to an empty automation link does not pretend to check anything: it asks for a link or command first, and the box still shows an example of what it expects.',
    description:
      'Source: apps/web/public/test-case-form.html, #validate-link handler. With #f-automation empty the handler writes "Enter a link or command first." into #link-status and returns (format check only, no request). The box\'s placeholder reads "https://ci.example/job/… or suites/auth/login.spec.ts". Nothing is typed.',
    severity: 'low',
    priority: 'p2',
    preconditions: 'The web console and the application are running; the operator this run was given can sign in and may open the drill form.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...DRILL_FORM(),
      DRILL_FORM_READY,
      { action: 'assert_attribute', selector: '#f-automation', value: 'placeholder', must_contain: 'suites/auth/login.spec.ts', description: 'the empty box shows an example',
        text: 'Look at the empty automation link box', expected_text: 'It shows an example of a job address or a script path.' },
      { action: 'click', selector: '#validate-link', description: 'press Validate format with the box empty',
        text: 'Press "Validate format" without entering a link', expected_text: 'The page answers next to the button.' },
      { action: 'wait_for', selector: '#link-status:has-text("Enter a link or command first.")', timeout_ms: 20000, description: 'the page asks for something to check',
        text: 'Wait for the answer next to the button', expected_text: 'It reads "Enter a link or command first."' },
      { action: 'assert_selector_text', selector: '#link-status', must_contain: 'Enter a link or command first.', description: 'no verdict is given on an empty box',
        text: 'Read the answer', expected_text: 'It asks for a link or command and gives no verdict.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'auth-required', 'drills', 'drill-form', 'validation', 'negative'],
    dataProfile: OPERATOR_DATA,
    expected: 'The page answers "Enter a link or command first." and gives no verdict on an empty box.',
    commonFailureCauses: 'The page did not finish starting before the click; the message wording changed.',
  },
  {
    ...COMMON,
    key: 'SB-GUI-TZ-DRILL-FORM-NEW-DRILL-STARTS-EMPTY',
    component: 'Drills · New drill form',
    name: 'A new drill starts empty and says what can only be added after the first save',
    objective:
      'Confirm a new drill form starts honestly empty: no steps, no attachments, status "Not run", an ID that will be suggested from the title, and watchers, notes and history held back until the drill has been saved once.',
    description:
      'Source: apps/web/public/test-case-form.html, markup and init(). #mode-kicker "NEW DRILL"; #status-badge "Not run"; #id-help "Auto-suggested from title; editable until saved."; renderSteps() draws "No steps yet — add at least one." in #steps-list; renderAttachments() draws "No attachments yet." in #attachments-list; updateRepro() writes "(none yet)" under Steps in #repro-block; #collab-hint "Save this drill first to add watchers or notes." is shown while #collab-body and #activity-section stay hidden (enableCollab() runs only after a save or in edit mode). Read only; nothing is typed.',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'The web console and the application are running; the operator this run was given can sign in and may open the drill form.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...DRILL_FORM(),
      DRILL_FORM_READY,
      { action: 'assert_selector_text', selector: '#mode-kicker', must_contain: 'NEW DRILL', description: 'the form says it is a new drill',
        text: 'Read the small label above the heading', expected_text: 'It reads "NEW DRILL".' },
      { action: 'assert_selector_text', selector: '#status-badge', must_contain: 'Not run', description: 'a new drill has never run',
        text: 'Read the status', expected_text: 'It reads "Not run".' },
      { action: 'assert_selector_text', selector: '#id-help', must_contain: 'Auto-suggested from title', description: 'the ID will be suggested from the title',
        text: 'Read the help under the Test ID box', expected_text: 'It says the ID is suggested from the title and can be edited until saved.' },
      { action: 'assert_selector_text', selector: '#attachments-list .hint', must_contain: 'No attachments yet.', description: 'no attachments yet',
        text: 'Read the attachments area', expected_text: 'It reads "No attachments yet."' },
      { action: 'assert_selector_text', selector: '#repro-block', must_contain: '(none yet)', description: 'the repro instructions have no steps yet',
        text: 'Read the repro instructions', expected_text: 'Under "Steps" they say "(none yet)".' },
      { action: 'assert_selector_text', selector: '#collab-hint', must_contain: 'Save this drill first to add watchers or notes.', description: 'watchers and notes wait for the first save',
        text: 'Read the Watchers area', expected_text: 'It reads "Save this drill first to add watchers or notes."' },
      { action: 'wait_for_hidden', selector: '#collab-body', timeout_ms: 10000, description: 'the Watch button is not offered yet',
        text: 'Check the Watch button is not offered', expected_text: 'There is no Watch button yet.' },
      { action: 'wait_for_hidden', selector: '#activity-section', timeout_ms: 10000, description: 'history, versions and notes are not offered yet',
        text: 'Check the history area is not shown', expected_text: 'The "History, Versions & Notes" area is not shown.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'auth-required', 'drills', 'drill-form', 'empty-state'],
    dataProfile: OPERATOR_DATA,
    expected: 'The form starts empty ("NEW DRILL", "Not run", no steps, no attachments) and holds back watchers, notes and history until the first save.',
    commonFailureCauses: 'The form was opened in edit mode (an address with an id); the wording of the empty areas changed.',
  },

  /* ------------------------------------------------------------------ Drills list (test-cases.html) */
  {
    ...COMMON,
    key: 'SB-GUI-TZ-DRILLS-DELETE-WITH-NOTHING-TICKED-IS-REFUSED',
    component: 'Drills',
    name: 'Deleting drills with none ticked is refused and asks for one to be ticked',
    objective:
      'Make sure that pressing "Delete selected" on the Drills page while no drill is ticked deletes nothing and asks no question: the page says to select at least one drill first, shown as a warning, and the count of ticked drills stays at zero.',
    description:
      'Source: apps/web/public/test-cases.html, #delete-selected handler → bulkAct("delete", …). bulkAct() checks selectedIds.size first and, when it is 0, calls setStatus("Select at least one drill first", true) (#status-msg gets class err) and returns before window.confirm and before POST /api/v1/test-cases/bulk/delete. #sel-count reads "00 SELECTED" (updateSelCount pads to two digits). The case waits for #stat-passing small (renderSummaryBar after loadAll) so the handlers are attached and the data is loaded.',
    severity: 'high',
    priority: 'p1',
    preconditions: 'The web console and the application are running; the operator this run was given can sign in and may open the Drills page.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...DRILLS(),
      DRILLS_READY,
      { action: 'assert_selector_text', selector: '#sel-count', must_contain: '00 SELECTED', description: 'no drill is ticked',
        text: 'Read the count of ticked drills', expected_text: 'It reads "00 SELECTED".' },
      { action: 'click', selector: '#delete-selected', description: 'press Delete selected with nothing ticked',
        text: 'Press "Delete selected" without ticking any drill', expected_text: 'The page answers in its status line.' },
      { action: 'wait_for', selector: '#status-msg:has-text("Select at least one drill first")', timeout_ms: 20000, description: 'the page asks for a drill to be ticked',
        text: 'Wait for the status line', expected_text: 'It reads "Select at least one drill first".' },
      { action: 'assert_attribute', selector: '#status-msg', value: 'class', must_contain: 'err', description: 'the answer is shown as a warning',
        text: 'Check the status line is shown as a warning', expected_text: 'The status line is shown as a warning, not as a success message.' },
      { action: 'assert_selector_text', selector: '#sel-count', must_contain: '00 SELECTED', description: 'still nothing ticked',
        text: 'Read the count of ticked drills again', expected_text: 'It still reads "00 SELECTED".' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'auth-required', 'drills', 'bulk-actions', 'negative'],
    dataProfile: OPERATOR_DATA,
    expected: '"Select at least one drill first" is shown as a warning; nothing is deleted and no confirmation is asked.',
    commonFailureCauses: 'The page was still loading when the button was pressed; the wording of the refusal changed.',
  },
  {
    ...COMMON,
    key: 'SB-GUI-TZ-DRILLS-INSIGHTS-PANEL-OPENS-AND-CLOSES',
    component: 'Drills',
    name: 'The Insights button on the Drills page opens and closes the failure trend, flaky tests and time-to-green panel',
    objective:
      'Confirm the "Insights" button on the Drills page opens a panel with three boxes (the failure trend of the last 14 days, flaky tests, and mean time to green), says it is open, and closes the panel again when pressed a second time.',
    description:
      'Source: apps/web/public/test-cases.html (#toggle-insights handler, #insights markup) and css/test-cases.css (.insights display none, .insights.open display block). The handler toggles class "open" on #insights and sets aria-expanded on #toggle-insights to "true" / "false". The three boxes are h4 "Failure trend · last 14 days", "Flaky tests" and "Mean time to green". Their figures come from GET /api/v1/test-cases/analytics and are not asserted (they depend on run history).',
    severity: 'low',
    priority: 'p2',
    preconditions: 'The web console and the application are running; the operator this run was given can sign in and may open the Drills page.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...DRILLS(),
      DRILLS_READY,
      { action: 'assert_attribute', selector: '#toggle-insights', value: 'aria-expanded', must_contain: 'false', description: 'the panel starts closed',
        text: 'Check the Insights panel starts closed', expected_text: 'The Insights button says the panel is closed.' },
      { action: 'click', selector: '#toggle-insights', description: 'press Insights',
        text: 'Press "Insights"', expected_text: 'The insights panel opens.' },
      { action: 'wait_for', selector: '#insights h4:has-text("Flaky tests")', timeout_ms: 20000, description: 'the Flaky tests box is shown',
        text: 'Wait until the "Flaky tests" box is shown', expected_text: 'The "Flaky tests" box is shown.' },
      { action: 'wait_for', selector: '#insights h4:has-text("Failure trend")', timeout_ms: 10000, description: 'the failure trend box is shown',
        text: 'Look for the failure trend box', expected_text: 'The "Failure trend · last 14 days" box is shown.' },
      { action: 'wait_for', selector: '#insights h4:has-text("Mean time to green")', timeout_ms: 10000, description: 'the time-to-green box is shown',
        text: 'Look for the time-to-green box', expected_text: 'The "Mean time to green" box is shown.' },
      { action: 'assert_attribute', selector: '#toggle-insights', value: 'aria-expanded', must_contain: 'true', description: 'the button says the panel is open',
        text: 'Check the button now says the panel is open', expected_text: 'The Insights button says the panel is open.' },
      { action: 'click', selector: '#toggle-insights', description: 'press Insights again',
        text: 'Press "Insights" again', expected_text: 'The insights panel closes.' },
      { action: 'wait_for_hidden', selector: '#insights h4:has-text("Flaky tests")', timeout_ms: 20000, description: 'the panel is hidden again',
        text: 'Check the panel is hidden again', expected_text: 'The three boxes are no longer shown.' },
      { action: 'assert_attribute', selector: '#toggle-insights', value: 'aria-expanded', must_contain: 'false', description: 'the button says the panel is closed again',
        text: 'Check the button says the panel is closed again', expected_text: 'The Insights button says the panel is closed.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'auth-required', 'drills', 'insights'],
    dataProfile: OPERATOR_DATA,
    expected: 'The panel opens with its three boxes and closes again; the button reports open and closed correctly.',
    commonFailureCauses: 'The page was still loading when the button was pressed; the panel headings were renamed.',
  },
  {
    ...COMMON,
    key: 'SB-GUI-TZ-DRILLS-SWITCH-BETWEEN-TABLE-AND-CARDS',
    component: 'Drills',
    name: 'The Drills page switches between the compact table and cards, and back',
    objective:
      'Confirm the Drills page starts as a compact table, that pressing "Cards" switches the list to cards and marks Cards as the chosen view, and that pressing "Compact" goes back to the table.',
    description:
      'Source: apps/web/public/test-cases.html, #view-compact / #view-detailed handlers, syncViewButtons() and paint(). A fresh browser has no saved "tc_view", so the page starts in compact mode (#view-compact aria-pressed "true"). #view-detailed sets viewMode "detailed": aria-pressed flips, #rows-cards gets class "on" and #case-list gets class "cards-mode". #view-compact undoes both. The choice is kept only in this browser (localStorage), which the case leaves on compact again.',
    severity: 'low',
    priority: 'p3',
    preconditions: 'The web console and the application are running; the operator this run was given can sign in and may open the Drills page.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...DRILLS(),
      DRILLS_READY,
      { action: 'assert_attribute', selector: '#view-compact', value: 'aria-pressed', must_contain: 'true', description: 'the compact table is the starting view',
        text: 'Check the list starts as a compact table', expected_text: 'The "Compact" button is shown as chosen.' },
      { action: 'click', selector: '#view-detailed', description: 'press Cards',
        text: 'Press "Cards"', expected_text: 'The list is shown as cards.' },
      { action: 'wait_for', selector: '#rows-cards.on', state: 'attached', timeout_ms: 20000, description: 'the cards area is switched on',
        text: 'Wait until the cards view is switched on', expected_text: 'The cards view is on.' },
      { action: 'assert_attribute', selector: '#view-detailed', value: 'aria-pressed', must_contain: 'true', description: 'Cards is shown as chosen',
        text: 'Check "Cards" is shown as chosen', expected_text: 'The "Cards" button is shown as chosen.' },
      { action: 'assert_attribute', selector: '#view-compact', value: 'aria-pressed', must_contain: 'false', description: 'Compact is no longer chosen',
        text: 'Check "Compact" is no longer chosen', expected_text: 'The "Compact" button is not chosen.' },
      { action: 'assert_attribute', selector: '#case-list', value: 'class', must_contain: 'cards-mode', description: 'the table area is in cards mode',
        text: 'Check the table area has switched to cards', expected_text: 'The list area is in cards mode.' },
      { action: 'click', selector: '#view-compact', description: 'press Compact',
        text: 'Press "Compact"', expected_text: 'The list goes back to a table.' },
      { action: 'wait_for', selector: '#rows-cards.on', state: 'detached', timeout_ms: 20000, description: 'the cards area is switched off again',
        text: 'Check the cards view is switched off', expected_text: 'The cards view is off.' },
      { action: 'assert_attribute', selector: '#view-compact', value: 'aria-pressed', must_contain: 'true', description: 'Compact is chosen again',
        text: 'Check "Compact" is chosen again', expected_text: 'The "Compact" button is shown as chosen.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'auth-required', 'drills', 'list-view'],
    dataProfile: OPERATOR_DATA,
    expected: 'The view switches from table to cards and back, and the chosen button is marked each time.',
    commonFailureCauses: 'The page was still loading when the button was pressed; the view buttons were renamed.',
  },

  /* ------------------------------------------------------------------ Drill sets list (test-suites.html) */
  {
    ...COMMON,
    key: 'SB-GUI-TZ-DRILL-SETS-COMPOSE-NEEDS-TWO-TICKED',
    component: 'Drill sets',
    name: 'Combining drill sets with none ticked is refused and asks for at least two',
    objective:
      'Make sure that pressing "Compose from selected" on the Drill sets page with no drill set ticked does not ask for a name or create anything: it says at least two drill sets must be selected, shown as a warning.',
    description:
      'Source: apps/web/public/test-suites.html, #compose-selected handler: when selectedIds.size < 2 it calls setStatus("Select at least two drill sets to compose.", true) and returns before prompt() and before POST /api/v1/test-suites/from-suites. The case first waits for the list to be drawn (#suite-list table.suite-table, after loadAll() has cleared its "Loading…" status), so the message is not overwritten by the page finishing its load.',
    severity: 'medium',
    priority: 'p2',
    preconditions: 'The web console and the application are running; the operator this run was given can sign in and may open the Drill sets page.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...DRILL_SETS(),
      DRILL_SETS_READY,
      { action: 'assert_selector_text', selector: '#sel-count', must_contain: '00 SELECTED', description: 'no drill set is ticked',
        text: 'Read the count of ticked drill sets', expected_text: 'It reads "00 SELECTED".' },
      { action: 'click', selector: '#compose-selected', description: 'press Compose from selected with nothing ticked',
        text: 'Press "Compose from selected" without ticking any drill set', expected_text: 'The page answers in its status line.' },
      { action: 'wait_for', selector: '#status-msg:has-text("Select at least two drill sets to compose.")', timeout_ms: 20000, description: 'the page asks for at least two',
        text: 'Wait for the status line', expected_text: 'It reads "Select at least two drill sets to compose."' },
      { action: 'assert_attribute', selector: '#status-msg', value: 'class', must_contain: 'err', description: 'the answer is shown as a warning',
        text: 'Check the status line is shown as a warning', expected_text: 'The status line is shown as a warning, not as a success message.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'auth-required', 'drill-sets', 'bulk-actions', 'negative'],
    dataProfile: OPERATOR_DATA,
    expected: '"Select at least two drill sets to compose." is shown as a warning; no name is asked for and nothing is created.',
    commonFailureCauses: 'The page was still loading when the button was pressed (its "Loading…" line then clears the message); the wording changed.',
  },
  {
    ...COMMON,
    key: 'SB-GUI-TZ-DRILL-SETS-DELETE-WITH-NOTHING-TICKED-IS-REFUSED',
    component: 'Drill sets',
    name: 'Deleting drill sets with none ticked is refused and asks for one to be ticked',
    objective:
      'Make sure that pressing "Delete selected" on the Drill sets page while no drill set is ticked deletes nothing and asks no question: the page says to select at least one drill set first, shown as a warning.',
    description:
      'Source: apps/web/public/test-suites.html, #delete-selected handler: when selectedIds.size is 0 it calls setStatus("Select at least one drill set first.", true) and returns before confirm() and before any DELETE /api/v1/test-suites/:id. The case waits for the list to be drawn first (#suite-list table.suite-table).',
    severity: 'high',
    priority: 'p1',
    preconditions: 'The web console and the application are running; the operator this run was given can sign in and may open the Drill sets page.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...DRILL_SETS(),
      DRILL_SETS_READY,
      { action: 'assert_selector_text', selector: '#sel-count', must_contain: '00 SELECTED', description: 'no drill set is ticked',
        text: 'Read the count of ticked drill sets', expected_text: 'It reads "00 SELECTED".' },
      { action: 'click', selector: '#delete-selected', description: 'press Delete selected with nothing ticked',
        text: 'Press "Delete selected" without ticking any drill set', expected_text: 'The page answers in its status line.' },
      { action: 'wait_for', selector: '#status-msg:has-text("Select at least one drill set first.")', timeout_ms: 20000, description: 'the page asks for a drill set to be ticked',
        text: 'Wait for the status line', expected_text: 'It reads "Select at least one drill set first."' },
      { action: 'assert_attribute', selector: '#status-msg', value: 'class', must_contain: 'err', description: 'the answer is shown as a warning',
        text: 'Check the status line is shown as a warning', expected_text: 'The status line is shown as a warning, not as a success message.' },
      { action: 'assert_selector_text', selector: '#sel-count', must_contain: '00 SELECTED', description: 'still nothing ticked',
        text: 'Read the count of ticked drill sets again', expected_text: 'It still reads "00 SELECTED".' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'auth-required', 'drill-sets', 'bulk-actions', 'negative'],
    dataProfile: OPERATOR_DATA,
    expected: '"Select at least one drill set first." is shown as a warning; nothing is deleted and no confirmation is asked.',
    commonFailureCauses: 'The page was still loading when the button was pressed; the wording of the refusal changed.',
  },

  /* ------------------------------------------------------------------ New drill set form (test-suite-form.html) */
  {
    ...COMMON,
    key: 'SB-GUI-TZ-DRILL-SET-FORM-NAME-IS-REQUIRED',
    component: 'Drill sets · New drill set form',
    name: 'Creating a drill set with no name is refused and the name box is put in front of the person',
    objective:
      'Confirm that pressing "Create drill set" on the new drill set form with no name does not create anything: the form says a drill set name is required, puts the cursor in the name box, and stays open.',
    description:
      'Source: apps/web/public/test-suite-form.html, #create-btn handler: an empty #f-name gives setStatus("Drill set name is required.", true) (#status-msg class err) and #f-name.focus(), and returns before POST /api/v1/test-suites and before the move to /test-suites.html. The page has no h1; its identity is the breadcrumb ".opsc-crumbs b" "New drill set" drawn by sbe-shell.js (as in sandbench-page-baseline.ts) and the tab title "New drill set". Before pressing, the case waits for #case-count "(0 selected)", written by updateCount() once the drills list (GET /api/v1/test-cases) has loaded, so the handler is attached. Nothing is typed or ticked (draft-autosave.js stays idle).',
    severity: 'high',
    priority: 'p1',
    preconditions: 'The web console and the application are running; the operator this run was given can sign in and may open the new drill set form.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...openPage('/test-suite-form.html', 'New drill set', 'New drill set', '.opsc-crumbs b:visible', 'New drill set'),
      { action: 'wait_for', selector: '#case-count:has-text("selected")', timeout_ms: 45000, description: 'the list of drills to choose from has loaded',
        text: 'Wait until the member drills area shows how many are selected', expected_text: 'It reads "(0 selected)".' },
      { action: 'click', selector: '#create-btn', description: 'press Create drill set with no name',
        text: 'Press "Create drill set" without entering a name', expected_text: 'The form answers in its status line.' },
      { action: 'wait_for', selector: '#status-msg:has-text("Drill set name is required.")', timeout_ms: 20000, description: 'the form asks for a name',
        text: 'Wait for the status line', expected_text: 'It reads "Drill set name is required."' },
      { action: 'assert_attribute', selector: '#status-msg', value: 'class', must_contain: 'err', description: 'the answer is shown as a warning',
        text: 'Check the status line is shown as a warning', expected_text: 'The status line is shown as a warning, not as a success message.' },
      { action: 'wait_for', selector: '#f-name:focus', timeout_ms: 10000, description: 'the cursor is put in the name box',
        text: 'Check the cursor is in the name box', expected_text: 'The "Drill set name" box is ready for typing.' },
      { action: 'assert_title', must_contain: 'New drill set', description: 'still on the form, not sent to the list',
        text: 'Check the browser tab', expected_text: 'The tab is still called "New drill set".' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'auth-required', 'drill-sets', 'drill-set-form', 'validation', 'negative'],
    dataProfile: OPERATOR_DATA,
    expected: '"Drill set name is required." is shown as a warning, the name box has the cursor, and no drill set is created.',
    commonFailureCauses: 'The list of drills did not load (the member count then stays empty); the wording changed.',
  },

  /* ------------------------------------------------------------------ New drill run (test-runs-new.html) */
  {
    ...COMMON,
    key: 'SB-GUI-TZ-NEW-RUN-NEEDS-A-MESSAGE-TYPE',
    component: 'Drill runs · New drill run',
    name: 'Starting a drill run with no message type is refused before anything is sent',
    objective:
      'Confirm that pressing "Start run" with the message type left empty does not start a run: the page says one field needs attention, marks the message type box as the problem and puts the cursor in it, and the box was shown as required from the start.',
    description:
      'Source: apps/web/public/test-runs-new.html (input data-field="messageTypeCode" required inside its label; #screen-action "Start run") and js/console-screen.js: markRequiredFields() adds span.sbe-required-mark " *" to the label; the #screen-action click runs validateBeforeSubmit(), which marks the empty required field through SbeFieldErrors.apply (aria-invalid "true", aria-describedby "sbe-field-err-messageTypeCode-…"), then setStatus("1 field needs attention below before this can be saved.", true) (#screen-status data-state "error"), focuses the field and returns before POST /api/v1/runs. The case first waits for refresh() of GET /api/v1/message-types to write "Up to date" into #screen-status, so its later status cannot overwrite the refusal. Nothing is typed (the form is watched by draft-autosave.js).',
    severity: 'high',
    priority: 'p1',
    preconditions: 'The web console and the application are running; the operator this run was given can sign in and may open the New drill run page.',
    steps: [
      ...OPERATOR_SIGN_IN,
      ...openPage('/test-runs-new.html', 'New drill run', 'New drill run', 'h1:visible', 'New drill run'),
      { action: 'wait_for', selector: '#screen-status:has-text("Up to date")', timeout_ms: 45000, description: 'the list of message types has loaded',
        text: 'Wait until the page says it is up to date', expected_text: 'The status line reads "Up to date".' },
      { action: 'assert_selector_count_min', selector: 'label .sbe-required-mark', value: '1', description: 'the message type box is marked as required',
        text: 'Check a box is marked as required', expected_text: 'The "Message type code" label carries a required mark.' },
      { action: 'click', selector: '#screen-action', description: 'press Start run with the message type empty',
        text: 'Press "Start run" without entering a message type', expected_text: 'The page checks the form instead of starting a run.' },
      { action: 'wait_for', selector: '#screen-status:has-text("1 field needs attention")', timeout_ms: 20000, description: 'the page says one field needs attention',
        text: 'Wait for the status line', expected_text: 'It says one field needs attention.' },
      { action: 'assert_selector_text', selector: '#screen-status', must_contain: '1 field needs attention below before this can be saved.', description: 'the full refusal',
        text: 'Read the status line', expected_text: 'It reads "1 field needs attention below before this can be saved."' },
      { action: 'assert_attribute', selector: '#screen-status', value: 'data-state', must_contain: 'error', description: 'the status line is shown as an error',
        text: 'Check the status line is shown as a warning', expected_text: 'The status line is shown as a warning, not as a success message.' },
      { action: 'assert_attribute', selector: '[data-field="messageTypeCode"]', value: 'aria-invalid', must_contain: 'true', description: 'the message type box is marked as the problem',
        text: 'Check the message type box is marked as the problem', expected_text: 'The "Message type code" box is marked as needing attention.' },
      { action: 'assert_attribute', selector: '[data-field="messageTypeCode"]', value: 'aria-describedby', must_contain: 'sbe-field-err-messageTypeCode', description: 'the box is linked to its own message',
        text: 'Check the box has its own message underneath', expected_text: 'The box is linked to a message that explains the problem.' },
      { action: 'wait_for', selector: '[data-field="messageTypeCode"]:focus', timeout_ms: 10000, description: 'the cursor is put in the message type box',
        text: 'Check the cursor is in the message type box', expected_text: 'The "Message type code" box is ready for typing.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'auth-required', 'drill-runs', 'validation', 'negative'],
    dataProfile: OPERATOR_DATA,
    expected: 'No run is started: the status reads "1 field needs attention below before this can be saved.", the message type box is marked and has the cursor.',
    commonFailureCauses: 'The list of message types did not load (the status then shows an error instead of "Up to date"); the wording changed.',
  },

  /* ------------------------------------------------------------------ Users (user-management.html), administrator */
  {
    ...COMMON,
    key: 'SB-GUI-TZ-NEW-USER-DIALOG-REFUSES-A-BLANK-FORM',
    component: 'User management · Users',
    name: 'The New user window refuses a blank form, names every required box, and closes without adding anyone',
    objective:
      'Confirm that an administrator who opens "New user" and presses "Create user" without filling anything in is refused in the window itself: each of the six required boxes (display name, username, email, initial password, security question and answer) says "Required.", and Cancel closes the window with nobody added.',
    description:
      'Source: apps/web/public/user-management.html (#ta-user-dialog, form #ta-user-form, slots [data-error-for=…], #ta-user-save) and js/configuration-users.js: load() unhides #ta-new when the users list answers with capabilities.manageUsers; openEditor(null) titles the dialog "New user" and the button "Create user"; the submit handler builds local = { displayName, username, email, password, securityQuestion, securityAnswer: "required" } and calls A.showFieldErrors (js/tenant-admin-common.js, FIELD_MESSAGES.required "Required."), returning before POST …/admin/tenants/:tenant/users. [data-close] closes the dialog (wireDialog). No user is created, so no seat of the 400-seat tenant is used. The administrator is never signed out.',
    severity: 'high',
    priority: 'p1',
    preconditions: 'The web console and the application are running; the administrator can sign in and may manage users.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/user-management.html', 'Users', 'Users', 'h1:visible', 'Users'),
      { action: 'wait_for', selector: '#ta-new', timeout_ms: 45000, description: 'the users list has loaded and the New user button is offered',
        text: 'Wait until the "New user" button is offered', expected_text: 'The "New user" button is shown.' },
      { action: 'click', selector: '#ta-new', description: 'open the New user window',
        text: 'Press "New user"', expected_text: 'The New user window opens.' },
      { action: 'wait_for', selector: '#ta-user-dialog[open]', timeout_ms: 20000, description: 'the window is open',
        text: 'Wait until the window is open', expected_text: 'The New user window is open.' },
      { action: 'assert_selector_text', selector: '#ta-user-title', must_contain: 'New user', description: 'the window is for a new user',
        text: 'Read the window heading', expected_text: 'It reads "New user".' },
      { action: 'click', selector: '#ta-user-save', description: 'press Create user on the blank form',
        text: 'Press "Create user" without filling anything in', expected_text: 'The window checks the form instead of creating a user.' },
      { action: 'wait_for', selector: '#ta-user-form [data-error-for="displayName"]:has-text("Required.")', timeout_ms: 20000, description: 'display name is required',
        text: 'Look under "Display name"', expected_text: 'It says "Required."' },
      { action: 'assert_selector_text', selector: '#ta-user-form [data-error-for="username"]', must_contain: 'Required.', description: 'username is required',
        text: 'Look under "Username"', expected_text: 'It says "Required."' },
      { action: 'assert_selector_text', selector: '#ta-user-form [data-error-for="email"]', must_contain: 'Required.', description: 'email is required',
        text: 'Look under "Email"', expected_text: 'It says "Required."' },
      { action: 'assert_selector_text', selector: '#ta-user-form [data-error-for="password"]', must_contain: 'Required.', description: 'initial password is required',
        text: 'Look under "Initial password"', expected_text: 'It says "Required."' },
      { action: 'assert_selector_text', selector: '#ta-user-form [data-error-for="securityQuestion"]', must_contain: 'Required.', description: 'security question is required',
        text: 'Look under "Security question"', expected_text: 'It says "Required."' },
      { action: 'assert_selector_text', selector: '#ta-user-form [data-error-for="securityAnswer"]', must_contain: 'Required.', description: 'security answer is required',
        text: 'Look under "Security answer"', expected_text: 'It says "Required."' },
      { action: 'click', selector: '#ta-user-dialog [data-close]', description: 'press Cancel',
        text: 'Press "Cancel"', expected_text: 'The window closes.' },
      { action: 'wait_for_hidden', selector: '#ta-user-dialog', timeout_ms: 20000, description: 'the window is closed',
        text: 'Check the window has closed', expected_text: 'The New user window is gone and the list of users is shown again.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'auth-required', 'as-admin', 'users', 'validation', 'negative'],
    dataProfile: ADMIN_DATA,
    expected: 'Each of the six required boxes says "Required.", no user is created, and Cancel closes the window.',
    commonFailureCauses: 'The users list did not load (the New user button then stays hidden); the administrator lacks the right to manage users.',
  },

  /* ------------------------------------------------------------------ User roles (user-roles.html), administrator */
  {
    ...COMMON,
    key: 'SB-GUI-TZ-NEW-ROLE-DIALOG-NEEDS-NAME-AND-PERMISSION',
    component: 'User management · User roles',
    name: 'The New role window refuses a role with no name and no permission, and closes without adding one',
    objective:
      'Confirm that an administrator who opens "New role" and presses "Create role" without filling anything in is refused in the window itself: the name box says "Required.", the permissions say "Choose at least one permission.", and Cancel closes the window with no role added.',
    description:
      'Source: apps/web/public/user-roles.html (#tar-new, #ta-role-dialog, form #ta-role-form, slots [data-error-for="name"] and [data-error-for="permissions"], #ta-role-save) and js/configuration-user-roles-tab.js: load() unhides #tar-new once …/roles and …/permissions have answered; openEditor(null) titles the dialog "New role" and the button "Create role" with no permission ticked; the submit handler sets local.name and local.permissions to "required" and calls A.showFieldErrors with the override "Choose at least one permission." (FIELD_MESSAGES.required "Required." in js/tenant-admin-common.js), returning before POST …/roles. [data-close] closes the dialog. Nothing is typed or ticked (the role form is watched by draft-autosave.js). The administrator is never signed out.',
    severity: 'high',
    priority: 'p1',
    preconditions: 'The web console and the application are running; the administrator can sign in and may manage roles.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/user-roles.html', 'User roles', 'User roles', 'h1:visible', 'User roles'),
      { action: 'wait_for', selector: '#tar-new', timeout_ms: 45000, description: 'the roles have loaded and the New role button is offered',
        text: 'Wait until the "New role" button is offered', expected_text: 'The "New role" button is shown.' },
      { action: 'click', selector: '#tar-new', description: 'open the New role window',
        text: 'Press "New role"', expected_text: 'The New role window opens.' },
      { action: 'wait_for', selector: '#ta-role-dialog[open]', timeout_ms: 20000, description: 'the window is open',
        text: 'Wait until the window is open', expected_text: 'The New role window is open.' },
      { action: 'assert_selector_text', selector: '#ta-role-title', must_contain: 'New role', description: 'the window is for a new role',
        text: 'Read the window heading', expected_text: 'It reads "New role".' },
      { action: 'assert_selector_text', selector: '#ta-role-save', must_contain: 'Create role', description: 'the button creates a role',
        text: 'Read the button at the bottom of the window', expected_text: 'It reads "Create role".' },
      { action: 'click', selector: '#ta-role-save', description: 'press Create role on the blank form',
        text: 'Press "Create role" without filling anything in', expected_text: 'The window checks the form instead of creating a role.' },
      { action: 'wait_for', selector: '#ta-role-form [data-error-for="name"]:has-text("Required.")', timeout_ms: 20000, description: 'a name is required',
        text: 'Look under "Name"', expected_text: 'It says "Required."' },
      { action: 'assert_selector_text', selector: '#ta-role-form [data-error-for="permissions"]', must_contain: 'Choose at least one permission.', description: 'at least one permission is required',
        text: 'Look under "Permissions"', expected_text: 'It says "Choose at least one permission."' },
      { action: 'click', selector: '#ta-role-dialog [data-close]', description: 'press Cancel',
        text: 'Press "Cancel"', expected_text: 'The window closes.' },
      { action: 'wait_for_hidden', selector: '#ta-role-dialog', timeout_ms: 20000, description: 'the window is closed',
        text: 'Check the window has closed', expected_text: 'The New role window is gone and the list of roles is shown again.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'auth-required', 'as-admin', 'roles', 'validation', 'negative'],
    dataProfile: ADMIN_DATA,
    expected: 'The name says "Required.", the permissions say "Choose at least one permission.", no role is created, and Cancel closes the window.',
    commonFailureCauses: 'The roles or the permission catalogue did not load (the New role button then stays hidden); the administrator lacks the right to manage roles.',
  },
];

export const SB_NEW_GUI_TZ_CASES: CaseDef[] = tagSource(FILE, C);
