/**
 * Selenium journeys across the message screens of Sand Bench: Import Scheme (file and URL sources, the optional
 * markdown companion), the message designer opened on a definition or a scheme that is not there, the saved
 * definitions list it sends the reader back to, and the "Bring your own XSD" guide.
 *
 * Every fact below was read from the build under test (D:\smchandrupatla\sbe-local-stack):
 * - Import Scheme markup, ids, texts and the order things are wired: apps/web/public/js/import-schema-fix.js
 *   (ensureMarkup builds #sbe-source-mode-file / #sbe-source-mode-url tabs, #sbe-source-format, #sbe-file-section,
 *   #sbe-url-section, #sbe-schema-url, #sbe-find-schemas, #sbe-include-markdown, #sbe-md-section, #sbe-md-chosen,
 *   #sbe-schema-chosen, #sbe-validate-md, #sbe-confirm-upload (disabled at start), #sbe-import-result; bindOnce sets
 *   data-sbe-fs-bound / data-sbe-find-bound / data-sbe-mode-bound once the handlers are attached; paintResult paints a
 *   refusal in #ff8a80, which the browser writes into the style attribute as rgb(255, 138, 128)).
 * - Texts "Choose a schema file first.", "Enter a URL first.", "No schema file chosen.", "No markdown file chosen.":
 *   import-schema-fix.js. URL refusals: apps/api/src/modules/importUrlGuard.ts checkImportUrl (https only; no user
 *   name or password in the address), reached through importUrlDiscovery.ts fetchChecked before any download, and
 *   returned by registerIsoCatalog.ts POST /api/v1/catalog/iso/uploads/from-url/list as { data: { ok:false, message } }.
 * - The console opens Import Scheme for /?page=msgImportSchema (live-bind.js reads ?page=, part-06.js renders
 *   msgImportSchema, import-schema-fix.js onImportPage()).
 * - Message designer with ?definition= / ?schema=: apps/web/public/js/preview-parts/part-04.js MessageDesignerRoute
 *   ("This definition no longer exists. It may have been deleted." on a 404, the "Back to saved definitions" icon
 *   button drawn by part-02.js IconButton as div.opsc-icon-btn[aria-label=...]; a missing scheme shows the API's
 *   message in .opsc-wizard-panel[role=alert]); the API answers "Scheme not found" (registerIsoCatalog.ts
 *   GET /api/v1/catalog/designer-types/:id) and 404 "Definition not found" (messageDefinitions.ts getSavedDefinition;
 *   the id column is TEXT, migration 008, so the all-zero id is simply not found).
 * - Saved definitions page: apps/web/public/message-designer-saved.html (title "View saved definitions", h1#screen-title
 *   "Saved message definitions", a#mdl-new "New definition", #mdl-search).
 * - Bring your own XSD: apps/web/public/bring-your-own-xsd.html (title "Bring your own XSD — Sand Bench", ul.families with
 *   three entries, .steps-card ol with five steps).
 *
 * No case creates anything: the Selenium runner has no per-run unique value and keeps nothing between steps, so a
 * record made in the browser could not be named for this run alone or found again by the cleanup pass. Each journey
 * stops at the point where the product refuses, or before anything is stored.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

export const SB_NEW_SEL_MSG_SUITE: SuiteDef = {
  key: 'sb-new-selenium-message',
  name: 'Message screens in a real browser: importing schemes and opening definitions',
  description: 'Journeys in a real browser across the message screens that check what the screens refuse and where they send the reader.',
  typeKey: 'e2eGui',
  category: 'qa',
};

type Step = NonNullable<CaseDef['steps']>[number];

const WAIT = 45000;
const RULES = { viewport: { width: 1440, height: 1000 } };
const SIGN_IN_DATA = { profile: 'demo-identity', data: 'Sign-in as the operator the run is given; no other input.', source: 'environment identity' };
const REFUSED_COLOUR = '[style*="rgb(255, 138, 128)"]';

/** The six sign-in form steps every Selenium case in the catalogue uses, then the console menu. */
const SIGN_IN: Step[] = [
  { action: 'navigate', value: '{{web}}/', description: 'open the console', text: 'Open the Sand Bench console', expected_text: 'The sign-in form is shown.' },
  { action: 'wait_for', selector: '#gate #login', timeout_ms: WAIT, description: 'the sign-in form is shown', text: 'Wait for the sign-in form', expected_text: 'The Sign in button appears.' },
  { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'operator user name', text: 'Type the operator user name', testData: 'The operator lent to this run.' },
  { action: 'type', selector: '#gate #password', value: '{{password}}', description: 'operator password', text: 'Type the operator password', testData: 'The demo password of that operator.' },
  { action: 'click', selector: '#gate #login', description: 'press Sign in', text: 'Press Sign in', expected_text: 'The sign-in is accepted.' },
  { action: 'wait_for_hidden', selector: '#gate', timeout_ms: WAIT, description: 'the sign-in form goes away', text: 'Wait for the sign-in form to go away', expected_text: 'The console starts.' },
  { action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: WAIT, description: 'the console menu is shown', text: 'Wait for the console menu', expected_text: 'The menu on the left is shown, so the sign-in is confirmed.' },
];

