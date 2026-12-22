/**
 * Sand Bench GUI cases for the message schema and message definition screens: what a person is allowed to do on
 * them, and what the screens refuse, in a real browser (Playwright runner).
 *
 * Screens and the product source every selector, message and label below was read from (Sand Bench build under
 * test, apps/web/public):
 *  - Create schema ............ create-schema.html + js/create-schema.js (the four-step form), js/field-errors.js
 *                               (how a refused box is marked), css/create-schema.css; the preview is computed by
 *                               POST /api/v1/catalog/schemas/convert (apps/api/src/modules/registerSchemaRoutes.ts and
 *                               schemaConverter.ts), which stores nothing.
 *  - Saved definitions ........ message-designer-saved.html + js/message-definitions.js
 *  - Import definition ........ message-designer-import-definition.html + js/message-definition-import.js
 *  - Naming conventions ....... naming.html + js/admin-guard.js (the "Administrators only" notice)
 *  - Masking demonstration .... mask-demo.html
 *
 * Rules these cases keep:
 *  - Nothing is saved. Every Create schema case stops before the "Create schema" button; the saved-definition and
 *    import cases only read. So there is nothing to remove afterwards and no name that could clash between runs.
 *  - A browser case has no per-run random value, so no case creates a record that would need a unique name.
 *  - The Create schema form asks "leave the page?" once it has been edited, so no case opens another page after
 *    editing it: each ends on the form.
 *  - Every wait is for something a reader can see (a message, a heading, a row); there is no fixed sleep.
 *  - The runner cannot choose a file in a file box, so the refusals of a wrong import file are not covered here.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

export const SB_NEW_GUI_MSG_SUITE: SuiteDef = {
  key: 'sb-new-gui-message',
  name: 'Message schemas and saved definitions: what the screens accept and refuse',
  description:
    'Browser checks of the screens where a person builds a message schema, looks at saved message definitions and imports one: what each screen accepts, what it refuses and the words it uses to say so. Nothing is saved by these checks.',
  typeKey: 'e2eGui',
  category: 'qa',
};

type Step = Record<string, unknown>;

/** How long a step waits for something to appear before giving up. */
const WAIT_MS = 45000;
/** The console itself (sign-in page, menu, first screen) can take much longer to open on a busy machine. */
const CONSOLE_WAIT_MS = 90000;

const UI_RULES = { browser: 'chromium', viewport: { width: 1440, height: 1000 } };

const NAME_RULE = 'must start with a letter or underscore and contain only letters, digits, underscores, dots or hyphens.';

