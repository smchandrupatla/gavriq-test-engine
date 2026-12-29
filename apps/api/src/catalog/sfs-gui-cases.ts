/**
 * SFS console cases, generated from the screen registry in sfs-contract-baseline.json.
 *
 *   SFS-GUI-NNN              one journey per native page (S-D9 GSFSE-1898): sign in as the persona the page is for,
 *                              open it, see its heading and title, and see its list load (rows or a stated empty or
 *                              refused state) where the page loads one
 *   SFS-RESP-<W>X<H>-S<NN>   every one of the 54 pages at every viewport of the GUI plan's matrix (S-D8 GSFSE-1891):
 *                              heading visible, nothing scrolls sideways, and the shell is as wide as the window
 *   SFS-A11Y-S<NN>           accessibility smoke per page (S-D11 GSFSE-1919): page language, image text, a heading
 *                              and a tab title. The full rule scan (axe) is pending: the engine has no axe step yet
 *                              (engine item F2), so these cases are structural only and say so.
 *
 * Every screen case only reads: it types into the sign-in form and nothing else, and clicks only the sign-in button.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tagSource, type CaseDef, type DataProfile, type SuiteDef } from './types.js';
import { JIRA, PERSONA_LABEL, SFS_VIEWPORTS, caseDefaults, sfsWidthPattern, tagsFor } from './sfs-case-kit.js';

interface Screen { n: number; file: string; title: string; family: string; pattern: string; native: boolean; preview: boolean; pageTitle?: string | null }
const BASELINE_FILE = fileURLToPath(new URL('./sfs-contract-baseline.json', import.meta.url));
const SCREENS: Screen[] = existsSync(BASELINE_FILE) ? JSON.parse(readFileSync(BASELINE_FILE, 'utf8')).screens : [];

export const SFS_JOURNEY_SUITE: SuiteDef = { key: 'sfs-gui-journeys', name: 'SFS console journeys', description: 'Each native SFS console page, opened by the persona it is for: it shows its heading and loads its list from the live API.', typeKey: 'usecase', category: 'qa' };
export const SFS_RESPONSIVE_SUITE: SuiteDef = { key: 'sfs-gui-responsive', name: 'SFS console on every screen size', description: 'All 54 SFS console pages at the eleven window sizes of the GUI plan, and the six App Assist pages at a phone, a tablet and a laptop window: the page fills the window and nothing scrolls sideways.', typeKey: 'compatibility', category: 'qc' };
export const SFS_A11Y_SUITE: SuiteDef = { key: 'sfs-a11y', name: 'SFS console accessibility smoke', description: 'Structural accessibility checks on all 54 SFS console pages. The full rule scan waits for the engine\'s axe step.', typeKey: 'compliance', category: 'qc' };

const FILE = 'apps/api/src/catalog/sfs-gui-cases.ts';
const GATES = new Set(['s01-sign-in.html', 's02-mfa-step-up.html', 's03-tenant-chooser.html']);
/** The persona each family of pages is built for. */
const FAMILY_PERSONA: Record<string, string> = { work: 'analyst', investigate: 'investigator', controls: 'admin', admin: 'admin', assure: 'auditor', gates: 'admin' };
const SCREEN_DATA: DataProfile = { profile: 'none (read-only)', data: 'Opens pages and reads what they show; types only the dev persona sign-in.', source: 'SFS dev personas' };
const page = (s: Screen) => `{{web}}/sfs/screens/${s.file}`;
const code = (s: Screen) => `S${String(s.n).padStart(2, '0')}`;
const titleOf = (s: Screen) => s.pageTitle || s.title;

/**
 * Signs in the way staff do: the console sends the organisation to its identity provider, which on a dev stack is SFS's
 * dev provider (SFS #87, 127.0.0.1:5560); the persona signs in there and comes back to the workspace. The flow has to start
 * on the console's own address ({{web}}, 8088): the sign-in state is bound to it. Waits are long because the stack answers
 * slowly under load (5 to 9 s a page on 2026-12-29).
 */