/** Opens Import Scheme and waits until its controls are built and their handlers attached. */
const OPEN_IMPORT_SCHEME: Step[] = [
  { action: 'navigate', value: '{{web}}/?page=msgImportSchema', description: 'open Import Scheme', text: 'Open Message Schemes, Import Scheme', expected_text: 'The Import Scheme screen opens.' },
  { action: 'wait_for', selector: '#sbe-source-format[data-sbe-formats="configured"]', timeout_ms: WAIT, description: 'the source format list is filled in', text: 'Wait for the Source format list to be filled in', expected_text: 'The list of formats this system accepts is shown.' },
  { action: 'wait_for', selector: '#sbe-validate-md[data-sbe-fs-bound="1"]', timeout_ms: WAIT, description: 'the Validate button is ready', text: 'Wait for the Validate button to be ready', expected_text: 'The Validate button can be used.' },
  { action: 'assert_text', expected: 'Upload from this computer', description: 'the upload panel is shown', text: 'Check the upload panel is shown', expected_text: 'The panel reads "Upload from this computer".' },
];

/** Switches Import Scheme to its "Import from URL" tab. */
const URL_TAB: Step[] = [
  { action: 'wait_for', selector: '#sbe-source-mode-url[data-sbe-mode-bound="1"]', timeout_ms: WAIT, description: 'the Import from URL tab is ready', text: 'Wait for the "Import from URL" tab to be ready', expected_text: 'The tab can be used.' },
  { action: 'click', selector: '#sbe-source-mode-url', description: 'choose Import from URL', text: 'Choose the "Import from URL" tab', expected_text: 'The link box is shown instead of the file drop area.' },
  { action: 'wait_for', selector: '#sbe-source-mode-url[aria-selected="true"]', timeout_ms: WAIT, description: 'the URL tab is the chosen one', text: 'Wait until "Import from URL" is the chosen tab', expected_text: 'The tab is marked as chosen.' },
  { action: 'wait_for_hidden', selector: '#sbe-file-section', timeout_ms: WAIT, description: 'the file drop area is hidden', text: 'Check the file drop area is hidden', expected_text: 'Only one source is offered at a time.' },
  { action: 'wait_for', selector: '#sbe-find-schemas[data-sbe-find-bound="1"]', timeout_ms: WAIT, description: 'the Find schemas button is ready', text: 'Wait for the Find schemas button to be ready', expected_text: 'The button can be used.' },
];

const CONFIRM_STILL_OFF: Step = {
  action: 'assert_selector_count_min', selector: '#sbe-confirm-upload[disabled]', value: '1',
  description: 'Confirm upload is still switched off', text: 'Check the Confirm upload button is still switched off', expected_text: 'Nothing can be stored yet.',
};

