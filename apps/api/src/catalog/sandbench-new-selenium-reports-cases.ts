/**
 * Selenium journeys through Drills, Drill sets and New schedule: a person creates a drill (and, in some
 * journeys, a drill set holding it), finds it again where the product lists it, opens it, and removes it
 * again through the screens themselves (Archive selected, which needs no confirmation box: the Selenium
 * runner cannot answer a browser confirmation, so "Delete selected" is never used).
 *
 * Every fact was read from the build under test, D:\smchandrupatla\sbe-local-stack:
 * - apps/web/public/test-case-form.html: #f-title, #f-id, #id-status ("Available", class "ok"), #btn-save-draft,
 *   #btn-save-close (goes to /test-cases.html), label.pri-High, #collab-hint (hidden by enableCollab after the first
 *   save), #status-msg ("Saved <id>"), #mode-kicker ("EDIT DRILL"), #id-help ("Test IDs can't be changed after
 *   creation."), #page-subtitle ("Editing an existing drill."), #page-title. A blank Test ID is left out of the save,
 *   so the application gives the drill an id of its own (apps/api/src/modules/collections.ts createCase: tc_<uuid>);
 *   the suggested id is cleared on purpose because an id stays taken after its drill is removed (caseIdAvailable).
 * - apps/web/public/test-cases.html + js/test-cases-list.js + js/user-family-lists.js: #search (drives the list),
 *   tbody#rows-body, tr.case-row, .name-cell .n, input.pick, .pri-label, status "Not run", #sel-count ("01 SELECTED"),
 *   #archive-selected (no confirmation; "Archived 1 of 1."), empty text "No drills match these filters.", detail
 *   panel #d-title, #suites-chips ("Not in any drill set yet." or a.chip with the set name), #run-summary
 *   ("Ran 0 · passed 0 · failed 0 · blocked 0"), #runs-table ("No runs yet. Run this drill to produce evidence."),
 *   the row's Edit link a[href^="/test-case-form.html?id="].
 * - apps/web/public/test-suite-form.html: #f-name, #case-filter, .member-case, #case-count ("(1 selected)"),
 *   #create-btn (goes to /test-suites.html).
 * - apps/web/public/test-suites.html + js/test-suites-list.js: #search, tbody#suite-rows, tr.suite-row, .name-cell .n,
 *   "1 drill", input.pick, #archive-selected ("Archived 1 of 1."), detail #d-member-count ("(1 selected)").
 * - apps/web/public/schedules-new.html: [data-field="targetType"] (suite / test_case), [data-field="targetId"]
 *   options "<name> (<id>)", "Choose a drill…", "Choose a drill set…".
 * - Archive is a soft delete that hides the record from every list (apps/api/src/modules/registerSpecComplete.ts).
 * - Cleanup (http, runs whatever happened): GET /api/v1/test-cases/search?q= (modules/testCaseSearch.ts, data.N.id /
 *   etag), GET /api/v1/test-cases/:id/suites (modules/registerOrchestrationDesk.ts), GET /api/v1/test-suites/:id,
 *   DELETE /api/v1/test-cases/:id and /api/v1/test-suites/:id with If-Match.
 *
 * Names are made unique per run in flight from the operator the run is lent ({{username}}: one pool user per
 * running case), as one dash-joined word so a search for one never matches another (…-user-3-… vs …-user-31-…).
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

export const SB_NEW_SEL_RPT_SUITE: SuiteDef = {
  key: 'sb-new-selenium-reports',
  name: 'Drills, drill sets and schedules: journeys from creating to removing, in a Selenium browser',
  description: 'A person creates a drill or a drill set, finds it where the product lists it, opens it, and removes it again, all through the screens.',
  typeKey: 'e2eGui',
  category: 'qa',
};

type Step = NonNullable<CaseDef['steps']>[number];
type Cleanup = NonNullable<CaseDef['cleanupSteps']>[number];

const W = 45000;
const BEARER = { authorization: 'Bearer {{token}}' };

/** The drill or drill set name typed by a case: one word, unique to the operator running it. */
const nameOf = (what: string) => `selrpt-{{username}}-${what}`;

const SIGN_IN: Step[] = [
  { action: 'navigate', value: '{{web}}/', description: 'open the web console', text: 'Open the web console', expected_text: 'The sign-in form is shown.' },
  { action: 'wait_for', selector: '#gate #login', timeout_ms: W, description: 'the sign-in form is shown', text: 'Wait for the sign-in form' },
  { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'type the operator name', text: 'Type the operator name the run is given', testData: 'The operator lent to this run.' },
  { action: 'type', selector: '#gate #password', value: '{{password}}', description: 'type the operator password', text: 'Type the operator password', testData: 'The demo password.' },
  { action: 'click', selector: '#gate #login', description: 'press Sign in', text: 'Press Sign in' },
  { action: 'wait_for_hidden', selector: '#gate', timeout_ms: W, description: 'the sign-in form goes away: the sign-in was accepted', text: 'Wait until the sign-in form goes away', expected_text: 'The sign-in is accepted.' },
  { action: 'wait_for', selector: '.opsc-sidebar', timeout_ms: W, description: 'the console menu is shown: the console has started', text: 'Wait until the console menu appears', expected_text: 'The console opens with its menu.' },
];

