/**
 * Sand Bench browser checks for the pages whose file name starts with r or s (the reports-* pages excepted):
 * Rule Bench (Create new rule, Existing rules, Rule detail, Stage rules, Validate rules, Export rules), New schedule,
 * Security & cryptography, Schema Converter, Drill set evidence pack and the ISO 20022 family reference.
 *
 * What the catalogue already had for these pages: page-identity deep links and "reachable to its actor" probes
 * (sandbench-e2e-gui-cases.ts, sandbench-page-baseline.ts) and API-level use-case flows (sandbench-usecase-flow-cases-
 * batch1/2a/2f/2g). Nothing drove the pages' own controls. Every case below does: it presses the page's main button
 * in a state where the page must refuse or explain, or it walks the step a person takes, and checks the words the
 * page shows. No case creates, changes or removes a record on the server (the rule wizard's "Save draft" writes only
 * to the browser's own storage, which goes away with the test's browser session), so no cleanup is needed.
 *
 * Where each fact was read (read-only copy of the build under test, D:\smchandrupatla\sbe-local-stack):
 *  - apps/web/public/rule-bench-create.html + js/rule-bench-create.js: #rw-next / #rw-back / #rw-save-draft,
 *    #rw-step-count "Step n of 5", #rw-status messages ("Complete the required rule details before continuing.",
 *    "Select, upload, or generate a schema before continuing.", "Draft saved in this browser."), field messages from
 *    validateDetails() rendered by js/field-errors.js as .sbe-field-error, #rw-draft-state[data-state] (new / dirty / saved)
 *    set by setDraftState() at the end of the module (the readiness signal), draft kept under localStorage
 *    "sbe.ruleWizard.draft.v1" and restored on load.
 *  - apps/web/public/rule-bench-existing.html: "New rule" link in .rb-actions, #rows rows or #rb-empty once loaded.
 *  - apps/web/public/rule-bench-detail.html + js/rule-bench.js: no id -> #status "No rule id in the URL. Open a rule from
 *    Existing rules."; unknown id -> GET /api/v1/rules/:id answers not_found "Rule not found"
 *    (apps/api/src/modules/detectionRules.ts getDetectionRule), shown in #status with class rb-err; #rb-fields stays hidden.
 *  - apps/web/public/rule-bench-stage.html, rule-bench-validate.html, rule-bench-export.html + js/console-screen.js:
 *    data-write ".../rules/:id/stage|validate" with no chosen row -> endpointFor() throws "Select a row above before using
 *    this action."; refresh() writes "Up to date" into #screen-status when the list has loaded; setStatus() sets
 *    data-state "error" / "ok". Export button (inline script) -> "Downloaded.".
 *  - apps/web/public/schedules-new.html + js/console-screen.js validateBeforeSubmit(): required Name, Drill set or drill
 *    and Cadence are empty on a fresh form -> "3 fields need attention below before this can be saved."; aria-invalid on
 *    each; markRequiredFields() adds .sbe-required-mark and clears a field's error on input.
 *  - apps/web/public/security.html + js/admin-guard.js (data-require-admin="any"): #sbe-admin-blocked-message "Administrators
 *    only" / "This screen is restricted to tenant administrators."; GET /api/v1/security/status needs security:manage
 *    (apps/api/src/security/registerSecurity.ts) -> "Missing permission security:manage" in #status and #aesState
 *    "Unavailable"; for the administrator #coverage "Coverage ...", #health "Vault/transit: ... decrypt always on",
 *    #aesState class ok or warn.
 *  - apps/web/public/schema-converter.html + js/schema-converter.js: step 0 hint "Validate and inspect the source definition
 *    first.", #converter-next / #inspect / #converter-back disabled; #choose-scheme sets sessionStorage
 *    "sbe_converter_picking" and opens /?page=schemeDefinitions&pickFor=msgSchemaConverter (heading "Scheme definitions",
 *    js/preview-parts/part-04.js); coming back with no pick -> #converter-status "No schema was picked. Choose an existing
 *    schema to continue.".
 *  - apps/web/public/suite-evidence.html + js/suite-evidence.js: #evidence-suite first option "Choose a drill set";
 *    Build evidence pack with none chosen -> "Choose a drill set first.".
 *  - apps/web/public/reference.html: #import-form submit with no XSD -> #import-status "Select an XSD file first.".
 *  - Page titles and headings: apps/api/src/catalog/sandbench-page-baseline.ts (verified identities) and the pages above.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

export const SB_NEW_GUI_RS_SUITE: SuiteDef = {
  key: 'sb-new-gui-rs',
  name: 'Rule Bench, schedules, security and schema screens: what a person does on them',
  description:
    'Browser checks of the main button on the Rule Bench, New schedule, Security, Schema Converter, evidence pack and ISO reference screens, including what each screen says when it must refuse.',
  typeKey: 'e2eGui',
  category: 'qa',
};

const UI_RULES = { browser: 'chromium', viewport: { width: 1440, height: 1000 } };

/** Sign in as the operator the run is given, then wait for the console menu before opening any other page. */
const OPERATOR_SIGNIN = [
  {
    action: 'sign_in', value: '{{username}}', expected: '{{password}}', timeout_ms: 20000,
    description: 'sign in as the operator (uses the worker session cache when possible)',
    text: 'Sign in as the operator', expected_text: 'The operator is signed in.',
  },
  {
    action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: 30000,
    description: 'the console menu is shown: the application confirmed the session',
    text: 'Wait until the console menu appears', expected_text: 'The console menu is shown.',
  },
];

/** The same as the administrator (never signed out: the session is shared by the worker). */
const ADMIN_SIGNIN = [
  {
    action: 'sign_in', value: '{{admin_username}}', expected: '{{admin_password}}', timeout_ms: 20000,
    description: 'sign in as the administrator (uses the worker session cache when possible)',
    text: 'Sign in as the administrator', expected_text: 'The administrator is signed in.',
  },
  {
    action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: 30000,
    description: 'the console menu is shown: the application confirmed the session',
    text: 'Wait until the console menu appears', expected_text: 'The console menu is shown.',
  },
];

/** Open a page by its address and prove it is that page: its visible heading, then its tab title. */
function openPage(path: string, screen: string, title: string, heading: string, headingSelector = 'h1:visible') {
  const sel = `${headingSelector}:has-text(${JSON.stringify(heading)})`;
  return [
    { action: 'navigate', value: `{{web}}${path}`, description: `open the ${screen} page`, text: `Open the ${screen} page`, expected_text: 'The page starts to load.' },
    { action: 'wait_for', selector: sel, timeout_ms: 30000, description: 'the page heading is visible', text: `Wait until the heading "${heading}" is shown`, expected_text: `The heading "${heading}" is shown.` },
    { action: 'assert_title', must_contain: title, description: 'the browser tab names the requested page', text: 'Check the name of the browser tab', expected_text: `The tab is named "${title}".` },
  ];
}

const OPERATOR_DATA: CaseDef['dataProfile'] = {
  profile: 'demo-identity',
  data: 'Sign-in as the operator the run is given. Nothing is typed into the application except what the steps say, and nothing is saved on the server.',
  source: 'environment identity',
};
const ADMIN_DATA: CaseDef['dataProfile'] = {
  profile: 'administrator-identity',
  data: 'Sign-in as the administrator. Nothing is changed and the administrator is never signed out.',
  source: 'environment identity',
};