function signIn(persona: string) {
  return [
    { action: 'navigate', value: '{{web}}/sfs/screens/s01-sign-in.html', description: 'open the sign-in page', text: 'Open the SFS sign-in page', expected_text: 'The sign-in page opens.' },
    { action: 'wait_for', selector: '#sfs-signin-form', timeout_ms: 45000, description: 'the sign-in form is ready', text: 'Wait for the sign-in form', expected_text: 'The form asking for the organisation is shown.' },
    { action: 'type', selector: '#sfs-tenant', value: 'northbridge-uk', description: 'organisation', text: 'Type the organisation northbridge-uk', expected_text: 'The organisation is filled in.' },
    { action: 'click', selector: '#sfs-signin-submit', description: 'continue to the identity provider', text: 'Press Continue', expected_text: 'SFS sends the browser to the organisation\'s sign-in page.' },
    { action: 'wait_for', selector: '#dev-idp-login', timeout_ms: 45000, description: 'the identity provider\'s sign-in form', text: 'Wait for the identity provider\'s sign-in form', expected_text: 'The form for a user name and password is shown.' },
    { action: 'type', selector: '#username', value: persona, description: 'user name', text: `Type the user name of ${PERSONA_LABEL[persona] || persona}`, expected_text: 'The user name is filled in.' },
    { action: 'type', selector: '#password', value: '{{sfs_password}}', description: 'password', text: 'Type the dev password', expected_text: 'The password is filled in.' },
    { action: 'click', selector: '#sign-in', description: 'sign in', text: 'Press Sign in', expected_text: 'The identity provider signs the persona in and sends the browser back to SFS.' },
    // attached, not visible: phone and tablet widths fold the menu away (nav.sidebar is hidden there), the page is still signed in.
    { action: 'wait_for', selector: 'nav.sidebar', state: 'attached', timeout_ms: 60000, description: 'the signed-in workspace', text: 'Wait for the signed-in workspace', expected_text: 'The signed-in workspace loads, with its main menu on the page (folded away on narrow screens).' },
  ];
}

function openPage(s: Screen) {
  return [
    { action: 'navigate', value: page(s), description: `open ${s.file}`, text: `Open the ${titleOf(s)} page`, expected_text: 'The page opens.' },
    { action: 'wait_for', selector: 'h1, h2, [role="heading"]', timeout_ms: 20000, description: 'a heading is visible', text: 'Look for the page heading', expected_text: 'A heading is visible.' },
    { action: 'assert_title', expected: titleOf(s), description: 'the tab title names the page', text: 'Read the tab title', expected_text: `The tab title names ${titleOf(s)}.` },
  ];
}

// Pages whose first tab is not a list (tabhost.js #rj-tabpanel), by design: what that tab shows instead. s50 reads nothing
// until its button is pressed, and each press writes an audit event (GSFSE-1902), so the case only looks.
const TABBED_FIRST_VIEW: Record<string, { text: string; shows: string }> = {
  's42-retention-legal-hold.html': { text: 'Retention purge', shows: 'the Policies tab with the retention settings' },
  's50-audit-verifier.html': { text: 'Verify the chain now', shows: 'the Verify tab with its button to verify the chain' },
};

function firstView(tab?: { text: string; shows: string }) {
  if (tab) return [
    { action: 'wait_for', selector: '#rj-tabpanel', timeout_ms: 30000, description: 'the first tab loaded', text: 'Wait for the first tab to load', expected_text: `The page shows ${tab.shows}.` },
    { action: 'assert_text', must_contain: tab.text, description: `the first tab shows "${tab.text}"`, text: `Read the first tab`, expected_text: `It says "${tab.text}".` },
  ];
  return [{ action: 'wait_for', selector: 'tr[data-id], .rj-state', timeout_ms: 30000, description: 'the list loaded', text: 'Wait for the list to load', expected_text: 'Rows are shown, or the page says the list is empty or not allowed.' }];
}