// ---- step builders: what is done / what should happen / data used --------------------------------------------------
const open = (path: string, screen: string): Step => ({
  action: 'navigate', value: `{{web}}${path}`, description: `open ${path}`,
  text: `Open the ${screen} screen`, expected_text: 'The screen starts to load.',
});
const see = (selector: string, text: string, expected_text: string, description: string, state?: 'attached' | 'detached', timeout_ms: number = WAIT_MS): Step => ({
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
const pick = (selector: string, value: string, text: string, expected_text: string, description: string): Step => ({
  action: 'select', selector, value, description, text, expected_text,
});
const atLeast = (selector: string, value: string, text: string, expected_text: string, description: string): Step => ({
  action: 'assert_selector_count_min', selector, value, description, text, expected_text,
});
/** The browser tab title, so a fallback page that happens to carry a similar heading cannot pass (titles: sandbench-page-baseline.ts). */
const tabTitle = (title: string): Step => ({
  action: 'assert_title', must_contain: title, description: `the browser tab title contains "${title}"`,
  text: 'Check the title of the browser tab', expected_text: `The tab title contains "${title}".`,
});
/** An attribute of the first match contains this text. */
const attrHas = (selector: string, attribute: string, must_contain: string, text: string, expected_text: string, description: string): Step => ({
  action: 'assert_attribute', selector, value: attribute, must_contain, description, text, expected_text,
});

// ---- shared openings -----------------------------------------------------------------------------------------------
/** Sign in as the operator this run was given; the worker reuses its saved session when it has one. */
const SIGN_IN: Step[] = [
  {
    action: 'sign_in', value: '{{username}}', expected: '{{password}}', timeout_ms: CONSOLE_WAIT_MS,
    description: 'sign in as the demo operator (uses the worker session cache when possible)',
    text: 'Sign in as the demo operator', expected_text: 'The sign-in is accepted.', testData: 'The demo operator and the demo password.',
  },
  see('.opsc-sidebar', 'Wait until the console menu appears', 'The console menu is shown, so the operator is signed in.', 'the console menu is shown: the application confirmed the session'),
];

/**
 * Open the Create schema form and wait until it can be used. The form's script fills the layout hint last, after it
 * has wired every button (js/create-schema.js ends with layout(); showStep(0)), so that hint is the "ready" signal:
 * a click before it would land on a button that does nothing yet.
 */
const OPEN_WIZARD: Step[] = [
  open('/create-schema.html', 'Create schema'),
  see('h1:visible:has-text("Create schema")', 'Wait until the page heading "Create schema" is shown', 'The Create schema screen is on display.', 'the page heading is visible'),
  tabTitle('Create schema'),
  see('#layout-help:has-text("One record per line")', 'Wait until the four-step form has finished starting', 'The form is ready to use.', 'the form has finished starting and its buttons work', 'attached'),
  reads('#step-count', 'Step 1 of 4', 'Check the form is on its first step', 'The step counter reads "Step 1 of 4".', 'the form starts on step 1'),
];

/** From step 1 (format and source) to step 2 (layout). The form has already filled in a default schema name. */
const TO_LAYOUT: Step[] = [
  press('#schema-next', 'Press "Next: Layout"', 'The form moves on to its second step.', 'step 1 to step 2: the default schema name is accepted'),
  see('#step-count:has-text("Step 2 of 4")', 'Wait until the step counter reads "Step 2 of 4"', 'The layout step is shown.', 'the layout step is shown'),
];
/** From step 2 (layout) to step 3 (fields). */
const TO_FIELDS: Step[] = [
  press('#schema-next', 'Press "Next: Fields"', 'The form moves on to its third step.', 'step 2 to step 3: the layout is accepted'),
  see('#step-count:has-text("Step 3 of 4")', 'Wait until the step counter reads "Step 3 of 4"', 'The fields step is shown.', 'the fields step is shown'),
];
const ADD_FIRST_FIELD: Step[] = [
  press('#add-field', 'Press "Add field"', 'A field called Field1 is added to the list.', 'add the first field'),
  see('#schema-fields button[aria-label="Edit /Field1"]', 'Wait until Field1 appears in the list of fields', 'Field1 is listed.', 'the new field is listed'),
];

const WIZARD_SOURCE = 'Source: apps/web/public/create-schema.html and js/create-schema.js of the build under test.';
const WIZARD_PRE = 'The web console and the application are running; the demo operator can sign in and may open Message Schemes > Create schema. No other test case has to run first.';
const NOTHING_SAVED: CaseDef['dataProfile'] = {
  profile: 'typed-form-input (nothing saved)',
  data: 'Values typed into the Create schema form by the test. The form is never submitted with "Create schema", so nothing is stored.',
  source: 'Fixed sample words written in the case; no record of the application is used or changed.',
};
const READ_ONLY: CaseDef['dataProfile'] = {
  profile: 'none (read-only)',
  data: 'No input data; the screen is opened and read as the signed-in demo operator.',
  source: 'n/a',
};

const C: CaseDef[] = [
  // ==================================================================================================================
  // Create schema: step 1, format and source
  // ==================================================================================================================
  {
    key: 'SB-NEW-GUI-MESSAGE-SCHEMA-NAME-REQUIRED',
    name: 'Create schema refuses to continue without a schema name, then continues once one is typed',
    objective:
      'Check that the Create schema form will not let a person move past its first step with the schema name left empty: it says "Enter a schema name.", marks the box and stays where it is, and moves on as soon as a name is typed.',
    description:
      `Sign in, open {{web}}/create-schema.html, empty #schema-name and press #schema-next: #schema-status must read "Enter a schema name.", #schema-name must carry aria-invalid="true" and #step-count must still read "Step 1 of 4". Type a name and press Next again: #step-count reads "Step 2 of 4", the button reads "Next: Fields" and the message is gone. ${WIZARD_SOURCE}`,
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: WIZARD_PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_WIZARD,
      fill('#schema-name', '', 'Empty the "Schema name" box', 'Nothing: the box is cleared.', 'remove the default name the form filled in'),
      press('#schema-next', 'Press "Next: Layout" with the name left empty', 'The form refuses to move on.', 'try to leave step 1 without a name'),
      see('#schema-status:has-text("Enter a schema name.")', 'Wait for the form to say why it did not move on', 'The message "Enter a schema name." appears under the form.', 'the refusal message is shown'),
      reads('#schema-status', 'Enter a schema name.', 'Read the message under the form', 'It reads "Enter a schema name."', 'the message is the one the form defines for an empty name'),
      see('#schema-name[aria-invalid="true"]', 'Check the "Schema name" box is marked as needing attention', 'The box is flagged as not valid.', 'the offending box is marked'),
      reads('#step-count', 'Step 1 of 4', 'Check the form stayed on its first step', 'The step counter still reads "Step 1 of 4".', 'the form did not advance'),
      fill('#schema-name', 'Customer payments check', 'Type a name into the "Schema name" box', 'The name "Customer payments check".', 'give the schema a name'),
      press('#schema-next', 'Press "Next: Layout" again', 'This time the form moves on.', 'leave step 1 with a name'),
      see('#step-count:has-text("Step 2 of 4")', 'Wait until the step counter reads "Step 2 of 4"', 'The layout step is shown.', 'the form advanced to step 2'),
      reads('#schema-next', 'Next: Fields', 'Check the button now offers the step after this one', 'The button reads "Next: Fields".', 'the Next button names the following step'),
      see('#schema-status:has-text("Enter a schema name.")', 'Check the refusal message has gone', 'The message is no longer shown.', 'the earlier message was cleared', 'detached'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'message-schemes', 'create-schema', 'refusal', 'negative'],
    dataProfile: NOTHING_SAVED,
    expected: 'An empty schema name is refused with "Enter a schema name." and the form stays on step 1; with a name it moves to step 2.',
    owner: 'Sand Bench team', component: 'Message Schemes: Create schema', estimatedDuration: '1-5m',
  },
  {
    key: 'SB-NEW-GUI-MESSAGE-SCHEMA-SOURCE-MUST-BE-LOADED',
    name: 'Create schema will not continue from "Existing registered schema" until a schema has been loaded',
    objective:
      'Check that a person who chooses to start from an existing schema cannot move on, or load a copy, without actually picking one: the form explains what is missing each time, and lets them carry on once they switch back to a blank schema.',
    description:
      `Sign in, open {{web}}/create-schema.html, type a name, choose #source-mode = existing and wait until #source-status reports the list was fetched. #schema-next must answer "Load the chosen source before continuing." (still "Step 1 of 4"); #source-load with nothing chosen must answer "Choose a registered schema.". Switching #source-mode back to blank hides the picker and Next reaches "Step 2 of 4". ${WIZARD_SOURCE}`,
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: WIZARD_PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_WIZARD,
      fill('#schema-name', 'Copy of a registered schema', 'Type a name into the "Schema name" box', 'The name "Copy of a registered schema".', 'a typed name is kept when the starting point changes'),
      pick('#source-mode', 'existing', 'Choose "Existing registered schema" under "Start from"', 'A list of registered schemas and a "Load editable copy" button appear.', 'start from an existing schema'),
      see('#source-load:visible', 'Wait until the "Load editable copy" button is shown', 'The button is shown next to the list of registered schemas.', 'the existing-schema picker is shown'),
      see('#source-status:has-text("Select a schema and load an editable copy."), #source-status:has-text("No registered schemas yet.")', 'Wait until the list of registered schemas has been fetched', 'The form says either to select a schema, or that none is registered yet.', 'the list of registered schemas has been fetched'),
      press('#schema-next', 'Press "Next: Layout" without loading a schema', 'The form refuses to move on.', 'try to leave step 1 with no source loaded'),
      see('#schema-status:has-text("Load the chosen source before continuing.")', 'Wait for the form to say why it did not move on', 'The message "Load the chosen source before continuing." appears.', 'the refusal message is shown'),
      reads('#schema-status', 'Load the chosen source before continuing.', 'Read the message under the form', 'It reads "Load the chosen source before continuing."', 'the message is the one the form defines'),
      reads('#step-count', 'Step 1 of 4', 'Check the form stayed on its first step', 'The step counter still reads "Step 1 of 4".', 'the form did not advance'),
      press('#source-load', 'Press "Load editable copy" without choosing a schema from the list', 'The form refuses, because nothing was chosen.', 'try to load with nothing chosen'),
      see('#schema-status:has-text("Choose a registered schema.")', 'Wait for the form to explain', 'The message "Choose a registered schema." appears.', 'the second refusal message is shown'),
      pick('#source-mode', 'blank', 'Switch "Start from" back to "Blank schema"', 'The list of registered schemas is put away.', 'go back to a blank start'),
      gone('#source-load', 'Wait until the "Load editable copy" button is put away', 'The button is no longer shown.', 'the existing-schema picker is hidden again'),
      press('#schema-next', 'Press "Next: Layout"', 'The form moves on, because a blank schema needs nothing loaded.', 'leave step 1 from a blank start'),
      see('#step-count:has-text("Step 2 of 4")', 'Wait until the step counter reads "Step 2 of 4"', 'The layout step is shown.', 'the form advanced to step 2'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'message-schemes', 'create-schema', 'refusal', 'negative'],
    dataProfile: NOTHING_SAVED,
    expected: 'Without a loaded schema the form answers "Load the chosen source before continuing." and "Choose a registered schema."; from a blank start it moves to step 2.',
    owner: 'Sand Bench team', component: 'Message Schemes: Create schema', estimatedDuration: '1-5m',
  },

  // ==================================================================================================================
  // Create schema: step 3, fields
  // ==================================================================================================================
  {
    key: 'SB-NEW-GUI-MESSAGE-SCHEMA-NEEDS-A-FIELD',
    name: 'Create schema refuses to review a schema that has no fields',
    objective:
      'Check that a schema with nothing in it cannot be taken to review: the form says "Add at least one field." and stays on the fields step, and the message goes away once a first field is added.',
    description:
      `Sign in, open {{web}}/create-schema.html and go to step 3 with the defaults. #no-field reads "Add or select a field to start." and #record-summary "0 fields". Pressing #schema-next ("Review schema") must leave #step-count at "Step 3 of 4" with #schema-status "Add at least one field.". After #add-field, Field1 is listed, the summary reads "1 fields" and the message is gone. The preview request is never sent. ${WIZARD_SOURCE}`,
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: WIZARD_PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_WIZARD,
      ...TO_LAYOUT,
      ...TO_FIELDS,
      reads('#no-field', 'Add or select a field to start.', 'Read the hint beside the empty list of fields', 'It reads "Add or select a field to start."', 'the empty-state hint is shown'),
      reads('#record-summary', '0 fields', 'Read the count under the list of fields', 'It reads "0 fields".', 'the list is empty'),
      press('#schema-next', 'Press "Review schema" with no field added', 'The form refuses to move on to the review.', 'try to review an empty schema'),
      see('#schema-status:has-text("Add at least one field.")', 'Wait for the form to say why it did not move on', 'The message "Add at least one field." appears.', 'the refusal message is shown'),
      reads('#schema-status', 'Add at least one field.', 'Read the message under the form', 'It reads "Add at least one field."', 'the message is the one the form defines'),
      reads('#step-count', 'Step 3 of 4', 'Check the form stayed on the fields step', 'The step counter still reads "Step 3 of 4".', 'the form did not advance'),
      ...ADD_FIRST_FIELD,
      reads('#record-summary', '1 fields', 'Read the count under the list of fields again', 'It now counts one field.', 'the list has one field'),
      see('#schema-status:has-text("Add at least one field.")', 'Check the refusal message has gone', 'The message is no longer shown.', 'adding a field cleared the message', 'detached'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'message-schemes', 'create-schema', 'refusal', 'negative', 'empty-state'],
    dataProfile: NOTHING_SAVED,
    expected: 'An empty schema is refused with "Add at least one field." on step 3; adding a field clears the message.',
    owner: 'Sand Bench team', component: 'Message Schemes: Create schema', estimatedDuration: '1-5m',
  },
  {
    key: 'SB-NEW-GUI-MESSAGE-SCHEMA-FIELD-NAMES',
    name: 'Create schema refuses a field name that is already used or badly formed',
    objective:
      'Check that two fields of a schema cannot be given the same name, and that a name starting with a digit or holding a space is turned down, each time with a message that says what is wrong; a proper new name is then accepted.',
    description:
      `Sign in, open {{web}}/create-schema.html, go to step 3 and add two fields (Field1, Field2). Renaming Field2 to "Field1" and pressing #field-apply must show "A field named Field1 already exists in this group." with #field-name marked aria-invalid and Field2 still listed. "2nd amount" must show "Field name ${NAME_RULE}". "SecondAmount" is accepted: the row is listed as /SecondAmount, /Field2 is gone and the summary reads "2 fields". ${WIZARD_SOURCE}`,
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: WIZARD_PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_WIZARD,
      ...TO_LAYOUT,
      ...TO_FIELDS,
      ...ADD_FIRST_FIELD,
      press('#add-field', 'Press "Add field" a second time', 'A second field, Field2, is added and opened for editing.', 'add the second field'),
      see('#schema-fields button[aria-label="Edit /Field2"]', 'Wait until Field2 appears in the list of fields', 'Field2 is listed.', 'the second field is listed'),
      reads('#field-title', '/Field2', 'Check which field is open for editing', 'The properties panel is headed "/Field2".', 'the second field is the selected one'),
      fill('#field-name', 'Field1', 'Change the name of the second field to the name of the first', 'The name "Field1", which the first field already has.', 'rename to a name that is taken'),
      press('#field-apply', 'Press "Apply field"', 'The change is refused.', 'apply the duplicate name'),
      see('#schema-status:has-text("A field named Field1 already exists in this group.")', 'Wait for the form to say why', 'The message "A field named Field1 already exists in this group." appears.', 'the duplicate-name message is shown'),
      reads('#schema-status', 'A field named Field1 already exists in this group.', 'Read the message under the form', 'It names the field that already exists.', 'the message is the one the form defines'),
      see('#field-name[aria-invalid="true"]', 'Check the "Field name" box is marked as needing attention', 'The box is flagged as not valid.', 'the offending box is marked'),
      see('#schema-fields button[aria-label="Edit /Field2"]', 'Check the second field kept its own name', 'Field2 is still listed.', 'the refused rename changed nothing'),
      fill('#field-name', '2nd amount', 'Type a name that starts with a digit and holds a space', 'The name "2nd amount".', 'rename to a badly formed name'),
      press('#field-apply', 'Press "Apply field"', 'The change is refused.', 'apply the badly formed name'),
      see('#schema-status:has-text("Field name must start with a letter or underscore")', 'Wait for the form to say why', 'A message about how a field name must be written appears.', 'the name-rule message is shown'),
      reads('#schema-status', `Field name ${NAME_RULE}`, 'Read the message under the form', 'It says a field name must start with a letter or underscore and may hold only letters, digits, underscores, dots or hyphens.', 'the message is the one the form defines'),
      fill('#field-name', 'SecondAmount', 'Type a proper new name', 'The name "SecondAmount".', 'rename to a valid, unused name'),
      press('#field-apply', 'Press "Apply field"', 'The change is accepted.', 'apply the valid name'),
      see('#schema-fields button[aria-label="Edit /SecondAmount"]', 'Wait until the list shows the new name', 'The second field is listed as SecondAmount.', 'the rename took effect'),
      see('#schema-fields button[aria-label="Edit /Field2"]', 'Check the old name has gone from the list', 'Field2 is no longer listed.', 'the field was renamed, not copied', 'detached'),
      reads('#record-summary', '2 fields', 'Read the count under the list of fields', 'It still counts two fields.', 'no field was added or lost'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'message-schemes', 'create-schema', 'refusal', 'negative'],
    dataProfile: NOTHING_SAVED,
    expected: 'A duplicate and a badly formed field name are both refused with their own message and change nothing; a valid new name is applied.',
    owner: 'Sand Bench team', component: 'Message Schemes: Create schema', estimatedDuration: '1-5m',
  },
  {
    key: 'SB-NEW-GUI-MESSAGE-SCHEMA-FIELD-LIMITS',
    name: 'Create schema refuses field limits that contradict each other',
    objective:
      'Check that a field cannot be given a shortest length above its longest length, and that a whole-number field cannot be given a lower limit with decimals; each is turned down with a clear message and sensible limits are then accepted.',
    description:
      `Sign in, open {{web}}/create-schema.html, go to step 3 and add Field1 (Text). #field-min-length 12 with #field-max-length 5 and #field-apply must show "The minimum must not exceed the maximum." with #field-max-length marked aria-invalid. Switching #field-type to integer swaps the length boxes for the value boxes; #field-minimum 1.5 must show "Minimum value must be a whole number for an integer field." and the type column must still read "string". With 1 and 100 the change is applied and the type column reads "integer". ${WIZARD_SOURCE}`,
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: WIZARD_PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_WIZARD,
      ...TO_LAYOUT,
      ...TO_FIELDS,
      ...ADD_FIRST_FIELD,
      reads('#schema-fields tr:nth-child(1) td:nth-child(2)', 'string', 'Read the type shown for Field1 in the list', 'It is a text field ("string").', 'a new field starts as text'),
      fill('#field-min-length', '12', 'Type a minimum length', 'Minimum length 12.', 'shortest length'),
      fill('#field-max-length', '5', 'Type a maximum length that is smaller', 'Maximum length 5.', 'longest length, below the shortest'),
      press('#field-apply', 'Press "Apply field"', 'The change is refused.', 'apply contradictory lengths'),
      see('#schema-status:has-text("The minimum must not exceed the maximum.")', 'Wait for the form to say why', 'The message "The minimum must not exceed the maximum." appears.', 'the contradiction message is shown'),
      see('#field-max-length[aria-invalid="true"]', 'Check the "Maximum length" box is marked as needing attention', 'The box is flagged as not valid.', 'the offending box is marked'),
      pick('#field-type', 'integer', 'Change the field type to "Integer"', 'The length boxes are replaced by "Minimum value" and "Maximum value".', 'switch to a whole-number field'),
      see('#field-minimum:visible', 'Wait until the "Minimum value" box is shown', 'The value limits are shown.', 'number limits are offered for a number field'),
      gone('#field-min-length', 'Check the "Minimum length" box has been put away', 'The length limits are no longer shown.', 'length limits are not offered for a number field'),
      fill('#field-minimum', '1.5', 'Type a minimum value with decimals', 'Minimum value 1.5.', 'a lower limit that is not a whole number'),
      press('#field-apply', 'Press "Apply field"', 'The change is refused.', 'apply a decimal limit to a whole-number field'),
      see('#schema-status:has-text("Minimum value must be a whole number for an integer field.")', 'Wait for the form to say why', 'The message "Minimum value must be a whole number for an integer field." appears.', 'the whole-number message is shown'),
      see('#field-minimum[aria-invalid="true"]', 'Check the "Minimum value" box is marked as needing attention', 'The box is flagged as not valid.', 'the offending box is marked'),
      reads('#schema-fields tr:nth-child(1) td:nth-child(2)', 'string', 'Read the type shown for Field1 in the list', 'It is still a text field: the refused change was not applied.', 'nothing was applied'),
      fill('#field-minimum', '1', 'Type a whole-number minimum value', 'Minimum value 1.', 'a valid lower limit'),
      fill('#field-maximum', '100', 'Type a maximum value', 'Maximum value 100.', 'a valid upper limit'),
      press('#field-apply', 'Press "Apply field"', 'The change is accepted.', 'apply valid limits'),
      see('#schema-fields tr:nth-child(1) td:nth-child(2):has-text("integer")', 'Wait until the list shows the new type', 'Field1 is listed as a whole-number field ("integer").', 'the change took effect'),
      see('#schema-status:has-text("must be a whole number")', 'Check the refusal message has gone', 'The message is no longer shown.', 'the earlier message was cleared', 'detached'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'message-schemes', 'create-schema', 'refusal', 'negative', 'boundary'],
    dataProfile: NOTHING_SAVED,
    expected: 'A minimum above the maximum and a decimal limit on a whole-number field are refused and change nothing; valid limits are applied.',
    owner: 'Sand Bench team', component: 'Message Schemes: Create schema', estimatedDuration: '1-5m',
  },
  {
    key: 'SB-NEW-GUI-MESSAGE-SCHEMA-ALLOWED-VALUES',
    name: 'Create schema refuses allowed values that do not fit the type of the field',
    objective:
      'Check that the list of allowed values of a field must suit its type: a word is turned down for a whole-number field, and anything but true or false is turned down for a yes/no field, while fitting values are accepted.',
    description:
      `Sign in, open {{web}}/create-schema.html, go to step 3 and add Field1. With #field-type integer and #field-enum "ten", #field-apply must show "Enter a valid integer value.", mark #field-enum aria-invalid and leave the type column at "string"; with "10" the type column reads "integer". With #field-type boolean and "maybe" it must show "Boolean values must be true or false." and leave "integer"; with "true" the type column reads "boolean". ${WIZARD_SOURCE}`,
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: WIZARD_PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_WIZARD,
      ...TO_LAYOUT,
      ...TO_FIELDS,
      ...ADD_FIRST_FIELD,
      pick('#field-type', 'integer', 'Change the field type to "Integer"', 'The field is to hold whole numbers.', 'switch to a whole-number field'),
      fill('#field-enum', 'ten', 'Type a word into "Allowed values"', 'The allowed value "ten", which is not a number.', 'an allowed value that does not fit'),
      press('#field-apply', 'Press "Apply field"', 'The change is refused.', 'apply a word as an allowed number'),
      see('#schema-status:has-text("Enter a valid integer value.")', 'Wait for the form to say why', 'The message "Enter a valid integer value." appears.', 'the wrong-value message is shown'),
      see('#field-enum[aria-invalid="true"]', 'Check the "Allowed values" box is marked as needing attention', 'The box is flagged as not valid.', 'the offending box is marked'),
      reads('#schema-fields tr:nth-child(1) td:nth-child(2)', 'string', 'Read the type shown for Field1 in the list', 'It is still a text field: the refused change was not applied.', 'nothing was applied'),
      fill('#field-enum', '10', 'Replace the allowed value with a number', 'The allowed value 10.', 'an allowed value that fits'),
      press('#field-apply', 'Press "Apply field"', 'The change is accepted.', 'apply a fitting value'),
      see('#schema-fields tr:nth-child(1) td:nth-child(2):has-text("integer")', 'Wait until the list shows the new type', 'Field1 is listed as a whole-number field ("integer").', 'the change took effect'),
      pick('#field-type', 'boolean', 'Change the field type to "Boolean"', 'The field is to hold yes or no.', 'switch to a yes/no field'),
      fill('#field-enum', 'maybe', 'Type a word that is neither true nor false into "Allowed values"', 'The allowed value "maybe".', 'an allowed value that does not fit'),
      press('#field-apply', 'Press "Apply field"', 'The change is refused.', 'apply a word as an allowed yes/no value'),
      see('#schema-status:has-text("Boolean values must be true or false.")', 'Wait for the form to say why', 'The message "Boolean values must be true or false." appears.', 'the yes/no message is shown'),
      reads('#schema-fields tr:nth-child(1) td:nth-child(2)', 'integer', 'Read the type shown for Field1 in the list', 'It is still a whole-number field: the refused change was not applied.', 'nothing was applied'),
      fill('#field-enum', 'true', 'Replace the allowed value with "true"', 'The allowed value "true".', 'an allowed value that fits'),
      press('#field-apply', 'Press "Apply field"', 'The change is accepted.', 'apply a fitting value'),
      see('#schema-fields tr:nth-child(1) td:nth-child(2):has-text("boolean")', 'Wait until the list shows the new type', 'Field1 is listed as a yes/no field ("boolean").', 'the change took effect'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'message-schemes', 'create-schema', 'refusal', 'negative'],
    dataProfile: NOTHING_SAVED,
    expected: 'An allowed value that does not fit the field type is refused with a message and changes nothing; a fitting value is applied.',
    owner: 'Sand Bench team', component: 'Message Schemes: Create schema', estimatedDuration: '1-5m',
  },

  // ==================================================================================================================
  // Create schema: step 2, layout
  // ==================================================================================================================
  {
    key: 'SB-NEW-GUI-MESSAGE-SCHEMA-FIXED-WIDTH-POSITIONS',
    name: 'Create schema works out where each field sits in a fixed-width record',
    objective:
      'Check that when a person chooses a fixed-width layout, the form puts away the choice of separator character, gives each new field ten characters, shows the positions each field occupies and the length of the whole record, recalculates them when a width changes, and refuses a width of zero.',
    description:
      `Sign in, open {{web}}/create-schema.html, go to step 2 and choose #flat-mode = fixed: #flat-delimiter is hidden and #layout-help says values are padded and never truncated. On step 3 the last column is headed "Position"; Field1 shows 1\u201310 and "1 fields \u00b7 10 characters per record"; Field2 shows 11\u201320 and 20 characters. #field-width 25 on Field2 gives 11\u201335 and 35 characters. #field-width 0 must show "Fixed width must be a positive whole number for Field2." and leave 11\u201335. ${WIZARD_SOURCE}`,
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: WIZARD_PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_WIZARD,
      ...TO_LAYOUT,
      pick('#flat-mode', 'fixed', 'Choose "Fixed width (no delimiter)" under "Layout"', 'The choices that only apply to a delimited file are put away.', 'switch to a fixed-width record'),
      gone('#flat-delimiter', 'Check the "Delimiter" choice has been put away', 'The delimiter choice is no longer shown.', 'a fixed-width record has no delimiter'),
      reads('#layout-help', 'Values are padded with spaces on the right and never truncated.', 'Read the explanation under the layout choices', 'It explains that values are padded with spaces and never cut short.', 'the fixed-width explanation is shown'),
      ...TO_FIELDS,
      reads('#position-heading', 'Position', 'Read the heading of the last column of the list of fields', 'It is headed "Position".', 'the list shows character positions'),
      ...ADD_FIRST_FIELD,
      reads('#schema-fields tr:nth-child(1) td:nth-child(4)', '1\u201310', 'Read the position of Field1', 'It occupies characters 1 to 10.', 'a new field is ten characters wide'),
      reads('#record-summary', '1 fields \u00b7 10 characters per record', 'Read the summary under the list', 'One field, ten characters per record.', 'the record length is the sum of the widths'),
      press('#add-field', 'Press "Add field" a second time', 'A second field, Field2, is added after the first.', 'add the second field'),
      see('#schema-fields button[aria-label="Edit /Field2"]', 'Wait until Field2 appears in the list of fields', 'Field2 is listed.', 'the second field is listed'),
      reads('#schema-fields tr:nth-child(2) td:nth-child(4)', '11\u201320', 'Read the position of Field2', 'It follows straight on: characters 11 to 20.', 'positions are contiguous'),
      reads('#record-summary', '2 fields \u00b7 20 characters per record', 'Read the summary under the list', 'Two fields, twenty characters per record.', 'the record length grew by the new width'),
      fill('#field-width', '25', 'Change the "Fixed width" of Field2', 'A width of 25 characters.', 'widen the second field'),
      press('#field-apply', 'Press "Apply field"', 'The change is accepted and the positions are worked out again.', 'apply the new width'),
      see('#schema-fields tr:nth-child(2) td:nth-child(4):has-text("11\u201335")', 'Wait until the list shows the new position of Field2', 'It now occupies characters 11 to 35.', 'the position was recalculated'),
      reads('#record-summary', '2 fields \u00b7 35 characters per record', 'Read the summary under the list', 'Two fields, thirty-five characters per record.', 'the record length was recalculated'),
      fill('#field-width', '0', 'Change the "Fixed width" of Field2 to zero', 'A width of 0 characters.', 'a width that cannot be'),
      press('#field-apply', 'Press "Apply field"', 'The change is refused.', 'apply a zero width'),
      see('#schema-status:has-text("Fixed width must be a positive whole number for Field2.")', 'Wait for the form to say why', 'The message "Fixed width must be a positive whole number for Field2." appears.', 'the zero-width message is shown'),
      reads('#schema-fields tr:nth-child(2) td:nth-child(4)', '11\u201335', 'Read the position of Field2 again', 'It is unchanged: characters 11 to 35.', 'the refused width changed nothing'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'message-schemes', 'create-schema', 'fixed-width', 'boundary'],
    dataProfile: NOTHING_SAVED,
    expected: 'Fixed-width positions are 1\u201310 and 11\u201320, become 11\u201335 when the second field is widened to 25, and a width of zero is refused.',
    owner: 'Sand Bench team', component: 'Message Schemes: Create schema', estimatedDuration: '1-5m',
  },
  {
    key: 'SB-NEW-GUI-MESSAGE-SCHEMA-RECORD-MARKERS',
    name: 'Create schema makes every record type of a multi-record file carry its own marker',
    objective:
      'Check that a file holding several kinds of record cannot be laid out until each kind has a marker of the right length that no other kind uses: a missing marker and a repeated marker are each turned down with a message, and distinct markers are accepted.',
    description:
      `Sign in, open {{web}}/create-schema.html, go to step 2 and choose #record-mode = multi: the record table lists two record types (Header, Detail). #schema-next must answer "Record Header's match value must be exactly 1 characters." and stay on "Step 2 of 4"; with "H" for both, "Duplicate record match value: H"; with "H" and "D" the form reaches "Step 3 of 4" and shows one tab per record type, Header pressed. ${WIZARD_SOURCE}`,
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: WIZARD_PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_WIZARD,
      ...TO_LAYOUT,
      pick('#record-mode', 'multi', 'Choose "Multiple record types, one file" under "Record types"', 'A table of record types appears, starting with Header and Detail.', 'switch to several record types in one file'),
      see('#multi-record-layout:visible', 'Wait until the table of record types is shown', 'The table is shown.', 'the multi-record layout is shown'),
      atLeast('#record-list tr', '2', 'Count the record types in the table', 'There are two to start with.', 'two record types are offered'),
      press('#schema-next', 'Press "Next: Fields" with no marker typed', 'The form refuses to move on.', 'try to continue with no match value'),
      see('#schema-status:has-text("Record Header\'s match value must be exactly 1 characters.")', 'Wait for the form to say why', 'A message says the marker of the Header record must be exactly one character long.', 'the missing-marker message is shown'),
      reads('#step-count', 'Step 2 of 4', 'Check the form stayed on the layout step', 'The step counter still reads "Step 2 of 4".', 'the form did not advance'),
      fill('input[aria-label="Record 1 match value"]', 'H', 'Type a marker for the first record type', 'The marker "H".', 'match value of the first record type'),
      fill('input[aria-label="Record 2 match value"]', 'H', 'Type the same marker for the second record type', 'The marker "H" again.', 'the same match value for the second record type'),
      press('#schema-next', 'Press "Next: Fields"', 'The form refuses, because two record types share a marker.', 'try to continue with a repeated match value'),
      see('#schema-status:has-text("Duplicate record match value: H")', 'Wait for the form to say why', 'The message "Duplicate record match value: H" appears.', 'the repeated-marker message is shown'),
      fill('input[aria-label="Record 2 match value"]', 'D', 'Give the second record type a marker of its own', 'The marker "D".', 'a distinct match value'),
      press('#schema-next', 'Press "Next: Fields"', 'The form moves on.', 'continue with distinct match values'),
      see('#step-count:has-text("Step 3 of 4")', 'Wait until the step counter reads "Step 3 of 4"', 'The fields step is shown.', 'the form advanced to step 3'),
      see('#record-tabs button[aria-pressed="true"]:has-text("Header")', 'Check the fields step offers a tab for the Header record, already chosen', 'The Header tab is shown as the one being edited.', 'one tab per record type, the first one active'),
      see('#record-tabs button:has-text("Detail")', 'Check there is a tab for the Detail record too', 'The Detail tab is shown.', 'the second record type has its own tab'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'message-schemes', 'create-schema', 'multi-record', 'refusal', 'negative'],
    dataProfile: NOTHING_SAVED,
    expected: 'A missing marker and a repeated marker are each refused on step 2; with markers H and D the form shows a tab per record type on step 3.',
    owner: 'Sand Bench team', component: 'Message Schemes: Create schema', estimatedDuration: '1-5m',
  },
  {
    key: 'SB-NEW-GUI-MESSAGE-SCHEMA-RECORD-TYPES-MINIMUM',
    name: 'Create schema always keeps at least two record types in a multi-record file',
    objective:
      'Check that a multi-record file can never be left with fewer than two kinds of record: Remove is not available while there are only two, becomes available when a third is added, and is taken away again once the third is removed.',
    description:
      `Sign in, open {{web}}/create-schema.html, go to step 2 and choose #record-mode = multi. Both Remove buttons in #record-list are disabled. #add-record adds a third row whose Remove button is enabled, and a third tab named Record3 is prepared for the fields step. Pressing that Remove takes the third row and its tab away and the first Remove is disabled again. ${WIZARD_SOURCE}`,
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'low', priority: 'p3',
    preconditions: WIZARD_PRE,
    steps: [
      ...SIGN_IN,
      ...OPEN_WIZARD,
      ...TO_LAYOUT,
      pick('#record-mode', 'multi', 'Choose "Multiple record types, one file" under "Record types"', 'A table of record types appears, starting with Header and Detail.', 'switch to several record types in one file'),
      see('#multi-record-layout:visible', 'Wait until the table of record types is shown', 'The table is shown.', 'the multi-record layout is shown'),
      see('#record-list tr:nth-child(1) button:disabled', 'Check "Remove" cannot be pressed for the first record type', 'The Remove button of the first record type is switched off.', 'with two record types, the first cannot be removed'),
      see('#record-list tr:nth-child(2) button:disabled', 'Check "Remove" cannot be pressed for the second record type', 'The Remove button of the second record type is switched off.', 'with two record types, the second cannot be removed'),
      press('#add-record', 'Press "Add record type"', 'A third record type is added to the table.', 'add a third record type'),
      see('#record-list tr:nth-child(3) button:enabled', 'Wait until the third record type is listed with a working "Remove" button', 'The third row is shown and its Remove button can be pressed.', 'with three record types, removal is allowed'),
      see('#record-tabs button:has-text("Record3")', 'Check the new record type was given the name Record3', 'A tab called Record3 has been prepared for the fields step.', 'the new record type is named Record3 (its tab exists, not yet on screen)', 'attached'),
      press('#record-list tr:nth-child(3) button', 'Press "Remove" on the third record type', 'The third record type is taken out of the table.', 'remove the third record type'),
      see('#record-list tr:nth-child(3)', 'Wait until the third row has gone', 'Only two record types are left.', 'the table is back to two rows', 'detached'),
      see('#record-tabs button:has-text("Record3")', 'Check the Record3 tab has gone too', 'There is no Record3 tab any more.', 'the removed record type has no tab', 'detached'),
      see('#record-list tr:nth-child(1) button:disabled', 'Check "Remove" is switched off again', 'With two record types left, Remove cannot be pressed.', 'the two-record minimum is enforced again'),
      atLeast('#record-list tr', '2', 'Count the record types in the table', 'There are still two.', 'two record types remain'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'message-schemes', 'create-schema', 'multi-record', 'boundary'],
    dataProfile: NOTHING_SAVED,
    expected: 'Remove is switched off with two record types, on with three, and off again after the third is removed.',
    owner: 'Sand Bench team', component: 'Message Schemes: Create schema', estimatedDuration: '1-5m',
  },

  // ==================================================================================================================
  // Create schema: step 4, review (the preview is computed by the application; nothing is stored)
  // ==================================================================================================================
  {
    key: 'SB-NEW-GUI-MESSAGE-SCHEMA-DELIMITED-PREVIEW',
    name: 'Create schema previews a delimited schema with a sample record before anything is created',
    objective:
      'Walk through the Create schema form for a simple delimited file with one named field and an example value, and confirm the review step shows the finished definition and a sample record that uses the example, offers Create and Download, and has not created anything yet.',
    description:
      `Sign in, open {{web}}/create-schema.html, go to step 3, add a field, rename it CustomerName with the example value "Avery Stone" and apply. #schema-next ("Review schema") sends the draft to the conversion service (POST /api/v1/catalog/schemas/convert, which stores nothing) and reaches "Step 4 of 4" with "Preview is ready. Create schema to register it.". #review-summary carries "Delimited \u00b7 1 fields", #definition-preview names CustomerName, #sample-preview carries the header /CustomerName and "Avery Stone", #schema-create and #schema-download are enabled and #schema-success stays hidden. Back returns to step 3 with the field kept. "Create schema" is never pressed. ${WIZARD_SOURCE} Sample content: apps/api/src/modules/schemaConverter.ts (an example value is used as the sample).`,
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: `${WIZARD_PRE} The application's schema conversion service is available to the operator.`,
    steps: [
      ...SIGN_IN,
      ...OPEN_WIZARD,
      ...TO_LAYOUT,
      ...TO_FIELDS,
      ...ADD_FIRST_FIELD,
      fill('#field-name', 'CustomerName', 'Rename the field', 'The name "CustomerName".', 'a meaningful field name'),
      fill('#field-example', 'Avery Stone', 'Type an example value for the field', 'The example value "Avery Stone".', 'the example the sample record should use'),
      press('#field-apply', 'Press "Apply field"', 'The field is listed under its new name.', 'apply the name and the example'),
      see('#schema-fields button[aria-label="Edit /CustomerName"]', 'Wait until the list shows CustomerName', 'The field is listed as CustomerName.', 'the rename took effect'),
      press('#schema-next', 'Press "Review schema"', 'The form builds the definition and a sample record, then shows the review step.', 'ask for the preview'),
      see('#step-count:has-text("Step 4 of 4")', 'Wait until the step counter reads "Step 4 of 4"', 'The review step is shown.', 'the form advanced to the review'),
      see('#schema-status:has-text("Preview is ready. Create schema to register it.")', 'Wait for the form to say the preview is ready', 'The message "Preview is ready. Create schema to register it." appears.', 'the preview finished'),
      reads('#review-summary', 'Delimited \u00b7 1 fields', 'Read the one-line summary above the preview', 'It describes a delimited schema with one field.', 'the summary names the layout and the field count'),
      reads('#definition-preview', 'CustomerName', 'Read the "Schema definition" preview', 'The definition lists the field CustomerName.', 'the generated definition carries the field'),
      reads('#sample-preview', '/CustomerName', 'Read the first line of the "Sample record" preview', 'The sample starts with a column header for CustomerName.', 'a delimited sample starts with its header row'),
      reads('#sample-preview', 'Avery Stone', 'Read the sample record itself', 'The sample record holds the example value "Avery Stone".', 'the example value is used for the sample'),
      see('#schema-create:enabled', 'Check "Create schema" can now be pressed', 'The Create schema button is switched on.', 'creation is offered once a preview exists'),
      see('#schema-download:enabled', 'Check "Download schema" can now be pressed', 'The Download schema button is switched on.', 'download is offered once a preview exists'),
      gone('#schema-success', 'Check nothing has been created yet', 'The "Schema created" confirmation is not shown.', 'the preview alone creates nothing'),
      press('#schema-back', 'Press "Back"', 'The form returns to the fields step.', 'go back from the review'),
      see('#step-count:has-text("Step 3 of 4")', 'Wait until the step counter reads "Step 3 of 4"', 'The fields step is shown again.', 'back on step 3'),
      see('#schema-fields button[aria-label="Edit /CustomerName"]', 'Check the field is still there', 'CustomerName is still listed: going back lost nothing.', 'the working schema survived the round trip'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'message-schemes', 'create-schema', 'preview', 'main-flow'],
    dataProfile: {
      profile: 'typed-form-input (nothing saved)',
      data: 'One field named CustomerName with the example value "Avery Stone", typed into the form. The preview is computed and shown; "Create schema" is never pressed, so nothing is stored.',
      source: 'Fixed sample words written in the case.',
    },
    expected: 'The review step shows a delimited definition naming CustomerName and a sample record holding "Avery Stone"; Create and Download are offered and nothing has been created.',
    owner: 'Sand Bench team', component: 'Message Schemes: Create schema', estimatedDuration: '1-5m',
    commonFailureCauses: 'The schema conversion service refused the request (the operator lost the right to read the catalogue, or the feature level of the tenant was lowered); the form then shows that reason in place of the preview.',
  },
  {
    key: 'SB-NEW-GUI-MESSAGE-SCHEMA-XML-GROUP-PREVIEW',
    name: 'Create schema builds an XML schema with a group and a field inside it, and previews it',
    objective:
      'Walk through the Create schema form for an XML message: confirm a badly formed name for the group that wraps all fields is refused, a group with a field inside it can be built, and the review step shows the finished schema and a sample message that nests the field inside the group, without creating anything.',
    description:
      `Sign in, open {{web}}/create-schema.html and choose the XML / XSD format card. On step 2 the flat-file choices are hidden and a wrapper box is offered; the wrapper "payment body" must be refused with "Wrapper name ${NAME_RULE}" and #schema-wrapper marked aria-invalid. With the wrapper emptied and the root named PaymentNotice, step 3 heads its last column "Path"; #add-group adds Group1 and #field-child adds /Group1/Field1. With the example "Rivergate", #schema-next reaches "Step 4 of 4": #review-summary carries "XML / XSD \u00b7 1 fields", #definition-preview declares the element PaymentNotice and #sample-preview carries <Field1>Rivergate</Field1>. "Create schema" is never pressed. ${WIZARD_SOURCE} Schema and sample text: apps/api/src/modules/schemaConverter.ts.`,
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: `${WIZARD_PRE} The application's schema conversion service is available to the operator.`,
    steps: [
      ...SIGN_IN,
      ...OPEN_WIZARD,
      press('.schema-formats label:has(input[value="xml"])', 'Choose the "XML / XSD" format card', 'The XML format is selected.', 'pick the XML format'),
      see('input[name="format"][value="xml"]:checked', 'Check the XML format is the one selected', 'The XML / XSD card is the chosen format.', 'the format choice took effect', 'attached'),
      ...TO_LAYOUT,
      see('#schema-wrapper:visible', 'Wait until the "Wrap fields in a group" box is shown', 'The layout step offers the choices that apply to XML.', 'the XML layout choices are shown'),
      gone('#flat-mode', 'Check the flat-file layout choices have been put away', 'The delimiter and fixed-width choices are not shown for XML.', 'the flat layout is hidden'),
      fill('#schema-wrapper', 'payment body', 'Type a wrapper name with a space in it', 'The wrapper name "payment body".', 'a badly formed wrapper name'),
      press('#schema-next', 'Press "Next: Fields"', 'The form refuses to move on.', 'try to continue with the bad wrapper name'),
      see('#schema-status:has-text("Wrapper name must start with a letter or underscore")', 'Wait for the form to say why', 'A message about how a wrapper name must be written appears.', 'the name-rule message is shown'),
      reads('#schema-status', `Wrapper name ${NAME_RULE}`, 'Read the message under the form', 'It says a wrapper name must start with a letter or underscore and may hold only letters, digits, underscores, dots or hyphens.', 'the message is the one the form defines'),
      see('#schema-wrapper[aria-invalid="true"]', 'Check the wrapper box is marked as needing attention', 'The box is flagged as not valid.', 'the offending box is marked'),
      reads('#step-count', 'Step 2 of 4', 'Check the form stayed on the layout step', 'The step counter still reads "Step 2 of 4".', 'the form did not advance'),
      fill('#schema-wrapper', '', 'Empty the wrapper box', 'Nothing: the box is cleared (a wrapper is optional).', 'no wrapper'),
      fill('#schema-root', 'PaymentNotice', 'Name the outermost element of the message', 'The root name "PaymentNotice".', 'root element name'),
      ...TO_FIELDS,
      reads('#position-heading', 'Path', 'Read the heading of the last column of the list of fields', 'It is headed "Path".', 'an XML schema lists where each field sits in the tree'),
      press('#add-group', 'Press "Add group"', 'A group called Group1 is added and opened for editing.', 'add a group'),
      see('#schema-fields button[aria-label="Edit /Group1"]', 'Wait until Group1 appears in the list', 'Group1 is listed.', 'the group is listed'),
      see('#field-child:visible', 'Check the "Add child" button is offered for the group', 'The Add child button is shown.', 'a group can hold fields'),
      press('#field-child', 'Press "Add child"', 'A field is added inside the group.', 'add a field inside the group'),
      see('#schema-fields button[aria-label="Edit /Group1/Field1"]', 'Wait until the new field appears under the group', 'Field1 is listed inside Group1.', 'the child is listed under its group'),
      reads('#schema-fields tr:nth-child(2) td:nth-child(4)', '/Group1/Field1', 'Read where the new field sits', 'Its path is "/Group1/Field1".', 'the path shows the nesting'),
      fill('#field-example', 'Rivergate', 'Type an example value for the field', 'The example value "Rivergate".', 'the example the sample message should use'),
      press('#field-apply', 'Press "Apply field"', 'The example is kept with the field.', 'apply the example'),
      press('#schema-next', 'Press "Review schema"', 'The form builds the schema and a sample message, then shows the review step.', 'ask for the preview'),
      see('#step-count:has-text("Step 4 of 4")', 'Wait until the step counter reads "Step 4 of 4"', 'The review step is shown.', 'the form advanced to the review'),
      see('#schema-status:has-text("Preview is ready. Create schema to register it.")', 'Wait for the form to say the preview is ready', 'The message "Preview is ready. Create schema to register it." appears.', 'the preview finished'),
      reads('#review-summary', 'XML / XSD \u00b7 1 fields', 'Read the one-line summary above the preview', 'It describes an XML schema with one field.', 'the summary names the format and the field count'),
      reads('#definition-preview', 'name="PaymentNotice"', 'Read the "Schema definition" preview', 'The schema declares the outermost element PaymentNotice.', 'the generated schema uses the root name'),
      reads('#sample-preview', '<Field1>Rivergate</Field1>', 'Read the "Sample record" preview', 'The sample message carries the example value inside Field1.', 'the example value is used for the sample'),
      reads('#sample-preview', '<Group1>', 'Check the sample nests the field inside its group', 'Field1 sits inside Group1 in the sample message.', 'the sample follows the nesting'),
      gone('#schema-success', 'Check nothing has been created yet', 'The "Schema created" confirmation is not shown.', 'the preview alone creates nothing'),
    ],
    timeoutSeconds: 300,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'message-schemes', 'create-schema', 'preview', 'xml'],
    dataProfile: {
      profile: 'typed-form-input (nothing saved)',
      data: 'An XML schema with the root PaymentNotice, one group (Group1) and one field inside it (Field1, example value "Rivergate"), typed into the form. The preview is computed and shown; "Create schema" is never pressed, so nothing is stored.',
      source: 'Fixed sample words written in the case.',
    },
    expected: 'A wrapper name with a space is refused; the review step shows an XML schema for PaymentNotice and a sample message with Field1 inside Group1 holding "Rivergate"; nothing has been created.',
    owner: 'Sand Bench team', component: 'Message Schemes: Create schema', estimatedDuration: '1-5m',
    commonFailureCauses: 'The schema conversion service refused the request (the operator lost the right to read the catalogue, or the feature level of the tenant was lowered); the form then shows that reason in place of the preview.',
  },

  // ==================================================================================================================
  // Message Designer: saved definitions and import
  // ==================================================================================================================
  {
    key: 'SB-NEW-GUI-MESSAGE-SAVED-FILTERS-AND-BULK-BAR',
    name: 'Saved definitions starts with nothing selected and lets the reader switch between All, Draft and Saved',
    objective:
      'Check that the list of saved message definitions opens with nothing ticked, so Export, Delete and Clear cannot be pressed by accident, and that the All, Draft and Saved filters each show their count and take turns being the active one.',
    description:
      'Sign in and open {{web}}/message-designer-saved.html. Once the list request has answered (the All chip reads "All (n)" and #screen-status has data-error="false"), #mdl-selected-count reads "No definitions selected" and #mdl-bulk-export, #mdl-bulk-delete and #mdl-bulk-clear are disabled. The third chip is labelled "Saved (n)". Pressing Draft, Saved and All in turn sets aria-pressed="true" on the pressed chip and "false" on the previous one. Nothing is selected, exported or deleted. Source: apps/web/public/message-designer-saved.html and js/message-definitions.js (renderChips, syncSelection).',
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the demo operator can sign in and may open Message Designer > View saved definitions. The check works whether or not any definition has been saved.',
    steps: [
      ...SIGN_IN,
      open('/message-designer-saved.html', 'View saved definitions'),
      see('h1:visible:has-text("Saved message definitions")', 'Wait until the page heading "Saved message definitions" is shown', 'The saved definitions screen is on display.', 'the page heading is visible'),
      tabTitle('View saved definitions'),
      see('#mdl-show [data-show="all"]:has-text("All (")', 'Wait until the list of saved definitions has been fetched', 'The "All" filter shows how many definitions there are.', 'the list has been fetched and the filters show their counts'),
      see('#screen-status[data-error="false"]', 'Check the list was fetched without an error', 'No error is reported under the filters.', 'no error is reported', 'attached'),
      reads('#mdl-selected-count', 'No definitions selected', 'Read the selection count above the list', 'It reads "No definitions selected".', 'nothing is ticked to start with'),
      see('#mdl-bulk-export:disabled', 'Check "Export selected" cannot be pressed', 'The Export selected button is switched off.', 'no export without a selection'),
      see('#mdl-bulk-delete:disabled', 'Check "Delete selected" cannot be pressed', 'The Delete selected button is switched off.', 'no delete without a selection'),
      see('#mdl-bulk-clear:disabled', 'Check "Clear selection" cannot be pressed', 'The Clear selection button is switched off.', 'nothing to clear'),
      see('#mdl-show [data-show="all"][aria-pressed="true"]', 'Check "All" is the active filter', 'The All filter is shown as pressed.', 'the list opens on All'),
      reads('#mdl-show [data-show="draft"]', 'Draft (', 'Read the second filter', 'It is labelled "Draft" with its count in brackets.', 'the Draft chip carries a count'),
      reads('#mdl-show [data-show="active"]', 'Saved (', 'Read the third filter', 'It is labelled "Saved" with its count in brackets.', 'the third chip is worded "Saved" and carries a count'),
      press('#mdl-show [data-show="draft"]', 'Press the "Draft" filter', 'Draft becomes the active filter.', 'show drafts only'),
      see('#mdl-show [data-show="draft"][aria-pressed="true"]', 'Check "Draft" is now the active filter', 'The Draft filter is shown as pressed.', 'Draft is pressed'),
      see('#mdl-show [data-show="all"][aria-pressed="false"]', 'Check "All" is no longer active', 'The All filter is released.', 'only one filter is pressed at a time'),
      press('#mdl-show [data-show="active"]', 'Press the "Saved" filter', 'Saved becomes the active filter.', 'show saved definitions only'),
      see('#mdl-show [data-show="active"][aria-pressed="true"]', 'Check "Saved" is now the active filter', 'The Saved filter is shown as pressed.', 'Saved is pressed'),
      see('#mdl-show [data-show="draft"][aria-pressed="false"]', 'Check "Draft" is no longer active', 'The Draft filter is released.', 'only one filter is pressed at a time'),
      press('#mdl-show [data-show="all"]', 'Press the "All" filter', 'All becomes the active filter again.', 'back to the full list'),
      see('#mdl-show [data-show="all"][aria-pressed="true"]', 'Check "All" is the active filter again', 'The All filter is shown as pressed.', 'All is pressed'),
      reads('#mdl-selected-count', 'No definitions selected', 'Read the selection count once more', 'It still reads "No definitions selected": changing the filter ticked nothing.', 'switching filters selects nothing'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'message-designer', 'saved-definitions', 'read-only'],
    dataProfile: READ_ONLY,
    expected: 'Nothing is selected and the three bulk buttons are switched off; All, Draft and Saved each carry a count and take turns being the pressed filter.',
    owner: 'Sand Bench team', component: 'Message Designer: saved definitions', estimatedDuration: '1-5m',
  },
  {
    key: 'SB-NEW-GUI-MESSAGE-SAVED-NEW-DEFINITION-OPENS-DESIGNER',
    name: 'The "New definition" button on Saved definitions opens the message designer',
    objective:
      'Check that a person looking at the saved message definitions can start a new one from there: the "New definition" button takes them to the screen where a message definition is built, still signed in.',
    description:
      'Sign in and open {{web}}/message-designer-saved.html. #mdl-new must point at the Create message definition screen (href carries page=messageDesigner). Pressing it loads the console on that screen: the heading h1.opsc-hero-title reads "Build a schema-ready message" and the sign-in form (#gate) is not shown. Source: apps/web/public/message-designer-saved.html (#mdl-new) and js/ops-console-preview.js (the designer heading); heading as recorded in sandbench-page-baseline.ts for /message-designer.html.',
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the demo operator can sign in and may open Message Designer.',
    steps: [
      ...SIGN_IN,
      open('/message-designer-saved.html', 'View saved definitions'),
      see('h1:visible:has-text("Saved message definitions")', 'Wait until the page heading "Saved message definitions" is shown', 'The saved definitions screen is on display.', 'the page heading is visible'),
      see('#mdl-show [data-show="all"]:has-text("All (")', 'Wait until the list of saved definitions has been fetched', 'The screen has finished loading.', 'the list has been fetched'),
      reads('#mdl-new', 'New definition', 'Read the button at the top right of the screen', 'It is labelled "New definition".', 'the button is offered'),
      attrHas('#mdl-new', 'href', 'page=messageDesigner', 'Check where the "New definition" button leads', 'It leads to the Create message definition screen.', 'the button points at the message designer'),
      press('#mdl-new', 'Press "New definition"', 'The console opens on the screen where a message definition is built.', 'follow the button'),
      see('h1.opsc-hero-title:visible:has-text("Build a schema-ready message")', 'Wait until the message designer is shown', 'The heading "Build a schema-ready message" appears.', 'the console opened on the designer', undefined, CONSOLE_WAIT_MS),
      tabTitle('Sand Bench'),
      reads('h1.opsc-hero-title:visible', 'Build a schema-ready message', 'Read the heading of the screen', 'It reads "Build a schema-ready message".', 'the designer heading is shown'),
      see('h1:visible:has-text("Saved message definitions")', 'Check the saved definitions screen has been left', 'Its heading is no longer on display.', 'the page really changed', 'detached'),
      gone('#gate', 'Check the sign-in form is not shown', 'The operator is still signed in.', 'the session carried over'),
    ],
    timeoutSeconds: 300,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'message-designer', 'saved-definitions', 'navigation', 'read-only'],
    dataProfile: READ_ONLY,
    expected: 'Pressing "New definition" shows the message designer ("Build a schema-ready message") to the signed-in operator.',
    owner: 'Sand Bench team', component: 'Message Designer: saved definitions', estimatedDuration: '1-5m',
  },
  {
    key: 'SB-NEW-GUI-MESSAGE-IMPORT-NEEDS-A-FILE',
    name: 'Import message definition cannot be started until a file has been chosen',
    objective:
      'Check that the Import message definition screen keeps its Import button switched off while no file has been chosen, whatever the reader picks for name clashes, and that it explains what happens to the scheme carried inside an import file.',
    description:
      'Sign in and open {{web}}/message-designer-import-definition.html. #mid-submit is disabled; #mid-conflict offers three choices with "rename" chosen; the file box only offers JSON files (accept carries .json). Choosing "replace" selects it and leaves #mid-submit disabled. Opening the note (details.mdl-format) shows that a scheme that is not well-formed refuses the whole import. No file is chosen and nothing is imported (the runner cannot fill a file box). Source: apps/web/public/message-designer-import-definition.html and js/message-definition-import.js (the button is enabled only by a readable template file).',
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the demo operator can sign in and may open Message Designer > Import message definition.',
    steps: [
      ...SIGN_IN,
      open('/message-designer-import-definition.html', 'Import message definition'),
      see('h1:visible:has-text("Import message definition")', 'Wait until the page heading "Import message definition" is shown', 'The import screen is on display.', 'the page heading is visible'),
      tabTitle('Import message definition'),
      see('#mid-submit:disabled', 'Check "Import" cannot be pressed', 'The Import button is switched off, because no file has been chosen.', 'no import without a file'),
      attrHas('#mid-file', 'accept', '.json', 'Check which kind of file the file box asks for', 'It asks for a definition template file (a .json file).', 'the file box only offers JSON files'),
      atLeast('#mid-conflict option', '3', 'Count the choices under "When a name is already in use"', 'There are three: import a renamed copy, skip it, or replace the existing definition.', 'three ways to handle a name clash'),
      see('#mid-conflict option[value="rename"]:checked', 'Check which choice is made to start with', 'A renamed copy is imported unless the reader chooses otherwise.', 'the safe choice is the default', 'attached'),
      pick('#mid-conflict', 'replace', 'Choose "Replace the existing definition"', 'The choice is taken.', 'change the name-clash choice'),
      see('#mid-conflict option[value="replace"]:checked', 'Check the new choice is the one selected', 'Replace the existing definition is selected.', 'the choice took effect', 'attached'),
      see('#mid-submit:disabled', 'Check "Import" still cannot be pressed', 'The Import button is still switched off: only a file switches it on.', 'changing the choice does not enable the import'),
      press('details.mdl-format summary', 'Open the note "What this does with the embedded scheme"', 'The explanation unfolds.', 'open the explanation'),
      see('details.mdl-format[open]', 'Wait until the explanation is open', 'The explanation is shown.', 'the note is open'),
      reads('details.mdl-format p', 'a scheme that is not well-formed refuses the whole import', 'Read the explanation', 'It says a scheme that is not well-formed refuses the whole import, so nothing is half done.', 'the all-or-nothing rule is stated'),
    ],
    timeoutSeconds: 240,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'message-designer', 'import-definition', 'read-only'],
    dataProfile: READ_ONLY,
    expected: 'The Import button stays switched off with no file chosen; three name-clash choices are offered with a renamed copy as the default; the note explains that a bad scheme refuses the whole import.',
    owner: 'Sand Bench team', component: 'Message Designer: import definition', estimatedDuration: '1-5m',
  },

  // ==================================================================================================================
  // Naming conventions and the masking demonstration
  // ==================================================================================================================
  {
    key: 'SB-NEW-GUI-MESSAGE-NAMING-ADMINISTRATORS-ONLY',
    name: 'An operator who opens Naming conventions directly is told the screen is for administrators only',
    objective:
      'Check that an ordinary operator who types the address of the Naming conventions screen is not shown the naming rules: a notice says the screen is for administrators only and offers the way back to the console, which works.',
    description:
      'Sign in as the demo operator (not an administrator) and open {{web}}/naming.html. The guard covers the screen with #sbe-admin-blocked-message: heading "Administrators only", the sentence "This screen is restricted to tenant administrators." and a "Return to the console" link whose href is "/". Following the link shows the console menu again and the notice is gone. Nothing is changed. Source: apps/web/public/naming.html and js/admin-guard.js; js/app-config-tabs.js keeps the notice on screen for a blocked session.',
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: 'The web console and the application are running; the demo operator can sign in and is not an administrator.',
    steps: [
      ...SIGN_IN,
      open('/naming.html', 'Naming conventions'),
      see('#sbe-admin-blocked-message:visible:has-text("Administrators only")', 'Wait for the screen to answer', 'A notice headed "Administrators only" covers the screen.', 'the administrators-only notice is shown'),
      tabTitle('Naming conventions'),
      reads('#sbe-admin-blocked-message h1', 'Administrators only', 'Read the heading of the notice', 'It reads "Administrators only".', 'the notice heading'),
      reads('#sbe-admin-blocked-message p', 'This screen is restricted to tenant administrators.', 'Read the sentence under the heading', 'It says the screen is restricted to tenant administrators.', 'the notice explains itself'),
      reads('#sbe-admin-blocked-message a', 'Return to the console', 'Read the link the notice offers', 'It reads "Return to the console".', 'a way back is offered'),
      attrHas('#sbe-admin-blocked-message a', 'href', '/', 'Check the link has somewhere to lead', 'It leads to the console home page.', 'the link leads to the console home page'),
      press('#sbe-admin-blocked-message a', 'Press "Return to the console"', 'The console opens.', 'follow the way back'),
      see('.opsc-sidebar', 'Wait until the console menu appears', 'The operator is back in the console, still signed in.', 'the console is shown again', undefined, CONSOLE_WAIT_MS),
      see('#sbe-admin-blocked-message', 'Check the notice has gone', 'The "Administrators only" notice is no longer on screen.', 'the notice belongs to the refused screen only', 'detached'),
    ],
    timeoutSeconds: 300,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'naming', 'access-control', 'refusal', 'negative', 'read-only'],
    dataProfile: { profile: 'demo-identity', data: 'Sign-in as the demo operator, who is not an administrator; no other input and nothing is changed.', source: 'The operator identity the run is given.' },
    expected: 'The operator sees "Administrators only" in place of the naming rules, and the link returns them to the console.',
    owner: 'Sand Bench team', component: 'Naming conventions', estimatedDuration: '1-5m',
    commonFailureCauses: 'The identity the run was given is an administrator on this environment (the screen then opens normally); or the console took longer than the allowed time to open after the link.',
  },
  {
    key: 'SB-NEW-GUI-MESSAGE-MASK-DEMO-TWO-VIEWS',
    name: 'The masking demonstration shows the same payment once readable and once hidden',
    objective:
      'Check that the masking demonstration page really shows the two views it promises: one panel with the name of the payer and the amount in full, and one panel where both are replaced by stars, with no readable value left in the hidden panel.',
    description:
      'Sign in and open {{web}}/mask-demo.html (heading "Same run, two tenants"). The panel headed "Acme \u00b7 non-prod unmasked" carries "DbtrNm: NEAR MATCH PERSON" and "InstdAmt: 99000 AUD". The panel headed "Acme \u00b7 all masked" carries "N*** M**** P*****" and "9**** AUD" in two .masked spans, and must contain neither "NEAR MATCH PERSON" nor "99000". Source: apps/web/public/mask-demo.html.',
    suiteKey: 'sb-new-gui-message', testType: 'ui', method: 'playwright', severity: 'low', priority: 'p3',
    preconditions: 'The web console and the application are running; the demo operator can sign in.',
    steps: [
      ...SIGN_IN,
      open('/mask-demo.html', 'masking demonstration'),
      see('h1:visible:has-text("Same run, two tenants")', 'Wait until the page heading "Same run, two tenants" is shown', 'The masking demonstration is on display.', 'the page heading is visible'),
      tabTitle('Masking slide'),
      reads('section.opsc-card:has-text("non-prod unmasked")', 'DbtrNm: NEAR MATCH PERSON', 'Read the name of the payer in the readable panel', 'The name is shown in full: NEAR MATCH PERSON.', 'the unmasked panel shows the name'),
      reads('section.opsc-card:has-text("non-prod unmasked")', 'InstdAmt: 99000 AUD', 'Read the amount in the readable panel', 'The amount is shown in full: 99000 AUD.', 'the unmasked panel shows the amount'),
      reads('section.opsc-card:has-text("all masked")', 'N*** M**** P*****', 'Read the name of the payer in the hidden panel', 'Only the first letter of each word is left; the rest are stars.', 'the masked panel hides the name'),
      reads('section.opsc-card:has-text("all masked")', '9**** AUD', 'Read the amount in the hidden panel', 'Only the first digit is left; the rest are stars.', 'the masked panel hides the amount'),
      atLeast('section.opsc-card:has-text("all masked") .masked', '2', 'Count the hidden values in the hidden panel', 'There are two: the name and the amount.', 'both values are masked'),
      see('section.opsc-card:has-text("all masked"):has-text("NEAR MATCH PERSON")', 'Check the hidden panel does not show the name in full anywhere', 'The readable name does not appear in the hidden panel.', 'no readable name leaks into the masked panel', 'detached'),
      see('section.opsc-card:has-text("all masked"):has-text("99000")', 'Check the hidden panel does not show the amount in full anywhere', 'The readable amount does not appear in the hidden panel.', 'no readable amount leaks into the masked panel', 'detached'),
    ],
    timeoutSeconds: 180,
    validationRules: UI_RULES,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'masking', 'read-only'],
    dataProfile: READ_ONLY,
    expected: 'The readable panel shows NEAR MATCH PERSON and 99000 AUD; the hidden panel shows only N*** M**** P***** and 9**** AUD.',
    owner: 'Sand Bench team', component: 'Masking demonstration', estimatedDuration: 'Under 1m',
  },
];

export const SB_NEW_GUI_MSG_CASES: CaseDef[] = tagSource('sandbench-new-gui-message-cases.ts', C);