/** New drill: type a title, wait until the suggested Test ID is checked, clear it so the application picks the id. */
function typeNewDrill(drill: string): Step[] {
  return [
    { action: 'navigate', value: '{{web}}/test-case-form.html', description: 'open New drill', text: 'Open the New drill page' },
    { action: 'wait_for', selector: '#f-title', timeout_ms: W, description: 'the drill form is shown', text: 'Wait for the drill form' },
    { action: 'assert_title', expected: 'Drill form', description: 'the tab is the drill form', text: 'Check the tab title reads "Drill form"' },
    { action: 'assert_selector_text', selector: '#page-title', expected: 'New drill', description: 'the heading says New drill', text: 'Check the heading reads "New drill"' },
    { action: 'type', selector: '#f-title', value: drill, description: 'type a title unique to this run', text: 'Type the drill title', testData: 'A title made from "selrpt", the operator name and a word for this case.' },
    { action: 'wait_for', selector: '#id-status.ok', timeout_ms: W, description: 'the suggested Test ID is reported as free', text: 'Wait until the suggested Test ID is marked "Available"', expected_text: 'The form says the suggested Test ID is available.' },
    { action: 'type', selector: '#f-id', value: '', description: 'clear the suggested Test ID so the application gives the drill an id of its own', text: 'Empty the Test ID box', testData: 'Nothing: the application will choose the id.' },
  ];
}

/** Save as draft and wait until the form has turned into the edit form of the saved drill. */
const SAVE_DRAFT: Step[] = [
  { action: 'click', selector: '#btn-save-draft', description: 'press Save as draft', text: 'Press "Save as draft"' },
  { action: 'wait_for_hidden', selector: '#collab-hint', timeout_ms: W, description: 'the "save this drill first" note goes away: the drill was saved', text: 'Wait until the note "Save this drill first to add watchers or notes." goes away', expected_text: 'The drill is saved.' },
  { action: 'assert_selector_text', selector: '#status-msg', expected: 'Saved tc_', description: 'the form says the drill was saved under an id the application chose', text: 'Check the form says "Saved" followed by the Test ID the application gave the drill' },
];

/** On Drills, narrow the list to one name and wait until that drill's row is the first one shown. */
function findDrill(drill: string): Step[] {
  return [
    { action: 'navigate', value: '{{web}}/test-cases.html', description: 'open Drills', text: 'Open the Drills page' },
    { action: 'wait_for', selector: '#rows-body tr.case-row', timeout_ms: W, description: 'the list of drills has loaded', text: 'Wait until the list of drills is shown' },
    { action: 'assert_title', expected: 'Drills', description: 'the tab is Drills', text: 'Check the tab title reads "Drills"' },
    { action: 'type', selector: '#search', value: drill, description: 'search the list for this run\'s drill', text: 'Type the drill title into the search box', testData: 'The title typed earlier in this case.' },
    { action: 'assert_selector_text', selector: '#rows-body tr.case-row .name-cell .n', expected: drill, description: 'the first row left is this run\'s drill', text: 'Check the first row shown is the drill made by this case', expected_text: 'The drill is listed under its title.' },
  ];
}

/** Tick the first row (this run's drill) and archive it; the list then has nothing left for the search. */
const ARCHIVE_DRILL: Step[] = [
  { action: 'click', selector: '#rows-body tr.case-row .pick', description: 'tick this run\'s drill', text: 'Tick the box in front of the drill' },
  { action: 'assert_selector_text', selector: '#sel-count', expected: '01 SELECTED', description: 'the selection counter shows one drill', text: 'Check the counter reads "01 SELECTED"' },
  { action: 'click', selector: '#archive-selected', description: 'press Archive selected', text: 'Press "Archive selected"' },
  { action: 'wait_for_hidden', selector: '#rows-body tr.case-row', timeout_ms: W, description: 'the drill leaves the list', text: 'Wait until the drill is no longer listed', expected_text: 'The drill disappears from the list.' },
  { action: 'assert_selector_text', selector: '#status-msg', expected: 'Archived 1 of 1.', description: 'the page says one drill of one was archived', text: 'Check the page says "Archived 1 of 1."' },
  { action: 'assert_text', expected: 'No drills match these filters.', description: 'the search now finds nothing', text: 'Check the list says "No drills match these filters."' },
];

/** On Drill sets, narrow the list to one name; the first row left must be that set. */
function findDrillSet(set: string): Step[] {
  return [
    { action: 'navigate', value: '{{web}}/test-suites.html', description: 'open Drill sets', text: 'Open the Drill sets page' },
    { action: 'wait_for', selector: '#suite-rows tr.suite-row', timeout_ms: W, description: 'the list of drill sets has loaded', text: 'Wait until the list of drill sets is shown' },
    { action: 'assert_title', expected: 'Drill sets', description: 'the tab is Drill sets', text: 'Check the tab title reads "Drill sets"' },
    { action: 'type', selector: '#search', value: set, description: 'search the list for this run\'s drill set', text: 'Type the drill set name into the search box', testData: 'The drill set name typed earlier in this case.' },
    { action: 'assert_selector_text', selector: '#suite-rows tr.suite-row .name-cell .n', expected: set, description: 'the first row left is this run\'s drill set', text: 'Check the first row shown is the drill set made by this case' },
  ];
}

const ARCHIVE_DRILL_SET: Step[] = [
  { action: 'click', selector: '#suite-rows tr.suite-row .pick', description: 'tick this run\'s drill set', text: 'Tick the box in front of the drill set' },
  { action: 'click', selector: '#archive-selected', description: 'press Archive selected', text: 'Press "Archive selected"' },
  { action: 'wait_for_hidden', selector: '#suite-rows tr.suite-row', timeout_ms: W, description: 'the drill set leaves the list', text: 'Wait until the drill set is no longer listed', expected_text: 'The drill set disappears from the list.' },
  { action: 'assert_selector_text', selector: '#status-msg', expected: 'Archived 1 of 1.', description: 'the page says one drill set of one was archived', text: 'Check the page says "Archived 1 of 1."' },
];

