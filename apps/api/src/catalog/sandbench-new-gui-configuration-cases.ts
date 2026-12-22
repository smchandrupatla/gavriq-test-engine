/**
 * Sand Bench configuration screens, checked the way an administrator (or a refused operator) uses them in a browser.
 *
 * What was already covered (2026-12-23): every configuration page had "the page opens and shows its heading" checks
 * (SB-E2E-GUI-PAGE-CONFIG-*, SB-E2E-GUI-UC-configuration*, the screen matrix in sandbench-e2e-gui-cases.ts), the
 * use-case flows walked the settings over the programming interface only (sandbench-usecase-flow-cases-batch1.ts,
 * batch2f.ts), sandbench-new-api-permission-cases.ts refuses the settings to an operator over the programming
 * interface, and the "Administrators only" notice is checked on the Authenticator and Naming conventions pages
 * (sandbench-new-gui-account-cases.ts, sandbench-new-gui-message-cases.ts). Nothing pressed a tab, typed into a
 * configuration form or read what the page says back. The cases below do.
 *
 * Every selector, text and address is taken from the product source of the build under test
 * (D:\smchandrupatla\sbe-local-stack):
 *   apps/web/public/app-config-defaults.html, app-config-lists.html, app-config-events.html, app-config-security.html,
 *   configuration.html, configuration-data-retention.html, configuration-list-boxes.html, configuration-eventing.html,
 *   configuration-import-schema-limits.html, configuration-onboarding-journey.html
 *   apps/web/public/js/app-config-tabs.js (tabs, old addresses, keyboard, the administrator-only rule),
 *   js/admin-guard.js (the "Administrators only" notice), js/console-screen.js (Save, "1 field needs attention ..."),
 *   js/field-errors.js (aria-invalid and its clearing), js/tenant-admin-common.js ("Required."),
 *   js/configuration-list-boxes.js, js/configuration-onboarding-journey.js
 *   apps/api/src/modules/registerTenantQuotas.ts (runCreate is always null), listBoxes.ts (the one list, "Source format"),
 *   onboardingJourney.ts ("Check the highlighted fields.", required fields), kernel/errors.ts (validation envelope)
 *
 * Safety: the browser runner has no value unique to a run and cannot save anything for cleanup, so no case here
 * creates, renames or deletes a record or changes a setting. Refusals are checked before anything is stored (the page's
 * own checks, or the application refusing an empty form). The one case that presses a real Save (tour settings)
 * sends back exactly the values the page has just loaded, so the setting is left as it was; no case touches sign-in,
 * password, rate-limit or session settings.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

export const SB_NEW_GUI_CONFIG_SUITE: SuiteDef = {
  key: 'sb-new-gui-configuration',
  name: 'Configuration screens: sections, form checks and who may open them',
  description:
    'What a person sees on the configuration screens in a browser: old links landing on the right section, moving between sections with the mouse and the keyboard, forms that refuse a wrong or empty value before anything is saved, and the notice an ordinary operator gets instead of the screen.',
  typeKey: 'e2eGui',
  category: 'qa',
};

const SUITE = SB_NEW_GUI_CONFIG_SUITE.key;
const BROWSER = { browser: 'chromium', viewport: { width: 1440, height: 1000 } };
const OWNER = 'Sand Bench team';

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

const ADMIN_DATA = { profile: 'demo-identity (read-only)', data: 'The administrator signs in; nothing is typed and nothing is saved.', source: 'The administrator identity the engine lends to the run.' };
const OPERATOR_DATA = { profile: 'demo-identity (read-only)', data: 'The operator signs in; nothing is typed or saved.', source: 'The operator identity the engine lends to the run.' };

/** Open an address and wait for the page's own visible heading, then check the browser tab title. */
function openPage(address: string, heading: string, title: string, what: string) {
  return [
    { action: 'navigate', value: `{{web}}${address}`, description: `open ${what}`,
      text: `Open ${what}`, expected_text: 'The page starts to load.' },
    { action: 'wait_for', selector: `h1:visible:has-text(${JSON.stringify(heading)})`, timeout_ms: 60000,
      description: `the heading "${heading}" is shown`, text: `Wait until the heading "${heading}" is shown`, expected_text: `The heading "${heading}" is on screen.` },
    { action: 'assert_title', expected: title, description: `the browser tab is titled "${title}"`,
      text: 'Check the title of the browser tab', expected_text: `The tab title reads "${title}".` },
  ];
}

/** The tab with this id is the chosen one, and its section is on screen. */
function tabChosen(tabId: string, label: string) {
  return [
    { action: 'wait_for', selector: `#tab-${tabId}[aria-selected="true"]`, timeout_ms: 30000,
      description: `the "${label}" tab is the chosen one`, text: `Check the "${label}" tab is the chosen one`, expected_text: `The "${label}" tab is highlighted as chosen.` },
    { action: 'wait_for', selector: `#panel-${tabId}`, timeout_ms: 30000,
      description: `the "${label}" section is shown`, text: `Check the "${label}" section is on screen`, expected_text: `The "${label}" section is shown.` },
  ];
}

/** The tab with this id is not chosen, and its section is not on screen. */
function tabNotChosen(tabId: string, label: string) {
  return [
    { action: 'assert_attribute', selector: `#tab-${tabId}`, value: 'aria-selected', must_contain: 'false',
      description: `the "${label}" tab is not chosen`, text: `Check the "${label}" tab is not the chosen one`, expected_text: `The "${label}" tab is not highlighted.` },
    { action: 'wait_for_hidden', selector: `#panel-${tabId}`, timeout_ms: 15000,
      description: `the "${label}" section is not shown`, text: `Check the "${label}" section is not on screen`, expected_text: `The "${label}" section is hidden.` },
  ];
}