/** A URL that the application refuses before it fetches anything; the refusal text is read back from the result line. */
function urlRefusal(key: string, name: string, objective: string, link: string, linkInWords: string, refusal: string, refusalInWords: string, source: string): CaseDef {
  return {
    key,
    name,
    objective,
    description: `Selenium signs in, opens {{web}}/?page=msgImportSchema, switches to the Import from URL tab (#sbe-source-mode-url), types ${link} into #sbe-schema-url and presses Find schemas (#sbe-find-schemas). The page posts the link to POST /api/v1/catalog/iso/uploads/from-url/list, which answers { data: { ok: false, message } } from checkImportUrl before any download. The case waits for #sbe-import-result to be painted in the refusal colour and checks it contains "${refusal}", and that #sbe-confirm-upload is still disabled. Nothing is stored; the only trace is a failure entry biz.schema.url_listed in the event log, which has no delete route. Source: ${source}.`,
    suiteKey: SB_NEW_SEL_MSG_SUITE.key, testType: 'ui', method: 'selenium', severity: 'high', priority: 'p1',
    preconditions: 'The web console and the application are running; the operator can sign in and is allowed to import schemes; the worker has Chrome.',
    steps: [
      ...SIGN_IN,
      ...OPEN_IMPORT_SCHEME,
      ...URL_TAB,
      { action: 'type', selector: '#sbe-schema-url', value: link, description: 'type the link', text: 'Type the link into "Link (https only)"', testData: linkInWords },
      { action: 'click', selector: '#sbe-find-schemas', description: 'press Find schemas', text: 'Press Find schemas', expected_text: 'The application looks at the link and answers.' },
      { action: 'wait_for', selector: `#sbe-import-result${REFUSED_COLOUR}`, timeout_ms: WAIT, description: 'a refusal is shown in red', text: 'Wait for the answer to be shown in red under the buttons', expected_text: 'A refusal appears.' },
      { action: 'assert_selector_text', selector: '#sbe-import-result', expected: refusal, description: 'the refusal names the reason', text: 'Read the refusal', expected_text: refusalInWords },
      CONFIRM_STILL_OFF,
    ],
    timeoutSeconds: 240,
    validationRules: RULES,
    tags: ['e2e-gui', 'sand-bench', 'selenium', 'auth-required', 'message-schemes', 'import-scheme', 'negative'],
    dataProfile: { profile: 'synthetic', data: `One link typed by hand: ${linkInWords}`, source: 'written in the case' },
    expected: `The link is refused with a message that says "${refusal}", and Confirm upload stays switched off.`,
    commonFailureCauses: 'The answer took longer than the wait; the operator has lost the right to import schemes; the refusal wording changed in importUrlGuard.ts.',
    atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'The refused link leaves one failure entry (biz.schema.url_listed) in the event log, which has no delete route; nothing else is stored.' },
  };
}