/** New drill set holding the drill: filter the member list to the drill, tick it, name the set, create. */
function createDrillSetWith(drill: string, set: string): Step[] {
  return [
    { action: 'navigate', value: '{{web}}/test-suite-form.html', description: 'open New drill set', text: 'Open the New drill set page' },
    { action: 'wait_for', selector: '#case-pick .member-case', timeout_ms: W, description: 'the drills that can be added are listed', text: 'Wait until the list of drills to add is shown' },
    { action: 'assert_title', expected: 'New drill set', description: 'the tab is New drill set', text: 'Check the tab title reads "New drill set"' },
    { action: 'type', selector: '#case-filter', value: drill, description: 'narrow the member list to this run\'s drill', text: 'Type the drill title into "Filter drills…"', testData: 'The drill title typed earlier in this case.' },
    { action: 'click', selector: '#case-pick .member-case', description: 'tick the drill', text: 'Tick the drill' },
    { action: 'assert_selector_text', selector: '#case-count', expected: '(1 selected)', description: 'the form counts one member', text: 'Check the form says "(1 selected)"' },
    { action: 'type', selector: '#f-name', value: set, description: 'type a drill set name unique to this run', text: 'Type the drill set name', testData: 'A name made from "selrpt", the operator name and a word for this case.' },
    { action: 'click', selector: '#create-btn', description: 'press Create drill set', text: 'Press "Create drill set"' },
    { action: 'wait_for', selector: '#suite-rows tr.suite-row', timeout_ms: W, description: 'the page moves on to the list of drill sets', text: 'Wait until the Drill sets list is shown', expected_text: 'The drill set is created and the list of drill sets opens.' },
  ];
}

// ---- cleanup: whatever the steps did, find this run's records by their names and remove them -----------------------
const CLEAN_LOGIN: Cleanup = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' },
  expected_status: 200, save: { token: 'token' }, description: 'operator sign-in for cleanup', text: 'Sign in as the operator', expected: 'The sign-in is accepted.',
};

/** Remove the drill with this title if it is still there (the journey normally archived it already). */
function cleanDrill(drill: string, n: string): Cleanup[] {
  const id = `drill_${n}_id`, etag = `drill_${n}_etag`;
  return [
    { action: 'request', method: 'GET', url: `{{api}}/api/v1/test-cases/search?q=${drill}`, headers: BEARER, expected_status: 200, save: { [id]: 'data.0.id', [etag]: 'data.0.etag' },
      description: 'look for this run\'s drill by its title', text: 'Look for the drill made by this case', expected: 'The search answers; the drill is found only if the journey did not remove it.' },
    { action: 'request', method: 'DELETE', url: `{{api}}/api/v1/test-cases/{{${id}}}`, headers: { ...BEARER, 'if-match': `{{${etag}}}` }, expected_status: [200, 404], skip_if_missing: [id],
      description: 'remove the drill left behind', text: 'Remove the drill', expected: 'The drill is removed (or was already gone).' },
    { action: 'request', method: 'GET', url: `{{api}}/api/v1/test-cases/{{${id}}}`, headers: BEARER, expected_status: 404, skip_if_missing: [id],
      description: 'the drill is gone', text: 'Check the drill can no longer be opened', expected: 'The drill is not found.' },
  ];
}

/** Remove the drill set holding this run's drill, then the drill. */
function cleanDrillAndSet(drill: string): Cleanup[] {
  return [
    { action: 'request', method: 'GET', url: `{{api}}/api/v1/test-cases/search?q=${drill}`, headers: BEARER, expected_status: 200, save: { drill_s_id: 'data.0.id', drill_s_etag: 'data.0.etag' },
      description: 'look for this run\'s drill by its title', text: 'Look for the drill made by this case', expected: 'The search answers; the drill is found only if the journey did not remove it.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{drill_s_id}}/suites', headers: BEARER, expected_status: 200, skip_if_missing: ['drill_s_id'], save: { set_id: 'data.0.id' },
      description: 'find the drill set that holds the drill', text: 'Find the drill set the drill belongs to', expected: 'The drill set made by this case is found if it is still there.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-suites/{{set_id}}', headers: BEARER, expected_status: [200, 404], skip_if_missing: ['set_id'], save: { set_etag: 'data.etag' },
      description: 'read the drill set\'s version', text: 'Open the drill set to read its current version', expected: 'The drill set is read.' },
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/test-suites/{{set_id}}', headers: { ...BEARER, 'if-match': '{{set_etag}}' }, expected_status: [200, 404], skip_if_missing: ['set_id', 'set_etag'],
      description: 'remove the drill set left behind', text: 'Remove the drill set', expected: 'The drill set is removed (or was already gone).' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-suites/{{set_id}}', headers: BEARER, expected_status: 404, skip_if_missing: ['set_id'],
      description: 'the drill set is gone', text: 'Check the drill set can no longer be opened', expected: 'The drill set is not found.' },
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/test-cases/{{drill_s_id}}', headers: { ...BEARER, 'if-match': '{{drill_s_etag}}' }, expected_status: [200, 404], skip_if_missing: ['drill_s_id'],
      description: 'remove the drill left behind', text: 'Remove the drill', expected: 'The drill is removed (or was already gone).' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{drill_s_id}}', headers: BEARER, expected_status: 404, skip_if_missing: ['drill_s_id'],
      description: 'the drill is gone', text: 'Check the drill can no longer be opened', expected: 'The drill is not found.' },
  ];
}

const COMMON = {
  suiteKey: SB_NEW_SEL_RPT_SUITE.key,
  testType: 'ui',
  method: 'selenium',
  validationRules: { viewport: { width: 1440, height: 1000 } },
  cleanupTimeoutSeconds: 90,
  owner: 'QA Team',
  component: 'Drills',
  estimatedDuration: '5-15m',
} as const;