function journeyCase(s: Screen, i: number): CaseDef {
  const persona = FAMILY_PERSONA[s.family] || 'admin';
  const loadsList = s.pattern === 'P1' && !s.preview;
  const tab = loadsList ? TABBED_FIRST_VIEW[s.file] : undefined;
  const key = `SFS-GUI-${String(i + 1).padStart(3, '0')}`;
  return caseDefaults({
    key, suiteKey: SFS_JOURNEY_SUITE.key, testType: 'acceptance', method: 'playwright', timeoutSeconds: 120,
    name: `SFS console: ${PERSONA_LABEL[persona]} opens ${titleOf(s)}`,
    objective: `Confirm ${PERSONA_LABEL[persona]} can sign in and open the ${titleOf(s)} page${tab ? `, and that it shows ${tab.shows}` : loadsList ? ', and that it loads its list from the running SFS service or says plainly why it cannot' : ' and see it'}.`,
    description: `Chromium 1440x900. Sign in through s01 as ${persona}, open {{web}}/sfs/screens/${s.file} (${s.title}, pattern ${s.pattern}, family ${s.family}), wait for a heading and the tab title "${titleOf(s)}"${tab ? `, then wait for the first tab (#rj-tabpanel) and its text "${tab.text}"` : loadsList ? ', then wait for list rows (tr[data-id]) or a stated list state (.rj-state: empty, refused or failed)' : ''}; screenshot as evidence.`,
    severity: 'high', priority: 'p1',
    preconditions: `The SFS console and API are running with the dev environment setting; the worker has Chromium.`,
    steps: [
      ...signIn(persona),
      ...openPage(s),
      ...(loadsList ? firstView(tab) : []),
      { action: 'screenshot', value: `sfs-${code(s)}-journey`, description: 'evidence', text: 'Take a screenshot', expected_text: 'A screenshot is stored with the result.' },
    ],
    validationRules: { browser: 'chromium', viewport: { width: 1440, height: 900 } },
    tags: tagsFor(JIRA.journeys, 'read-only', 'layer:journey', 'e2e-gui', 'playwright', `screen:${code(s)}`, `persona:${persona}`, `pattern:${s.pattern}`),
    dataProfile: SCREEN_DATA,
    expected: `${titleOf(s)} opens for ${PERSONA_LABEL[persona]}${tab ? ` and shows ${tab.shows}` : loadsList ? ' and its list loads' : ''}.`,
    component: `Console: ${titleOf(s)}`,
  });
}

function responsiveCase(s: Screen, v: (typeof SFS_VIEWPORTS)[number]): CaseDef {
  const key = `SFS-RESP-${v.width}X${v.height}-${code(s)}`;
  const gate = GATES.has(s.file);
  return caseDefaults({
    key, suiteKey: SFS_RESPONSIVE_SUITE.key, testType: 'ui', method: 'playwright', timeoutSeconds: gate ? 60 : 120,
    name: `SFS ${titleOf(s)} fills a ${v.width}x${v.height} window`,
    objective: `Open the ${titleOf(s)} page in a ${v.label} window, ${v.width} by ${v.height}, and confirm it uses the whole window, shows its heading and needs no sideways scrolling.`,
    description: `Chromium at ${v.width}x${v.height}. ${gate ? 'Open' : 'Sign in as admin, then open'} {{web}}/sfs/screens/${s.file}; a heading is visible; the tab title names "${titleOf(s)}"; document scrollWidth is within 2 px of innerWidth; the computed width of the shell (.app, or .gate on a sign-in page) is the window width less at most a 17 px scroll bar (pattern ${sfsWidthPattern(v.width)}). A legacy fixed 1440 px canvas fails at every other width.`,
    severity: 'medium', priority: v.width >= 1920 || v.width <= 390 ? 'p1' : 'p2',
    preconditions: 'The SFS console and API are running with the dev environment setting; the worker has Chromium.',
    steps: [
      ...(gate ? [] : signIn('admin')),
      ...openPage(s),
      { action: 'assert_no_horizontal_overflow', description: 'no sideways scrolling', text: 'Check the page does not scroll sideways', expected_text: 'Nothing sticks out past the right edge of the window.' },
      { action: 'assert_computed_style_matches', selector: '.app, .gate', value: 'width', must_contain: sfsWidthPattern(v.width), description: 'the shell is as wide as the window', text: 'Measure the width of the page frame', expected_text: `The frame is ${v.width} pixels wide, less at most a scroll bar.` },
      { action: 'screenshot', value: `sfs-${code(s)}-${v.width}x${v.height}`, description: 'evidence', text: 'Take a screenshot', expected_text: 'A screenshot is stored with the result.' },
    ],
    validationRules: { browser: 'chromium', viewport: { width: v.width, height: v.height } },
    tags: tagsFor(JIRA.viewport, 'read-only', 'layer:gui', 'cat:responsive', 'e2e-gui', 'playwright', `vp:${v.width}x${v.height}`, `screen:${code(s)}`, 'browser:chromium', ...(s.preview ? ['design-preview'] : [])),
    dataProfile: SCREEN_DATA,
    expected: `${titleOf(s)} fills the ${v.width}x${v.height} window with no sideways scrolling.`,
    component: `Console: ${titleOf(s)}`,
  });
}

function a11yCase(s: Screen): CaseDef {
  const key = `SFS-A11Y-${code(s)}`;
  const gate = GATES.has(s.file);
  return caseDefaults({
    key, suiteKey: SFS_A11Y_SUITE.key, testType: 'ui', method: 'playwright', timeoutSeconds: 120,
    name: `SFS ${titleOf(s)}: structural accessibility`,
    objective: `Confirm the ${titleOf(s)} page tells assistive technology its language, names itself, has a heading and gives every image a text alternative.`,
    description: `Chromium 1440x900. ${gate ? 'Open' : 'Sign in as admin, then open'} {{web}}/sfs/screens/${s.file}; html carries lang="en"; a heading and the tab title "${titleOf(s)}" are present; every img has an alt attribute. Pending: the full rule scan (axe-core, zero critical and serious) needs the engine's axe step (engine item F2); until then this case is structural only.`,
    severity: 'medium', priority: 'p2',
    preconditions: 'The SFS console and API are running with the dev environment setting; the worker has Chromium.',
    steps: [
      ...(gate ? [] : signIn('admin')),
      ...openPage(s),
      { action: 'assert_attribute', selector: 'html', value: 'lang', must_contain: 'en', description: 'page language', text: 'Read the language the page declares', expected_text: 'The page declares English.' },
      { action: 'assert_every_selector_has_attribute', selector: 'img', value: 'alt', description: 'image text alternatives', text: 'Check every image has a text alternative', expected_text: 'Every image has one.' },
    ],
    validationRules: { browser: 'chromium', viewport: { width: 1440, height: 900 } },
    tags: tagsFor(JIRA.a11y, 'read-only', 'layer:gui', 'cat:accessibility', 'e2e-gui', 'playwright', `screen:${code(s)}`, 'axe:pending'),
    dataProfile: SCREEN_DATA,
    expected: `${titleOf(s)} declares its language, names itself, has a heading and describes its images.`,
    component: `Console: ${titleOf(s)}`,
  });
}

export const SFS_GUI_SUITES: SuiteDef[] = [SFS_JOURNEY_SUITE, SFS_RESPONSIVE_SUITE, SFS_A11Y_SUITE];
// An alert's History tab (record-tabs.js historyTab), shown to a persona holding record.history.read. Alert ids are made per
// stack, so the triage list opens its first alert (?open=first); the record pane builds the same tabs as s07 (withRecordTabs).
const ALERT_HISTORY_TAB: CaseDef = caseDefaults({
  key: 'SFS-GUI-ALERT-HISTORY-TAB', suiteKey: SFS_JOURNEY_SUITE.key, testType: 'acceptance', method: 'playwright', timeoutSeconds: 120,
  name: 'SFS console: the analyst reads an alert\'s history',
  objective: 'Confirm the analyst can open an alert and read its history in the console, so they can see who did what to it and when.',
  description: 'Chromium 1440x900. Sign in through s01 as analyst, open {{web}}/sfs/screens/s06-alert-triage.html?open=first (the first alert opens with its tabs, as on s07), press the History tab in the record dock (record.js: .rj-dock [role=tab] with id rj-tab-<record>-history), wait for its panel (.rj-dock [role=tabpanel] with id rj-pnl-<record>-history) and wait in that panel for the toolbar Refresh button (.rj-toolbar [data-refresh]), which only a read history shows, with "Newest first, from the audit trail." above entries (li in ol.rj-hist) or "Nothing has been recorded about this record yet."; screenshot as evidence.',
  severity: 'high', priority: 'p1',
  preconditions: 'The SFS console and API are running with the dev environment setting, the stack holds at least one alert, and the worker has Chromium.',
  steps: [
    ...signIn('analyst'),
    { action: 'navigate', value: '{{web}}/sfs/screens/s06-alert-triage.html?open=first', description: 'open the first alert', text: 'Open the alert triage page with its first alert', expected_text: 'The first alert opens beside the list.' },
    { action: 'wait_for', selector: '.rj-dock [role="tab"][id$="-history"]', timeout_ms: 30000, description: 'the History tab', text: 'Wait for the alert\'s History tab', expected_text: 'The alert shows a History tab.' },
    { action: 'click', selector: '.rj-dock [role="tab"][id$="-history"]', description: 'open the History tab', text: 'Press History', expected_text: 'The History tab opens.' },
    { action: 'wait_for', selector: '.rj-dock [role="tabpanel"][id$="-history"]', timeout_ms: 30000, description: 'the history panel', text: 'Wait for the history panel', expected_text: 'The panel with the alert\'s history is shown.' },
    // The first alert may have entries or none: a read history (200) shows the toolbar with Refresh either way; a refusal,
    // not-found or failed read shows a notice and no toolbar (record-tabs.js historyTab load).
    { action: 'wait_for', selector: '.rj-dock [role="tabpanel"][id$="-history"] .rj-toolbar [data-refresh]', timeout_ms: 30000, description: 'the history was read', text: 'Read the panel', expected_text: 'The panel says "Newest first, from the audit trail." above the entries, or "Nothing has been recorded about this record yet.", with a Refresh button: the history was read.' },
    { action: 'screenshot', value: 'sfs-alert-history-tab', description: 'evidence', text: 'Take a screenshot', expected_text: 'A screenshot is stored with the result.' },
  ],
  validationRules: { browser: 'chromium', viewport: { width: 1440, height: 900 } },
  tags: tagsFor(JIRA.journeys, 'read-only', 'layer:journey', 'e2e-gui', 'playwright', 'screen:S07', 'persona:analyst', 'action:record.history.read', 'jira:GSFSE-1715', 'jira:GSFSE-1782'),
  dataProfile: SCREEN_DATA,
  expected: 'The alert\'s history opens for the analyst.',
  component: 'Console: Alert detail',
});

// GSFSE-1757: s27 for a persona without any rule action. auditsec (audit_security_officer) holds neither rule.item.read nor
// rulepacks.read, so rules.js builds no tab and says so before its ?tab=packs check (AC-4's packs-only message needs a
// persona with rule.item.read but not rulepacks.read, which no dev persona is; SFS's browser test proves that one).
const RULES_NO_ACCESS: CaseDef = caseDefaults({
  key: 'SFS-GUI-S27-NO-RULE-ACTIONS', suiteKey: SFS_JOURNEY_SUITE.key, testType: 'security', method: 'playwright', timeoutSeconds: 120,
  name: 'SFS console: the audit security officer is told they have no rule access',
  objective: 'Confirm that someone whose access profile holds no rule actions, opening the rule packs link, is told so plainly and shown no rules or rule packs.',
  description: 'Chromium 1440x900. Sign in through s01 as auditsec (role audit_security_officer: no rule.item.read, no rulepacks.read), open {{web}}/sfs/screens/s27-rule-packs.html?tab=packs, wait for the stated state (#rj-root .rj-state) and read "Your access profile has no rule actions" in it; no tab ([role=tab]) and no list row (tr[data-id]) is on the page, so no rules or packs were read (rules.js mountRules); screenshot as evidence.',
  severity: 'high', priority: 'p1',
  preconditions: 'The SFS console and API are running with the dev environment setting, so the dev persona auditsec exists; the worker has Chromium.',
  steps: [
    ...signIn('auditsec'),
    { action: 'navigate', value: '{{web}}/sfs/screens/s27-rule-packs.html?tab=packs', description: 'open the rule packs link', text: 'Open the link to the rule packs', expected_text: 'The rules page opens.' },
    { action: 'wait_for', selector: '#rj-root .rj-state', timeout_ms: 30000, description: 'the stated access state', text: 'Wait for the page to say what it can show', expected_text: 'The page shows a message instead of a list.' },
    { action: 'assert_selector_text', selector: '#rj-root .rj-state', must_contain: 'Your access profile has no rule actions', description: 'no rule access', text: 'Read the message', expected_text: 'It says the access profile has no rule actions.' },
    { action: 'wait_for', selector: '#rj-root [role="tab"]', state: 'detached', timeout_ms: 5000, description: 'no tabs', text: 'Check there are no tabs', expected_text: 'Neither a Rules nor a Rule packs tab is shown.' },
    { action: 'wait_for', selector: '#rj-root tr[data-id]', state: 'detached', timeout_ms: 5000, description: 'no rows', text: 'Check no rules or packs are listed', expected_text: 'No rule or rule pack is listed.' },
    { action: 'screenshot', value: 'sfs-s27-no-rule-actions', description: 'evidence', text: 'Take a screenshot', expected_text: 'A screenshot is stored with the result.' },
  ],
  validationRules: { browser: 'chromium', viewport: { width: 1440, height: 900 } },
  tags: tagsFor(JIRA.journeys, 'read-only', 'layer:journey', 'e2e-gui', 'playwright', 'screen:S27', 'persona:auditsec', 'cat:authz', 'jira:GSFSE-1757'),
  dataProfile: SCREEN_DATA,
  expected: 'The audit security officer is told they have no rule actions and sees no rules or rule packs.',
  component: 'Console: Rules and rule packs',
});

// GSFSE-1669 (S-A5): the six App Assist pages on their own origin ({{app_assist_web}}) at a small phone, an upright tablet
// and a laptop window, as SFS's tests/e2e-web/appassist-responsive.test.mjs checks them. At 1100 px and below the menu is a
// drawer behind the menu button ([data-aa-menu-toggle], aria-expanded); wider, it sits beside the page.
const APP_ASSIST_PAGES = [
  { file: 's55-appassist-sign-in.html', code: 'S55', title: 'App Assist sign-in', gate: true },
  { file: 's56-appassist-overview.html', code: 'S56', title: 'App Assist overview', gate: false },
  { file: 's57-appassist-review-queue.html', code: 'S57', title: 'App Assist review queue', gate: false },
  { file: 's58-appassist-coverage.html', code: 'S58', title: 'App Assist coverage', gate: false },
  { file: 's59-appassist-autonomy.html', code: 'S59', title: 'App Assist autonomy', gate: false },
  { file: 's60-appassist-security.html', code: 'S60', title: 'App Assist security', gate: false },
];
const APP_ASSIST_VIEWPORTS = SFS_VIEWPORTS.filter((v) => ['360x740', '768x1024', '1440x900'].includes(`${v.width}x${v.height}`));
const AAS_DRAWER_MAX = 1100;

function appAssistCase(p: (typeof APP_ASSIST_PAGES)[number], v: (typeof SFS_VIEWPORTS)[number]): CaseDef {
  const drawer = v.width <= AAS_DRAWER_MAX;
  const frame = p.gate ? '.gate' : '.app';
  const menu = p.gate ? []
    : drawer ? [
      { action: 'wait_for', selector: '[data-aa-menu-toggle]', timeout_ms: 15000, description: 'the menu button', text: 'Look for the menu button', expected_text: 'The menu button is on screen.' },
      { action: 'click', selector: '[data-aa-menu-toggle]', description: 'open the menu', text: 'Press the menu button', expected_text: 'The menu slides in.' },
      { action: 'assert_attribute', selector: '[data-aa-menu-toggle]', value: 'aria-expanded', must_contain: 'true', description: 'the menu is open', text: 'Check the menu is open', expected_text: 'The menu button says the menu is open.' },
    ] : [
      { action: 'wait_for', selector: '.rj .sidebar', timeout_ms: 15000, description: 'the menu beside the page', text: 'Look for the menu beside the page', expected_text: 'The menu is shown beside the page.' },
      { action: 'wait_for', selector: '[data-aa-menu-toggle]', state: 'hidden', timeout_ms: 15000, description: 'no menu button', text: 'Check there is no menu button', expected_text: 'No menu button is shown, because the menu is already there.' },
    ];
  return caseDefaults({
    key: `SFS-AAS-RESP-${v.width}X${v.height}-${p.code}`, suiteKey: SFS_RESPONSIVE_SUITE.key, testType: 'ui', method: 'playwright', timeoutSeconds: 120,
    name: `SFS ${p.title} fills a ${v.width}x${v.height} window`,
    objective: `Open the ${p.title} page in a ${v.label} window, ${v.width} by ${v.height}, and confirm it uses the whole window, needs no sideways scrolling${p.gate ? '' : `, shows its top bar and lets the reader reach the menu${drawer ? ' through the menu button' : ' beside the page'}`}.`,
    description: `Chromium at ${v.width}x${v.height}. ${p.gate ? 'Open' : 'Sign in through App Assist\'s local development sign-in ({{app_assist_web}}/auth/sign-in), then open'} {{app_assist_web}}/${p.file}; ${p.gate ? 'the sign-in panel (.gate) shows' : 'the page content (#aa-root) loads and the top bar (.rj .topbar) is visible'}; document scrollWidth is within 2 px of innerWidth; the frame (${frame}) is the window width less at most a 17 px scroll bar (pattern ${sfsWidthPattern(v.width)})${p.gate ? '' : drawer ? `; at ${AAS_DRAWER_MAX} px and below the menu button ([data-aa-menu-toggle]) shows and pressing it sets aria-expanded="true"` : '; the menu (.rj .sidebar) is beside the page and the menu button is hidden'}. Only reads: the menu button opens the drawer and changes nothing.`,
    severity: 'medium', priority: v.width <= 390 ? 'p1' : 'p2',
    preconditions: 'App Assist runs on the standing SFS stack with its local development sign-in (environment setting app_assist_dev_sign_in) and its pages on app_assist_web; the worker has Chromium. Elsewhere the case is skipped before anything is opened.',
    steps: [
      ...(p.gate ? [] : [
        { action: 'navigate', value: '{{app_assist_web}}/auth/sign-in', description: 'App Assist dev sign-in', text: 'Sign in to App Assist with its local development sign-in', expected_text: 'App Assist signs the reader in and opens its overview.' },
        { action: 'wait_for', selector: '.rj .topbar', timeout_ms: 30000, description: 'signed in', text: 'Wait for App Assist to open', expected_text: 'The App Assist top bar is shown.' },
      ]),
      { action: 'navigate', value: `{{app_assist_web}}/${p.file}`, description: `open ${p.code}`, text: `Open the ${p.title} page`, expected_text: `The ${p.title} page opens.` },
      p.gate
        ? { action: 'wait_for', selector: '.gate', timeout_ms: 30000, description: 'the sign-in panel', text: 'Wait for the sign-in panel', expected_text: 'The sign-in panel is shown.' }
        : { action: 'wait_for', selector: '#aa-root > *', state: 'attached', timeout_ms: 30000, description: 'the page content', text: 'Wait for the page content', expected_text: 'The page content has loaded.' },
      ...(p.gate ? [] : [{ action: 'wait_for', selector: '.rj .topbar', timeout_ms: 15000, description: 'the top bar', text: 'Look for the top bar', expected_text: 'The top bar is visible.' }]),
      { action: 'assert_no_horizontal_overflow', description: 'no sideways scrolling', text: 'Check the page does not scroll sideways', expected_text: 'Nothing sticks out past the right edge of the window.' },
      { action: 'assert_computed_style_matches', selector: frame, value: 'width', must_contain: sfsWidthPattern(v.width), description: 'the frame is as wide as the window', text: 'Measure the width of the page frame', expected_text: `The frame is ${v.width} pixels wide, less at most a scroll bar.` },
      ...menu,
      { action: 'screenshot', value: `sfs-aas-${p.code}-${v.width}x${v.height}`, description: 'evidence', text: 'Take a screenshot', expected_text: 'A screenshot is stored with the result.' },
    ],
    validationRules: { browser: 'chromium', viewport: { width: v.width, height: v.height }, requires_vars: ['app_assist_web', 'app_assist_dev_sign_in'] },
    tags: tagsFor(JIRA.viewport, 'read-only', 'layer:gui', 'cat:responsive', 'e2e-gui', 'playwright', `vp:${v.width}x${v.height}`, `screen:${p.code}`, 'browser:chromium', 'product:app-assist', 'jira:GSFSE-1669'),
    dataProfile: { profile: 'none (read-only)', data: 'Opens App Assist pages and reads what they show; the local development sign-in needs no password.', source: 'App Assist local development sign-in' },
    expected: `${p.title} fills the ${v.width}x${v.height} window with no sideways scrolling${p.gate ? '' : ', its top bar visible and its menu reachable'}.`,
    component: `App Assist: ${p.title.replace(/^App Assist /, '')}`,
  });
}

export const SFS_GUI_CASES: CaseDef[] = tagSource(FILE.split('/').pop()!, [
  ALERT_HISTORY_TAB,
  RULES_NO_ACCESS,
  ...APP_ASSIST_PAGES.flatMap((p) => APP_ASSIST_VIEWPORTS.map((v) => appAssistCase(p, v))),
  ...SCREENS.filter((s) => s.native).map(journeyCase),
  ...SCREENS.flatMap((s) => SFS_VIEWPORTS.map((v) => responsiveCase(s, v))),
  ...SCREENS.map(a11yCase),
]);