/** What every case here has in common. */
function guiCase(c: Omit<CaseDef, 'suiteKey' | 'testType' | 'method' | 'validationRules' | 'estimatedDuration'>): CaseDef {
  return {
    suiteKey: SB_NEW_GUI_RS_SUITE.key,
    testType: 'ui',
    method: 'playwright',
    validationRules: UI_RULES,
    timeoutSeconds: 180,
    estimatedDuration: '1-5m',
    ...c,
  };
}

const RULE_CREATE_READY = {
  action: 'wait_for', selector: '#rw-draft-state[data-state="new"]', timeout_ms: 30000,
  description: 'the creation steps are ready: the draft line reads "Draft — not yet saved"',
  text: 'Wait until the line under the step list says the draft is not yet saved', expected_text: 'The creation steps are ready to use.',
};

const C: CaseDef[] = [
  // ---- Rule Bench: Create new rule ---------------------------------------------------------------------------------
  guiCase({
    key: 'SB-GUI-RS-RULE-WIZARD-DETAILS-REQUIRED',
    name: 'Create new rule will not move on until the rule has a name, a category and a severity',
    objective:
      'Open Create new rule and press Next without filling anything in. Confirm the page stays on step 1 of 5, says the required details must be completed first, and puts a message under the name, category and severity, so nobody can start a rule that has no name or seriousness.',
    description:
      'Operator opens {{web}}/rule-bench-create.html, waits for #rw-draft-state[data-state="new"] (set at the end of js/rule-bench-create.js), clicks #rw-next with an empty form. validateDetails() returns three errors applied by SbeFieldErrors (.sbe-field-error: "Enter a rule name.", "Choose the category this rule belongs to.", "Choose how serious a match is."), run() reports "Complete the required rule details before continuing." in #rw-status, #rw-name gets aria-invalid="true", #rw-step-count stays "Step 1 of 5" and #rw-back stays disabled.',
    severity: 'high', priority: 'p1',
    preconditions: 'The web console and the application are running; the operator can sign in and may open Rule Bench.',
    steps: [
      ...OPERATOR_SIGNIN,
      ...openPage('/rule-bench-create.html', 'Create new rule', 'Create new rule', 'Create new rule'),
      RULE_CREATE_READY,
      { action: 'click', selector: '#rw-next', description: 'press Next with nothing filled in', text: 'Press "Next: Select schema" without filling in any detail', expected_text: 'The page does not move on.' },
      { action: 'wait_for', selector: '#rw-status:has-text("Complete the required rule details before continuing.")', timeout_ms: 15000,
        description: 'the page says the details must be completed first', text: 'Read the message under the form', expected_text: 'It says "Complete the required rule details before continuing."' },
      { action: 'wait_for', selector: '.sbe-field-error:has-text("Enter a rule name.")', timeout_ms: 10000,
        description: 'the name field explains what is missing', text: 'Look under the rule name', expected_text: 'It says "Enter a rule name."' },
      { action: 'wait_for', selector: '.sbe-field-error:has-text("Choose the category this rule belongs to.")', timeout_ms: 10000,
        description: 'the category field explains what is missing', text: 'Look under the category', expected_text: 'It says "Choose the category this rule belongs to."' },
      { action: 'wait_for', selector: '.sbe-field-error:has-text("Choose how serious a match is.")', timeout_ms: 10000,
        description: 'the severity field explains what is missing', text: 'Look under the severity', expected_text: 'It says "Choose how serious a match is."' },
      { action: 'assert_attribute', selector: '#rw-name', value: 'aria-invalid', must_contain: 'true',
        description: 'the name field is marked as needing attention', text: 'Check the rule name is marked as needing attention', expected_text: 'The name field is marked as not valid.' },
      { action: 'assert_selector_text', selector: '#rw-step-count', must_contain: 'Step 1 of 5',
        description: 'still on the first step', text: 'Read the step counter', expected_text: 'It still reads "Step 1 of 5".' },
      { action: 'assert_attribute_exists', selector: '#rw-back', value: 'disabled',
        description: 'Back is not offered on the first step', text: 'Check the Back button', expected_text: 'Back cannot be pressed on the first step.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'rule-bench', 'negative'],
    dataProfile: OPERATOR_DATA,
    expected: 'The page stays on step 1 of 5 with "Complete the required rule details before continuing." and one message under each of name, category and severity.',
    component: 'Rule Bench · Create new rule',
    commonFailureCauses: 'The page script did not load (the draft line never gets its state), or the wording of a message changed in the product.',
  }),
  guiCase({
    key: 'SB-GUI-RS-RULE-WIZARD-SCHEMA-REQUIRED',
    name: 'Create new rule asks for a schema before the conditions step, and Back returns to the details',
    objective:
      'Fill in a rule name, category and severity, go on to step 2 and press Next again without choosing a schema. Confirm the page stays on step 2 of 5 and asks for a schema to be selected, uploaded or generated first, and that Back returns to the rule details.',
    description:
      'Operator fills #rw-name, selects #rw-category "fraud" and #rw-severity "medium", clicks #rw-next: showStep(1) -> #rw-step-count "Step 2 of 5" and fieldset[data-step="1"] (legend "Select schema") shown. Clicking #rw-next with no selectedSchema throws "Select, upload, or generate a schema before continuing." into #rw-status and the step stays 2. #rw-back -> "Step 1 of 5", legend "Rule details". Nothing is sent to the rules API (the wizard only posts on "Save rule" at step 5).',
    severity: 'high', priority: 'p1',
    preconditions: 'The web console and the application are running; the operator can sign in and may open Rule Bench.',
    steps: [
      ...OPERATOR_SIGNIN,
      ...openPage('/rule-bench-create.html', 'Create new rule', 'Create new rule', 'Create new rule'),
      RULE_CREATE_READY,
      { action: 'type', selector: '#rw-name', value: 'Browser check rule, never saved', description: 'type a rule name', text: 'Type a rule name', expected_text: 'The name is filled in.', testData: 'Rule name "Browser check rule, never saved".' },
      { action: 'select', selector: '#rw-category', value: 'fraud', description: 'choose the Fraud category', text: 'Choose the category Fraud', expected_text: 'Fraud is chosen.' },
      { action: 'select', selector: '#rw-severity', value: 'medium', description: 'choose the Medium severity', text: 'Choose the severity Medium', expected_text: 'Medium is chosen.' },
      { action: 'click', selector: '#rw-next', description: 'go on to the schema step', text: 'Press "Next: Select schema"', expected_text: 'The page moves on to the schema step.' },
      { action: 'wait_for', selector: '#rw-step-count:has-text("Step 2 of 5")', timeout_ms: 15000,
        description: 'the step counter reads step 2 of 5', text: 'Read the step counter', expected_text: 'It reads "Step 2 of 5".' },
      { action: 'wait_for', selector: 'fieldset[data-step="1"] legend:has-text("Select schema")', timeout_ms: 10000,
        description: 'the Select schema step is shown', text: 'Look at the step shown', expected_text: 'The "Select schema" step is shown.' },
      { action: 'click', selector: '#rw-next', description: 'press Next again with no schema chosen', text: 'Press Next again without choosing a schema', expected_text: 'The page does not move on.' },
      { action: 'wait_for', selector: '#rw-status:has-text("Select, upload, or generate a schema before continuing.")', timeout_ms: 15000,
        description: 'the page asks for a schema first', text: 'Read the message under the form', expected_text: 'It says "Select, upload, or generate a schema before continuing."' },
      { action: 'assert_selector_text', selector: '#rw-step-count', must_contain: 'Step 2 of 5',
        description: 'still on step 2', text: 'Read the step counter again', expected_text: 'It still reads "Step 2 of 5".' },
      { action: 'click', selector: '#rw-back', description: 'go back one step', text: 'Press Back', expected_text: 'The page goes back to the rule details.' },
      { action: 'wait_for', selector: '#rw-step-count:has-text("Step 1 of 5")', timeout_ms: 15000,
        description: 'the step counter reads step 1 of 5', text: 'Read the step counter', expected_text: 'It reads "Step 1 of 5".' },
      { action: 'wait_for', selector: 'fieldset[data-step="0"] legend:has-text("Rule details")', timeout_ms: 10000,
        description: 'the Rule details step is shown again', text: 'Look at the step shown', expected_text: 'The "Rule details" step is shown again.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'rule-bench', 'negative'],
    dataProfile: { profile: 'synthetic', data: 'A rule name typed into the form, category Fraud and severity Medium. Nothing is saved: the case stops before the last step.', source: 'written in the case' },
    expected: 'Step 2 refuses to continue with "Select, upload, or generate a schema before continuing."; Back shows step 1 of 5 again.',
    component: 'Rule Bench · Create new rule',
    commonFailureCauses: 'The page script did not load, or the message wording changed in the product.',
  }),
  guiCase({
    key: 'SB-GUI-RS-RULE-WIZARD-DRAFT-SURVIVES-RELOAD',
    name: 'A rule draft saved in the browser is still there after the page is opened again',
    objective:
      'Fill in the rule details, press Save draft, then open the page again. Confirm the line about the draft goes from not yet saved, to unsaved changes, to saved in this browser, and that the reopened page still has the details: Next moves straight on to step 2 without typing anything again.',
    description:
      'Operator opens {{web}}/rule-bench-create.html: #rw-draft-state reads "Draft — not yet saved" (data-state new). Typing and choosing set data-state dirty ("Draft — unsaved changes"). #rw-save-draft -> persistLocalDraft() writes localStorage "sbe.ruleWizard.draft.v1", #rw-status "Draft saved in this browser.", data-state saved. Reopening the page: restoreLocalDraft() refills the form and setDraftState("saved"); #rw-next then passes validateDetails() and shows "Step 2 of 5", which proves the name, category and severity came back. The draft lives only in this test\'s browser storage; nothing is sent to the server.',
    severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the operator can sign in and may open Rule Bench. The test starts in a fresh browser session, so no older draft is present.',
    steps: [
      ...OPERATOR_SIGNIN,
      ...openPage('/rule-bench-create.html', 'Create new rule', 'Create new rule', 'Create new rule'),
      RULE_CREATE_READY,
      { action: 'assert_selector_text', selector: '#rw-draft-state', must_contain: 'not yet saved',
        description: 'a fresh form is not yet saved', text: 'Read the draft line', expected_text: 'It says the draft is not yet saved.' },
      { action: 'type', selector: '#rw-name', value: 'Browser draft check, never saved on the server', description: 'type a rule name', text: 'Type a rule name', expected_text: 'The name is filled in.', testData: 'Rule name "Browser draft check, never saved on the server".' },
      { action: 'select', selector: '#rw-category', value: 'aml', description: 'choose the AML category', text: 'Choose the category AML', expected_text: 'AML is chosen.' },
      { action: 'select', selector: '#rw-severity', value: 'low', description: 'choose the Low severity', text: 'Choose the severity Low', expected_text: 'Low is chosen.' },
      { action: 'wait_for', selector: '#rw-draft-state[data-state="dirty"]', timeout_ms: 10000,
        description: 'the draft line notices the change', text: 'Read the draft line', expected_text: 'It says there are unsaved changes.' },
      { action: 'assert_selector_text', selector: '#rw-draft-state', must_contain: 'unsaved changes',
        description: 'the draft line reads "Draft — unsaved changes"', text: 'Check the wording of the draft line', expected_text: 'It reads "Draft — unsaved changes".' },
      { action: 'click', selector: '#rw-save-draft', description: 'save the draft in this browser', text: 'Press "Save draft"', expected_text: 'The draft is kept in this browser.' },
      { action: 'wait_for', selector: '#rw-status:has-text("Draft saved in this browser.")', timeout_ms: 15000,
        description: 'the page confirms the draft was saved', text: 'Read the message under the form', expected_text: 'It says "Draft saved in this browser."' },
      { action: 'wait_for', selector: '#rw-draft-state[data-state="saved"]', timeout_ms: 10000,
        description: 'the draft line says it is saved', text: 'Read the draft line', expected_text: 'It says the draft is saved in this browser.' },
      ...openPage('/rule-bench-create.html', 'Create new rule', 'Create new rule', 'Create new rule'),
      { action: 'wait_for', selector: '#rw-draft-state[data-state="saved"]', timeout_ms: 30000,
        description: 'the reopened page found the saved draft', text: 'Read the draft line on the reopened page', expected_text: 'It says the draft is saved in this browser.' },
      { action: 'assert_selector_text', selector: '#rw-draft-state', must_contain: 'saved in this browser',
        description: 'the draft line reads "Draft — saved in this browser"', text: 'Check the wording of the draft line', expected_text: 'It reads "Draft — saved in this browser".' },
      { action: 'click', selector: '#rw-next', description: 'go on with the restored details', text: 'Press "Next: Select schema" without typing anything again', expected_text: 'The page moves on, because the details came back.' },
      { action: 'wait_for', selector: '#rw-step-count:has-text("Step 2 of 5")', timeout_ms: 15000,
        description: 'the restored details pass the first step', text: 'Read the step counter', expected_text: 'It reads "Step 2 of 5".' },
    ],
    timeoutSeconds: 240,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'rule-bench', 'draft'],
    dataProfile: { profile: 'synthetic', data: 'A rule name typed into the form, category AML and severity Low, kept only in the browser of this test. Nothing is saved on the server.', source: 'written in the case' },
    expected: 'The draft line goes from not yet saved, to unsaved changes, to saved in this browser; after reopening, the page still says saved and Next reaches step 2 of 5.',
    component: 'Rule Bench · Create new rule',
    commonFailureCauses: 'The browser refused local storage, or the page script did not load.',
  }),
  // ---- Rule Bench: Existing rules and Rule detail -------------------------------------------------------------------
  guiCase({
    key: 'SB-GUI-RS-RULE-LIST-NEW-RULE-OPENS-WIZARD',
    name: 'Existing rules finishes loading and its New rule button opens the rule creation steps',
    objective:
      'Open Existing rules and wait until it shows either its rules or the message that there are none yet, then press New rule. Confirm the Create new rule page opens at step 1 of 5, ready to use, so a person can always start a rule from the library.',
    description:
      'Operator opens {{web}}/rule-bench-existing.html; SbeRuleBench.listRules() fills #rows or shows #rb-empty ("No detection rules yet"); the case waits for "#rows tr:visible, #rb-empty:visible" (a failed load shows neither). Clicking ".rb-actions a" "New rule" (href /rule-bench-create.html) opens the wizard: heading and title "Create new rule", #rw-draft-state[data-state="new"], #rw-step-count "Step 1 of 5".',
    severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the operator can sign in and may read rules.',
    steps: [
      ...OPERATOR_SIGNIN,
      ...openPage('/rule-bench-existing.html', 'Existing rules', 'Existing rules', 'Existing rules'),
      { action: 'wait_for', selector: '#rows tr:visible, #rb-empty:visible', timeout_ms: 30000,
        description: 'the library has loaded: rules, or the empty-library message', text: 'Wait until the list shows rules or says there are none yet', expected_text: 'The list has finished loading.' },
      { action: 'click', selector: '.rb-actions a:has-text("New rule")', description: 'press New rule', text: 'Press "New rule"', expected_text: 'The Create new rule page opens.' },
      { action: 'wait_for', selector: 'h1:visible:has-text("Create new rule")', timeout_ms: 30000,
        description: 'the Create new rule heading is shown', text: 'Wait until the heading "Create new rule" is shown', expected_text: 'The heading "Create new rule" is shown.' },
      { action: 'assert_title', must_contain: 'Create new rule', description: 'the browser tab names the Create new rule page', text: 'Check the name of the browser tab', expected_text: 'The tab is named "Create new rule".' },
      RULE_CREATE_READY,
      { action: 'assert_selector_text', selector: '#rw-step-count', must_contain: 'Step 1 of 5',
        description: 'the creation starts at the first step', text: 'Read the step counter', expected_text: 'It reads "Step 1 of 5".' },
    ],
    timeoutSeconds: 240,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'rule-bench', 'navigation'],
    dataProfile: OPERATOR_DATA,
    expected: 'The library loads (rules or the empty message) and New rule opens Create new rule at step 1 of 5.',
    component: 'Rule Bench · Existing rules',
    commonFailureCauses: 'The rules list failed to load (the page then shows an error instead of rows or the empty message).',
  }),
  guiCase({
    key: 'SB-GUI-RS-RULE-DETAIL-WITHOUT-RULE-EXPLAINS',
    name: 'Rule detail opened without a rule says which rule is missing and offers the way back',
    objective:
      'Open the Rule detail page directly, without choosing a rule first. Confirm it says no rule was given and that a rule should be opened from Existing rules, shows no form to edit, and that its Back to Existing rules button takes the person there.',
    description:
      'Operator opens {{web}}/rule-bench-detail.html with no query. The inline script finds no id/ruleId and sets #status "No rule id in the URL. Open a rule from Existing rules." (class rb-err); #rb-fields keeps its hidden attribute. Clicking ".rb-actions a" "Back to Existing rules" (href /rule-bench-existing.html) opens Existing rules.',
    severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the operator can sign in and may open Rule Bench.',
    steps: [
      ...OPERATOR_SIGNIN,
      ...openPage('/rule-bench-detail.html', 'Rule detail', 'Rule detail', 'Rule detail'),
      { action: 'wait_for', selector: '#status:has-text("No rule id in the URL.")', timeout_ms: 20000,
        description: 'the page says no rule was given', text: 'Read the message on the page', expected_text: 'It says no rule was given.' },
      { action: 'assert_selector_text', selector: '#status', must_contain: 'Open a rule from Existing rules.',
        description: 'the page says where to open a rule from', text: 'Read the rest of the message', expected_text: 'It says "Open a rule from Existing rules."' },
      { action: 'wait_for', selector: '#rb-fields', state: 'hidden', timeout_ms: 10000,
        description: 'no rule form is shown', text: 'Check that no form to edit a rule is shown', expected_text: 'There is no rule form on the page.' },
      { action: 'click', selector: '.rb-actions a:has-text("Back to Existing rules")', description: 'press Back to Existing rules', text: 'Press "Back to Existing rules"', expected_text: 'The Existing rules page opens.' },
      { action: 'wait_for', selector: 'h1:visible:has-text("Existing rules")', timeout_ms: 30000,
        description: 'the Existing rules heading is shown', text: 'Wait until the heading "Existing rules" is shown', expected_text: 'The heading "Existing rules" is shown.' },
      { action: 'assert_title', must_contain: 'Existing rules', description: 'the browser tab names Existing rules', text: 'Check the name of the browser tab', expected_text: 'The tab names Existing rules.' },
    ],
    timeoutSeconds: 240,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'rule-bench', 'empty-state'],
    dataProfile: OPERATOR_DATA,
    expected: 'The page says "No rule id in the URL. Open a rule from Existing rules.", shows no form, and Back reaches Existing rules.',
    component: 'Rule Bench · Rule detail',
    commonFailureCauses: 'The wording changed in the product, or the Back link moved.',
  }),
  guiCase({
    key: 'SB-GUI-RS-RULE-DETAIL-UNKNOWN-RULE-REPORTED',
    name: 'Rule detail for a rule that does not exist reports it is not found and shows no form',
    objective:
      'Open the Rule detail page for a rule that does not exist. Confirm the page reports the rule was not found, keeps the editing form and the history panel out of sight, and does not rename the browser tab as if a rule had opened.',
    description:
      'Operator opens {{web}}/rule-bench-detail.html?id=does-not-exist. SbeRuleBench.getRule() calls GET /api/v1/rules/does-not-exist, which answers not_found "Rule not found" (detectionRules.ts getDetectionRule; ids are text, so any id is a clean lookup). The catch sets #status with class rb-err; js/rule-bench.js request() puts the whole error object into the message (body.error is an object), so the case checks the words "Rule not found" inside it. #rb-fields and #rb-activity keep their hidden attribute; document.title stays "Sand Bench · Rule detail" (it is renamed only on success).',
    severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the operator can sign in and may read rules.',
    steps: [
      ...OPERATOR_SIGNIN,
      { action: 'navigate', value: '{{web}}/rule-bench-detail.html?id=does-not-exist', description: 'open Rule detail for a rule that does not exist',
        text: 'Open the Rule detail page for a rule that does not exist', expected_text: 'The page starts to load.', testData: 'A rule reference that no rule has ("does-not-exist").' },
      { action: 'wait_for', selector: 'h1:visible:has-text("Rule detail")', timeout_ms: 30000,
        description: 'the Rule detail heading is shown', text: 'Wait until the heading "Rule detail" is shown', expected_text: 'The heading "Rule detail" is shown.' },
      { action: 'wait_for', selector: '#status.rb-err', timeout_ms: 30000,
        description: 'the page shows a problem message', text: 'Wait for the message on the page', expected_text: 'A problem message is shown.' },
      { action: 'assert_selector_text', selector: '#status', must_contain: 'Rule not found',
        description: 'the message says the rule was not found', text: 'Read the message', expected_text: 'It says "Rule not found".' },
      { action: 'wait_for', selector: '#rb-fields', state: 'hidden', timeout_ms: 10000,
        description: 'no rule form is shown', text: 'Check that no form to edit a rule is shown', expected_text: 'There is no rule form on the page.' },
      { action: 'wait_for', selector: '#rb-activity', state: 'hidden', timeout_ms: 10000,
        description: 'no history, versions or notes panel is shown', text: 'Check that no history panel is shown', expected_text: 'There is no history, versions or notes panel.' },
      { action: 'assert_title', must_contain: 'Rule detail', description: 'the tab still says Rule detail, not a rule name', text: 'Check the name of the browser tab', expected_text: 'The tab still says "Rule detail".' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'rule-bench', 'negative'],
    dataProfile: { profile: 'negative', data: 'A rule reference that does not exist ("does-not-exist").', source: 'written in the case' },
    expected: 'The page reports "Rule not found", shows neither the form nor the history panel, and keeps the tab title "Rule detail".',
    component: 'Rule Bench · Rule detail',
    knownWorkarounds: 'The message currently shows the technical error record around the words "Rule not found"; the case accepts that and checks only those words.',
    commonFailureCauses: 'The rules service answered with another problem (for example a permission refusal), so the words "Rule not found" are absent.',
  }),
  // ---- Rule Bench: Stage, Validate, Export --------------------------------------------------------------------------
  guiCase({
    key: 'SB-GUI-RS-RULE-STAGE-NEEDS-A-CHOSEN-RULE',
    name: 'Stage rules refuses to stage anything until a rule is chosen in its list',
    objective:
      'Open Stage rules, wait until its list of rules waiting for staging has loaded, and press Stage selected without choosing a rule. Confirm the page asks the person to choose a row first and reports it as a problem, so nothing is staged by accident.',
    description:
      'Operator opens {{web}}/rule-bench-stage.html (data-read /api/v1/rules?status=in_review, data-write /api/v1/rules/:id/stage). The case waits for #screen-status "Up to date" (refresh() done), clicks #screen-action "Stage selected"; console-screen.js endpointFor() finds no :id (no query, no selected row) and throws "Select a row above before using this action.", shown in #screen-status with data-state "error". No stage request is sent; "Saved." never appears.',
    severity: 'high', priority: 'p1',
    preconditions: 'The web console and the application are running; the operator can sign in and may read rules.',
    steps: [
      ...OPERATOR_SIGNIN,
      ...openPage('/rule-bench-stage.html', 'Stage rules', 'Stage rules', 'Stage rules'),
      { action: 'wait_for', selector: '#screen-status:has-text("Up to date")', timeout_ms: 30000,
        description: 'the list of rules waiting for staging has loaded', text: 'Wait until the status line says the list is up to date', expected_text: 'The status line says "Up to date".' },
      { action: 'click', selector: '#screen-action', description: 'press Stage selected with no rule chosen', text: 'Press "Stage selected" without choosing a rule', expected_text: 'Nothing is staged.' },
      { action: 'wait_for', selector: '#screen-status:has-text("Select a row above before using this action.")', timeout_ms: 15000,
        description: 'the page asks for a rule to be chosen first', text: 'Read the status line', expected_text: 'It says "Select a row above before using this action."' },
      { action: 'assert_attribute', selector: '#screen-status', value: 'data-state', must_contain: 'error',
        description: 'the message is shown as a problem', text: 'Check the message is shown as a problem', expected_text: 'The status line is marked as an error.' },
      { action: 'wait_for', selector: '#screen-status:has-text("Saved.")', state: 'detached', timeout_ms: 5000,
        description: 'nothing was saved', text: 'Check the page does not say anything was saved', expected_text: 'The page does not say "Saved."' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'rule-bench', 'negative'],
    dataProfile: OPERATOR_DATA,
    expected: 'Stage selected with no chosen rule shows "Select a row above before using this action." as a problem and stages nothing.',
    component: 'Rule Bench · Stage rules',
    commonFailureCauses: 'The list failed to load (the status line shows the load problem instead of "Up to date").',
  }),
  guiCase({
    key: 'SB-GUI-RS-RULE-VALIDATE-NEEDS-A-CHOSEN-RULE',
    name: 'Validate rules refuses to check anything until a rule is chosen in its list',
    objective:
      'Open Validate rules, wait until its list has loaded, and press Validate selected without choosing a rule. Confirm the page asks the person to choose a row first and reports it as a problem, so no check is started against a rule nobody picked.',
    description:
      'Operator opens {{web}}/rule-bench-validate.html (data-read /api/v1/rules, data-write /api/v1/rules/:id/validate). After #screen-status reads "Up to date", clicking #screen-action "Validate selected" makes console-screen.js endpointFor() throw "Select a row above before using this action." (shown in #screen-status, data-state "error"); no validate request is sent.',
    severity: 'high', priority: 'p1',
    preconditions: 'The web console and the application are running; the operator can sign in and may read rules.',
    steps: [
      ...OPERATOR_SIGNIN,
      ...openPage('/rule-bench-validate.html', 'Validate rules', 'Validate rules', 'Validate rules'),
      { action: 'wait_for', selector: '#screen-status:has-text("Up to date")', timeout_ms: 30000,
        description: 'the list of rules has loaded', text: 'Wait until the status line says the list is up to date', expected_text: 'The status line says "Up to date".' },
      { action: 'click', selector: '#screen-action', description: 'press Validate selected with no rule chosen', text: 'Press "Validate selected" without choosing a rule', expected_text: 'No check is started.' },
      { action: 'wait_for', selector: '#screen-status:has-text("Select a row above before using this action.")', timeout_ms: 15000,
        description: 'the page asks for a rule to be chosen first', text: 'Read the status line', expected_text: 'It says "Select a row above before using this action."' },
      { action: 'assert_attribute', selector: '#screen-status', value: 'data-state', must_contain: 'error',
        description: 'the message is shown as a problem', text: 'Check the message is shown as a problem', expected_text: 'The status line is marked as an error.' },
      { action: 'wait_for', selector: '#screen-status:has-text("Saved.")', state: 'detached', timeout_ms: 5000,
        description: 'nothing was saved', text: 'Check the page does not say anything was saved', expected_text: 'The page does not say "Saved."' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'rule-bench', 'negative'],
    dataProfile: OPERATOR_DATA,
    expected: 'Validate selected with no chosen rule shows "Select a row above before using this action." as a problem and starts no check.',
    component: 'Rule Bench · Validate rules',
    commonFailureCauses: 'The list failed to load (the status line shows the load problem instead of "Up to date").',
  }),
  guiCase({
    key: 'SB-GUI-RS-RULE-EXPORT-DOWNLOADS-FILE',
    name: 'Export rules hands over the loaded rule export as a file and says it was downloaded',
    objective:
      'Open Export rules, wait until the export has loaded, and press Export. Confirm the page says the file was downloaded and reports it as a success, which is the one thing a person comes to this page to do.',
    description:
      'Operator opens {{web}}/rule-bench-export.html (data-read /api/v1/rules/export). After #screen-status reads "Up to date" (the export is in #screen-output), clicking #screen-action "Export" runs the page\'s inline handler: a Blob of the loaded text is offered as rule-bench-export-<date>.json and #screen-status becomes "Downloaded." with data-state "ok". Nothing on the server changes.',
    severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the operator can sign in and may read rules.',
    steps: [
      ...OPERATOR_SIGNIN,
      ...openPage('/rule-bench-export.html', 'Export rules', 'Export rules', 'Export rules'),
      { action: 'wait_for', selector: '#screen-status:has-text("Up to date")', timeout_ms: 30000,
        description: 'the rule export has loaded', text: 'Wait until the status line says the export is up to date', expected_text: 'The status line says "Up to date".' },
      { action: 'click', selector: '#screen-action', description: 'press Export', text: 'Press "Export"', expected_text: 'A file with the rules is handed to the browser.' },
      { action: 'wait_for', selector: '#screen-status:has-text("Downloaded.")', timeout_ms: 15000,
        description: 'the page says the file was downloaded', text: 'Read the status line', expected_text: 'It says "Downloaded."' },
      { action: 'assert_attribute', selector: '#screen-status', value: 'data-state', must_contain: 'ok',
        description: 'the message is shown as a success', text: 'Check the message is shown as a success', expected_text: 'The status line is marked as fine.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'rule-bench', 'download'],
    dataProfile: OPERATOR_DATA,
    expected: 'After the export loads, Export shows "Downloaded." as a success.',
    component: 'Rule Bench · Export rules',
    commonFailureCauses: 'The export failed to load (the status line shows the load problem instead of "Up to date").',
  }),
  // ---- Schedules: New schedule ---------------------------------------------------------------------------------------
  guiCase({
    key: 'SB-GUI-RS-SCHEDULE-NEW-EMPTY-FORM-REFUSED',
    name: 'New schedule will not create a schedule from an empty form and points at each missing field',
    objective:
      'Open New schedule and press Create schedule without filling anything in. Confirm the page says three fields need attention, marks the name and how often it should run as needing a value, and that the name stops being marked as soon as a name is typed.',
    description:
      'Operator opens {{web}}/schedules-new.html (data-write /api/v1/schedules). The case waits for .sbe-required-mark (console-screen.js markRequiredFields() ran), clicks #screen-action "Create schedule": validateBeforeSubmit() finds name, targetId and cadence empty (all required; their selected option has an empty value), marks each aria-invalid="true" and sets #screen-status "3 fields need attention below before this can be saved." (data-state "error"); no request is sent. Typing a name fires the field\'s input listener, which clears its aria-invalid.',
    severity: 'high', priority: 'p1',
    preconditions: 'The web console and the application are running; the operator can sign in and may open Schedules.',
    steps: [
      ...OPERATOR_SIGNIN,
      ...openPage('/schedules-new.html', 'New schedule', 'New schedule', 'New schedule'),
      { action: 'wait_for', selector: '.sbe-required-mark', timeout_ms: 30000,
        description: 'the required fields are marked with a star', text: 'Wait until the required fields carry their star', expected_text: 'The form is ready and the required fields are marked.' },
      { action: 'click', selector: '#screen-action', description: 'press Create schedule with an empty form', text: 'Press "Create schedule" without filling anything in', expected_text: 'No schedule is created.' },
      { action: 'wait_for', selector: '#screen-status:has-text("need attention below before this can be saved.")', timeout_ms: 15000,
        description: 'the page says fields need attention', text: 'Read the status line', expected_text: 'It says fields need attention before saving.' },
      { action: 'assert_selector_text', selector: '#screen-status', must_contain: '3 fields need attention below before this can be saved.',
        description: 'three fields are named as missing', text: 'Read how many fields need attention', expected_text: 'It says "3 fields need attention below before this can be saved."' },
      { action: 'assert_attribute', selector: '#screen-status', value: 'data-state', must_contain: 'error',
        description: 'the message is shown as a problem', text: 'Check the message is shown as a problem', expected_text: 'The status line is marked as an error.' },
      { action: 'wait_for', selector: 'input[data-field="name"][aria-invalid="true"]', state: 'attached', timeout_ms: 10000,
        description: 'the name is marked as needing a value', text: 'Check the Name field', expected_text: 'Name is marked as needing a value.' },
      { action: 'wait_for', selector: 'select[data-field="cadence"][aria-invalid="true"]', state: 'attached', timeout_ms: 10000,
        description: 'the cadence is marked as needing a value', text: 'Check the Cadence field', expected_text: 'Cadence is marked as needing a value.' },
      { action: 'type', selector: 'input[data-field="name"]', value: 'Browser check schedule, never saved', description: 'type a name',
        text: 'Type a name for the schedule', expected_text: 'The name is filled in.', testData: 'Schedule name "Browser check schedule, never saved" (the form is never sent).' },
      { action: 'wait_for', selector: 'input[data-field="name"][aria-invalid="true"]', state: 'detached', timeout_ms: 10000,
        description: 'the name is no longer marked once it has a value', text: 'Check the Name field again', expected_text: 'Name is no longer marked as needing a value.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'schedules', 'negative'],
    dataProfile: { profile: 'negative', data: 'An empty New schedule form, then a name typed in. The form is never sent, so no schedule is created.', source: 'written in the case' },
    expected: '"3 fields need attention below before this can be saved." as a problem, Name and Cadence marked; the Name mark clears once a name is typed.',
    component: 'Schedules · New schedule',
    commonFailureCauses: 'The shared form script did not load (no star appears on the required fields), or the field count changed because the form gained or lost a required field.',
  }),
  // ---- Security & cryptography --------------------------------------------------------------------------------------
  guiCase({
    key: 'SB-GUI-RS-SECURITY-OPERATOR-SHOWN-ADMIN-ONLY',
    name: 'An operator who opens Security and cryptography is shown it is for administrators only',
    objective:
      'Sign in as an ordinary operator and open the Security and cryptography page by its address. Confirm a notice saying the page is for administrators only covers it, and that underneath the application itself refused to give out the encryption status, so the page shows it as unavailable instead of a made-up state.',
    description:
      'Operator opens {{web}}/security.html. js/admin-guard.js (data-require-admin="any") finds no admin flag in the session and appends #sbe-admin-blocked-message ("Administrators only", "This screen is restricted to tenant administrators.", link "Return to the console" to /). The page\'s own load() calls GET /api/v1/security/status, which needs security:manage (registerSecurity.ts securityAdmin) and is refused: json() keeps the message "Missing permission security:manage" for #status and #aesState becomes "Unavailable". Nothing is pressed.',
    severity: 'critical', priority: 'p1',
    preconditions: 'The web console and the application are running; the operator can sign in and is not an administrator.',
    steps: [
      ...OPERATOR_SIGNIN,
      { action: 'navigate', value: '{{web}}/security.html', description: 'open the Security and cryptography page by its address', text: 'Open the Security and cryptography page by its address', expected_text: 'The page starts to load.' },
      { action: 'wait_for', selector: '#sbe-admin-blocked-message', timeout_ms: 30000,
        description: 'the administrators-only notice covers the page', text: 'Wait for the notice over the page', expected_text: 'A notice covers the page.' },
      { action: 'assert_title', must_contain: 'Sand Bench security', description: 'the tab names the Security page', text: 'Check the name of the browser tab', expected_text: 'The tab is named "Sand Bench security".' },
      { action: 'assert_selector_text', selector: '#sbe-admin-blocked-message', must_contain: 'Administrators only',
        description: 'the notice is headed "Administrators only"', text: 'Read the heading of the notice', expected_text: 'It says "Administrators only".' },
      { action: 'assert_selector_text', selector: '#sbe-admin-blocked-message', must_contain: 'This screen is restricted to tenant administrators.',
        description: 'the notice explains who may use the page', text: 'Read the notice', expected_text: 'It says "This screen is restricted to tenant administrators."' },
      { action: 'assert_attribute', selector: '#sbe-admin-blocked-message a[href="/"]', value: 'href', must_contain: '/', expected: '/',
        description: 'the notice offers the way back to the console', text: 'Check the link on the notice', expected_text: 'The link "Return to the console" leads to the console.' },
      { action: 'wait_for', selector: '#status:has-text("Missing permission security:manage")', state: 'attached', timeout_ms: 30000,
        description: 'the application refused the encryption status to the operator', text: 'Check what the page under the notice was told', expected_text: 'It was told the operator lacks the permission to manage security.' },
      { action: 'wait_for', selector: '#aesState:has-text("Unavailable")', state: 'attached', timeout_ms: 10000,
        description: 'the encryption state is shown as unavailable, not guessed', text: 'Check the encryption status line under the notice', expected_text: 'It says "Unavailable".' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'security', 'negative', 'access-control'],
    dataProfile: OPERATOR_DATA,
    expected: 'The "Administrators only" notice covers the page, and the encryption status is refused by the application and shown as unavailable.',
    component: 'Security & cryptography',
    commonFailureCauses: 'The operator the run is given holds administrator rights in this tenant, so the notice is not shown.',
  }),
  guiCase({
    key: 'SB-GUI-RS-SECURITY-ADMIN-SEES-ENCRYPTION-STATUS',
    name: 'The administrator sees the live encryption status and coverage on Security and cryptography',
    objective:
      'Sign in as the administrator and open Security and cryptography. Confirm no administrators-only notice appears and the page fills in how much protected data is encrypted, the health of the encryption service and whether encryption of new data is on or off. Nothing is pressed, because those buttons change settings for everyone.',
    description:
      'Administrator opens {{web}}/security.html; admin-guard.js allows the session (no #sbe-admin-blocked-message). load() -> GET /api/v1/security/status succeeds: #coverage "Coverage <n> encrypted, <n> pending, <n> plaintext.", #health "Vault/transit: <state> · decrypt always on · key ...", #aesState "Enabled (ENCRYPT_AND_DECRYPT)" with class ok or "Disabled new writes (DECRYPT_ONLY)" with class warn (class bad and "Unavailable" only on a failed read). Enable, Disable, Run remediation job, Rotate key and Protect are not pressed.',
    severity: 'high', priority: 'p1',
    preconditions: 'The web console and the application are running; the administrator can sign in and holds the permission to manage security.',
    steps: [
      ...ADMIN_SIGNIN,
      ...openPage('/security.html', 'Security and cryptography', 'Sand Bench security', 'Security & cryptography'),
      { action: 'wait_for', selector: '#coverage:has-text("Coverage")', timeout_ms: 30000,
        description: 'the coverage line is filled in', text: 'Wait until the coverage line is filled in', expected_text: 'It says how much data is encrypted.' },
      { action: 'assert_selector_text', selector: '#coverage', must_contain: 'pending',
        description: 'the coverage line also counts data waiting for encryption', text: 'Read the coverage line', expected_text: 'It counts encrypted, pending and plain data.' },
      { action: 'assert_selector_text', selector: '#health', must_contain: 'Vault/transit:',
        description: 'the health of the encryption service is shown', text: 'Read the overview line', expected_text: 'It names the health of the encryption service.' },
      { action: 'assert_selector_text', selector: '#health', must_contain: 'decrypt always on',
        description: 'the page states that reading encrypted data always works', text: 'Read the rest of the overview line', expected_text: 'It says decrypting is always on.' },
      { action: 'wait_for', selector: '#aesState.ok, #aesState.warn', timeout_ms: 10000,
        description: 'the encryption state is a real state, not "Unavailable"', text: 'Read the encryption status', expected_text: 'It says encryption of new data is enabled or disabled.' },
      { action: 'wait_for', selector: '#sbe-admin-blocked-message', state: 'detached', timeout_ms: 5000,
        description: 'no administrators-only notice', text: 'Check that no administrators-only notice covers the page', expected_text: 'There is no such notice.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'as-admin', 'security'],
    dataProfile: ADMIN_DATA,
    expected: 'No notice; the coverage, service health and encryption state are filled in from the application.',
    component: 'Security & cryptography',
    commonFailureCauses: 'The administrator lacks the permission to manage security in this tenant, or the encryption service is not attached, so the status read fails and the page shows "Unavailable".',
  }),
  // ---- Schema Converter -------------------------------------------------------------------------------------------
  guiCase({
    key: 'SB-GUI-RS-CONVERTER-WAITS-FOR-A-SOURCE',
    name: 'Schema Converter will not go on until a source schema has been checked',
    objective:
      'Open the Schema Converter with nothing chosen yet. Confirm it is on the first of its four steps, says the source must be validated and inspected first, and does not let the person press Next, Back or Validate yet, while offering to choose an existing schema.',
    description:
      'Operator opens {{web}}/schema-converter.html. bind() -> showStep(0) -> updateNextState(): rows empty, so #converter-next is disabled and #converter-next-hint reads "Validate and inspect the source definition first."; #converter-back is disabled on step 0; #inspect stays disabled until a source is loaded; #converter-steps li[aria-current="step"] is "1. Source & validate"; #choose-scheme reads "Choose an existing schema…".',
    severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the operator can sign in and may open Message Schemes. The test starts in a fresh browser session, so no schema pick is pending.',
    steps: [
      ...OPERATOR_SIGNIN,
      ...openPage('/schema-converter.html', 'Schema Converter', 'Schema Converter', 'Schema Converter'),
      { action: 'wait_for', selector: '#converter-next-hint:has-text("Validate and inspect the source definition first.")', timeout_ms: 30000,
        description: 'the page says what to do first', text: 'Read the hint next to the Next button', expected_text: 'It says "Validate and inspect the source definition first."' },
      { action: 'assert_attribute_exists', selector: '#converter-next', value: 'disabled',
        description: 'Next cannot be pressed yet', text: 'Check the Next button', expected_text: 'Next cannot be pressed.' },
      { action: 'assert_attribute_exists', selector: '#converter-back', value: 'disabled',
        description: 'Back cannot be pressed on the first step', text: 'Check the Back button', expected_text: 'Back cannot be pressed.' },
      { action: 'assert_attribute_exists', selector: '#inspect', value: 'disabled',
        description: 'there is nothing to validate yet', text: 'Check the "Validate & inspect fields" button', expected_text: 'It cannot be pressed until a schema is chosen.' },
      { action: 'assert_selector_text', selector: '#converter-steps li[aria-current="step"]', must_contain: '1. Source & validate',
        description: 'the first step is the current one', text: 'Read which step is current', expected_text: 'It is "1. Source & validate".' },
      { action: 'assert_selector_text', selector: '#choose-scheme', must_contain: 'Choose an existing schema',
        description: 'the page offers to choose a schema', text: 'Read the button that starts the work', expected_text: 'It says "Choose an existing schema…".' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'schema-converter', 'empty-state'],
    dataProfile: OPERATOR_DATA,
    expected: 'Step 1 of 4 is current, the hint says "Validate and inspect the source definition first.", and Next, Back and Validate cannot be pressed.',
    component: 'Message Schemes · Schema Converter',
    commonFailureCauses: 'The page script did not load, so the hint stays empty.',
  }),
  guiCase({
    key: 'SB-GUI-RS-CONVERTER-ABANDONED-PICK-EXPLAINED',
    name: 'Coming back to Schema Converter without picking a schema says none was picked',
    objective:
      'On the Schema Converter press Choose an existing schema, which opens Scheme definitions, then come back to the converter without picking one. Confirm the converter says no schema was picked and that an existing one should be chosen, instead of silently starting over.',
    description:
      'Operator opens {{web}}/schema-converter.html and clicks #choose-scheme: goPickScheme() sets sessionStorage "sbe_converter_picking" and goes to /?page=schemeDefinitions&pickFor=msgSchemaConverter (console screen, h1.opsc-hero-title "Scheme definitions", js/preview-parts/part-04.js). The case then opens the converter again in the same tab: consumeSchemePick() finds the marker but no "sbe_scheme_picked_for_converter" and sets #converter-status "No schema was picked. Choose an existing schema to continue."; #inspect stays disabled and #choose-scheme stays visible.',
    severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the operator can sign in and may open Message Schemes.',
    steps: [
      ...OPERATOR_SIGNIN,
      ...openPage('/schema-converter.html', 'Schema Converter', 'Schema Converter', 'Schema Converter'),
      { action: 'wait_for', selector: '#converter-next-hint:has-text("Validate and inspect the source definition first.")', timeout_ms: 30000,
        description: 'the converter is ready', text: 'Wait until the converter shows its first hint', expected_text: 'The converter is ready.' },
      { action: 'click', selector: '#choose-scheme', description: 'press Choose an existing schema', text: 'Press "Choose an existing schema…"', expected_text: 'Scheme definitions opens.' },
      { action: 'wait_for', selector: 'h1.opsc-hero-title:visible:has-text("Scheme definitions")', timeout_ms: 45000,
        description: 'Scheme definitions is shown', text: 'Wait until the heading "Scheme definitions" is shown', expected_text: 'The heading "Scheme definitions" is shown.' },
      ...openPage('/schema-converter.html', 'Schema Converter', 'Schema Converter', 'Schema Converter'),
      { action: 'wait_for', selector: '#converter-status:has-text("No schema was picked.")', timeout_ms: 30000,
        description: 'the converter says no schema was picked', text: 'Read the status line of the converter', expected_text: 'It says no schema was picked.' },
      { action: 'assert_selector_text', selector: '#converter-status', must_contain: 'Choose an existing schema to continue.',
        description: 'the converter says what to do next', text: 'Read the rest of the status line', expected_text: 'It says "Choose an existing schema to continue."' },
      { action: 'assert_attribute_exists', selector: '#inspect', value: 'disabled',
        description: 'there is still nothing to validate', text: 'Check the "Validate & inspect fields" button', expected_text: 'It still cannot be pressed.' },
      { action: 'wait_for', selector: '#choose-scheme', timeout_ms: 10000,
        description: 'the choose button is offered again', text: 'Check the "Choose an existing schema…" button', expected_text: 'It is offered again.' },
    ],
    timeoutSeconds: 240,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'schema-converter', 'navigation'],
    dataProfile: OPERATOR_DATA,
    expected: 'After leaving for Scheme definitions and coming back with no pick, the converter says "No schema was picked. Choose an existing schema to continue."',
    component: 'Message Schemes · Schema Converter',
    commonFailureCauses: 'Scheme definitions took longer than the wait to open in the console, or the console cleared the browser tab\'s session storage.',
  }),
  // ---- Drill set evidence pack ----------------------------------------------------------------------------------------
  guiCase({
    key: 'SB-GUI-RS-EVIDENCE-PACK-NEEDS-A-DRILL-SET',
    name: 'Drill set evidence pack asks for a drill set before it builds anything',
    objective:
      'Open the Drill set evidence pack page, wait until it has loaded, and press Build evidence pack without choosing a drill set. Confirm the page asks the person to choose a drill set first and reports it as a problem, and that no file is said to be saved.',
    description:
      'Operator opens {{web}}/suite-evidence.html. console-screen.js refresh() reads /api/v1/test-suites and writes "Up to date" into #screen-status; js/suite-evidence.js adds the "Drill set" list #evidence-suite whose first option is "Choose a drill set" (value empty). Clicking #screen-action "Build evidence pack" with no choice sets #screen-status "Choose a drill set first." (data-state "error") and returns before any request; "Saved suite-evidence-" never appears.',
    severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the operator can sign in and may read drill sets.',
    steps: [
      ...OPERATOR_SIGNIN,
      ...openPage('/suite-evidence.html', 'Drill set evidence pack', 'Drill set evidence pack', 'Drill set evidence pack'),
      { action: 'wait_for', selector: '#screen-status:has-text("Up to date")', timeout_ms: 30000,
        description: 'the list of drill sets has loaded', text: 'Wait until the status line says the page is up to date', expected_text: 'The status line says "Up to date".' },
      { action: 'wait_for', selector: '#evidence-suite option:has-text("Choose a drill set")', state: 'attached', timeout_ms: 10000,
        description: 'the Drill set list starts with "Choose a drill set"', text: 'Look at the Drill set list', expected_text: 'It starts with "Choose a drill set" and nothing is chosen.' },
      { action: 'click', selector: '#screen-action', description: 'press Build evidence pack with no drill set chosen', text: 'Press "Build evidence pack" without choosing a drill set', expected_text: 'Nothing is built.' },
      { action: 'wait_for', selector: '#screen-status:has-text("Choose a drill set first.")', timeout_ms: 15000,
        description: 'the page asks for a drill set first', text: 'Read the status line', expected_text: 'It says "Choose a drill set first."' },
      { action: 'assert_attribute', selector: '#screen-status', value: 'data-state', must_contain: 'error',
        description: 'the message is shown as a problem', text: 'Check the message is shown as a problem', expected_text: 'The status line is marked as an error.' },
      { action: 'wait_for', selector: '#screen-status:has-text("Saved suite-evidence-")', state: 'detached', timeout_ms: 5000,
        description: 'no file is said to be saved', text: 'Check the page does not say a file was saved', expected_text: 'No file is said to be saved.' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'test-suites', 'negative'],
    dataProfile: OPERATOR_DATA,
    expected: 'Build evidence pack with no drill set chosen shows "Choose a drill set first." as a problem and saves no file.',
    component: 'Drill sets · Evidence pack',
    commonFailureCauses: 'The list of drill sets failed to load (the status line shows the load problem instead of "Up to date").',
  }),
  // ---- ISO 20022 family reference ----------------------------------------------------------------------------------
  guiCase({
    key: 'SB-GUI-RS-REFERENCE-IMPORT-NEEDS-A-FILE',
    name: 'The ISO 20022 reference will not import a schema until an XSD file is chosen',
    objective:
      'Open the ISO 20022 family reference and press Import without choosing a schema file. Confirm the page asks for an XSD file first and does not start importing, so an empty import never reaches the catalogue.',
    description:
      'Operator opens {{web}}/reference.html and clicks the submit button of #import-form ("Import"). The form\'s onsubmit handler finds no file in #xsd and sets #import-status "Select an XSD file first." before any request; "Importing…" is never shown and POST /api/v1/catalog/iso/uploads is not called.',
    severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the operator can sign in and may open Message Schemes.',
    steps: [
      ...OPERATOR_SIGNIN,
      ...openPage('/reference.html', 'ISO 20022 family reference', 'ISO 20022 family reference', 'ISO 20022 family reference'),
      { action: 'click', selector: '#import-form button[type="submit"]', description: 'press Import with no file chosen', text: 'Press "Import" without choosing an XSD file', expected_text: 'Nothing is imported.' },
      { action: 'wait_for', selector: '#import-status:has-text("Select an XSD file first.")', timeout_ms: 15000,
        description: 'the page asks for an XSD file first', text: 'Read the message under the import form', expected_text: 'It says "Select an XSD file first."' },
      { action: 'assert_selector_text', selector: '#import-status', must_contain: 'Select an XSD file first.',
        description: 'the message is exactly the documented one', text: 'Read the message again', expected_text: 'It still says "Select an XSD file first."' },
      { action: 'wait_for', selector: '#import-status:has-text("Importing")', state: 'detached', timeout_ms: 5000,
        description: 'no import was started', text: 'Check the page does not say it is importing', expected_text: 'The page does not say "Importing…".' },
    ],
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'iso-reference', 'negative'],
    dataProfile: OPERATOR_DATA,
    expected: 'Import with no file shows "Select an XSD file first." and starts no import.',
    component: 'Message Schemes · ISO 20022 reference',
    commonFailureCauses: 'The page script did not load, so pressing Import reloads the page instead of showing the message.',
  }),
];

export const SB_NEW_GUI_RS_CASES: CaseDef[] = tagSource('sandbench-new-gui-rs-cases.ts', C);