const DRILL_DATA = { profile: 'synthetic', data: 'One drill whose title is "selrpt", the operator name and a word for the case, joined by dashes.', source: 'generated at run time' };
const SET_DATA = { profile: 'synthetic', data: 'One drill and one drill set, each named from "selrpt", the operator name and a word for the case.', source: 'generated at run time' };
const TAGS = ['e2e-gui', 'sand-bench', 'selenium', 'auth-required', 'journey', 'drills'];
const PRE = 'The web console and the application are running; the operator lent to the run can sign in and may create drills; the worker has Chrome. The case signs in itself and makes its own drill.';
const PRE_SET = 'The web console and the application are running; the operator lent to the run can sign in and may create drills and drill sets; the worker has Chrome. The case signs in itself and makes its own drill and drill set.';
const CAUSES = 'The first page load took longer than the waits allow; the list of drills did not finish loading; a drill with the same title was left by an earlier run whose clean-up did not finish.';

const D_DRAFT = nameOf('draftedit');
const D_CLOSE = nameOf('saveclose');
const D_DETAIL = nameOf('detailview');
const D_SCHED = nameOf('schedpick');
const D_RENAME = nameOf('renamebefore');
const D_RENAMED = nameOf('renameafter');
const D_SET = nameOf('setmember');
const S_SET = nameOf('setmemberset');
const D_SETCHIP = nameOf('setchip');
const S_SETCHIP = nameOf('setchipset');
const D_SETSCHED = nameOf('setsched');
const S_SETSCHED = nameOf('setschedset');
const D_SETDETAIL = nameOf('setdetail');
const S_SETDETAIL = nameOf('setdetailset');