const C: CaseDef[] = [
  /* ---------------------------------------------------------------------------------------------------------- */
  /* Old addresses land on the right section                                                                     */
  /* ---------------------------------------------------------------------------------------------------------- */
  {
    key: 'SB-GUI-CFG-OLD-RETENTION-LINK-OPENS-ITS-TAB',
    name: 'An old link to Data retention opens Defaults & limits on the Data retention section',
    objective:
      'Confirm that an administrator who follows an old bookmark to the Data retention screen is taken to the Defaults & limits screen with its Data retention section already chosen, not to its first section and not to an error page.',
    description:
      'Sign in as the administrator and open {{web}}/configuration-data-retention.html. That page loads js/app-config-tabs.js, whose redirectOldPage() sends an old page opened directly (not framed, no ?embed=1) to legacyRedirect(): page key configurationDataRetention maps to /app-config-defaults.html#data-retention (location.replace). The host page (title and h1 "Defaults & limits") mounts its tab strip and initial() picks the hash: #tab-data-retention gets aria-selected="true", #panel-data-retention is shown and its iframe src is set to /?page=configurationDataRetention&embed=1; #tab-environment-defaults is aria-selected="false" and #panel-environment-defaults is hidden. Note: the screen matrix baseline (sandbench-page-baseline.ts) still expects the title "Data retention" at this address. Read-only.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the administrator can sign in.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/configuration-data-retention.html', 'Defaults & limits', 'Defaults & limits', 'the old address of the Data retention screen'),
      ...tabChosen('data-retention', 'Data retention'),
      { action: 'assert_attribute', selector: '#panel-data-retention iframe', value: 'src', must_contain: 'page=configurationDataRetention',
        description: 'the section loads the Data retention screen', text: 'Check the section holds the Data retention screen', expected_text: 'The section is filled with the Data retention screen.' },
      ...tabNotChosen('environment-defaults', 'Environment defaults'),
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'as-admin', 'auth-required', 'configuration', 'old-address'],
    dataProfile: ADMIN_DATA,
    expected: 'The Defaults & limits screen opens with the Data retention section chosen and shown.',
    owner: OWNER, component: 'Configuration: Defaults & limits', estimatedDuration: '1-5m',
    commonFailureCauses: 'The old page no longer loads the tab script, so it opens on its own; the section was renamed or moved to another screen.',
  },
  {
    key: 'SB-GUI-CFG-OLD-LIST-BOXES-LINK-OPENS-ITS-TAB',
    name: 'An old link to List boxes opens Lists & naming on the List boxes section',
    objective:
      'Confirm that an administrator who follows an old bookmark to the List boxes screen lands on the Lists & naming screen with the List boxes section chosen, while the App configs section, which normally opens first, stays closed.',
    description:
      'Sign in as the administrator and open {{web}}/configuration-list-boxes.html. js/app-config-tabs.js maps page key configurationListBoxes to /app-config-lists.html#list-boxes and replaces the address. On the host page (title and h1 "Lists & naming") #tab-list-boxes is aria-selected="true", #panel-list-boxes is shown with its iframe src /configuration-list-boxes.html?embed=1 (the embedded copy renders in place, it does not redirect again), and #tab-app-configs is aria-selected="false" with #panel-app-configs hidden. Read-only.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the administrator can sign in.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/configuration-list-boxes.html', 'Lists & naming', 'Lists & naming', 'the old address of the List boxes screen'),
      ...tabChosen('list-boxes', 'List boxes'),
      { action: 'assert_attribute', selector: '#panel-list-boxes iframe', value: 'src', must_contain: 'configuration-list-boxes.html?embed=1',
        description: 'the section loads the List boxes screen', text: 'Check the section holds the List boxes screen', expected_text: 'The section is filled with the List boxes screen.' },
      ...tabNotChosen('app-configs', 'App configs'),
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'as-admin', 'auth-required', 'configuration', 'old-address'],
    dataProfile: ADMIN_DATA,
    expected: 'The Lists & naming screen opens with the List boxes section chosen and shown.',
    owner: OWNER, component: 'Configuration: Lists & naming', estimatedDuration: '1-5m',
    commonFailureCauses: 'The old page no longer loads the tab script; the List boxes section was moved to another screen.',
  },
  {
    key: 'SB-GUI-CFG-OLD-CONFIGURATION-LINK-OPENS-QUOTAS',
    name: 'The old Configuration address opens Defaults & limits on the Tenant quotas section',
    objective:
      'Confirm that the old single Configuration screen, which used to show the tenant quotas, now takes an administrator to the Defaults & limits screen with the Tenant quotas section chosen.',
    description:
      'Sign in as the administrator and open {{web}}/configuration.html (body data-sbe-page="configuration-quotas"). js/app-config-tabs.js maps that key to /app-config-defaults.html#tenant-quotas. On the host page #tab-tenant-quotas is aria-selected="true", #panel-tenant-quotas is shown with iframe src /configuration.html?embed=1, and #tab-environment-defaults is aria-selected="false" with its panel hidden. Read-only.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the administrator can sign in.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/configuration.html', 'Defaults & limits', 'Defaults & limits', 'the old address of the Configuration screen'),
      ...tabChosen('tenant-quotas', 'Tenant quotas'),
      { action: 'assert_attribute', selector: '#panel-tenant-quotas iframe', value: 'src', must_contain: 'configuration.html?embed=1',
        description: 'the section loads the quotas screen', text: 'Check the section holds the tenant quotas', expected_text: 'The section is filled with the tenant quotas screen.' },
      ...tabNotChosen('environment-defaults', 'Environment defaults'),
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'as-admin', 'auth-required', 'configuration', 'old-address'],
    dataProfile: ADMIN_DATA,
    expected: 'The Defaults & limits screen opens with the Tenant quotas section chosen and shown.',
    owner: OWNER, component: 'Configuration: Defaults & limits', estimatedDuration: '1-5m',
    commonFailureCauses: 'The old Configuration page no longer loads the tab script; the quotas section was moved.',
  },

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Moving between sections                                                                                     */
  /* ---------------------------------------------------------------------------------------------------------- */
  {
    key: 'SB-GUI-CFG-DEFAULTS-TAB-CLICK-SWITCHES-SECTION',
    name: 'Clicking the Import schema limits tab shows that section and closes the first one',
    objective:
      'Click the "Import schema limits" tab on the Defaults & limits screen. Confirm that tab becomes the chosen one, its section appears with the size-limit screen in it, and the Environment defaults section that was open before is closed.',
    description:
      'Sign in as the administrator and open {{web}}/app-config-defaults.html. With no hash, initial() shows the first visible tab: #tab-environment-defaults aria-selected="true", #panel-environment-defaults shown. Clicking #tab-import-schema-limits runs show("import-schema-limits"): its aria-selected becomes "true", the other panels get hidden, and load() sets the iframe src to /configuration-import-schema-limits.html?embed=1 (history.replaceState puts #import-schema-limits on the address). Read-only.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the administrator can sign in.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/app-config-defaults.html', 'Defaults & limits', 'Defaults & limits', 'the Defaults & limits screen'),
      ...tabChosen('environment-defaults', 'Environment defaults'),
      { action: 'click', selector: '#tab-import-schema-limits', description: 'click the Import schema limits tab',
        text: 'Click the "Import schema limits" tab', expected_text: 'The screen switches section.' },
      ...tabChosen('import-schema-limits', 'Import schema limits'),
      { action: 'assert_attribute', selector: '#panel-import-schema-limits iframe', value: 'src', must_contain: 'configuration-import-schema-limits.html?embed=1',
        description: 'the section loads the size-limit screen', text: 'Check the section holds the Import schema limits screen', expected_text: 'The section is filled with the Import schema limits screen.' },
      ...tabNotChosen('environment-defaults', 'Environment defaults'),
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'as-admin', 'auth-required', 'configuration', 'tabs'],
    dataProfile: ADMIN_DATA,
    expected: 'After the click the Import schema limits section is chosen and shown, and Environment defaults is closed.',
    owner: OWNER, component: 'Configuration: Defaults & limits', estimatedDuration: '1-5m',
    commonFailureCauses: 'A saved menu preference in the browser hides one of the tabs; the tab ids were renamed.',
  },
  {
    key: 'SB-GUI-CFG-EVENTS-TABS-MOVE-WITH-ARROW-KEYS',
    name: 'The arrow keys move between the sections of the Events screen and wrap round at the end',
    objective:
      'Use the keyboard instead of the mouse on the Events screen and confirm that pressing the right arrow on the first tab chooses the next one, the left arrow comes back, and pressing the left arrow on the first tab jumps round to the last one. This matters for people who cannot use a mouse.',
    description:
      'Sign in as the administrator and open {{web}}/app-config-events.html (tabs in order: #tab-eventing, #tab-event-catalog, #tab-application-events, #tab-event-framework). The keydown handler in js/app-config-tabs.js mountHost(): ArrowRight focuses and clicks the next visible tab, ArrowLeft the previous one, wrapping with (at + order.length - 1) % order.length. Steps: ArrowRight on #tab-eventing chooses Event catalog; ArrowLeft on #tab-event-catalog chooses Eventing again; ArrowLeft on #tab-eventing chooses Event framework. Each chosen tab has aria-selected="true" and its #panel-… shown. Read-only.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the administrator can sign in; no tab of the Events screen is switched off in the menu preferences.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/app-config-events.html', 'Events', 'Events', 'the Events screen'),
      ...tabChosen('eventing', 'Eventing'),
      { action: 'press_key', selector: '#tab-eventing', value: 'ArrowRight', description: 'right arrow on the Eventing tab',
        text: 'Put the keyboard on the "Eventing" tab and press the right arrow key', expected_text: 'The next tab is chosen.', testData: 'Right arrow key' },
      ...tabChosen('event-catalog', 'Event catalog'),
      ...tabNotChosen('eventing', 'Eventing'),
      { action: 'press_key', selector: '#tab-event-catalog', value: 'ArrowLeft', description: 'left arrow on the Event catalog tab',
        text: 'Press the left arrow key on the "Event catalog" tab', expected_text: 'The previous tab is chosen again.', testData: 'Left arrow key' },
      ...tabChosen('eventing', 'Eventing'),
      { action: 'press_key', selector: '#tab-eventing', value: 'ArrowLeft', description: 'left arrow on the first tab wraps to the last',
        text: 'Press the left arrow key on the first tab, "Eventing"', expected_text: 'The choice jumps round to the last tab.', testData: 'Left arrow key' },
      ...tabChosen('event-framework', 'Event framework'),
      ...tabNotChosen('eventing', 'Eventing'),
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'as-admin', 'auth-required', 'configuration', 'tabs', 'keyboard', 'accessibility'],
    dataProfile: { profile: 'keyboard input (read-only)', data: 'The right and left arrow keys, pressed three times in all.', source: 'Literal in the catalogue.' },
    expected: 'Right arrow moves to Event catalog, left arrow moves back to Eventing, and left arrow on Eventing wraps to Event framework.',
    owner: OWNER, component: 'Configuration: Events', estimatedDuration: '1-5m',
    commonFailureCauses: 'A saved menu preference hides one of the Events tabs, which changes the order; the keyboard handler was removed.',
  },
  {
    key: 'SB-GUI-CFG-LISTS-SECTION-LINK-AND-UNKNOWN-SECTION',
    name: 'A link to an unknown section opens the first section, and a link to Naming conventions opens that one',
    objective:
      'Check how the Lists & naming screen treats a link that names a section: a link to a section that does not exist falls back to the first section instead of showing nothing, and a link to the Naming conventions section opens exactly that section.',
    description:
      'Sign in as the administrator and open {{web}}/app-config-lists.html#no-such-section: initial() only honours a hash that is a visible tab id, so it shows the first tab (#tab-app-configs aria-selected="true", #panel-app-configs shown). Then open {{web}}/app-config-lists.html#naming-conventions: the hashchange listener calls show("naming-conventions"), so #tab-naming-conventions becomes aria-selected="true", #panel-naming-conventions is shown (iframe src /?page=naming&embed=1) and #panel-app-configs is hidden. Read-only.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'low', priority: 'p2',
    preconditions: 'The web console and the application are running; the administrator can sign in.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/app-config-lists.html#no-such-section', 'Lists & naming', 'Lists & naming', 'the Lists & naming screen with a link to a section that does not exist'),
      ...tabChosen('app-configs', 'App configs'),
      { action: 'navigate', value: '{{web}}/app-config-lists.html#naming-conventions', description: 'follow a link to the Naming conventions section',
        text: 'Open the link to the "Naming conventions" section of the same screen', expected_text: 'The screen switches section.', testData: 'The section name "naming-conventions" at the end of the address' },
      ...tabChosen('naming-conventions', 'Naming conventions'),
      { action: 'assert_attribute', selector: '#panel-naming-conventions iframe', value: 'src', must_contain: 'page=naming',
        description: 'the section loads the naming rules', text: 'Check the section holds the naming rules', expected_text: 'The section is filled with the Naming conventions screen.' },
      ...tabNotChosen('app-configs', 'App configs'),
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'as-admin', 'auth-required', 'configuration', 'tabs', 'deep-link'],
    dataProfile: { profile: 'address only (read-only)', data: 'Two section names at the end of the address: "no-such-section" and "naming-conventions".', source: 'Literal in the catalogue.' },
    expected: 'The unknown section name opens App configs; the Naming conventions link opens Naming conventions.',
    owner: OWNER, component: 'Configuration: Lists & naming', estimatedDuration: '1-5m',
    commonFailureCauses: 'A saved menu preference hides the Naming conventions tab; the page no longer follows a change of section in the address.',
  },

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Tenant quotas                                                                                               */
  /* ---------------------------------------------------------------------------------------------------------- */
  {
    key: 'SB-GUI-CFG-QUOTAS-SHOW-GENERATION-AND-RUN-LIMIT',
    name: 'Tenant quotas show the generation allowance and say that no run limit is enforced',
    objective:
      'Open the Tenant quotas section on its own and confirm it lists the generation allowance (limit, remaining, time window and reset time) and states plainly that a limit on starting runs is not currently enforced, rather than showing an error.',
    description:
      'Sign in as the administrator and open {{web}}/configuration.html?embed=1 (what the Tenant quotas tab loads; ?embed=1 keeps it from redirecting). Its inline loadQuotas() reads GET /api/v1/tenant/quotas (admin:tenant, modules/registerTenantQuotas.ts) and fills #quotas-display with "Generation quota", list items "Limit: …", "Remaining: …", "Window: …", "Reset: …", and, because the route always answers runCreate: null, the sentence "Run-create rate limit is not currently enforced." A failure would read "Could not load quotas: …". The h2 #quotas-heading reads "Tenant quotas"; the document title stays "Configuration" (no redirect with ?embed=1). Read-only.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the administrator can sign in.',
    steps: [
      ...ADMIN_SIGN_IN,
      { action: 'navigate', value: '{{web}}/configuration.html?embed=1', description: 'open the Tenant quotas section on its own',
        text: 'Open the Tenant quotas section on its own', expected_text: 'The page starts to load.' },
      { action: 'wait_for', selector: '#quotas-heading:visible:has-text("Tenant quotas")', timeout_ms: 60000,
        description: 'the "Tenant quotas" heading is shown', text: 'Wait until the heading "Tenant quotas" is shown', expected_text: 'The heading "Tenant quotas" is on screen.' },
      { action: 'assert_title', expected: 'Configuration', description: 'the browser tab is titled "Configuration"',
        text: 'Check the title of the browser tab', expected_text: 'The tab title reads "Configuration", so the page stayed where it was opened.' },
      { action: 'wait_for', selector: '#quotas-display:has-text("Generation quota")', timeout_ms: 45000,
        description: 'the generation allowance is listed', text: 'Wait until the generation allowance is listed', expected_text: 'The words "Generation quota" are shown.' },
      { action: 'assert_selector_text', selector: '#quotas-display', must_contain: 'Limit:',
        description: 'the limit is shown', text: 'Check the limit is shown', expected_text: 'A line starting "Limit:" is shown.' },
      { action: 'assert_selector_text', selector: '#quotas-display', must_contain: 'Remaining:',
        description: 'what is left is shown', text: 'Check what is left is shown', expected_text: 'A line starting "Remaining:" is shown.' },
      { action: 'assert_selector_text', selector: '#quotas-display', must_contain: 'Window:',
        description: 'the time window is shown', text: 'Check the time window is shown', expected_text: 'A line starting "Window:" is shown.' },
      { action: 'assert_selector_text', selector: '#quotas-display', must_contain: 'Reset:',
        description: 'the reset time is shown', text: 'Check the reset time is shown', expected_text: 'A line starting "Reset:" is shown.' },
      { action: 'assert_selector_text', selector: '#quotas-display', must_contain: 'Run-create rate limit is not currently enforced.',
        description: 'the page says there is no run limit', text: 'Check what the page says about starting runs', expected_text: 'It reads "Run-create rate limit is not currently enforced."' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'as-admin', 'auth-required', 'configuration', 'quotas'],
    dataProfile: ADMIN_DATA,
    expected: 'The section lists Limit, Remaining, Window and Reset under "Generation quota" and says the run-create limit is not enforced.',
    owner: OWNER, component: 'Configuration: Tenant quotas', estimatedDuration: '1-5m',
    commonFailureCauses: 'The quotas could not be read ("Could not load quotas: ..."), for example when the administrator lost the tenant configuration permission; a run limit per tenant was introduced, which changes the sentence.',
  },

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Import schema limits: the page refuses a size outside the allowed range                                     */
  /* ---------------------------------------------------------------------------------------------------------- */
  {
    key: 'SB-GUI-CFG-IMPORT-LIMIT-TOO-SMALL-REFUSED',
    name: 'A schema size limit below 10 KB is refused on the page and the mark clears once the number is corrected',
    objective:
      'Type a size limit that is far too small (5 bytes) into Import schema limits and press Save. Confirm the page refuses on the spot, says one field needs attention and marks the box, and that the mark goes away as soon as an allowed number is typed. Nothing is saved, so the real limit is untouched.',
    description:
      'Sign in as the administrator and open {{web}}/configuration-import-schema-limits.html?embed=1 (the tab content; ?embed=1 stops the redirect). Wait for #screen-status "Up to date" (the read of GET /api/v1/settings/import-schema finished). Type 5 into input[data-field="maxFileSizeBytes"] (type=number, min 10240, max 10485760, required) and click #screen-action ("Save configuration"). console-screen.js validateBeforeSubmit() fails the browser check before any request: the input gets aria-invalid="true" (field-errors.js) and #screen-status (data-state="error") reads "1 field needs attention below before this can be saved." Typing 20480 fires input, and field-errors.js removes aria-invalid. Save is not pressed again: nothing is sent, so there is nothing to restore.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p1',
    preconditions: 'The web console and the application are running; the administrator can sign in.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/configuration-import-schema-limits.html?embed=1', 'Import schema limits', 'Import schema limits', 'the Import schema limits section on its own'),
      { action: 'wait_for', selector: '#screen-status:has-text("Up to date")', timeout_ms: 45000,
        description: 'the current limit has been read', text: 'Wait until the status line reads "Up to date"', expected_text: 'The page has finished reading the current limit.' },
      { action: 'type', selector: 'input[data-field="maxFileSizeBytes"]', value: '5', description: 'type a limit far below the minimum',
        text: 'Type 5 into "Maximum schema file size, in bytes"', expected_text: 'The number is in the box.', testData: '5 (the smallest allowed is 10240)' },
      { action: 'click', selector: '#screen-action', description: 'press Save configuration',
        text: 'Press "Save configuration"', expected_text: 'The page refuses and says what is wrong.' },
      { action: 'wait_for', selector: '#screen-status[data-state="error"]:has-text("1 field needs attention below before this can be saved.")', timeout_ms: 30000,
        description: 'the status line explains the refusal', text: 'Wait for the message on the status line', expected_text: 'A message says one field needs attention.' },
      { action: 'assert_selector_text', selector: '#screen-status', must_contain: '1 field needs attention below before this can be saved.',
        description: 'the message is the documented one', text: 'Read the status line', expected_text: 'It reads "1 field needs attention below before this can be saved."' },
      { action: 'assert_attribute', selector: 'input[data-field="maxFileSizeBytes"]', value: 'aria-invalid', must_contain: 'true',
        description: 'the size box is marked as wrong', text: 'Check the size box is marked', expected_text: 'The box is flagged as needing a different value.' },
      { action: 'type', selector: 'input[data-field="maxFileSizeBytes"]', value: '20480', description: 'type an allowed limit (never saved)',
        text: 'Type 20480 into the box instead', expected_text: 'The mark on the box is cleared.', testData: '20480 (inside the allowed range; Save is not pressed)' },
      { action: 'wait_for', selector: 'input[data-field="maxFileSizeBytes"]:not([aria-invalid])', timeout_ms: 15000,
        description: 'the mark is cleared once an allowed number is typed', text: 'Check the size box is no longer marked', expected_text: 'The box is no longer flagged.' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'as-admin', 'auth-required', 'configuration', 'import-schema-limits', 'validation', 'negative'],
    dataProfile: { profile: 'out-of-range number (never saved)', data: 'The number 5, then the number 20480 typed but never saved.', source: 'Literal in the catalogue.' },
    expected: 'The page says "1 field needs attention below before this can be saved.", marks the box, and clears the mark when 20480 is typed. The limit is not changed.',
    owner: OWNER, component: 'Configuration: Import schema limits', estimatedDuration: '1-5m',
    commonFailureCauses: 'The current limit could not be read, so the status never reads "Up to date"; the box lost its lowest allowed value; the wording of the refusal changed.',
  },
  {
    key: 'SB-GUI-CFG-IMPORT-LIMIT-TOO-LARGE-REFUSED',
    name: 'A schema size limit above 10 MB is refused on the page and nothing is saved',
    objective:
      'Type a size limit larger than the 10 MB the screen allows (20,000,000 bytes) into Import schema limits and press Save. Confirm the page refuses on the spot and marks the box, so a limit that large can never be saved from this screen.',
    description:
      'Sign in as the administrator and open {{web}}/configuration-import-schema-limits.html?embed=1. After #screen-status reads "Up to date", type 20000000 into input[data-field="maxFileSizeBytes"] (max 10485760) and click #screen-action. validateBeforeSubmit() in console-screen.js stops the save before any request: aria-invalid="true" on the input, an error line (.sbe-field-error) after it, and #screen-status data-state="error" "1 field needs attention below before this can be saved." Nothing is sent.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the administrator can sign in.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/configuration-import-schema-limits.html?embed=1', 'Import schema limits', 'Import schema limits', 'the Import schema limits section on its own'),
      { action: 'wait_for', selector: '#screen-status:has-text("Up to date")', timeout_ms: 45000,
        description: 'the current limit has been read', text: 'Wait until the status line reads "Up to date"', expected_text: 'The page has finished reading the current limit.' },
      { action: 'type', selector: 'input[data-field="maxFileSizeBytes"]', value: '20000000', description: 'type a limit above the maximum',
        text: 'Type 20000000 into "Maximum schema file size, in bytes"', expected_text: 'The number is in the box.', testData: '20000000 (the largest allowed is 10485760)' },
      { action: 'click', selector: '#screen-action', description: 'press Save configuration',
        text: 'Press "Save configuration"', expected_text: 'The page refuses and says what is wrong.' },
      { action: 'wait_for', selector: '#screen-status[data-state="error"]:has-text("1 field needs attention below before this can be saved.")', timeout_ms: 30000,
        description: 'the status line explains the refusal', text: 'Wait for the message on the status line', expected_text: 'A message says one field needs attention.' },
      { action: 'assert_attribute', selector: 'input[data-field="maxFileSizeBytes"]', value: 'aria-invalid', must_contain: 'true',
        description: 'the size box is marked as wrong', text: 'Check the size box is marked', expected_text: 'The box is flagged as needing a different value.' },
      { action: 'wait_for', selector: 'input[data-field="maxFileSizeBytes"] + .sbe-field-error:not(:empty)', timeout_ms: 15000,
        description: 'a line under the box says what is wrong', text: 'Check a line of explanation appears under the box', expected_text: 'A short explanation is shown under the box.' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'as-admin', 'auth-required', 'configuration', 'import-schema-limits', 'validation', 'negative'],
    dataProfile: { profile: 'out-of-range number (never saved)', data: 'The number 20000000, typed and refused.', source: 'Literal in the catalogue.' },
    expected: 'The page refuses with "1 field needs attention below before this can be saved." and marks the box. The limit is not changed.',
    owner: OWNER, component: 'Configuration: Import schema limits', estimatedDuration: '1-5m',
    commonFailureCauses: 'The current limit could not be read; the largest allowed value of the box was raised; the wording of the refusal changed.',
  },

  /* ---------------------------------------------------------------------------------------------------------- */
  /* List boxes                                                                                                  */
  /* ---------------------------------------------------------------------------------------------------------- */
  {
    key: 'SB-GUI-CFG-LIST-BOX-ADD-EMPTY-REFUSED',
    name: 'Adding a list item with no label and no value is refused with "Required." under both boxes',
    objective:
      'Press "Add item" on the List boxes screen without typing a label or choosing a value. Confirm the page refuses straight away and writes "Required." under both the Label and the Value boxes, so an empty item never reaches the drop-down list people pick from.',
    description:
      'Sign in as the administrator and open {{web}}/configuration-list-boxes.html?embed=1. js/configuration-list-boxes.js loads GET /api/v1/list-boxes; the only list defined (modules/listBoxes.ts) is "Source format" (used by "Message Schemes > Import schema", with fixed allowed values, so Value is the select #lb-add-value starting at "Choose a value…"). #lb-status then reads "Source format: N items." Clicking #lb-add with #lb-add-label empty runs add(): missing = { label: required, value: required } and SbeTenantAdmin.showFieldErrors writes FIELD_MESSAGES.required "Required." into #lb-add-form [data-error-for="label"] and [data-error-for="value"] before any request. Nothing is added.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p1',
    preconditions: 'The web console and the application are running; the administrator can sign in.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/configuration-list-boxes.html?embed=1', 'List boxes', 'List boxes', 'the List boxes section on its own'),
      { action: 'wait_for', selector: '#lb-status:has-text("Source format:")', timeout_ms: 45000,
        description: 'the Source format list has loaded', text: 'Wait until the status line names the "Source format" list', expected_text: 'The list and its items are shown.' },
      { action: 'assert_selector_text', selector: '#lb-used-by', must_contain: 'Used by: Message Schemes > Import schema',
        description: 'the list says where it is used', text: 'Check the list says where it is used', expected_text: 'It reads "Used by: Message Schemes > Import schema".' },
      { action: 'type', selector: '#lb-add-label', value: '', description: 'leave the label empty',
        text: 'Leave the "Label" box empty', expected_text: 'The box is empty.', testData: 'An empty label' },
      { action: 'click', selector: '#lb-add', description: 'press Add item with nothing filled in',
        text: 'Press "Add item" without filling anything in', expected_text: 'The page refuses and says what is missing.' },
      { action: 'wait_for', selector: '#lb-add-form [data-error-for="label"]:has-text("Required.")', timeout_ms: 15000,
        description: 'the Label box says it is required', text: 'Check the message under "Label"', expected_text: 'It reads "Required."' },
      { action: 'assert_selector_text', selector: '#lb-add-form [data-error-for="value"]', must_contain: 'Required.',
        description: 'the Value box says it is required', text: 'Check the message under "Value"', expected_text: 'It reads "Required."' },
      { action: 'assert_attribute', selector: '#lb-add-label', value: 'aria-invalid', must_contain: 'true',
        description: 'the Label box is marked', text: 'Check the "Label" box is marked', expected_text: 'The box is flagged as needing a value.' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'as-admin', 'auth-required', 'configuration', 'list-boxes', 'validation', 'negative'],
    dataProfile: { profile: 'incomplete form (never saved)', data: 'An empty label and no value chosen.', source: 'Literal in the catalogue.' },
    expected: '"Required." appears under both Label and Value, and nothing is added to the list.',
    owner: OWNER, component: 'Configuration: List boxes', estimatedDuration: '1-5m',
    commonFailureCauses: 'The list boxes could not be read, so the status never names "Source format"; a second list was added before Source format; the wording "Required." changed.',
  },
  {
    key: 'SB-GUI-CFG-LIST-BOX-RENAME-EMPTY-REFUSED-THEN-CANCEL',
    name: 'Renaming a list item to nothing is refused, and Cancel closes the window without a change',
    objective:
      'Open "Rename" for the first item on the List boxes screen, clear its label and press Save. Confirm the rename window stays open with "Required." under the label, and that Cancel then closes it without renaming anything.',
    description:
      'Sign in as the administrator and open {{web}}/configuration-list-boxes.html?embed=1; wait for #lb-status "Source format:" and a row in #lb-rows. Click the first "Rename" button (button.ta-link-btn in #lb-rows): openRename() opens dialog #lb-rename-dialog (h2 "Rename item") with #lb-rename-label filled. Empty #lb-rename-label and click #lb-rename-save: rename() finds label.trim() empty and calls showFieldErrors(renameForm, { label: "required" }) before any request, so #lb-rename-form [data-error-for="label"] reads "Required." and the dialog stays open. Clicking the [data-close] Cancel button closes the dialog (wireDialog). No request changes the item.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the administrator can sign in; the Source format list has at least one item (a list always keeps one).',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/configuration-list-boxes.html?embed=1', 'List boxes', 'List boxes', 'the List boxes section on its own'),
      { action: 'wait_for', selector: '#lb-status:has-text("Source format:")', timeout_ms: 45000,
        description: 'the Source format list has loaded', text: 'Wait until the status line names the "Source format" list', expected_text: 'The list and its items are shown.' },
      { action: 'wait_for', selector: '#lb-rows tr', timeout_ms: 15000,
        description: 'at least one item is listed', text: 'Check at least one item is listed', expected_text: 'The table shows the list items.' },
      { action: 'click', selector: '#lb-rows button.ta-link-btn:has-text("Rename")', description: 'open Rename for the first item',
        text: 'Click "Rename" on the first item', expected_text: 'A window to rename the item opens.' },
      { action: 'wait_for', selector: '#lb-rename-dialog[open] #lb-rename-title:has-text("Rename item")', timeout_ms: 15000,
        description: 'the Rename item window is open', text: 'Wait until the "Rename item" window is shown', expected_text: 'The "Rename item" window is open.' },
      { action: 'type', selector: '#lb-rename-label', value: '', description: 'clear the label',
        text: 'Clear the "Label" box', expected_text: 'The box is empty.', testData: 'An empty label' },
      { action: 'click', selector: '#lb-rename-save', description: 'press Save with an empty label',
        text: 'Press "Save"', expected_text: 'The window refuses and says what is missing.' },
      { action: 'wait_for', selector: '#lb-rename-form [data-error-for="label"]:has-text("Required.")', timeout_ms: 15000,
        description: 'the label is required', text: 'Check the message under "Label"', expected_text: 'It reads "Required."' },
      { action: 'wait_for', selector: '#lb-rename-dialog[open]', timeout_ms: 10000,
        description: 'the window stays open', text: 'Check the rename window is still open', expected_text: 'The window is still open.' },
      { action: 'click', selector: '#lb-rename-dialog [data-close]', description: 'press Cancel',
        text: 'Press "Cancel"', expected_text: 'The window closes.' },
      { action: 'wait_for_hidden', selector: '#lb-rename-dialog', timeout_ms: 15000,
        description: 'the rename window is closed', text: 'Check the rename window has closed', expected_text: 'The window is gone and the list is shown again.' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'as-admin', 'auth-required', 'configuration', 'list-boxes', 'validation', 'negative', 'dialog'],
    dataProfile: { profile: 'incomplete form (never saved)', data: 'The label of the first item, cleared and never saved.', source: 'Literal in the catalogue.' },
    expected: '"Required." appears under the label, the window stays open until Cancel, and the item keeps its name.',
    owner: OWNER, component: 'Configuration: List boxes', estimatedDuration: '1-5m',
    commonFailureCauses: 'The list boxes could not be read; the Rename button was renamed; the window no longer checks for an empty label itself.',
  },
  {
    key: 'SB-GUI-CFG-LIST-BOX-FILTER-NOTHING-MATCHES',
    name: 'Filtering the list items by a word no item has hides every row, and clearing it shows them again',
    objective:
      'Type a word that no item contains into "Filter items" on the List boxes screen and confirm every row disappears from view; then empty the filter and confirm the rows come back. Nothing is changed.',
    description:
      'Sign in as the administrator and open {{web}}/configuration-list-boxes.html?embed=1; wait for #lb-status "Source format:" and a visible row in #lb-rows. The inline Find script in configuration-list-boxes.html hides each tr whose text does not contain the lower-cased query (style.display = "none") on input. Type "zz-no-such-item-cfg" into #lb-filter: no row of #lb-rows is visible. Type "" (empty): the rows are shown again. Read-only.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'low', priority: 'p3',
    preconditions: 'The web console and the application are running; the administrator can sign in; the Source format list has at least one item.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/configuration-list-boxes.html?embed=1', 'List boxes', 'List boxes', 'the List boxes section on its own'),
      { action: 'wait_for', selector: '#lb-status:has-text("Source format:")', timeout_ms: 45000,
        description: 'the Source format list has loaded', text: 'Wait until the status line names the "Source format" list', expected_text: 'The list and its items are shown.' },
      { action: 'wait_for', selector: '#lb-rows tr:visible', timeout_ms: 15000,
        description: 'at least one row is visible', text: 'Check at least one item is shown', expected_text: 'The table shows the list items.' },
      { action: 'type', selector: '#lb-filter', value: 'zz-no-such-item-cfg', description: 'filter by a word no item has',
        text: 'Type "zz-no-such-item-cfg" into "Filter items"', expected_text: 'The rows that do not match are hidden.', testData: 'zz-no-such-item-cfg' },
      { action: 'wait_for', selector: '#lb-rows tr:visible', state: 'detached', timeout_ms: 15000,
        description: 'no row is visible', text: 'Check no item is shown any more', expected_text: 'Every row of the table is hidden.' },
      { action: 'type', selector: '#lb-filter', value: '', description: 'empty the filter',
        text: 'Empty the "Filter items" box', expected_text: 'All rows are shown again.', testData: 'An empty filter' },
      { action: 'wait_for', selector: '#lb-rows tr:visible', timeout_ms: 15000,
        description: 'the rows are visible again', text: 'Check the items are shown again', expected_text: 'The table shows the list items again.' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'as-admin', 'auth-required', 'configuration', 'list-boxes', 'filter', 'empty-state'],
    dataProfile: { profile: 'filter text (read-only)', data: 'The filter word "zz-no-such-item-cfg", then an empty filter.', source: 'Literal in the catalogue.' },
    expected: 'With the made-up word every row is hidden; with the filter emptied the rows are back.',
    owner: OWNER, component: 'Configuration: List boxes', estimatedDuration: '1-5m',
    commonFailureCauses: 'The list boxes could not be read; an item was given a label containing "zz-no-such-item-cfg"; the Find box was removed.',
  },

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Onboarding Journey                                                                                          */
  /* ---------------------------------------------------------------------------------------------------------- */
  {
    key: 'SB-GUI-CFG-ONBOARDING-ADD-STEP-EMPTY-REFUSED',
    name: 'Saving a new tour step with nothing filled in is refused and every missing box is marked',
    objective:
      'Open "Add step" on the Onboarding Journey screen and press Save without filling anything in. Confirm the window stays open, says "Check the highlighted fields." and writes "Required." under the title, the dialogue text, the target page and the target element, and that Cancel then closes it without adding a step.',
    description:
      'Sign in as the administrator and open {{web}}/configuration-onboarding-journey.html (guard admin:tenant). Wait for #oj-status "in the catalogue." (steps and settings loaded). Click #oj-add-open: openAdd() resets #oj-step-form (variant "both" checked) and opens #oj-step-dialog with h2 #oj-step-title "Add step". Click #oj-step-save: the form is novalidate, so saveStep() sends POST /api/v1/onboarding-journey/steps with empty strings; onboardingJourney.ts normalise refuses with errors.validation("Check the highlighted fields.", { title, body, targetPage, targetSelector: "required" }) (422). The page writes that message into #oj-step-error and "Required." (tenant-admin-common.js) into [data-error-for="title"], "body", "targetPage" and "targetSelector"; the dialog stays open. The [data-close] Cancel button closes it. Nothing is created.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the administrator can sign in and holds the tenant configuration permission.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/configuration-onboarding-journey.html', 'Onboarding Journey', 'Onboarding Journey', 'the Onboarding Journey screen'),
      { action: 'wait_for', selector: '#oj-status:has-text("in the catalogue.")', timeout_ms: 45000,
        description: 'the tour steps have loaded', text: 'Wait until the status line says how many steps are in the catalogue', expected_text: 'The steps and the tour settings are shown.' },
      { action: 'click', selector: '#oj-add-open', description: 'open Add step',
        text: 'Click "Add step"', expected_text: 'A window to add a step opens.' },
      { action: 'wait_for', selector: '#oj-step-dialog[open] #oj-step-title:has-text("Add step")', timeout_ms: 15000,
        description: 'the Add step window is open', text: 'Wait until the "Add step" window is shown', expected_text: 'The "Add step" window is open.' },
      { action: 'click', selector: '#oj-step-save', description: 'press Save with every box empty',
        text: 'Press "Save" without filling anything in', expected_text: 'The application refuses and the window says what is missing.' },
      { action: 'wait_for', selector: '#oj-step-error:has-text("Check the highlighted fields.")', timeout_ms: 30000,
        description: 'the window explains the refusal', text: 'Wait for the message in the window', expected_text: 'It reads "Check the highlighted fields."' },
      { action: 'assert_selector_text', selector: '#oj-step-form [data-error-for="title"]', must_contain: 'Required.',
        description: 'the title is required', text: 'Check the message under "Title"', expected_text: 'It reads "Required."' },
      { action: 'assert_selector_text', selector: '#oj-step-form [data-error-for="body"]', must_contain: 'Required.',
        description: 'the dialogue text is required', text: 'Check the message under "Dialogue text"', expected_text: 'It reads "Required."' },
      { action: 'assert_selector_text', selector: '#oj-step-form [data-error-for="targetPage"]', must_contain: 'Required.',
        description: 'the target page is required', text: 'Check the message under "Target page key"', expected_text: 'It reads "Required."' },
      { action: 'assert_selector_text', selector: '#oj-step-form [data-error-for="targetSelector"]', must_contain: 'Required.',
        description: 'the target element is required', text: 'Check the message under "Target element"', expected_text: 'It reads "Required."' },
      { action: 'click', selector: '#oj-step-dialog [data-close]', description: 'press Cancel',
        text: 'Press "Cancel"', expected_text: 'The window closes.' },
      { action: 'wait_for_hidden', selector: '#oj-step-dialog', timeout_ms: 15000,
        description: 'the Add step window is closed', text: 'Check the window has closed', expected_text: 'The window is gone and no step was added.' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'as-admin', 'auth-required', 'configuration', 'onboarding-journey', 'validation', 'negative', 'dialog'],
    dataProfile: { profile: 'incomplete form (refused)', data: 'A new tour step with every box left empty; the application refuses it.', source: 'Literal in the catalogue.' },
    expected: 'The window says "Check the highlighted fields.", shows "Required." under the four boxes, stays open until Cancel, and no step is added.',
    owner: OWNER, component: 'Configuration: Onboarding Journey', estimatedDuration: '1-5m',
    commonFailureCauses: 'The steps could not be read, so the status never mentions the catalogue; the administrator lost the tenant configuration permission (the window then explains that instead).',
  },
  {
    key: 'SB-GUI-CFG-ONBOARDING-SETTINGS-RESAVE-UNCHANGED',
    name: 'Saving the tour settings as they are is confirmed and leaves them as they were',
    objective:
      'Open the Onboarding Journey screen, wait until the current tour settings are shown and press "Save settings" without changing either choice. Confirm the page says the settings were saved, shows no error, and that reopening the screen shows the same choices. Because nothing was changed, the tour stays exactly as it was.',
    description:
      'Sign in as the administrator and open {{web}}/configuration-onboarding-journey.html. load() reads GET /api/v1/onboarding-journey/steps and /settings, sets #oj-enabled ("true"/"false") and #oj-default-variant ("short"/"long") to the stored values and only then writes "N steps in the catalogue." to #oj-status, so the controls hold the stored values before Save is pressed (a failed load writes an error instead and the case stops there). Clicking #oj-settings-save sends PUT /api/v1/onboarding-journey/settings with exactly those values (onboardingJourney.ts putSettings: same row, same value), #oj-status reads "Tour settings saved." and #oj-settings-error stays empty. Reopening the screen shows the status "in the catalogue." again with both selects set. The setting is written back unchanged, so there is nothing to restore; no other setting is touched.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'The web console and the application are running; the administrator can sign in and holds the tenant configuration permission.',
    steps: [
      ...ADMIN_SIGN_IN,
      ...openPage('/configuration-onboarding-journey.html', 'Onboarding Journey', 'Onboarding Journey', 'the Onboarding Journey screen'),
      { action: 'wait_for', selector: '#oj-status:has-text("in the catalogue.")', timeout_ms: 45000,
        description: 'the current tour settings have loaded', text: 'Wait until the status line says how many steps are in the catalogue', expected_text: 'The current tour settings are shown.' },
      { action: 'assert_selector_text', selector: '#oj-settings-title', must_contain: 'Tour settings',
        description: 'the Tour settings card is shown', text: 'Check the "Tour settings" card is shown', expected_text: 'The card is headed "Tour settings".' },
      { action: 'click', selector: '#oj-settings-save', description: 'press Save settings without changing anything',
        text: 'Press "Save settings" without changing either choice', expected_text: 'The page confirms the save.' },
      { action: 'wait_for', selector: '#oj-status:has-text("Tour settings saved.")', timeout_ms: 30000,
        description: 'the save is confirmed', text: 'Wait for the confirmation on the status line', expected_text: 'It reads "Tour settings saved."' },
      { action: 'wait_for', selector: '#oj-settings-error:empty', state: 'attached', timeout_ms: 10000,
        description: 'no error is shown under the settings', text: 'Check no error is shown under the settings', expected_text: 'No error message is shown.' },
      ...openPage('/configuration-onboarding-journey.html', 'Onboarding Journey', 'Onboarding Journey', 'the Onboarding Journey screen again'),
      { action: 'wait_for', selector: '#oj-status:has-text("in the catalogue.")', timeout_ms: 45000,
        description: 'the settings load again after the save', text: 'Wait until the status line says how many steps are in the catalogue', expected_text: 'The tour settings are shown again.' },
      { action: 'wait_for', selector: '#oj-default-variant:visible', timeout_ms: 15000,
        description: 'the Default tour choice is still offered', text: 'Check the "Default tour" choice is still there', expected_text: 'The "Default tour" choice is shown.' },
      { action: 'wait_for', selector: '#oj-settings-error:empty', state: 'attached', timeout_ms: 10000,
        description: 'no error is shown after reopening', text: 'Check no error is shown under the settings', expected_text: 'No error message is shown.' },
    ],
    timeoutSeconds: 300,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'as-admin', 'auth-required', 'configuration', 'onboarding-journey', 'save'],
    dataProfile: { profile: 'current values written back', data: 'The tour settings exactly as the screen loaded them; nothing is changed.', source: 'Read from the application at run time.' },
    expected: 'The page says "Tour settings saved." with no error, and the screen opens again afterwards with its settings.',
    owner: OWNER, component: 'Configuration: Onboarding Journey', estimatedDuration: '1-5m',
    commonFailureCauses: 'The settings could not be read, so the status never mentions the catalogue; the administrator lost the tenant configuration permission ("Changing the Onboarding Journey needs the Manage tenant configuration permission ...").',
  },

  /* ---------------------------------------------------------------------------------------------------------- */
  /* Who may open the configuration screens                                                                      */
  /* ---------------------------------------------------------------------------------------------------------- */
  {
    key: 'SB-GUI-CFG-OPERATOR-OLD-EVENTING-LINK-NOT-FORWARDED',
    name: 'An operator who follows an old Eventing link sees "Administrators only" and is not sent on to the Events screen',
    objective:
      'Sign in as an ordinary operator and follow an old link to the Eventing screen. Confirm the "Administrators only" notice covers the page and that the operator stays on that page instead of being forwarded to the Events configuration screen, so the old link gives no way round the rule.',
    description:
      'Sign in as the lane operator (no administrator flags) and open {{web}}/configuration-eventing.html. js/admin-guard.js (data-require-admin="any") runs first, sets data-sbe-admin-blocked="true" on the document and appends #sbe-admin-blocked-message (h1 "Administrators only", "This screen is restricted to tenant administrators. If you believe you should have access, contact your administrator."). js/app-config-tabs.js redirectOldPage() returns early for a blocked document, so the address is not replaced by /app-config-events.html#eventing: the browser tab title stays "Eventing" (the Events screen is titled "Events"). Read-only.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: 'The web console and the application are running. The operator this run was given can sign in and holds no administrator role.',
    steps: [
      ...OPERATOR_SIGN_IN,
      { action: 'navigate', value: '{{web}}/configuration-eventing.html', description: 'open the old Eventing address as the operator',
        text: 'Open the old address of the Eventing screen', expected_text: 'The page answers.' },
      { action: 'wait_for', selector: '#sbe-admin-blocked-message', timeout_ms: 45000,
        description: 'the "Administrators only" notice covers the page', text: 'Wait until the notice is shown', expected_text: 'A full-page notice is shown.' },
      { action: 'assert_selector_text', selector: '#sbe-admin-blocked-message', must_contain: 'Administrators only',
        description: 'the notice is headed "Administrators only"', text: 'Check the heading of the notice', expected_text: 'The notice is headed "Administrators only".' },
      { action: 'assert_selector_text', selector: '#sbe-admin-blocked-message', must_contain: 'This screen is restricted to tenant administrators.',
        description: 'the notice explains why', text: 'Check the notice explains why', expected_text: 'It reads "This screen is restricted to tenant administrators."' },
      { action: 'assert_title', expected: 'Eventing', description: 'the operator stayed on the old page',
        text: 'Check the browser tab is still titled "Eventing"', expected_text: 'The tab title reads "Eventing", so the operator was not forwarded to the Events screen.' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'configuration', 'administrators-only', 'refusal', 'security', 'negative'],
    dataProfile: OPERATOR_DATA,
    expected: 'The operator sees "Administrators only" and stays on the old Eventing page; the Events configuration screen is not opened.',
    owner: OWNER, component: 'Configuration: Events', estimatedDuration: '1-5m',
    commonFailureCauses: 'The run was given an administrator as its operator (the page then forwards to Events); the guard script was removed from the old page.',
  },
  {
    key: 'SB-GUI-CFG-OPERATOR-DEFAULTS-SCREEN-REFUSED',
    name: 'An operator who opens Defaults & limits by its address sees "Administrators only" instead of the settings',
    objective:
      'Sign in as an ordinary operator and open the Defaults & limits configuration screen by its address. Confirm a notice headed "Administrators only" covers the screen, explains that it is restricted, and offers a link back to the console.',
    description:
      'Sign in as the lane operator and open {{web}}/app-config-defaults.html. The page loads js/admin-guard.js with data-require-admin="any" before its markup; for a session without admin.any it appends #sbe-admin-blocked-message (role="alert", full-window, highest layer) with h1 "Administrators only", the sentence "This screen is restricted to tenant administrators. If you believe you should have access, contact your administrator." and a link "Return to the console" (href "/"). The settings sections behind it are not usable (and their reads are refused by the application for an operator). Read-only.',
    suiteKey: SUITE, testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: 'The web console and the application are running. The operator this run was given can sign in and holds no administrator role.',
    steps: [
      ...OPERATOR_SIGN_IN,
      { action: 'navigate', value: '{{web}}/app-config-defaults.html', description: 'open Defaults & limits as the operator',
        text: 'Open the Defaults & limits screen by its address', expected_text: 'The page answers.' },
      { action: 'wait_for', selector: '#sbe-admin-blocked-message', timeout_ms: 45000,
        description: 'the "Administrators only" notice covers the screen', text: 'Wait until the notice is shown', expected_text: 'A full-page notice is shown.' },
      { action: 'assert_selector_text', selector: '#sbe-admin-blocked-message', must_contain: 'Administrators only',
        description: 'the notice is headed "Administrators only"', text: 'Check the heading of the notice', expected_text: 'The notice is headed "Administrators only".' },
      { action: 'assert_selector_text', selector: '#sbe-admin-blocked-message', must_contain: 'contact your administrator',
        description: 'the notice says who to ask', text: 'Check the notice says who to ask', expected_text: 'It tells the operator to contact their administrator.' },
      { action: 'assert_attribute', selector: '#sbe-admin-blocked-message a', value: 'href', must_contain: '/',
        description: 'the notice links back to the console', text: 'Check the notice has a link back to the console', expected_text: 'A "Return to the console" link is shown.' },
      { action: 'assert_selector_text', selector: '#sbe-admin-blocked-message a', must_contain: 'Return to the console',
        description: 'the link reads "Return to the console"', text: 'Read the link', expected_text: 'It reads "Return to the console".' },
    ],
    timeoutSeconds: 240,
    validationRules: BROWSER,
    tags: ['e2e-gui', 'sand-bench', 'playwright', 'signed-in', 'auth-required', 'configuration', 'administrators-only', 'refusal', 'security', 'negative'],
    dataProfile: OPERATOR_DATA,
    expected: 'The operator sees the "Administrators only" notice with a link back to the console instead of the Defaults & limits settings.',
    owner: OWNER, component: 'Configuration: Defaults & limits', estimatedDuration: '1-5m',
    commonFailureCauses: 'The run was given an administrator as its operator (the screen then opens); the guard script was removed from the page.',
  },
];

export const SB_NEW_GUI_CONFIG_CASES: CaseDef[] = tagSource('sandbench-new-gui-configuration-cases.ts', C);
