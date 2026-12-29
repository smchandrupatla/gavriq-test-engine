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
export const SFS_RESPONSIVE_SUITE: SuiteDef = { key: 'sfs-gui-responsive', name: 'SFS console on every screen size', description: 'All 54 SFS console pages at the eleven window sizes of the GUI plan: the page fills the window and nothing scrolls sideways.', typeKey: 'compatibility', category: 'qc' };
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

export const SFS_GUI_CASES: CaseDef[] = tagSource(FILE.split('/').pop()!, [
  ALERT_HISTORY_TAB,
  ...SCREENS.filter((s) => s.native).map(journeyCase),
  ...SCREENS.flatMap((s) => SFS_VIEWPORTS.map((v) => responsiveCase(s, v))),
  ...SCREENS.map(a11yCase),
]);