const C: CaseDef[] = [
  {
    ...COMMON,
    key: 'SB-SEL-RPT-DRILL-DRAFT-BECOMES-EDIT-FORM',
    name: 'Saving a new drill as a draft turns the form into the edit form of that drill, and the drill can then be archived',
    objective: 'Walk through creating a drill with only a title, saving it as a draft, and confirm the form changes into the edit form of the saved drill: it says it was saved, is marked as editing, and the Test ID can no longer be changed. Then archive the drill from the Drills list.',
    description: 'Selenium: sign in; {{web}}/test-case-form.html; type #f-title, wait for #id-status.ok, clear #f-id (a blank id is not sent, createCase assigns tc_<uuid>; a custom id stays taken after deletion, so the suggested one is never used); #btn-save-draft; #collab-hint hides (enableCollab); #status-msg "Saved tc_"; #mode-kicker "EDIT DRILL"; #id-help "Test IDs can\'t be changed after creation."; #page-title shows the title. Then Drills: search, tick, Archive selected ("Archived 1 of 1."). Cleanup: search by title and DELETE with If-Match if still present.',
    severity: 'high', priority: 'p1',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      ...typeNewDrill(D_DRAFT),
      ...SAVE_DRAFT,
      { action: 'assert_selector_text', selector: '#mode-kicker', expected: 'EDIT DRILL', description: 'the form is now marked as editing a drill', text: 'Check the small heading now reads "EDIT DRILL"' },
      { action: 'assert_selector_text', selector: '#id-help', expected: "Test IDs can't be changed after creation.", description: 'the Test ID is now locked', text: 'Check the help under Test ID says it can no longer be changed' },
      { action: 'assert_selector_text', selector: '#page-title', expected: D_DRAFT, description: 'the heading now shows the drill\'s title', text: 'Check the page heading now shows the drill title' },
      ...findDrill(D_DRAFT),
      ...ARCHIVE_DRILL,
    ],
    cleanupSteps: [CLEAN_LOGIN, ...cleanDrill(D_DRAFT, 'a')],
    timeoutSeconds: 360,
    tags: [...TAGS, 'drill-form'],
    dataProfile: DRILL_DATA,
    expected: 'The saved draft opens as its own edit form, is listed on Drills, and is gone from the list after Archive selected.',
    commonFailureCauses: CAUSES,
  },
  {
    ...COMMON,
    key: 'SB-SEL-RPT-DRILL-SAVE-CLOSE-LISTS-PRIORITY',
    name: 'Save and close takes the person back to Drills, where the new drill shows the priority chosen and "Not run"',
    objective: 'Create a drill with High priority, press Save and close, and confirm the person lands back on the Drills list, where the new drill is shown with High priority and the status "Not run" because it has never run. Then archive it.',
    description: 'Selenium: sign in; test-case-form.html; title, clear #f-id, click label.pri-High (the radio itself is styled as a chip); #btn-save-close saves with status active and sets location to /test-cases.html; #rows-body appears; search the title; the first tr.case-row contains "High" (.pri-label) and "Not run" (deriveStatus with no last run). Archive selected. Cleanup: search by title and DELETE with If-Match if still present. The search types the full per-run title, so only this run\'s drill is listed; the name check reads the word that ends the title ("-saveclose"), because the runner does not fill the operator name into a check\'s expected text.',
    severity: 'high', priority: 'p1',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      ...typeNewDrill(D_CLOSE),
      { action: 'click', selector: 'label.pri-High', description: 'choose High priority', text: 'Choose the priority "High"', testData: 'Priority: High.' },
      { action: 'click', selector: '#btn-save-close', description: 'press Save and close', text: 'Press "Save and close"' },
      { action: 'wait_for', selector: '#rows-body tr.case-row', timeout_ms: W, description: 'the page returns to the Drills list', text: 'Wait until the Drills list is shown again', expected_text: 'The drill is saved and the person is back on Drills.' },
      { action: 'assert_title', expected: 'Drills', description: 'the tab is Drills', text: 'Check the tab title reads "Drills"' },
      { action: 'type', selector: '#search', value: D_CLOSE, description: 'search the list for this run\'s drill', text: 'Type the drill title into the search box', testData: 'The title typed earlier in this case.' },
      { action: 'assert_selector_text', selector: '#rows-body tr.case-row .name-cell .n', expected: '-saveclose', description: 'the first row left is this run\'s drill', text: 'Check the first row shown is the drill made by this case' },
      { action: 'assert_selector_text', selector: '#rows-body tr.case-row .pri-label', expected: 'High', description: 'the row shows High priority', text: 'Check the row shows the priority "High"' },
      { action: 'assert_selector_text', selector: '#rows-body tr.case-row', expected: 'Not run', description: 'the row shows the drill has not run yet', text: 'Check the row shows the status "Not run"' },
      ...ARCHIVE_DRILL,
    ],
    cleanupSteps: [CLEAN_LOGIN, ...cleanDrill(D_CLOSE, 'b')],
    timeoutSeconds: 360,
    tags: [...TAGS, 'drill-form', 'drills-list'],
    dataProfile: DRILL_DATA,
    expected: 'Save and close returns to Drills; the drill is listed with High priority and "Not run", and is gone after Archive selected.',
    commonFailureCauses: CAUSES,
  },
  {
    ...COMMON,
    key: 'SB-SEL-RPT-DRILL-DETAIL-NEW-DRILL-EMPTY-HISTORY',
    name: 'Opening a brand-new drill from the Drills list shows its title, no drill set and no runs yet',
    objective: 'Create a drill, find it on the Drills list and open it, and confirm the details panel names the drill, says it is not in any drill set yet, and says it has no runs yet, with all run counts at zero. Then archive it.',
    description: 'Selenium: sign in; create a draft drill; Drills; search; click the id line of the row\'s .name-cell (openCase; the name line is a link button that opens a generic record dialog); #d-title equals the title; #suites-chips .hint "Not in any drill set yet." (GET /test-cases/:id/suites empty); #runs-table td "No runs yet. Run this drill to produce evidence." and #run-summary "Ran 0 · passed 0 · failed 0 · blocked 0" (GET /test-cases/:id/runs). Archive selected. Cleanup: search by title and DELETE with If-Match if still present.',
    severity: 'medium', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      ...typeNewDrill(D_DETAIL),
      ...SAVE_DRAFT,
      ...findDrill(D_DETAIL),
      { action: 'click', selector: '#rows-body tr.case-row .name-cell .id', description: 'open the drill', text: 'Click the drill\'s Test ID, shown in small print under its title in the list' },
      { action: 'assert_selector_text', selector: '#d-title', expected: D_DETAIL, description: 'the details panel names the drill', text: 'Check the details panel shows the drill title' },
      { action: 'wait_for', selector: '#suites-chips .hint', timeout_ms: W, description: 'the drill set part of the panel has loaded', text: 'Wait until the panel shows which drill sets hold the drill' },
      { action: 'assert_selector_text', selector: '#suites-chips', expected: 'Not in any drill set yet.', description: 'the drill belongs to no drill set', text: 'Check it says "Not in any drill set yet."' },
      { action: 'wait_for', selector: '#runs-table tbody td', timeout_ms: W, description: 'the run history has loaded', text: 'Wait until the run history is shown' },
      { action: 'assert_selector_text', selector: '#runs-table tbody', expected: 'No runs yet. Run this drill to produce evidence.', description: 'the drill has no runs', text: 'Check the run history says "No runs yet. Run this drill to produce evidence."' },
      { action: 'assert_selector_text', selector: '#run-summary', expected: 'Ran 0 · passed 0 · failed 0 · blocked 0', description: 'every run count is zero', text: 'Check the run counts all read zero' },
      ...ARCHIVE_DRILL,
    ],
    cleanupSteps: [CLEAN_LOGIN, ...cleanDrill(D_DETAIL, 'c')],
    timeoutSeconds: 360,
    tags: [...TAGS, 'drill-detail'],
    dataProfile: DRILL_DATA,
    expected: 'The details panel shows the new drill with no drill set and no runs; the drill is gone after Archive selected.',
    commonFailureCauses: CAUSES,
  },
  {
    ...COMMON,
    key: 'SB-SEL-RPT-SCHEDULE-OFFERS-NEW-DRILL',
    name: 'A drill just created is offered as something to schedule when New schedule is set to run a single drill',
    objective: 'Create a drill, open New schedule, switch "Runs" to a single drill, and confirm the new drill is offered in the list of things that can be scheduled. Nothing is scheduled; the drill is then archived from the Drills list.',
    description: 'Selenium: sign in; create a draft drill; {{web}}/schedules-new.html (heading "New schedule"); select [data-field="targetType"] = test_case (fill() reloads [data-field="targetId"] from GET /api/v1/test-cases, newest first); wait for an enabled option; the page text holds "Choose a drill…" and the drill title (option "<name> (<id>)"). Create schedule is not pressed. Then Drills: search, tick, Archive selected. Cleanup: search by title and DELETE with If-Match if still present. The search and the typed title carry the operator name; the checks read the word that ends the title ("-schedpick"), because the runner does not fill the operator name into a check\'s expected text (the narrator moves it to must_contain, which is not substituted).',
    severity: 'medium', priority: 'p2',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      ...typeNewDrill(D_SCHED),
      ...SAVE_DRAFT,
      { action: 'navigate', value: '{{web}}/schedules-new.html', description: 'open New schedule', text: 'Open the New schedule page' },
      { action: 'wait_for', selector: '[data-field="targetType"]', timeout_ms: W, description: 'the schedule form is shown', text: 'Wait for the schedule form' },
      { action: 'assert_title', expected: 'New schedule', description: 'the tab is New schedule', text: 'Check the tab title reads "New schedule"' },
      { action: 'assert_selector_text', selector: '#screen-title', expected: 'New schedule', description: 'the heading says New schedule', text: 'Check the heading reads "New schedule"' },
      { action: 'select', selector: '[data-field="targetType"]', value: 'test_case', description: 'choose to run a single drill', text: 'Set "Runs" to "A single drill"', testData: 'Runs: A single drill.' },
      { action: 'wait_for', selector: '[data-field="targetId"] option[value^="tc_"]', timeout_ms: W, description: 'the drills that can be scheduled are listed', text: 'Wait until the list of drills to schedule has loaded' },
      { action: 'assert_text', expected: 'Choose a drill…', description: 'the list asks for a drill', text: 'Check the list starts with "Choose a drill…"' },
      { action: 'assert_text', expected: '-schedpick', description: 'the new drill is offered', text: 'Check the drill made by this case is one of the choices', expected_text: 'The new drill can be picked for a schedule.' },
      ...findDrill(D_SCHED).map((s) => (s.action === 'assert_selector_text' ? { ...s, expected: '-schedpick' } : s)),
      ...ARCHIVE_DRILL,
    ],
    cleanupSteps: [CLEAN_LOGIN, ...cleanDrill(D_SCHED, 'd')],
    timeoutSeconds: 420,
    tags: [...TAGS, 'schedules'],
    dataProfile: DRILL_DATA,
    expected: 'New schedule offers the new drill when set to a single drill; nothing is scheduled and the drill is archived afterwards.',
    commonFailureCauses: CAUSES,
  },
  {
    ...COMMON,
    key: 'SB-SEL-RPT-DRILL-RENAME-FROM-LIST-EDIT',
    name: 'Renaming a drill through its Edit button changes the name shown in the Drills list',
    objective: 'Create a drill, open it again with its Edit button on the Drills list, give it a new title and save, and confirm the list then shows the drill under the new title. Then archive it.',
    description: 'Selenium: sign in; create a draft drill; Drills; search; click the row\'s a[href^="/test-case-form.html?id="] (Edit); edit mode: wait until #collab-hint hides (enableCollab runs right after GET /test-cases/:id has filled the form, so typing cannot be overwritten by the late load), #page-subtitle "Editing an existing drill.", #page-title = old title; type the new #f-title; #btn-save-close (PUT with If-Match, then /test-cases.html); search the new title; first row = new title. Archive selected. Cleanup: search by both titles and DELETE with If-Match if still present. The searches and the typed titles carry the operator name; the checks read the word that tells the two titles apart ("renamebefore" / "renameafter"), because the runner does not fill the operator name into a check\'s expected text.',
    severity: 'high', priority: 'p1',
    preconditions: PRE,
    steps: [
      ...SIGN_IN,
      ...typeNewDrill(D_RENAME),
      ...SAVE_DRAFT,
      { action: 'navigate', value: '{{web}}/test-cases.html', description: 'open Drills', text: 'Open the Drills page' },
      { action: 'wait_for', selector: '#rows-body tr.case-row', timeout_ms: W, description: 'the list of drills has loaded', text: 'Wait until the list of drills is shown' },
      { action: 'assert_title', expected: 'Drills', description: 'the tab is Drills', text: 'Check the tab title reads "Drills"' },
      { action: 'type', selector: '#search', value: D_RENAME, description: 'search the list for this run\'s drill', text: 'Type the drill title into the search box', testData: 'The title typed earlier in this case.' },
      { action: 'assert_selector_text', selector: '#rows-body tr.case-row .name-cell .n', expected: 'renamebefore', description: 'the first row left is this run\'s drill', text: 'Check the first row shown is the drill made by this case', expected_text: 'The drill is listed under its title.' },
      { action: 'click', selector: '#rows-body tr.case-row a[href^="/test-case-form.html?id="]', description: 'press the drill\'s Edit button', text: 'Press the Edit button on the drill\'s row' },
      { action: 'wait_for', selector: '#f-title', timeout_ms: W, description: 'the drill form opens', text: 'Wait for the drill form' },
      { action: 'wait_for_hidden', selector: '#collab-hint', timeout_ms: W, description: 'the saved drill has finished loading into the form (the "save this drill first" note goes away)', text: 'Wait until the form has loaded the saved drill', expected_text: 'The form shows the saved drill, ready to change.' },
      { action: 'assert_selector_text', selector: '#page-subtitle', expected: 'Editing an existing drill.', description: 'the form says it edits an existing drill', text: 'Check the form says "Editing an existing drill."' },
      { action: 'assert_selector_text', selector: '#page-title', expected: 'renamebefore', description: 'the heading shows the drill\'s current title', text: 'Check the heading shows the current drill title' },
      { action: 'type', selector: '#f-title', value: D_RENAMED, description: 'type the new title', text: 'Replace the title with a new one', testData: 'A second title made from "selrpt", the operator name and the word "renameafter".' },
      { action: 'click', selector: '#btn-save-close', description: 'press Save and close', text: 'Press "Save and close"' },
      { action: 'wait_for', selector: '#rows-body tr.case-row', timeout_ms: W, description: 'the page returns to the Drills list', text: 'Wait until the Drills list is shown again', expected_text: 'The change is saved and the person is back on Drills.' },
      { action: 'type', selector: '#search', value: D_RENAMED, description: 'search the list for the new title', text: 'Type the new title into the search box', testData: 'The new title.' },
      { action: 'assert_selector_text', selector: '#rows-body tr.case-row .name-cell .n', expected: 'renameafter', description: 'the drill is listed under its new title', text: 'Check the drill is listed under the new title', expected_text: 'The list shows the new title.' },
      ...ARCHIVE_DRILL,
    ],
    cleanupSteps: [CLEAN_LOGIN, ...cleanDrill(D_RENAMED, 'e'), ...cleanDrill(D_RENAME, 'f')],
    timeoutSeconds: 420,
    tags: [...TAGS, 'drill-form', 'drills-list'],
    dataProfile: { profile: 'synthetic', data: 'One drill, first titled with the word "renamebefore", then renamed with the word "renameafter"; both titles also hold "selrpt" and the operator name.', source: 'generated at run time' },
    expected: 'After renaming through Edit the Drills list shows the drill under its new title; it is gone after Archive selected.',
    commonFailureCauses: CAUSES,
  },
  {
    ...COMMON,
    key: 'SB-SEL-RPT-DRILL-SET-FORM-ADDS-MEMBER',
    name: 'A drill ticked on the New drill set form becomes a member: the new drill set is listed with 1 drill',
    objective: 'Create a drill, then create a drill set on the New drill set form with that drill ticked as its only member, and confirm the Drill sets list shows the new set holding 1 drill. Then archive the drill set and the drill.',
    description: 'Selenium: sign in; create a draft drill; {{web}}/test-suite-form.html; #case-filter narrows .member-case to the drill; tick; #case-count "(1 selected)"; #f-name; #create-btn (POST /api/v1/test-suites with caseIds, then /test-suites.html); search the set; first tr.suite-row has the name and "1 drill". Archive selected on Drill sets, then on Drills. Cleanup: drill by title search, its set by GET /test-cases/:id/suites, both deleted with If-Match. The text checks use the case\'s own unique word ("-setmember", "-setmemberset") because the Selenium runner does not fill {{username}} into a checked fragment; the searches still type the full per-run names, so only this run\'s records are listed.',
    severity: 'high', priority: 'p1',
    preconditions: PRE_SET,
    steps: [
      ...SIGN_IN,
      ...typeNewDrill(D_SET),
      ...SAVE_DRAFT,
      ...createDrillSetWith(D_SET, S_SET),
      { action: 'type', selector: '#search', value: S_SET, description: 'search the list for this run\'s drill set', text: 'Type the drill set name into the search box', testData: 'The drill set name typed earlier in this case.' },
      { action: 'assert_selector_text', selector: '#suite-rows tr.suite-row .name-cell .n', expected: '-setmemberset', description: 'the first row left is this run\'s drill set', text: 'Check the first row shown is the drill set made by this case' },
      { action: 'assert_selector_text', selector: '#suite-rows tr.suite-row', expected: '1 drill', description: 'the drill set holds one drill', text: 'Check the row says the set holds "1 drill"', expected_text: 'The drill set holds the one drill ticked.' },
      ...ARCHIVE_DRILL_SET,
      ...findDrill(D_SET).map((s) => (s.action === 'assert_selector_text' ? { ...s, expected: '-setmember' } : s)),
      ...ARCHIVE_DRILL,
    ],
    cleanupSteps: [CLEAN_LOGIN, ...cleanDrillAndSet(D_SET)],
    timeoutSeconds: 480,
    tags: [...TAGS, 'drill-sets'],
    dataProfile: SET_DATA,
    expected: 'The new drill set is listed with 1 drill; both the drill set and the drill are gone after Archive selected.',
    commonFailureCauses: CAUSES,
  },
  {
    ...COMMON,
    key: 'SB-SEL-RPT-DRILL-DETAIL-NAMES-ITS-SET',
    name: 'After a drill is put in a drill set, the drill\'s details name that drill set',
    objective: 'Create a drill and a drill set holding it, then open the drill from the Drills list and confirm its details panel names the drill set it now belongs to. Then archive the drill set and the drill.',
    description: 'Selenium: sign in; create a draft drill; create a drill set with it on test-suite-form.html; Drills; search; click the id line of the row (openCase); #suites-chips a.chip (GET /test-cases/:id/suites, linking to /test-suites.html#<id>) holds the set name. Archive the set on Drill sets, then the drill on Drills. Cleanup: drill by title search, its set by GET /test-cases/:id/suites, both deleted with If-Match. The text checks use the case\'s own unique word ("-setchip", "-setchipset") because the Selenium runner does not fill {{username}} into a checked fragment; the searches still type the full per-run names, so only this run\'s records are listed.',
    severity: 'medium', priority: 'p2',
    preconditions: PRE_SET,
    steps: [
      ...SIGN_IN,
      ...typeNewDrill(D_SETCHIP),
      ...SAVE_DRAFT,
      ...createDrillSetWith(D_SETCHIP, S_SETCHIP),
      ...findDrill(D_SETCHIP).map((s) => (s.action === 'assert_selector_text' ? { ...s, expected: '-setchip' } : s)),
      { action: 'click', selector: '#rows-body tr.case-row .name-cell .id', description: 'open the drill', text: 'Click the drill\'s Test ID, shown in small print under its title in the list' },
      { action: 'assert_selector_text', selector: '#d-title', expected: '-setchip', description: 'the details panel names the drill', text: 'Check the details panel shows the drill title' },
      { action: 'wait_for', selector: '#suites-chips a.chip', timeout_ms: W, description: 'the panel lists a drill set for the drill', text: 'Wait until the panel lists a drill set' },
      { action: 'assert_selector_text', selector: '#suites-chips', expected: '-setchipset', description: 'the drill set made by this case is named', text: 'Check the drill set made by this case is named in the panel', expected_text: 'The drill\'s details show it belongs to the new drill set.' },
      ...findDrillSet(S_SETCHIP).map((s) => (s.action === 'assert_selector_text' ? { ...s, expected: '-setchipset' } : s)),
      ...ARCHIVE_DRILL_SET,
      ...findDrill(D_SETCHIP).map((s) => (s.action === 'assert_selector_text' ? { ...s, expected: '-setchip' } : s)),
      ...ARCHIVE_DRILL,
    ],
    cleanupSteps: [CLEAN_LOGIN, ...cleanDrillAndSet(D_SETCHIP)],
    timeoutSeconds: 540,
    tags: [...TAGS, 'drill-sets', 'drill-detail'],
    dataProfile: SET_DATA,
    expected: 'The drill\'s details name the drill set holding it; both are gone after Archive selected.',
    commonFailureCauses: CAUSES,
  },
  {
    ...COMMON,
    key: 'SB-SEL-RPT-SCHEDULE-OFFERS-NEW-DRILL-SET',
    name: 'A drill set just created is offered on New schedule, which runs a drill set unless told otherwise',
    objective: 'Create a drill and a drill set holding it, open New schedule, and confirm that, with "Runs" left at its usual choice of a drill set, the new drill set is offered in the list of things to schedule. Nothing is scheduled; the drill set and the drill are then archived.',
    description: 'Selenium: sign in; create a draft drill and a drill set holding it; {{web}}/schedules-new.html: [data-field="targetType"] defaults to "suite" (A drill set) and [data-field="targetId"] is filled from GET /api/v1/test-suites (newest first); wait for an enabled option; page text holds "Choose a drill set…" and the set name. Create schedule is not pressed. Archive the set, then the drill. Cleanup: drill by title search, its set by GET /test-cases/:id/suites, both deleted with If-Match. The text checks use the case\'s own unique word ("-setschedset", "-setsched") because the Selenium runner does not fill {{username}} into a checked fragment; the searches still type the full per-run names, so only this run\'s records are listed.',
    severity: 'medium', priority: 'p2',
    preconditions: PRE_SET,
    steps: [
      ...SIGN_IN,
      ...typeNewDrill(D_SETSCHED),
      ...SAVE_DRAFT,
      ...createDrillSetWith(D_SETSCHED, S_SETSCHED),
      { action: 'navigate', value: '{{web}}/schedules-new.html', description: 'open New schedule', text: 'Open the New schedule page' },
      { action: 'wait_for', selector: '[data-field="targetId"] option:not([disabled])', timeout_ms: W, description: 'the drill sets that can be scheduled are listed', text: 'Wait until the list of drill sets to schedule has loaded' },
      { action: 'assert_title', expected: 'New schedule', description: 'the tab is New schedule', text: 'Check the tab title reads "New schedule"' },
      { action: 'assert_text', expected: 'Choose a drill set…', description: 'the list asks for a drill set', text: 'Check the list starts with "Choose a drill set…"' },
      { action: 'assert_text', expected: '-setschedset', description: 'the new drill set is offered', text: 'Check the drill set made by this case is one of the choices', expected_text: 'The new drill set can be picked for a schedule.' },
      ...findDrillSet(S_SETSCHED).map((s) => (s.action === 'assert_selector_text' ? { ...s, expected: '-setschedset' } : s)),
      ...ARCHIVE_DRILL_SET,
      ...findDrill(D_SETSCHED).map((s) => (s.action === 'assert_selector_text' ? { ...s, expected: '-setsched' } : s)),
      ...ARCHIVE_DRILL,
    ],
    cleanupSteps: [CLEAN_LOGIN, ...cleanDrillAndSet(D_SETSCHED)],
    timeoutSeconds: 540,
    tags: [...TAGS, 'drill-sets', 'schedules'],
    dataProfile: SET_DATA,
    expected: 'New schedule offers the new drill set by default; nothing is scheduled; the drill set and drill are archived afterwards.',
    commonFailureCauses: CAUSES,
  },
  {
    ...COMMON,
    key: 'SB-SEL-RPT-DRILL-SET-DETAIL-SHOWS-MEMBER',
    name: 'Opening a new drill set from the Drill sets list shows its one member drill ticked',
    objective: 'Create a drill and a drill set holding it, open the drill set from the Drill sets list, and confirm the panel shows the drill set\'s reference code and exactly one member drill ticked. Then archive the drill set and the drill.',
    description: 'Selenium: sign in; create a draft drill and a drill set holding it; on Drill sets search the set and click the id line of its .name-cell (the name line is a link button that opens the list\'s generic record dialog instead; the id line bubbles to openDetail); #d-id starts "su_" (createSuite); #d-member-count "(1 selected)"; #case-pick .member-case:checked exists. Archive the set, then the drill. Cleanup: drill by title search, its set by GET /test-cases/:id/suites, both deleted with If-Match.',
    severity: 'medium', priority: 'p2',
    preconditions: PRE_SET,
    steps: [
      ...SIGN_IN,
      ...typeNewDrill(D_SETDETAIL),
      ...SAVE_DRAFT,
      ...createDrillSetWith(D_SETDETAIL, S_SETDETAIL),
      { action: 'type', selector: '#search', value: S_SETDETAIL, description: 'search the list for this run\'s drill set', text: 'Type the drill set name into the search box', testData: 'The drill set name typed earlier in this case.' },
      { action: 'assert_selector_text', selector: '#suite-rows tr.suite-row .name-cell .n', expected: '-setdetailset', description: 'the first row left is this run\'s drill set', text: 'Check the first row shown is the drill set made by this case (the search above already narrowed the list to its full name)' },
      { action: 'click', selector: '#suite-rows tr.suite-row .name-cell .id', description: 'open the drill set', text: 'Click the drill set\'s reference code, shown in small print under its name in the list' },
      { action: 'wait_for', selector: '#case-pick .member-case:checked', timeout_ms: W, description: 'the panel shows a ticked member drill', text: 'Wait until the panel shows the member drills' },
      { action: 'assert_selector_text', selector: '#d-member-count', expected: '(1 selected)', description: 'exactly one drill is a member', text: 'Check the panel says "(1 selected)"', expected_text: 'The drill set has exactly one member drill.' },
      { action: 'assert_selector_text', selector: '#d-id', expected: 'su_', description: 'the panel shows the drill set\'s id', text: 'Check the panel shows the drill set\'s reference code' },
      ...ARCHIVE_DRILL_SET,
      ...findDrill(D_SETDETAIL),
      ...ARCHIVE_DRILL,
    ],
    cleanupSteps: [CLEAN_LOGIN, ...cleanDrillAndSet(D_SETDETAIL)],
    timeoutSeconds: 480,
    tags: [...TAGS, 'drill-sets'],
    dataProfile: SET_DATA,
    expected: 'The drill set panel shows one ticked member; the drill set and drill are gone after Archive selected.',
    commonFailureCauses: CAUSES,
  },
];

export const SB_NEW_SEL_RPT_CASES: CaseDef[] = tagSource('sandbench-new-selenium-reports-cases.ts', C);