const C: CaseDef[] = [
  {
    key: 'SB-SEL-MSG-IMPORT-VALIDATE-NEEDS-FILE',
    name: 'Import Scheme asks for a schema file when Validate is pressed with nothing chosen',
    objective: 'Open Import Scheme, press Validate before choosing any file, and confirm the screen asks for a schema file first and keeps Confirm upload switched off, so nothing empty can ever be stored.',
    description: 'Selenium signs in, opens {{web}}/?page=msgImportSchema and waits for #sbe-validate-md[data-sbe-fs-bound="1"]. #sbe-schema-chosen must read "No schema file chosen."; clicking #sbe-validate-md with no file paints "Choose a schema file first." in #sbe-import-result (refusal colour) and #sbe-confirm-upload stays disabled. No request is sent. Source: import-schema-fix.js ensureMarkup and the Validate handler in bindOnce.',
    suiteKey: SB_NEW_SEL_MSG_SUITE.key, testType: 'ui', method: 'selenium', severity: 'high', priority: 'p1',
    preconditions: 'The web console and the application are running; the operator can sign in; the worker has Chrome.',
    steps: [
      ...SIGN_IN,
      ...OPEN_IMPORT_SCHEME,
      { action: 'assert_selector_text', selector: '#sbe-schema-chosen', expected: 'No schema file chosen.', description: 'no file is chosen yet', text: 'Read the line under the file drop area', expected_text: 'It says "No schema file chosen."' },
      CONFIRM_STILL_OFF,
      { action: 'click', selector: '#sbe-validate-md', description: 'press Validate with no file', text: 'Press Validate without choosing a file', expected_text: 'The screen asks for a file.' },
      { action: 'wait_for', selector: `#sbe-import-result${REFUSED_COLOUR}`, timeout_ms: WAIT, description: 'a refusal is shown in red', text: 'Wait for the answer to be shown in red under the buttons', expected_text: 'A refusal appears.' },
      { action: 'assert_selector_text', selector: '#sbe-import-result', expected: 'Choose a schema file first.', description: 'the screen asks for a schema file', text: 'Read the answer', expected_text: 'It says "Choose a schema file first."' },
      CONFIRM_STILL_OFF,
    ],
    timeoutSeconds: 180,
    validationRules: RULES,
    tags: ['e2e-gui', 'sand-bench', 'selenium', 'auth-required', 'message-schemes', 'import-scheme', 'negative'],
    dataProfile: SIGN_IN_DATA,
    expected: 'Validate with no file says "Choose a schema file first." and Confirm upload stays switched off.',
    commonFailureCauses: 'The Import Scheme controls were not built yet when the case pressed Validate; the console opened another screen than Import Scheme.',
  },
  {
    key: 'SB-SEL-MSG-IMPORT-URL-NEEDS-LINK',
    name: 'Import from URL asks for a link first, and switching back to a file brings the file drop area back',
    objective: 'On Import Scheme, switch to "Import from URL", press Find schemas and Validate with the link box empty, and confirm both ask for a link first; then switch back to "Upload file" and confirm the file drop area returns with no file chosen.',
    description: 'Selenium signs in, opens {{web}}/?page=msgImportSchema, clicks #sbe-source-mode-url (aria-selected becomes "true", #sbe-file-section is hidden), clicks #sbe-find-schemas with #sbe-schema-url empty: "Enter a URL first." in #sbe-import-result, no request sent. #sbe-validate-md in URL mode with no link says the same. Clicking #sbe-source-mode-file hides #sbe-url-section and shows #sbe-schema-chosen "No schema file chosen." again; #sbe-confirm-upload stays disabled throughout (setSourceMode calls resetConfirmState). Source: import-schema-fix.js setSourceMode and bindOnce.',
    suiteKey: SB_NEW_SEL_MSG_SUITE.key, testType: 'ui', method: 'selenium', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the operator can sign in; the worker has Chrome.',
    steps: [
      ...SIGN_IN,
      ...OPEN_IMPORT_SCHEME,
      ...URL_TAB,
      { action: 'click', selector: '#sbe-find-schemas', description: 'press Find schemas with no link', text: 'Press Find schemas with the link box empty', expected_text: 'The screen asks for a link.' },
      { action: 'wait_for', selector: `#sbe-import-result${REFUSED_COLOUR}`, timeout_ms: WAIT, description: 'a refusal is shown in red', text: 'Wait for the answer to be shown in red', expected_text: 'A refusal appears.' },
      { action: 'assert_selector_text', selector: '#sbe-import-result', expected: 'Enter a URL first.', description: 'Find schemas asks for a link', text: 'Read the answer', expected_text: 'It says "Enter a URL first."' },
      { action: 'click', selector: '#sbe-validate-md', description: 'press Validate with no link', text: 'Press Validate with the link box still empty', expected_text: 'The screen asks for a link again.' },
      { action: 'assert_selector_text', selector: '#sbe-import-result', expected: 'Enter a URL first.', description: 'Validate asks for a link too', text: 'Read the answer again', expected_text: 'It still says "Enter a URL first."' },
      CONFIRM_STILL_OFF,
      { action: 'click', selector: '#sbe-source-mode-file', description: 'go back to Upload file', text: 'Choose the "Upload file" tab again', expected_text: 'The file drop area comes back.' },
      { action: 'wait_for', selector: '#sbe-source-mode-file[aria-selected="true"]', timeout_ms: WAIT, description: 'Upload file is the chosen tab', text: 'Wait until "Upload file" is the chosen tab', expected_text: 'The tab is marked as chosen.' },
      { action: 'wait_for_hidden', selector: '#sbe-url-section', timeout_ms: WAIT, description: 'the link box is hidden', text: 'Check the link box is hidden', expected_text: 'Only the file source is offered now.' },
      { action: 'assert_selector_text', selector: '#sbe-schema-chosen', expected: 'No schema file chosen.', description: 'the file drop area is back, empty', text: 'Read the line under the file drop area', expected_text: 'It says "No schema file chosen."' },
      CONFIRM_STILL_OFF,
    ],
    timeoutSeconds: 180,
    validationRules: RULES,
    tags: ['e2e-gui', 'sand-bench', 'selenium', 'auth-required', 'message-schemes', 'import-scheme', 'negative'],
    dataProfile: SIGN_IN_DATA,
    expected: 'With no link both buttons say "Enter a URL first."; switching back shows the empty file drop area; Confirm upload never switches on.',
    commonFailureCauses: 'The tabs were clicked before their handlers were attached; the console opened another screen than Import Scheme.',
  },
  urlRefusal(
    'SB-SEL-MSG-IMPORT-URL-HTTPS-ONLY',
    'Import from URL refuses a link that is not secure (http) before downloading anything',
    'On Import Scheme, ask the application to look behind a plain http link, and confirm it refuses because only secure https links are allowed, and that Confirm upload stays switched off.',
    'http://example.invalid/schemas/pacs.008.xsd',
    'A plain http link to a made-up address (example.invalid never exists).',
    'The URL scheme "http" is not allowed -- only https: is.',
    'It says the "http" kind of link is not allowed and only secure https links are.',
    'importUrlGuard.ts checkImportUrl, scheme_not_allowed',
  ),
  urlRefusal(
    'SB-SEL-MSG-IMPORT-URL-NO-SIGN-IN-IN-LINK',
    'Import from URL refuses a link that carries a user name',
    'On Import Scheme, type a secure link that has a user name written into it, and confirm the application refuses it because a link must not carry a user name or password.',
    'https://someone@example.invalid/schemas/pacs.008.xsd',
    'A secure link to a made-up address with the word "someone" written in front of the address as a user name.',
    'The URL must not carry a username or password.',
    'It says the link must not carry a user name or password.',
    'importUrlGuard.ts checkImportUrl, credentials_not_allowed',
  ),
  urlRefusal(
    'SB-SEL-MSG-IMPORT-URL-NOT-A-LINK',
    'Import from URL refuses text that is not a web address',
    'On Import Scheme, type plain words instead of a web address and press Find schemas, and confirm the application says it is not a valid address instead of trying to fetch anything.',
    'not a web address',
    'The words "not a web address" typed into the link box.',
    'That is not a valid URL.',
    'It says "That is not a valid URL."',
    'importUrlGuard.ts checkImportUrl, invalid_url',
  ),
  {
    key: 'SB-SEL-MSG-IMPORT-MARKDOWN-IS-OPTIONAL',
    name: 'Import Scheme offers a markdown file only when "Also upload markdown" is ticked',
    objective: 'On Import Scheme, tick "Also upload markdown" and confirm a second drop area for the markdown file appears with no file chosen; untick it and confirm that drop area goes away again, so the markdown stays optional.',
    description: 'Selenium signs in, opens {{web}}/?page=msgImportSchema. #sbe-md-section starts with display:none; clicking #sbe-include-markdown (after data-sbe-fs-bound="1") shows it and #sbe-md-chosen reads "No markdown file chosen." (getText only returns text that is shown); clicking again hides #sbe-md-section. #sbe-confirm-upload stays disabled. Source: import-schema-fix.js ensureMarkup and the #sbe-include-markdown change handler in bindOnce.',
    suiteKey: SB_NEW_SEL_MSG_SUITE.key, testType: 'ui', method: 'selenium', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the operator can sign in; the worker has Chrome.',
    steps: [
      ...SIGN_IN,
      ...OPEN_IMPORT_SCHEME,
      { action: 'wait_for_hidden', selector: '#sbe-md-section', timeout_ms: WAIT, description: 'no markdown drop area at first', text: 'Check there is no markdown drop area yet', expected_text: 'Only the schema file is asked for.' },
      { action: 'wait_for', selector: '#sbe-include-markdown[data-sbe-fs-bound="1"]', timeout_ms: WAIT, description: 'the markdown tick box is ready', text: 'Wait for the "Also upload markdown" tick box to be ready', expected_text: 'The tick box can be used.' },
      { action: 'click', selector: '#sbe-include-markdown', description: 'tick Also upload markdown', text: 'Tick "Also upload markdown (optional)"', expected_text: 'A drop area for the markdown file appears.' },
      { action: 'assert_selector_text', selector: '#sbe-md-chosen', expected: 'No markdown file chosen.', description: 'the markdown drop area is shown, empty', text: 'Read the line under the new drop area', expected_text: 'It is shown and says "No markdown file chosen."' },
      CONFIRM_STILL_OFF,
      { action: 'click', selector: '#sbe-include-markdown', description: 'untick Also upload markdown', text: 'Untick "Also upload markdown (optional)"', expected_text: 'The markdown drop area goes away.' },
      { action: 'wait_for_hidden', selector: '#sbe-md-section', timeout_ms: WAIT, description: 'the markdown drop area is hidden again', text: 'Check the markdown drop area is hidden again', expected_text: 'Only the schema file is asked for again.' },
      { action: 'assert_selector_text', selector: '#sbe-schema-chosen', expected: 'No schema file chosen.', description: 'the schema file area is unchanged', text: 'Read the line under the schema drop area', expected_text: 'It still says "No schema file chosen."' },
    ],
    timeoutSeconds: 180,
    validationRules: RULES,
    tags: ['e2e-gui', 'sand-bench', 'selenium', 'auth-required', 'message-schemes', 'import-scheme', 'markdown'],
    dataProfile: SIGN_IN_DATA,
    expected: 'Ticking shows an empty markdown drop area; unticking hides it; the schema file area is untouched.',
    commonFailureCauses: 'The tick box was clicked before its handler was attached; the console opened another screen than Import Scheme.',
  },
  {
    key: 'SB-SEL-MSG-DESIGNER-MISSING-DEFINITION-BACK-TO-SAVED',
    name: 'Opening a message definition that does not exist says so and leads back to the saved definitions',
    objective: 'Open the message designer on a definition that is not in the library, confirm it says the definition no longer exists, then use "Back to saved definitions" and confirm the saved definitions list opens.',
    description: 'Selenium signs in, then opens {{web}}/?page=messageDesigner&definition=00000000-0000-0000-0000-000000000000&mode=view. MessageDesignerRoute reads GET /api/v1/definitions/<id>; the API answers 404 (getSavedDefinition, TEXT id, so no row) and the hero shows p.opsc-hero-sub[role="alert"] "This definition no longer exists. It may have been deleted." with heading "Message definition". Clicking div.opsc-icon-btn[aria-label="Back to saved definitions"] goes to /message-designer-saved.html: title "View saved definitions", h1#screen-title "Saved message definitions", a#mdl-new and #mdl-search present. Read-only. Source: preview-parts/part-04.js MessageDesignerRoute, part-02.js IconButton, message-designer-saved.html.',
    suiteKey: SB_NEW_SEL_MSG_SUITE.key, testType: 'ui', method: 'selenium', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the operator can sign in; the worker has Chrome.',
    steps: [
      ...SIGN_IN,
      { action: 'navigate', value: '{{web}}/?page=messageDesigner&definition=00000000-0000-0000-0000-000000000000&mode=view', description: 'open the designer on a definition that is not there', text: 'Open the message designer on a definition that is not in the library', testData: 'A definition number made only of zeros, which no definition ever has.', expected_text: 'The designer looks the definition up.' },
      { action: 'wait_for', selector: 'p.opsc-hero-sub[role="alert"]', timeout_ms: WAIT, description: 'a warning is shown under the heading', text: 'Wait for a warning under the heading', expected_text: 'The designer reports a problem.' },
      { action: 'assert_selector_text', selector: 'p.opsc-hero-sub[role="alert"]', expected: 'This definition no longer exists. It may have been deleted.', description: 'the warning says the definition is gone', text: 'Read the warning', expected_text: 'It says "This definition no longer exists. It may have been deleted."' },
      { action: 'click', selector: 'div.opsc-icon-btn[aria-label="Back to saved definitions"]', description: 'press Back to saved definitions', text: 'Press "Back to saved definitions"', expected_text: 'The saved definitions list opens.' },
      { action: 'wait_for', selector: '#mdl-new', timeout_ms: WAIT, description: 'the saved definitions page is shown', text: 'Wait for the saved definitions page', expected_text: 'The "New definition" button is shown.' },
      { action: 'assert_title', expected: 'View saved definitions', description: 'the tab title names the page', text: 'Check the browser tab title', expected_text: 'It reads "View saved definitions".' },
      { action: 'assert_selector_text', selector: '#screen-title', expected: 'Saved message definitions', description: 'the heading names the page', text: 'Check the page heading', expected_text: 'It reads "Saved message definitions".' },
      { action: 'assert_selector_count_min', selector: '#mdl-search', value: '1', description: 'the filter box is there', text: 'Check the filter box is there', expected_text: 'The reader can filter the list by name, family or message type.' },
    ],
    timeoutSeconds: 180,
    validationRules: RULES,
    tags: ['e2e-gui', 'sand-bench', 'selenium', 'auth-required', 'message-designer', 'saved-definitions', 'negative'],
    dataProfile: { profile: 'none (read-only)', data: 'A definition number made only of zeros, which no definition has.', source: 'written in the case' },
    expected: 'The designer says the definition no longer exists, and its Back button opens the saved definitions list.',
    commonFailureCauses: 'The console opened its overview instead of the designer (the page address was not read); the back button is drawn with another label.',
  },
  {
    key: 'SB-SEL-MSG-DESIGNER-MISSING-SCHEME',
    name: 'Starting a message definition from a scheme that does not exist says the scheme is not found',
    objective: 'Open the message designer as if handed a scheme from Import Scheme, but with a scheme that is not registered, and confirm the designer says the scheme is not found instead of opening an empty design.',
    description: 'Selenium signs in, then opens {{web}}/?page=messageDesigner&schema=00000000-0000-0000-0000-000000000000. MessageDesignerRoute calls GET /api/v1/catalog/designer-types/<id>; the API answers 404 "Scheme not found" (registerIsoCatalog.ts) and the route shows .opsc-wizard-panel[role="alert"] with that message (before the fix of 2026-11-04 it opened an empty Build tab). Read-only. Source: preview-parts/part-04.js MessageDesignerRoute.',
    suiteKey: SB_NEW_SEL_MSG_SUITE.key, testType: 'ui', method: 'selenium', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the operator can sign in; the worker has Chrome.',
    steps: [
      ...SIGN_IN,
      { action: 'navigate', value: '{{web}}/?page=messageDesigner&schema=00000000-0000-0000-0000-000000000000', description: 'open the designer on a scheme that is not there', text: 'Open the message designer on a scheme that is not registered', testData: 'A scheme number made only of zeros, which no scheme ever has.', expected_text: 'The designer looks the scheme up.' },
      { action: 'wait_for', selector: '.opsc-wizard-panel[role="alert"]', timeout_ms: WAIT, description: 'a warning panel is shown', text: 'Wait for a warning panel', expected_text: 'The designer reports a problem instead of opening.' },
      { action: 'assert_selector_text', selector: '.opsc-wizard-panel[role="alert"]', expected: 'Scheme not found', description: 'the warning says the scheme is not found', text: 'Read the warning', expected_text: 'It says "Scheme not found".' },
      { action: 'assert_title', expected: 'Sand Bench', description: 'still in the console', text: 'Check the browser tab title', expected_text: 'The reader is still in the Sand Bench console.' },
    ],
    timeoutSeconds: 150,
    validationRules: RULES,
    tags: ['e2e-gui', 'sand-bench', 'selenium', 'auth-required', 'message-designer', 'message-schemes', 'negative'],
    dataProfile: { profile: 'none (read-only)', data: 'A scheme number made only of zeros, which no scheme has.', source: 'written in the case' },
    expected: 'The designer shows "Scheme not found" and does not open an empty design.',
    commonFailureCauses: 'The console opened its overview instead of the designer (the page address was not read); the application words the missing scheme differently.',
  },
  {
    key: 'SB-SEL-MSG-BYO-XSD-GUIDE-TO-IMPORT',
    name: 'The "Bring your own XSD" guide lists the shipped families, and the Import Scheme screen it points to offers a file or a link',
    objective: 'Read the "Bring your own XSD" guide and confirm it lists the three shipped message families and five steps, the first of which says to upload under Message Schemes, Import Scheme; then open Import Scheme and confirm it offers both uploading a file and importing from a link.',
    description: 'Selenium signs in, opens {{web}}/bring-your-own-xsd.html: title "Bring your own XSD — Sand Bench", heading "Bring your own XSD", ul.families with at least 3 entries (sben, pain, pacs), .steps-card ol with at least 5 steps, and the text "under Message Schemes". Then opens {{web}}/?page=msgImportSchema and checks the two source tabs #sbe-source-mode-file and #sbe-source-mode-url, with Upload file chosen at start. Read-only. Source: bring-your-own-xsd.html; import-schema-fix.js ensureMarkup.',
    suiteKey: SB_NEW_SEL_MSG_SUITE.key, testType: 'ui', method: 'selenium', severity: 'low', priority: 'p3',
    preconditions: 'The web console and the application are running; the operator can sign in; the worker has Chrome.',
    steps: [
      ...SIGN_IN,
      { action: 'navigate', value: '{{web}}/bring-your-own-xsd.html', description: 'open the Bring your own XSD guide', text: 'Open the "Bring your own XSD" guide', expected_text: 'The guide opens.' },
      { action: 'wait_for', selector: 'ul.families', timeout_ms: WAIT, description: 'the list of families is shown', text: 'Wait for the list of shipped families', expected_text: 'The list is shown.' },
      { action: 'assert_title', expected: 'Bring your own XSD', description: 'the tab title names the guide', text: 'Check the browser tab title', expected_text: 'It names "Bring your own XSD".' },
      { action: 'assert_selector_text', selector: 'main h1', expected: 'Bring your own XSD', description: 'the heading names the guide', text: 'Check the page heading', expected_text: 'It reads "Bring your own XSD".' },
      { action: 'assert_selector_count_min', selector: 'ul.families li', value: '3', description: 'three shipped families are listed', text: 'Count the shipped families', expected_text: 'At least three are listed: sben, pain and pacs.' },
      { action: 'assert_selector_count_min', selector: '.steps-card ol li', value: '5', description: 'five steps are listed', text: 'Count the steps to prove a rule', expected_text: 'At least five steps are listed.' },
      { action: 'assert_text', expected: 'under Message Schemes', description: 'the first step names where to upload', text: 'Read the first step', expected_text: 'It says to upload the XSD under Message Schemes, Import Scheme.' },
      ...OPEN_IMPORT_SCHEME,
      { action: 'assert_selector_count_min', selector: '#sbe-source-mode-file[aria-selected="true"]', value: '1', description: 'Upload file is chosen at start', text: 'Check "Upload file" is the chosen source', expected_text: 'Uploading a file is offered first.' },
      { action: 'assert_selector_text', selector: '#sbe-source-mode-url', expected: 'Import from URL', description: 'a link can be used instead', text: 'Check the second source tab', expected_text: 'It reads "Import from URL".' },
    ],
    timeoutSeconds: 180,
    validationRules: RULES,
    tags: ['e2e-gui', 'sand-bench', 'selenium', 'auth-required', 'message-schemes', 'guide'],
    dataProfile: SIGN_IN_DATA,
    expected: 'The guide lists three families and five steps, and the Import Scheme screen it names offers a file upload and a link.',
    commonFailureCauses: 'The guide page was restyled and its list classes changed; the console opened another screen than Import Scheme.',
  },
];

export const SB_NEW_SEL_MSG_CASES: CaseDef[] = tagSource('sandbench-new-selenium-message-cases.ts', C);
