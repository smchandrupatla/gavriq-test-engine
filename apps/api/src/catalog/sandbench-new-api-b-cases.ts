/**
 * Functional checks of the Sand Bench API, second half of its resource groups (alphabetical split of the route groups
 * registered under /api/v1 in the build under test: inbound … validate). Each case creates what it changes, checks the
 * answer word for word, and removes what it made. Where a resource group was already covered (runs, schedules, rules,
 * drill sets, drills, schemas, settings, inbound events, naming preview, use-case review), nothing is added here; the
 * cases below fill the groups the catalogue only probed by route (one call per route, built from the route table):
 *
 *   - onboarding-journey   tour steps: add / read / change / remove, and every refusal; a person's own tour progress
 *   - user-prefs           saved views of a list and saved list choices: lifecycle, one default per list, refusals
 *   - list-boxes           refusals on the one list box (Source format) that do not change it
 *   - test-coverage        registered repositories: version-checked edit, archive locks the record, refusals
 *   - message-types        a hand-made message type: version-checked rename, code reuse, removal
 *   - session/profile      a refused profile change leaves the profile as it was
 *
 * Where each fact was read (product source of the build under test, D:\smchandrupatla\sbe-local-stack):
 *   - error envelope { error: { code, message, details, fields } }: apps/api/src/app.ts (envelope),
 *     apps/api/src/kernel/errors.ts (validation_failed 422, not_found 404, conflict 409, precondition_failed 412,
 *     forbidden 403; default precondition message "If-Match does not match the current resource version"),
 *     apps/api/src/kernel/validationErrorMapper.ts (a validation error with no field gets fields._message)
 *   - ids "<prefix>_<20 hex>": apps/api/src/kernel/ids.ts (prefixedId); quoted etags: etagFrom
 *   - onboarding: apps/api/src/modules/registerOnboardingJourney.ts, apps/api/src/modules/onboardingJourney.ts
 *   - saved views and list choices: apps/api/src/modules/registerUserListPrefs.ts, apps/api/src/modules/userListPrefs.ts,
 *     db/migrations/116_user_list_prefs.sql (view names unique per list ignoring letter case; one default per list)
 *   - list boxes: apps/api/src/modules/registerListBoxes.ts, apps/api/src/modules/listBoxes.ts
 *   - coverage repositories: apps/api/src/modules/registerTestCoverage.ts, apps/api/src/modules/tcgStore.ts,
 *     db/migrations/101_test_coverage_guardian.sql (active names unique ignoring letter case);
 *     administrator-only permissions tcg:read / tcg:write and admin:tenant: apps/api/src/modules/accessCatalogue.ts
 *   - message types: apps/api/src/app.ts (routes), apps/api/src/modules/catalogue.ts (create / update / delete)
 *   - own profile: apps/api/src/app.ts (GET/PATCH /api/v1/session/profile), apps/api/src/modules/identity.ts
 *   - the application's clock (a per-run list name): apps/api/src/modules/registerUx.ts, apps/api/src/modules/uxPack.ts
 *
 * Nothing here was run: the local stack was down when the file was written. Registration is done centrally.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

const FILE = 'sandbench-new-api-b-cases.ts';

export const SB_NEW_API_B_SUITE: SuiteDef = {
  key: 'sb-new-api-b',
  name: 'Records you can create, change and remove: tour steps, saved views, coverage repositories and more',
  description:
    'Checks that the guided tour, saved list views and choices, the Source format list, registered code repositories, hand-made message types and the personal profile can be created, read, changed and removed as described, and that wrong input is refused with a clear reason.',
  typeKey: 'integration',
  category: 'qa',
};

type Step = Record<string, unknown>;

const OPERATOR_LOGIN: Step = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{username}}', password: '{{password}}' },
  expected_status: 200, expect_json: [{ path: 'token', exists: true }], save: { token: 'token' },
  description: 'operator login', text: 'Sign in as the operator', expected: 'The sign-in is accepted.',
};
const ADMIN_LOGIN: Step = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{admin_username}}', password: '{{admin_password}}' },
  expected_status: 200, expect_json: [{ path: 'token', exists: true }], save: { adminToken: 'token' },
  description: 'administrator login', text: 'Sign in as the administrator', expected: 'The sign-in is accepted.',
};
const OP = { authorization: 'Bearer {{token}}' };
const AD = { authorization: 'Bearer {{adminToken}}' };

/** The checks every refusal gets: the stable code and the exact sentence the application gives. */
const says = (code: string, message: string, more: Array<Record<string, unknown>> = []) => [
  { path: 'error.code', equals: code }, { path: 'error.message', equals: message }, ...more,
];

/** The application's own clock, read to name a list that belongs to this run only (saved views and choices are per person). */
const CLOCK: Step = {
  action: 'request', method: 'GET', url: '{{api}}/api/v1/ux/clock', headers: OP, expected_status: 200,
  expect_json: [{ path: 'epochMs', min: 1 }, { path: 'utc', exists: true }], save: { fnb_now: 'epochMs' },
  description: 'read the application clock to name a list that belongs to this run',
  text: 'Read the application\'s clock, to give this run\'s list a name no other run uses',
  expected: 'The application tells the time.',
};

const C: CaseDef[] = [];

/* ------------------------------------------------------------------------------------------------------------------ */
/* onboarding-journey                                                                                                 */
/* ------------------------------------------------------------------------------------------------------------------ */

const STEPS = '{{api}}/api/v1/onboarding-journey/steps';
const STEP_TITLE = 'TE-FNB tour step {{rand}}-{{ts}}';
const STEP_TITLE_2 = 'TE-FNB tour step renamed {{rand}}-{{ts}}';
const STEP_BODY = 'A temporary step written by an automated check; it is removed straight away.';
const TOUR_FORBIDDEN = 'Changing the Onboarding Journey needs the Manage tenant configuration permission (admin:tenant).';
const STEP_GONE = 'That onboarding step is not in the catalogue any more. Reload the list.';

C.push({
  key: 'SB-FN-B-ONBOARDING-STEP-ADD-CHANGE-REMOVE',
  name: 'A step added to the guided tour can be read, moved from the short tour to the long tour and removed again',
  objective: 'Check that the administrator can add a step to the guided tour for new users, read it back, move it from the short tour to the long tour, and remove it, after which the application says the step no longer exists.',
  description:
    'As the administrator: POST /api/v1/onboarding-journey/steps {title, body, targetPage "overview", targetSelector ".opsc-brand-mark", variant "short"} answers 201 { data: step } with an obs_ id; GET /steps/:id returns it; PATCH /steps/:id {title, variant "long"} returns the changed step with the body untouched; GET /steps?variant=short no longer lists it while ?variant=long does (listSteps keeps "both" and the asked variant); DELETE /steps/:id answers { data: { deleted: true, id } }; GET /steps/:id then answers 404 not_found "That onboarding step was not found." Cleanup deletes the step (200 or 404) and confirms 404. Source: modules/registerOnboardingJourney.ts, modules/onboardingJourney.ts (normaliseStepInput, createStep, updateStep, deleteStep, getStep).',
  suiteKey: SB_NEW_API_B_SUITE.key, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running and the administrator can sign in. The tour catalogue is filled with its starter steps the first time it is read, so it is never empty.',
  steps: [
    ADMIN_LOGIN,
    { action: 'request', method: 'POST', url: STEPS, headers: AD,
      body: { title: STEP_TITLE, body: STEP_BODY, targetPage: 'overview', targetSelector: '.opsc-brand-mark', variant: 'short' },
      expected_status: 201,
      expect_json: [{ path: 'data.id', matches: '^obs_' }, { path: 'data.title', equals: STEP_TITLE }, { path: 'data.variant', equals: 'short' },
        { path: 'data.targetPage', equals: 'overview' }, { path: 'data.sortOrder', min: 1 }],
      save: { fnb_step_id: 'data.id' },
      description: 'add a tour step for the short tour', text: 'Add a step to the short guided tour, with a title unique to this run',
      expected: 'The step is added and given its own identity, in the short tour.', testData: 'Title "TE-FNB tour step" plus this run\'s mark; it points at the brand mark on the Overview page.' },
    { action: 'request', method: 'GET', url: `${STEPS}/{{fnb_step_id}}`, headers: AD, expected_status: 200,
      expect_json: [{ path: 'data.id', equals: '{{fnb_step_id}}' }, { path: 'data.title', equals: STEP_TITLE }, { path: 'data.body', equals: STEP_BODY }],
      description: 'read the step back', text: 'Open the step just added', expected: 'It has the title and text it was given.' },
    { action: 'request', method: 'PATCH', url: `${STEPS}/{{fnb_step_id}}`, headers: AD, body: { title: STEP_TITLE_2, variant: 'long' }, expected_status: 200,
      expect_json: [{ path: 'data.title', equals: STEP_TITLE_2 }, { path: 'data.variant', equals: 'long' }, { path: 'data.body', equals: STEP_BODY }, { path: 'data.updatedAt', exists: true }],
      description: 'rename the step and move it to the long tour', text: 'Give the step a new title and move it to the long tour',
      expected: 'The new title and tour are saved; the step text is unchanged.' },
    { action: 'request', method: 'GET', url: `${STEPS}?variant=short`, headers: AD, expected_status: 200,
      expect_json: [{ path: 'data', min_length: 1 }], expected_body_not_contains: '{{fnb_step_id}}',
      description: 'the short tour no longer holds the step', text: 'List the steps of the short tour', expected: 'The moved step is not among them.' },
    { action: 'request', method: 'GET', url: `${STEPS}?variant=long`, headers: AD, expected_status: 200,
      expect_json: [{ path: 'data', some: { id: '{{fnb_step_id}}', variant: 'long' } }],
      description: 'the long tour holds the step', text: 'List the steps of the long tour', expected: 'The moved step is among them.' },
    { action: 'request', method: 'DELETE', url: `${STEPS}/{{fnb_step_id}}`, headers: AD, expected_status: 200,
      expect_json: [{ path: 'data.deleted', equals: true }, { path: 'data.id', equals: '{{fnb_step_id}}' }],
      description: 'remove the step', text: 'Remove the step', expected: 'The application confirms the step was removed.' },
    { action: 'request', method: 'GET', url: `${STEPS}/{{fnb_step_id}}`, headers: AD, expected_status: 404,
      expect_json: says('not_found', 'That onboarding step was not found.'),
      description: 'the removed step is gone', text: 'Try to open the removed step', expected: 'The application says the step was not found.' },
  ],
  cleanupSteps: [
    { action: 'request', method: 'DELETE', url: `${STEPS}/{{fnb_step_id}}`, headers: AD, skip_if_missing: ['fnb_step_id'], expected_status: [200, 404],
      description: 'remove the case-owned tour step', text: 'Remove the tour step this test added', expected: 'It is removed, or was already gone.' },
    { action: 'request', method: 'GET', url: `${STEPS}/{{fnb_step_id}}`, headers: AD, skip_if_missing: ['fnb_step_id'], expected_status: 404,
      description: 'verify the tour step is gone', text: 'Check that the step can no longer be opened', expected: 'The application reports there is nothing there.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'auth-required', 'administrator', 'onboarding-journey', 'lifecycle'],
  dataProfile: { profile: 'synthetic', data: 'One tour step whose title is unique to this run; renamed once, then removed.', source: 'generated at run time' },
  expected: 'The step is added, read back, renamed and moved to the long tour, then removed and reported as not found.',
  commonFailureCauses: 'The administrator session was refused; the tour catalogue lost its database; the variant filter of the step list changed.',
});

C.push({
  key: 'SB-FN-B-ONBOARDING-STEP-REFUSALS',
  name: 'The guided tour refuses an operator\'s add, change, removal and settings save, an over-long or unknown-kind step and changes to a step that does not exist',
  objective: 'Make sure only the administrator may add, change or remove a step of the guided tour or save its settings, that a step with an over-long title or an unknown kind of tour is refused with the fields named, and that changing, opening or removing a step that does not exist is refused with a plain reason.',
  description:
    'Operator: POST /api/v1/onboarding-journey/steps {}, PATCH /steps/does-not-exist {}, DELETE /steps/does-not-exist and PUT /api/v1/onboarding-journey/settings {} each answer 403 forbidden "Changing the Onboarding Journey needs the Manage tenant configuration permission (admin:tenant)." (admin() runs before any input check; an empty body or a missing id changes nothing even if the check is broken). Administrator: POST with a 121-character title and variant "medium" answers 422 validation_failed "Check the highlighted fields." with fields.title too_long and fields.variant invalid (TITLE_MAX 120); PATCH /steps/does-not-exist {move:"sideways"} answers 422 "move must be up or down." (fields.move invalid) and {} answers 422 "Nothing to change." — both refused before the step is looked up; PATCH {title} and DELETE on /steps/does-not-exist answer 404 not_found "That onboarding step is not in the catalogue any more. Reload the list."; GET /steps/does-not-exist answers 404 "That onboarding step was not found." Nothing is created. Source: modules/registerOnboardingJourney.ts, modules/onboardingJourney.ts.',
  suiteKey: SB_NEW_API_B_SUITE.key, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running; the operator and the administrator can sign in. Every change sent here is refused, so the tour is not changed.',
  steps: [
    OPERATOR_LOGIN,
    { action: 'request', method: 'POST', url: STEPS, headers: OP, body: {}, expected_status: 403,
      expect_json: says('forbidden', TOUR_FORBIDDEN),
      description: 'an operator may not add a tour step', text: 'As the operator, try to add an empty tour step',
      expected: 'The application refuses: changing the tour needs the tenant configuration permission.' },
    { action: 'request', method: 'PATCH', url: `${STEPS}/does-not-exist`, headers: OP, body: {}, expected_status: 403,
      expect_json: says('forbidden', TOUR_FORBIDDEN),
      description: 'an operator may not change a tour step', text: 'As the operator, try to change a step that does not exist, sending nothing to change',
      expected: 'The application refuses: changing the tour needs the tenant configuration permission.' },
    { action: 'request', method: 'DELETE', url: `${STEPS}/does-not-exist`, headers: OP, expected_status: 403,
      expect_json: says('forbidden', TOUR_FORBIDDEN),
      description: 'an operator may not remove a tour step', text: 'As the operator, try to remove a step that does not exist',
      expected: 'The application refuses: changing the tour needs the tenant configuration permission.' },
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/onboarding-journey/settings', headers: OP, body: {}, expected_status: 403,
      expect_json: says('forbidden', TOUR_FORBIDDEN),
      description: 'an operator may not save the tour settings', text: 'As the operator, try to save the tour settings, sending nothing to change',
      expected: 'The application refuses: changing the tour needs the tenant configuration permission.' },
    ADMIN_LOGIN,
    { action: 'request', method: 'POST', url: STEPS, headers: AD,
      body: { title: 'T'.repeat(121), body: 'Some text', targetPage: 'overview', targetSelector: '.opsc-brand-mark', variant: 'medium' },
      expected_status: 422,
      expect_json: says('validation_failed', 'Check the highlighted fields.', [{ path: 'error.fields.title', equals: 'too_long' }, { path: 'error.fields.variant', equals: 'invalid' }, { path: 'error.fields.body', exists: false }]),
      description: 'a step with a 121-character title and an unknown tour kind is refused',
      text: 'As the administrator, try to add a step whose title is too long and whose tour kind is "medium"',
      expected: 'The application refuses and names the title (too long) and the tour kind (not valid), not the text.',
      testData: 'A title of 121 letters (the limit is 120); tour kind "medium" (only short, long or both exist).' },
    { action: 'request', method: 'PATCH', url: `${STEPS}/does-not-exist`, headers: AD, body: { move: 'sideways' }, expected_status: 422,
      expect_json: says('validation_failed', 'move must be up or down.', [{ path: 'error.fields.move', equals: 'invalid' }]),
      description: 'a move that is neither up nor down is refused', text: 'Try to move a step "sideways"', expected: 'The application refuses: a step moves up or down only.' },
    { action: 'request', method: 'PATCH', url: `${STEPS}/does-not-exist`, headers: AD, body: {}, expected_status: 422,
      expect_json: says('validation_failed', 'Nothing to change.'),
      description: 'a change with nothing in it is refused', text: 'Send a change to a step that changes nothing', expected: 'The application refuses: there is nothing to change.' },
    { action: 'request', method: 'PATCH', url: `${STEPS}/does-not-exist`, headers: AD, body: { title: 'A new title' }, expected_status: 404,
      expect_json: says('not_found', STEP_GONE),
      description: 'renaming a step that does not exist is refused', text: 'Try to rename a step that does not exist',
      expected: 'The application says the step is not in the catalogue any more and asks to reload the list.' },
    { action: 'request', method: 'GET', url: `${STEPS}/does-not-exist`, headers: AD, expected_status: 404,
      expect_json: says('not_found', 'That onboarding step was not found.'),
      description: 'opening a step that does not exist', text: 'Try to open a step that does not exist', expected: 'The application says the step was not found.' },
    { action: 'request', method: 'DELETE', url: `${STEPS}/does-not-exist`, headers: AD, expected_status: 404,
      expect_json: says('not_found', STEP_GONE),
      description: 'removing a step that does not exist', text: 'Try to remove a step that does not exist',
      expected: 'The application says the step is not in the catalogue any more.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'auth-required', 'administrator', 'onboarding-journey', 'negative', 'validation'],
  dataProfile: { profile: 'boundary', data: 'An empty step; a step with a 121-letter title and tour kind "medium"; changes to a step reference that does not exist; an empty settings save.', source: 'inline' },
  expected: 'Every attempt is refused with its own reason, and the tour is not changed.',
  flakinessNotes: 'KAN-1978: SB-FN-B-ONBOARDING-STEP-REFUSALS checks that a person who is not an administrator is refused on all four ways of changing the tour (add, change, remove, save settings).',
  commonFailureCauses: 'A wording change in onboardingJourney.ts; the operator was given the tenant configuration permission.',
});

const PROGRESS = '{{api}}/api/v1/onboarding-journey/progress';

C.push({
  key: 'SB-FN-B-ONBOARDING-OWN-PROGRESS',
  name: 'A person\'s own place in the guided tour is saved, finished and reset, and a made-up tour status is refused',
  objective: 'Check that a person can record that they started the long guided tour, then finished it without losing the time they started, that a made-up status is refused, and that resetting brings them back to "not started". Their earlier status is put back at the end.',
  description:
    'As the lane operator: GET /api/v1/onboarding-journey/progress (save the current status); PUT {status "in_progress", variant "long"} returns status, variant and a startedAt with no completedAt; PUT {status "completed", completedStepIds [2 ids]} keeps the same startedAt (ON CONFLICT … COALESCE(started_at)), sets completedAt and stores both ids; PUT {status "finished"} answers 422 validation_failed "Check the highlighted fields." with fields.status invalid; POST /progress/reset answers { data: { deleted: true } }; GET then answers status "not_started", variant null, startedAt null and no completed steps (toProgress of no row). Cleanup PUTs the status read at the start back (variant null, no current step). Progress is per person and the operator is lent to this run only. Source: modules/registerOnboardingJourney.ts, modules/onboardingJourney.ts (normaliseProgressInput, putProgress, resetProgress), apps/web/public/js/onboarding-journey-bind.js (what the console does with each status).',
  suiteKey: SB_NEW_API_B_SUITE.key, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running and the operator can sign in.',
  steps: [
    OPERATOR_LOGIN,
    { action: 'request', method: 'GET', url: PROGRESS, headers: OP, expected_status: 200,
      expect_json: [{ path: 'data.status', matches: '^(not_started|in_progress|completed|skipped)$' }, { path: 'data.completedStepIds', exists: true }],
      save: { fnb_prev_status: 'data.status' },
      description: 'read the operator\'s current tour progress', text: 'Read where the operator is in the guided tour now', expected: 'One of the four tour statuses comes back; it is kept to put back at the end.' },
    { action: 'request', method: 'PUT', url: PROGRESS, headers: OP, body: { status: 'in_progress', variant: 'long', currentStepId: null, completedStepIds: [] }, expected_status: 200,
      expect_json: [{ path: 'data.status', equals: 'in_progress' }, { path: 'data.variant', equals: 'long' }, { path: 'data.startedAt', exists: true }, { path: 'data.completedAt', exists: false }],
      save: { fnb_started: 'data.startedAt' },
      description: 'start the long tour', text: 'Record that the operator started the long tour', expected: 'The tour is in progress, with a start time and no finish time.' },
    { action: 'request', method: 'PUT', url: PROGRESS, headers: OP, body: { status: 'completed', variant: 'long', currentStepId: null, completedStepIds: ['te-fnb-step-a', 'te-fnb-step-b'] }, expected_status: 200,
      expect_json: [{ path: 'data.status', equals: 'completed' }, { path: 'data.startedAt', equals: '{{fnb_started}}' }, { path: 'data.completedAt', exists: true },
        { path: 'data.completedStepIds', min_length: 2 }, { path: 'data.completedStepIds', max_length: 2 }],
      description: 'finish the tour; the start time is kept', text: 'Record that the operator finished the tour after two steps',
      expected: 'The tour is completed, has a finish time, still has the same start time and lists the two steps.' },
    { action: 'request', method: 'PUT', url: PROGRESS, headers: OP, body: { status: 'finished' }, expected_status: 422,
      expect_json: says('validation_failed', 'Check the highlighted fields.', [{ path: 'error.fields.status', equals: 'invalid' }]),
      description: 'a made-up status is refused', text: 'Try to record the made-up status "finished"', expected: 'The application refuses and names the status.' },
    { action: 'request', method: 'POST', url: `${PROGRESS}/reset`, headers: OP, expected_status: 200,
      expect_json: [{ path: 'data.deleted', equals: true }],
      description: 'reset the tour', text: 'Reset the operator\'s tour', expected: 'The application confirms the progress was cleared.' },
    { action: 'request', method: 'GET', url: PROGRESS, headers: OP, expected_status: 200,
      expect_json: [{ path: 'data.status', equals: 'not_started' }, { path: 'data.variant', exists: false }, { path: 'data.startedAt', exists: false }, { path: 'data.completedStepIds', max_length: 0 }],
      description: 'after the reset the tour has not started', text: 'Read the operator\'s tour progress again', expected: 'It says "not started", with no tour kind, no start time and no finished steps.' },
  ],
  cleanupSteps: [
    { action: 'request', method: 'PUT', url: PROGRESS, headers: OP, skip_if_missing: ['fnb_prev_status'],
      body: { status: '{{fnb_prev_status}}', variant: null, currentStepId: null, completedStepIds: [] }, expected_status: 200,
      description: 'put the operator\'s earlier tour status back', text: 'Put back the tour status the operator had before this test', expected: 'The earlier status is saved again.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'auth-required', 'onboarding-journey', 'lifecycle', 'negative'],
  dataProfile: { profile: 'synthetic', data: 'The operator\'s own tour progress: started, finished with two made-up step names, a refused status, then reset.', source: 'inline; the status found at the start is put back' },
  expected: 'Progress is saved, finished with the start time kept, refuses a made-up status, and resets to not started.',
  commonFailureCauses: 'The start time is overwritten when the tour is finished; the progress table is unavailable.',
});

/* ------------------------------------------------------------------------------------------------------------------ */
/* user-prefs                                                                                                         */
/* ------------------------------------------------------------------------------------------------------------------ */

const VIEWS = '{{api}}/api/v1/user-prefs/lists/te-fnb-views.{{fnb_now}}/views';
const VIEW_NAME = 'TE FNB open items {{rand}}';
const VIEW_NAME_2 = 'TE FNB held items {{rand}}';

C.push({
  key: 'SB-FN-B-LIST-VIEW-SAVE-RENAME-REMOVE',
  name: 'A saved view of a list can be stored, renamed, made the default and removed by the person who saved it',
  objective: 'Check that a person can save a named view of a list with a search, a filter, a sort order and chosen columns, read it back exactly, rename it and make it the view that opens first, and remove it, after which the application says there is no such view.',
  description:
    'As the lane operator, on a list key unique to this run (te-fnb-views.<application clock ms>; saved views are per person and the operator is lent to one run at a time): POST /api/v1/user-prefs/lists/:listKey/views {name, definition {q, filters [{col status, op in, value [open, held]}], sort, columns, pageSize 25}} answers 201 { data: view } with a ulv_ id and isDefault false; GET …/views/:id returns the same definition; PATCH {name, isDefault true} keeps the definition; GET …/views lists exactly this one view, as the default; DELETE answers { data: { deleted: true, id } }; GET …/views/:id then answers 404 not_found "There is no such saved view." Cleanup deletes the view (200 or 404) and confirms 404. Source: modules/registerUserListPrefs.ts, modules/userListPrefs.ts (normaliseViewInput, normaliseDefinition, createView, updateView, deleteView).',
  suiteKey: SB_NEW_API_B_SUITE.key, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running and the operator can sign in. Saved views belong to the person who saved them, and the list name used is new for every run.',
  steps: [
    OPERATOR_LOGIN,
    CLOCK,
    { action: 'request', method: 'POST', url: VIEWS, headers: OP,
      body: { name: VIEW_NAME, definition: { q: 'invoice', filters: [{ col: 'status', op: 'in', value: ['open', 'held'] }], sort: [{ key: 'createdAt', dir: 'desc' }], columns: ['name', 'status', 'createdAt'], pageSize: 25 } },
      expected_status: 201,
      expect_json: [{ path: 'data.id', matches: '^ulv_' }, { path: 'data.listKey', equals: 'te-fnb-views.{{fnb_now}}' }, { path: 'data.name', equals: VIEW_NAME },
        { path: 'data.isDefault', equals: false }, { path: 'data.definition.filters.0.op', equals: 'in' }, { path: 'data.definition.pageSize', equals: 25 }],
      save: { fnb_view_id: 'data.id' },
      description: 'save a view of the list', text: 'Save a view of the list: search "invoice", status open or held, newest first, three columns, 25 rows a page',
      expected: 'The view is saved under its name, not as the default.', testData: 'View name "TE FNB open items" plus this run\'s mark.' },
    { action: 'request', method: 'GET', url: `${VIEWS}/{{fnb_view_id}}`, headers: OP, expected_status: 200,
      expect_json: [{ path: 'data.name', equals: VIEW_NAME }, { path: 'data.definition.q', equals: 'invoice' }, { path: 'data.definition.columns', min_length: 3 }, { path: 'data.definition.columns', max_length: 3 }, { path: 'data.definition.sort.0.dir', equals: 'desc' }],
      description: 'read the view back', text: 'Open the saved view', expected: 'It holds the same search, columns and sort order.' },
    { action: 'request', method: 'PATCH', url: `${VIEWS}/{{fnb_view_id}}`, headers: OP, body: { name: VIEW_NAME_2, isDefault: true }, expected_status: 200,
      expect_json: [{ path: 'data.name', equals: VIEW_NAME_2 }, { path: 'data.isDefault', equals: true }, { path: 'data.definition.q', equals: 'invoice' }],
      description: 'rename the view and make it the default', text: 'Rename the view and make it the one that opens first', expected: 'The new name and the default mark are saved; the search is unchanged.' },
    { action: 'request', method: 'GET', url: VIEWS, headers: OP, expected_status: 200,
      expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', max_length: 1 }, { path: 'data.0.id', equals: '{{fnb_view_id}}' }, { path: 'data.0.isDefault', equals: true }],
      description: 'the list has exactly this view, as the default', text: 'List the saved views of this list', expected: 'There is exactly one, this view, marked as the default.' },
    { action: 'request', method: 'DELETE', url: `${VIEWS}/{{fnb_view_id}}`, headers: OP, expected_status: 200,
      expect_json: [{ path: 'data.deleted', equals: true }, { path: 'data.id', equals: '{{fnb_view_id}}' }],
      description: 'remove the view', text: 'Remove the saved view', expected: 'The application confirms it was removed.' },
    { action: 'request', method: 'GET', url: `${VIEWS}/{{fnb_view_id}}`, headers: OP, expected_status: 404,
      expect_json: says('not_found', 'There is no such saved view.'),
      description: 'the removed view is gone', text: 'Try to open the removed view', expected: 'The application says there is no such saved view.' },
  ],
  cleanupSteps: [
    { action: 'request', method: 'DELETE', url: `${VIEWS}/{{fnb_view_id}}`, headers: OP, skip_if_missing: ['fnb_now', 'fnb_view_id'], expected_status: [200, 404],
      description: 'remove the case-owned saved view', text: 'Remove the view this test saved', expected: 'It is removed, or was already gone.' },
    { action: 'request', method: 'GET', url: `${VIEWS}/{{fnb_view_id}}`, headers: OP, skip_if_missing: ['fnb_now', 'fnb_view_id'], expected_status: 404,
      description: 'verify the saved view is gone', text: 'Check that the view can no longer be opened', expected: 'The application reports there is nothing there.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'auth-required', 'user-prefs', 'saved-views', 'lifecycle'],
  dataProfile: { profile: 'synthetic', data: 'One saved view (search, one filter, one sort, three columns, 25 rows a page) of a list whose name is unique to this run.', source: 'generated at run time' },
  expected: 'The view is saved, read back, renamed, made the default, listed alone, removed and then reported as not found.',
  commonFailureCauses: 'The operator signed in with an API key instead of a session (saved views need a session); the saved-view table is unavailable.',
});

C.push({
  key: 'SB-FN-B-LIST-VIEW-ONE-DEFAULT',
  name: 'Only one saved view of a list opens by default, and a view name cannot be used twice in other letter case',
  objective: 'Check that when a person marks a second saved view of the same list as the one that opens first, the first view loses that mark, and that saving another view under an existing name written in different capitals is refused with the name quoted.',
  description:
    'As the lane operator, on a list key unique to this run: POST …/views view A {isDefault true}, then view B {isDefault true} (createView demotes the earlier default, demoteDefaults); GET view A answers isDefault false; GET …/views answers two views with B first (ORDER BY is_default DESC) and A not default; POST a third view whose name is A\'s in other capitals answers 409 duplicate_view \'You already have a view called "<name>" for this list.\' with fields.name duplicate (unique index on lower(name), migration 116). Cleanup deletes both views and confirms the list of views is empty. Source: modules/userListPrefs.ts, db/migrations/116_user_list_prefs.sql.',
  suiteKey: SB_NEW_API_B_SUITE.key, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running and the operator can sign in. The list name used is new for every run.',
  steps: [
    OPERATOR_LOGIN,
    CLOCK,
    { action: 'request', method: 'POST', url: VIEWS, headers: OP, body: { name: 'TE FNB first {{rand}}', definition: { q: 'first' }, isDefault: true }, expected_status: 201,
      expect_json: [{ path: 'data.id', matches: '^ulv_' }, { path: 'data.isDefault', equals: true }], save: { fnb_view_a: 'data.id' },
      description: 'save view A as the default', text: 'Save a first view and make it the one that opens first', expected: 'It is saved as the default.' },
    { action: 'request', method: 'POST', url: VIEWS, headers: OP, body: { name: 'TE FNB second {{rand}}', definition: { q: 'second' }, isDefault: true }, expected_status: 201,
      expect_json: [{ path: 'data.id', matches: '^ulv_' }, { path: 'data.isDefault', equals: true }], save: { fnb_view_b: 'data.id' },
      description: 'save view B as the default', text: 'Save a second view of the same list, also as the one that opens first', expected: 'It is saved as the default.' },
    { action: 'request', method: 'GET', url: `${VIEWS}/{{fnb_view_a}}`, headers: OP, expected_status: 200,
      expect_json: [{ path: 'data.isDefault', equals: false }, { path: 'data.definition.q', equals: 'first' }],
      description: 'view A is no longer the default', text: 'Open the first view again', expected: 'It is no longer the default.' },
    { action: 'request', method: 'GET', url: VIEWS, headers: OP, expected_status: 200,
      expect_json: [{ path: 'data', min_length: 2 }, { path: 'data', max_length: 2 }, { path: 'data.0.id', equals: '{{fnb_view_b}}' }, { path: 'data', some: { id: '{{fnb_view_a}}', isDefault: false } }],
      description: 'the default view is listed first and only once', text: 'List the saved views of this list', expected: 'Two views; the second one comes first as the default, the first one is not the default.' },
    { action: 'request', method: 'POST', url: VIEWS, headers: OP, body: { name: 'te fnb FIRST {{rand}}', definition: { q: 'copy' } }, expected_status: 409,
      expect_json: says('duplicate_view', 'You already have a view called "te fnb FIRST {{rand}}" for this list.', [{ path: 'error.fields.name', equals: 'duplicate' }]),
      description: 'a name already used, in other capitals, is refused', text: 'Try to save another view under the first view\'s name written in different capitals',
      expected: 'The application refuses and quotes the name already in use.' },
  ],
  cleanupSteps: [
    { action: 'request', method: 'DELETE', url: `${VIEWS}/{{fnb_view_a}}`, headers: OP, skip_if_missing: ['fnb_now', 'fnb_view_a'], expected_status: [200, 404],
      description: 'remove saved view A', text: 'Remove the first view', expected: 'It is removed, or was already gone.' },
    { action: 'request', method: 'DELETE', url: `${VIEWS}/{{fnb_view_b}}`, headers: OP, skip_if_missing: ['fnb_now', 'fnb_view_b'], expected_status: [200, 404],
      description: 'remove saved view B', text: 'Remove the second view', expected: 'It is removed, or was already gone.' },
    { action: 'request', method: 'GET', url: VIEWS, headers: OP, skip_if_missing: ['fnb_now'], expected_status: 200, expect_json: [{ path: 'data', max_length: 0 }],
      description: 'verify no saved view of this run\'s list is left', text: 'Check that this run\'s list has no saved views left', expected: 'The list of saved views is empty.' },
  ],
  timeoutSeconds: 30,
  atomicityNote: { reason: 'tests-interaction', detail: 'Two saved views of the same list are created on purpose: the check is that marking the second as the default takes the mark away from the first.' },
  tags: ['integration', 'sand-bench', 'api', 'auth-required', 'user-prefs', 'saved-views', 'negative'],
  dataProfile: { profile: 'synthetic', data: 'Two saved views of a list unique to this run, then a refused third view named like the first in other capitals.', source: 'generated at run time' },
  expected: 'The second default takes the mark from the first, and a name reused in other capitals is refused.',
  commonFailureCauses: 'The default mark is not taken from the earlier view; name uniqueness started to depend on letter case.',
});

const PREFS = '{{api}}/api/v1/user-prefs/lists/te-fnb-prefs.{{fnb_now}}';

C.push({
  key: 'SB-FN-B-LIST-CHOICE-SAVE-REPLACE-RESET',
  name: 'A person\'s columns, sort and page size for a list are saved, replaced as a whole and reset to the defaults',
  objective: 'Check that a person\'s chosen columns, sort order and page size for a list are saved, that saving again replaces the whole choice rather than merging it, and that resetting brings the list back to its defaults, after which a second reset is refused because nothing is saved.',
  description:
    'As the lane operator, on a list key unique to this run: GET /api/v1/user-prefs/lists/:listKey answers { data: null }; PUT {columns, sort, pageSize 50} answers 201 (created); PUT {pageSize 10} answers 200 with columns null and an empty sort ("PUT replaces the whole row"); GET /user-prefs/lists includes the list with pageSize 10; DELETE answers { data: { deleted: true, listKey } }; a second DELETE answers 404 not_found "There is no saved choice for this list to reset."; GET answers { data: null } again. Cleanup deletes the choice (200 or 404). Source: modules/registerUserListPrefs.ts, modules/userListPrefs.ts (normalisePrefsInput, putPrefs, deletePrefs, getPrefs).',
  suiteKey: SB_NEW_API_B_SUITE.key, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running and the operator can sign in. The list name used is new for every run.',
  steps: [
    OPERATOR_LOGIN,
    CLOCK,
    { action: 'request', method: 'GET', url: PREFS, headers: OP, expected_status: 200,
      expect_json: [{ path: 'data', exists: false }], expected_body_contains: '"data":null',
      description: 'nothing is saved for the new list yet', text: 'Read the saved choice for this run\'s list', expected: 'Nothing is saved yet; the list would use its defaults.' },
    { action: 'request', method: 'PUT', url: PREFS, headers: OP, body: { columns: ['name', 'status'], sort: [{ key: 'name', dir: 'asc' }], pageSize: 50 }, expected_status: 201,
      expect_json: [{ path: 'data.listKey', equals: 'te-fnb-prefs.{{fnb_now}}' }, { path: 'data.columns', min_length: 2 }, { path: 'data.sort.0.dir', equals: 'asc' }, { path: 'data.pageSize', equals: 50 }],
      description: 'save columns, sort and page size', text: 'Save two columns, sorted by name, 50 rows a page', expected: 'The choice is saved for the first time.' },
    { action: 'request', method: 'PUT', url: PREFS, headers: OP, body: { pageSize: 10 }, expected_status: 200,
      expect_json: [{ path: 'data.pageSize', equals: 10 }, { path: 'data.columns', exists: false }, { path: 'data.sort', max_length: 0 }],
      description: 'saving again replaces the whole choice', text: 'Save again with only a page size of 10', expected: 'The page size is 10 and the columns and sort go back to the defaults.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/user-prefs/lists', headers: OP, expected_status: 200,
      expect_json: [{ path: 'data', some: { listKey: 'te-fnb-prefs.{{fnb_now}}', pageSize: 10 } }],
      description: 'the list appears among the person\'s saved choices', text: 'List every list the operator has saved a choice for', expected: 'This run\'s list is there, with 10 rows a page.' },
    { action: 'request', method: 'DELETE', url: PREFS, headers: OP, expected_status: 200,
      expect_json: [{ path: 'data.deleted', equals: true }, { path: 'data.listKey', equals: 'te-fnb-prefs.{{fnb_now}}' }],
      description: 'reset the list to its defaults', text: 'Reset the list to its defaults', expected: 'The application confirms the saved choice was removed.' },
    { action: 'request', method: 'DELETE', url: PREFS, headers: OP, expected_status: 404,
      expect_json: says('not_found', 'There is no saved choice for this list to reset.'),
      description: 'a second reset is refused', text: 'Reset the same list again', expected: 'The application says there is no saved choice to reset.' },
    { action: 'request', method: 'GET', url: PREFS, headers: OP, expected_status: 200,
      expect_json: [{ path: 'data', exists: false }], expected_body_contains: '"data":null',
      description: 'the list is back to its defaults', text: 'Read the saved choice once more', expected: 'Nothing is saved any more.' },
  ],
  cleanupSteps: [
    { action: 'request', method: 'DELETE', url: PREFS, headers: OP, skip_if_missing: ['fnb_now'], expected_status: [200, 404],
      description: 'remove the case-owned list choice', text: 'Remove the choice this test saved', expected: 'It is removed, or was already gone.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'auth-required', 'user-prefs', 'list-choices', 'lifecycle'],
  dataProfile: { profile: 'synthetic', data: 'Columns name and status, sorted by name, 50 rows a page; then only 10 rows a page; for a list whose name is unique to this run.', source: 'generated at run time' },
  expected: 'The choice is saved, replaced as a whole, listed, reset, refused a second reset, and reads as nothing saved.',
  commonFailureCauses: 'Saving again merges with the earlier choice instead of replacing it; the reset no longer reports that nothing was saved.',
});

const REFUSED_LIST = '{{api}}/api/v1/user-prefs/lists/te-fnb-refused';

C.push({
  key: 'SB-FN-B-LIST-PREFS-REFUSALS',
  name: 'Saved list choices and views refuse a malformed list name, an empty column list, an impossible page size and unknown settings',
  objective: 'Make sure the application refuses, with a plain reason each time, a list name written in capitals, a choice with no column at all, a page size of a thousand rows, a setting it does not know, a filter it cannot apply and an empty change, and that nothing was saved afterwards.',
  description:
    'As the lane operator: GET /api/v1/user-prefs/lists/Not-A-Key answers 422 validation_failed "A list key is a short lower-case token such as data-responder.all-stubs." (fields.listKey invalid); on te-fnb-refused, PUT {columns: []} answers 422 "A list cannot be saved with no column at all." (fields.columns empty), PUT {pageSize 1000} answers 422 "pageSize must be a whole number from 5 to 500." and PUT {colour} answers 422 "Check the highlighted fields." with fields.colour unknown_field; POST …/views with a filter op "like" answers 422 with fields.definition invalid_filter; PATCH …/views/does-not-exist {} answers 422 "Send at least one of name, definition or isDefault." (checked before the view is looked up); GET …/views/does-not-exist answers 404 "There is no such saved view."; GET te-fnb-refused then answers { data: null }. Cleanup removes a choice on te-fnb-refused should one have been saved by mistake (200 or 404). Source: modules/userListPrefs.ts.',
  suiteKey: SB_NEW_API_B_SUITE.key, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running and the operator can sign in. Every change sent here is refused.',
  steps: [
    OPERATOR_LOGIN,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/user-prefs/lists/Not-A-Key', headers: OP, expected_status: 422,
      expect_json: says('validation_failed', 'A list key is a short lower-case token such as data-responder.all-stubs.', [{ path: 'error.fields.listKey', equals: 'invalid' }]),
      description: 'a list name in capitals is refused', text: 'Ask for the saved choice of a list named "Not-A-Key"', expected: 'The application refuses: a list name is a short lower-case word.' },
    { action: 'request', method: 'PUT', url: REFUSED_LIST, headers: OP, body: { columns: [] }, expected_status: 422,
      expect_json: says('validation_failed', 'A list cannot be saved with no column at all.', [{ path: 'error.fields.columns', equals: 'empty' }]),
      description: 'a choice with no column is refused', text: 'Try to save a choice with no column at all', expected: 'The application refuses: a list needs at least one column.' },
    { action: 'request', method: 'PUT', url: REFUSED_LIST, headers: OP, body: { pageSize: 1000 }, expected_status: 422,
      expect_json: says('validation_failed', 'pageSize must be a whole number from 5 to 500.', [{ path: 'error.fields.pageSize', equals: 'invalid' }]),
      description: 'a page size of 1000 is refused', text: 'Try to show 1000 rows a page', expected: 'The application refuses: a page holds 5 to 500 rows.' },
    { action: 'request', method: 'PUT', url: REFUSED_LIST, headers: OP, body: { colour: 'blue' }, expected_status: 422,
      expect_json: says('validation_failed', 'Check the highlighted fields.', [{ path: 'error.fields.colour', equals: 'unknown_field' }]),
      description: 'an unknown setting is refused', text: 'Try to save a "colour" setting the list does not have', expected: 'The application refuses and names the unknown setting.' },
    { action: 'request', method: 'POST', url: `${REFUSED_LIST}/views`, headers: OP,
      body: { name: 'TE FNB bad filter {{rand}}', definition: { filters: [{ col: 'status', op: 'like', value: 'open' }] } }, expected_status: 422,
      expect_json: says('validation_failed', 'Check the highlighted fields.', [{ path: 'error.fields.definition', equals: 'invalid_filter' }]),
      description: 'a view with a filter the list cannot apply is refused', text: 'Try to save a view that filters with "like"', expected: 'The application refuses and points at the filter.' },
    { action: 'request', method: 'PATCH', url: `${REFUSED_LIST}/views/does-not-exist`, headers: OP, body: {}, expected_status: 422,
      expect_json: says('validation_failed', 'Send at least one of name, definition or isDefault.', [{ path: 'error.fields.body', equals: 'empty' }]),
      description: 'an empty change to a view is refused', text: 'Send a change to a view that changes nothing', expected: 'The application refuses and says what a change may hold.' },
    { action: 'request', method: 'GET', url: `${REFUSED_LIST}/views/does-not-exist`, headers: OP, expected_status: 404,
      expect_json: says('not_found', 'There is no such saved view.'),
      description: 'opening a view that does not exist', text: 'Try to open a saved view that does not exist', expected: 'The application says there is no such saved view.' },
    { action: 'request', method: 'GET', url: REFUSED_LIST, headers: OP, expected_status: 200,
      expect_json: [{ path: 'data', exists: false }], expected_body_contains: '"data":null',
      description: 'nothing was saved for the list', text: 'Read the saved choice of the list used above', expected: 'Nothing is saved.' },
  ],
  cleanupSteps: [
    { action: 'request', method: 'DELETE', url: REFUSED_LIST, headers: OP, skip_if_missing: ['token'], expected_status: [200, 404],
      description: 'remove a choice on the probe list in case a refused change was saved', text: 'Remove any choice saved for the probe list', expected: 'Nothing was there, or it is removed.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'auth-required', 'user-prefs', 'negative', 'validation'],
  dataProfile: { profile: 'boundary', data: 'A list name in capitals; an empty column list; 1000 rows a page; an unknown "colour" setting; a "like" filter; an empty change; a view that does not exist.', source: 'inline' },
  expected: 'Every attempt is refused with its own reason and nothing is saved.',
  commonFailureCauses: 'A wording change in userListPrefs.ts; the page-size limits changed.',
});

/* ------------------------------------------------------------------------------------------------------------------ */
/* list-boxes                                                                                                         */
/* ------------------------------------------------------------------------------------------------------------------ */

const SOURCE_FORMAT = '{{api}}/api/v1/list-boxes/sourceFormat';
const ITEM_GONE = 'That item is not in this list any more. Reload the list.';

C.push({
  key: 'SB-FN-B-LIST-BOX-SOURCE-FORMAT-REFUSALS',
  name: 'The Source format list refuses a format the application cannot read, several choices at once and changes to choices that do not exist',
  objective: 'Make sure the list of file formats offered when importing a schema cannot be given a format the application cannot read, cannot take several choices in one go, and refuses to rename, move or remove a choice that does not exist, each time with a plain reason and without changing the list.',
  description:
    'As the administrator: POST /api/v1/list-boxes/sourceFormat/items {value "yaml"} answers 422 validation_failed \'Source format cannot use the value "yaml". Choose one of: xsd, json, xml, flat.\' (fields.value invalid; allowedValues of LIST_BOXES); a JSON array body answers 422 one_item_only "Add one item at a time."; GET /list-boxes/noSuchList answers 404 not_found \'There is no list box called "noSuchList".\'; PATCH …/items/does-not-exist {move "sideways"} answers 422 "move must be up or down." and {} answers 422 "Nothing to change." (fields.label required), both before the item is looked up; PATCH {label} and DELETE on …/items/does-not-exist answer 404 "That item is not in this list any more. Reload the list."; GET /list-boxes/sourceFormat still answers the list with its items and without the refused label. Source: modules/registerListBoxes.ts, modules/listBoxes.ts (normaliseNewItem, updateListBoxItem, deleteListBoxItem, requireDefinition).',
  suiteKey: SB_NEW_API_B_SUITE.key, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running and the administrator can sign in. Every change sent here is refused, so the list is not changed.',
  steps: [
    ADMIN_LOGIN,
    { action: 'request', method: 'POST', url: `${SOURCE_FORMAT}/items`, headers: AD, body: { value: 'yaml', label: 'TE FNB YAML {{rand}}' }, expected_status: 422,
      expect_json: says('validation_failed', 'Source format cannot use the value "yaml". Choose one of: xsd, json, xml, flat.', [{ path: 'error.fields.value', equals: 'invalid' }]),
      description: 'a format the application cannot read is refused', text: 'Try to add "yaml" to the Source format list',
      expected: 'The application refuses and lists the formats it can read: xsd, json, xml, flat.' },
    { action: 'request', method: 'POST', url: `${SOURCE_FORMAT}/items`, headers: AD, body: [{ value: 'xml', label: 'TE FNB XML one' }, { value: 'xml', label: 'TE FNB XML two' }], expected_status: 422,
      expect_json: says('one_item_only', 'Add one item at a time.', [{ path: 'error.fields.item', equals: 'one_item_only' }]),
      description: 'several choices in one request are refused', text: 'Try to add two choices in one go', expected: 'The application refuses: choices are added one at a time.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/list-boxes/noSuchList', headers: AD, expected_status: 404,
      expect_json: says('not_found', 'There is no list box called "noSuchList".'),
      description: 'a list that does not exist', text: 'Ask for a list called "noSuchList"', expected: 'The application says there is no such list.' },
    { action: 'request', method: 'PATCH', url: `${SOURCE_FORMAT}/items/does-not-exist`, headers: AD, body: { move: 'sideways' }, expected_status: 422,
      expect_json: says('validation_failed', 'move must be up or down.', [{ path: 'error.fields.move', equals: 'invalid' }]),
      description: 'a move that is neither up nor down is refused', text: 'Try to move a choice "sideways"', expected: 'The application refuses: a choice moves up or down only.' },
    { action: 'request', method: 'PATCH', url: `${SOURCE_FORMAT}/items/does-not-exist`, headers: AD, body: {}, expected_status: 422,
      expect_json: says('validation_failed', 'Nothing to change.', [{ path: 'error.fields.label', equals: 'required' }]),
      description: 'a change with nothing in it is refused', text: 'Send a change that changes nothing', expected: 'The application refuses: there is nothing to change.' },
    { action: 'request', method: 'PATCH', url: `${SOURCE_FORMAT}/items/does-not-exist`, headers: AD, body: { label: 'TE FNB renamed {{rand}}' }, expected_status: 404,
      expect_json: says('not_found', ITEM_GONE),
      description: 'renaming a choice that does not exist', text: 'Try to rename a choice that does not exist', expected: 'The application says the choice is not in the list any more.' },
    { action: 'request', method: 'DELETE', url: `${SOURCE_FORMAT}/items/does-not-exist`, headers: AD, expected_status: 404,
      expect_json: says('not_found', ITEM_GONE),
      description: 'removing a choice that does not exist', text: 'Try to remove a choice that does not exist', expected: 'The application says the choice is not in the list any more.' },
    { action: 'request', method: 'GET', url: SOURCE_FORMAT, headers: AD, expected_status: 200,
      expect_json: [{ path: 'data.key', equals: 'sourceFormat' }, { path: 'data.name', equals: 'Source format' }, { path: 'data.items', min_length: 1 }, { path: 'data.allowedValues', some: { value: 'xml' } }],
      expected_body_not_contains: 'TE FNB YAML {{rand}}',
      description: 'the list still has its choices and not the refused one', text: 'Open the Source format list', expected: 'It still has its choices, and the refused "yaml" choice is not among them.' },
  ],
  timeoutSeconds: 30,
  atomicityNote: { reason: 'reads-baseline', detail: 'Reads the installed Source format list box (seeded on first read and never empty); every write sent is refused, so nothing is created or changed.' },
  tags: ['integration', 'sand-bench', 'api', 'auth-required', 'administrator', 'list-boxes', 'negative', 'validation'],
  dataProfile: { profile: 'boundary', data: 'The format "yaml"; two choices in one request; a list called "noSuchList"; changes to a choice reference that does not exist.', source: 'inline' },
  expected: 'Every attempt is refused with its own reason and the Source format list keeps its choices.',
  commonFailureCauses: 'A new readable format was added to the Source format list (the refusal lists the allowed formats word for word).',
});

/* ------------------------------------------------------------------------------------------------------------------ */
/* test-coverage                                                                                                      */
/* ------------------------------------------------------------------------------------------------------------------ */

const REPOS = '{{api}}/api/v1/test-coverage/repos';
const REPO_NAME = 'TE-FNB-REPO-{{rand}}-{{ts}}';
const REPO_NOTES = 'Registered by an automated check.';

/** Archive the case-owned repository with its current version (repositories are archived, never deleted). */
const archiveRepoCleanup = [
  { action: 'request', method: 'GET', url: `${REPOS}/{{fnb_repo_id}}`, headers: AD, skip_if_missing: ['fnb_repo_id'], expected_status: [200, 404],
    save: { fnb_repo_etag_now: 'etag' },
    description: 'read the current version of the case-owned repository', text: 'Read the current version of the repository this test registered', expected: 'Its current version is read.' },
  { action: 'request', method: 'POST', url: `${REPOS}/{{fnb_repo_id}}/archive`, headers: { ...AD, 'if-match': '{{fnb_repo_etag_now}}' },
    skip_if_missing: ['fnb_repo_id', 'fnb_repo_etag_now'], expected_status: [200, 404],
    description: 'archive the case-owned repository', text: 'Archive the repository this test registered', expected: 'It is archived (or already was).' },
  { action: 'request', method: 'GET', url: REPOS, headers: AD, skip_if_missing: ['fnb_repo_id'], expected_status: 200, expected_body_not_contains: '{{fnb_repo_id}}',
    description: 'verify the repository has left the working list', text: 'Check that the repository is no longer in the list of active repositories', expected: 'It is not listed.' },
];

const CREATE_REPO: Step = {
  action: 'request', method: 'POST', url: REPOS, headers: AD, body: { name: REPO_NAME, defaultBranch: 'main', notes: REPO_NOTES }, expected_status: 201,
  expect_json: [{ path: 'id', matches: '^tcgr_' }, { path: 'name', equals: REPO_NAME }, { path: 'status', equals: 'active' }, { path: 'defaultBranch', equals: 'main' }, { path: 'etag', exists: true }],
  expect_headers: [{ name: 'etag', exists: true }],
  save: { fnb_repo_id: 'id', fnb_repo_etag: 'etag' },
  description: 'register a repository', text: 'Register a code repository with a name unique to this run',
  expected: 'The repository is registered, active, with its own identity and version.', testData: 'Name "TE-FNB-REPO" plus this run\'s mark; branch main.',
};

C.push({
  key: 'SB-FN-B-COVERAGE-REPO-CHANGE-NEEDS-VERSION',
  name: 'A registered code repository can be changed only by someone holding its current version, and its name cannot be registered twice',
  objective: 'Check that a code repository registered for coverage tracking cannot be registered a second time under the same name in other capitals, and that its settings can be changed only by someone who says which version they saw: no version, a made-up one or an outdated one is refused.',
  description:
    'As the administrator: POST /api/v1/test-coverage/repos {name TE-FNB-REPO-…, defaultBranch main, notes} answers 201 with the repo (tcgr_ id, status active, etag, ETag header); POST with the same name in lower case answers 409 conflict "A repository named <name> is already registered." (unique on lower(name) while active, migration 101); PUT /repos/:id with no If-Match answers 412 precondition_failed "If-Match is required"; with a made-up version 412 "If-Match does not match the current resource version"; with the current etag 200 with the new branch and notes and a new etag; GET returns them; PUT with the first (now outdated) etag answers 412 again. Cleanup archives the repository with its current version and confirms it left the active list (repositories are archived, not deleted). Source: modules/registerTestCoverage.ts, modules/tcgStore.ts (normalizeRepoInput, createRepo, updateRepo, sameEtag).',
  suiteKey: SB_NEW_API_B_SUITE.key, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running and the administrator can sign in; coverage tracking is administrator-only.',
  steps: [
    ADMIN_LOGIN,
    CREATE_REPO,
    { action: 'request', method: 'POST', url: REPOS, headers: AD, body: { name: 'te-fnb-repo-{{rand}}-{{ts}}' }, expected_status: 409,
      expect_json: says('conflict', 'A repository named te-fnb-repo-{{rand}}-{{ts}} is already registered.'),
      description: 'the same name in other capitals is refused', text: 'Try to register the same name again in small letters', expected: 'The application refuses: that name is already registered.' },
    { action: 'request', method: 'PUT', url: `${REPOS}/{{fnb_repo_id}}`, headers: AD, body: { name: REPO_NAME, notes: 'Changed without a version.' }, expected_status: 412,
      expect_json: says('precondition_failed', 'If-Match is required'),
      description: 'a change without a version is refused', text: 'Try to change the repository without saying which version was seen', expected: 'The application refuses: the version is required.' },
    { action: 'request', method: 'PUT', url: `${REPOS}/{{fnb_repo_id}}`, headers: { ...AD, 'if-match': '"te-fnb-made-up-version"' }, body: { name: REPO_NAME, notes: 'Changed with a made-up version.' }, expected_status: 412,
      expect_json: says('precondition_failed', 'If-Match does not match the current resource version'),
      description: 'a change with a made-up version is refused', text: 'Try to change it with a made-up version', expected: 'The application refuses: the version does not match.' },
    { action: 'request', method: 'PUT', url: `${REPOS}/{{fnb_repo_id}}`, headers: { ...AD, 'if-match': '{{fnb_repo_etag}}' },
      body: { name: REPO_NAME, defaultBranch: 'release/1.0', notes: 'Changed with the current version.' }, expected_status: 200,
      expect_json: [{ path: 'notes', equals: 'Changed with the current version.' }, { path: 'defaultBranch', equals: 'release/1.0' }, { path: 'status', equals: 'active' }, { path: 'etag', exists: true }],
      save: { fnb_repo_etag_2: 'etag' },
      description: 'a change with the current version is saved', text: 'Change the branch and notes, giving the current version', expected: 'The change is saved and the repository gets a new version.' },
    { action: 'request', method: 'GET', url: `${REPOS}/{{fnb_repo_id}}`, headers: AD, expected_status: 200,
      expect_json: [{ path: 'notes', equals: 'Changed with the current version.' }, { path: 'defaultBranch', equals: 'release/1.0' }, { path: 'etag', equals: '{{fnb_repo_etag_2}}' }],
      description: 'the change is there when the repository is read again', text: 'Open the repository again', expected: 'It shows the new branch and notes, at the new version.' },
    { action: 'request', method: 'PUT', url: `${REPOS}/{{fnb_repo_id}}`, headers: { ...AD, 'if-match': '{{fnb_repo_etag}}' }, body: { name: REPO_NAME, notes: 'Changed from an outdated copy.' }, expected_status: 412,
      expect_json: says('precondition_failed', 'If-Match does not match the current resource version'),
      description: 'a change from the outdated version is refused', text: 'Try to change it again with the version seen before the change', expected: 'The application refuses: that version is out of date.' },
  ],
  cleanupSteps: archiveRepoCleanup,
  timeoutSeconds: 30,
  atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'The product has no route that deletes a registered repository (tcgStore.ts: archived, never deleted, so its history survives); cleanup archives the case-owned repository, which frees its name and removes it from the active list.' },
  tags: ['integration', 'sand-bench', 'api', 'auth-required', 'administrator', 'test-coverage', 'lifecycle', 'negative'],
  dataProfile: { profile: 'synthetic', data: 'One repository named for this run; a second registration in small letters; changes with no version, a made-up version, the current one and an outdated one.', source: 'generated at run time' },
  expected: 'Only the change with the current version is saved; the duplicate name and every other change are refused.',
  commonFailureCauses: 'The administrator session was refused; repository names became case-sensitive.',
});

C.push({
  key: 'SB-FN-B-COVERAGE-REPO-ARCHIVED-IS-LOCKED',
  name: 'An archived code repository leaves the normal list and can neither be changed nor start a new coverage check',
  objective: 'Check that once a registered code repository is archived it disappears from the normal list but is still found among archived ones, keeps what it held, and refuses both a change to its settings and the start of a new coverage check, each with a plain reason.',
  description:
    'As the administrator: POST /api/v1/test-coverage/repos answers 201; POST /repos/:id/archive with the current etag answers 200 with status archived; GET /repos (active only) does not list it while GET /repos?include=archived lists it as archived; PUT /repos/:id with the archived version answers 409 conflict "Archived repositories cannot be edited."; POST /repos/:id/cycles answers 409 conflict "Archived repositories cannot receive a new cycle." (activeRepo runs before anything is written); GET /repos/:id still answers status archived with the original notes. Cleanup archives again with the current version (archiving an archived repository succeeds) and confirms it is not in the active list. Source: modules/registerTestCoverage.ts, modules/tcgStore.ts (archiveRepo, updateRepo, startCycle, activeRepo, listRepos).',
  suiteKey: SB_NEW_API_B_SUITE.key, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running and the administrator can sign in; coverage tracking is administrator-only.',
  steps: [
    ADMIN_LOGIN,
    CREATE_REPO,
    { action: 'request', method: 'POST', url: `${REPOS}/{{fnb_repo_id}}/archive`, headers: { ...AD, 'if-match': '{{fnb_repo_etag}}' }, expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{fnb_repo_id}}' }, { path: 'status', equals: 'archived' }, { path: 'etag', exists: true }],
      save: { fnb_repo_etag_2: 'etag' },
      description: 'archive the repository', text: 'Archive the repository, giving its current version', expected: 'The repository is archived.' },
    { action: 'request', method: 'GET', url: REPOS, headers: AD, expected_status: 200,
      expect_json: [{ path: 'data', exists: true }], expected_body_not_contains: '{{fnb_repo_id}}',
      description: 'the archived repository is not in the normal list', text: 'List the active repositories', expected: 'The archived repository is not among them.' },
    { action: 'request', method: 'GET', url: `${REPOS}?include=archived`, headers: AD, expected_status: 200,
      expect_json: [{ path: 'data', some: { id: '{{fnb_repo_id}}', status: 'archived' } }],
      description: 'the archived repository is in the list that includes archived ones', text: 'List the repositories including archived ones', expected: 'The repository is there, marked archived.' },
    { action: 'request', method: 'PUT', url: `${REPOS}/{{fnb_repo_id}}`, headers: { ...AD, 'if-match': '{{fnb_repo_etag_2}}' }, body: { name: REPO_NAME, notes: 'Edited after archiving.' }, expected_status: 409,
      expect_json: says('conflict', 'Archived repositories cannot be edited.'),
      description: 'an archived repository cannot be changed', text: 'Try to change the archived repository, giving its current version', expected: 'The application refuses: archived repositories cannot be edited.' },
    { action: 'request', method: 'POST', url: `${REPOS}/{{fnb_repo_id}}/cycles`, headers: AD, expected_status: 409,
      expect_json: says('conflict', 'Archived repositories cannot receive a new cycle.'),
      description: 'an archived repository cannot start a coverage check', text: 'Try to start a new coverage check on the archived repository', expected: 'The application refuses: archived repositories cannot receive a new check.' },
    { action: 'request', method: 'GET', url: `${REPOS}/{{fnb_repo_id}}`, headers: AD, expected_status: 200,
      expect_json: [{ path: 'status', equals: 'archived' }, { path: 'notes', equals: REPO_NOTES }, { path: 'name', equals: REPO_NAME }],
      description: 'the archived repository keeps what it held', text: 'Open the archived repository', expected: 'It is archived and still has its name and original notes.' },
  ],
  cleanupSteps: archiveRepoCleanup,
  timeoutSeconds: 30,
  atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'The product has no route that deletes a registered repository (tcgStore.ts: archived, never deleted); the case archives its own repository as part of the check, and cleanup archives it again in case a step failed first.' },
  tags: ['integration', 'sand-bench', 'api', 'auth-required', 'administrator', 'test-coverage', 'lifecycle', 'negative'],
  dataProfile: { profile: 'synthetic', data: 'One repository named for this run, archived, then a refused change and a refused new coverage check.', source: 'generated at run time' },
  expected: 'The archived repository leaves the normal list, keeps its data and refuses changes and new checks.',
  commonFailureCauses: 'The normal repository list started to include archived repositories; a new check could be started on an archived repository.',
});

C.push({
  key: 'SB-FN-B-COVERAGE-INPUT-REFUSED',
  name: 'Coverage tracking refuses an unsafe repository name or branch, a made-up cell state and a repository that does not exist',
  objective: 'Make sure coverage tracking refuses to register a repository whose name has spaces, whose branch tries to climb out of its folder or whose address has spaces, refuses a made-up coverage state, and says plainly when a repository does not exist.',
  description:
    'As the administrator: POST /api/v1/test-coverage/repos {name with spaces} answers 422 validation_failed "Check the repository settings: name (letters_digits_dot_dash_underscore_max_80)"; {defaultBranch "feature/../escape"} answers "Check the repository settings: defaultBranch (invalid_branch_name)" (".." is refused even though every character is allowed); {remote with a space} answers "Check the repository settings: remote (no_spaces)"; GET /repos/does-not-exist and GET /repos/does-not-exist/cycles answer 404 not_found "Repository not found"; GET /repos/does-not-exist/matrix?state=Done answers 422 "state must be Covered, Partial, Gap or Waived." (checked before the repository is read); POST /repos/does-not-exist/archive with a version answers 404 "Repository not found". Nothing is created. Source: modules/registerTestCoverage.ts, modules/tcgStore.ts (normalizeRepoInput, SAFE_NAME, SAFE_BRANCH, getRepo).',
  suiteKey: SB_NEW_API_B_SUITE.key, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running and the administrator can sign in. Every registration sent here is refused.',
  steps: [
    ADMIN_LOGIN,
    { action: 'request', method: 'POST', url: REPOS, headers: AD, body: { name: 'te fnb repo with spaces' }, expected_status: 422,
      expect_json: says('validation_failed', 'Check the repository settings: name (letters_digits_dot_dash_underscore_max_80)', [{ path: 'error.fields.name', equals: 'letters_digits_dot_dash_underscore_max_80' }]),
      description: 'a repository name with spaces is refused', text: 'Try to register a repository whose name has spaces', expected: 'The application refuses and says a name holds letters, digits, dots, dashes and underscores only.' },
    { action: 'request', method: 'POST', url: REPOS, headers: AD, body: { name: 'TE-FNB-BRANCH-{{rand}}', defaultBranch: 'feature/../escape' }, expected_status: 422,
      expect_json: says('validation_failed', 'Check the repository settings: defaultBranch (invalid_branch_name)', [{ path: 'error.fields.defaultBranch', equals: 'invalid_branch_name' }]),
      description: 'a branch that climbs out of its folder is refused', text: 'Try to register a repository whose branch name contains two dots in a row', expected: 'The application refuses the branch name.' },
    { action: 'request', method: 'POST', url: REPOS, headers: AD, body: { name: 'TE-FNB-REMOTE-{{rand}}', remote: 'git server/te-fnb' }, expected_status: 422,
      expect_json: says('validation_failed', 'Check the repository settings: remote (no_spaces)', [{ path: 'error.fields.remote', equals: 'no_spaces' }]),
      description: 'a repository address with a space is refused', text: 'Try to register a repository whose address has a space', expected: 'The application refuses: an address has no spaces.' },
    { action: 'request', method: 'GET', url: `${REPOS}/does-not-exist`, headers: AD, expected_status: 404,
      expect_json: says('not_found', 'Repository not found'),
      description: 'a repository that does not exist', text: 'Ask for a repository that does not exist', expected: 'The application says the repository was not found.' },
    { action: 'request', method: 'GET', url: `${REPOS}/does-not-exist/cycles`, headers: AD, expected_status: 404,
      expect_json: says('not_found', 'Repository not found'),
      description: 'the checks of a repository that does not exist', text: 'Ask for the coverage checks of a repository that does not exist', expected: 'The application says the repository was not found.' },
    { action: 'request', method: 'GET', url: `${REPOS}/does-not-exist/matrix?state=Done`, headers: AD, expected_status: 422,
      expect_json: says('validation_failed', 'state must be Covered, Partial, Gap or Waived.', [{ path: 'error.fields.state', equals: 'one_of_Covered_Partial_Gap_Waived' }]),
      description: 'a made-up coverage state is refused', text: 'Ask for coverage cells in the made-up state "Done"', expected: 'The application refuses and lists the four real states.' },
    { action: 'request', method: 'POST', url: `${REPOS}/does-not-exist/archive`, headers: { ...AD, 'if-match': '"te-fnb-any-version"' }, expected_status: 404,
      expect_json: says('not_found', 'Repository not found'),
      description: 'archiving a repository that does not exist', text: 'Try to archive a repository that does not exist', expected: 'The application says the repository was not found.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'auth-required', 'administrator', 'test-coverage', 'negative', 'validation'],
  dataProfile: { profile: 'boundary', data: 'A name with spaces; a branch "feature/../escape"; an address with a space; a repository reference that does not exist; the made-up state "Done".', source: 'inline' },
  expected: 'Every registration is refused with the field named, and every request about a missing repository says it was not found.',
  commonFailureCauses: 'A wording change in tcgStore.ts or registerTestCoverage.ts.',
});

/* ------------------------------------------------------------------------------------------------------------------ */
/* message-types                                                                                                      */
/* ------------------------------------------------------------------------------------------------------------------ */

const MT = '{{api}}/api/v1/message-types';
const MT_CODE = 'TE.FNB.MT.{{rand}}.{{ts}}';
const MT_NAME = 'TE FNB message type {{rand}}';
const MT_NAME_2 = 'TE FNB message type renamed {{rand}}';

C.push({
  key: 'SB-FN-B-MESSAGE-TYPE-RENAME-NEEDS-VERSION',
  name: 'A hand-made message type can be renamed only with its current version, its code cannot be reused, and it is gone once removed',
  objective: 'Check that a message type made by hand cannot be made again under the same code in other capitals, that renaming it is refused with a made-up version or an unknown message family, that a rename with the current version is saved with its fields kept, and that after removal it can no longer be found.',
  description:
    'As the lane operator: POST /api/v1/message-types {code TE.FNB.MT.…, name, format json, two fields} answers 200 with code, family_code custom, version "1", two fields and an etag; POST the same code in lower case answers 409 conflict "Message type code already exists" (lower(code) check); PUT /message-types/:code with a made-up If-Match answers 412 precondition_failed "If-Match does not match the current resource version"; PUT with the current etag and familyCode "te-fnb-no-such-family" answers 422 validation_failed "familyCode \'te-fnb-no-such-family\' is not a registered message family" (fields.familyCode unknown); PUT with the current etag {name, version "2"} answers 200 with both; GET returns them with the two fields; DELETE answers { deleted: true }; GET then answers 404 not_found "Message type not found". Cleanup deletes the type (200 or 404) and confirms 404. Source: apps/api/src/app.ts (routes), modules/catalogue.ts (createCustomMessageType, updateMessageType, assertFamilyRegistered, deleteMessageType, getMessageType).',
  suiteKey: SB_NEW_API_B_SUITE.key, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running and the operator can sign in and may change the message catalogue.',
  steps: [
    OPERATOR_LOGIN,
    { action: 'request', method: 'POST', url: MT, headers: OP,
      body: { code: MT_CODE, name: MT_NAME, format: 'json', fields: [{ id: 'amount', label: 'Amount', type: 'number', required: true }, { id: 'currency', label: 'Currency', type: 'text' }] },
      expected_status: 200,
      expect_json: [{ path: 'code', equals: MT_CODE }, { path: 'family_code', equals: 'custom' }, { path: 'version', equals: '1' }, { path: 'fields', min_length: 2 }, { path: 'fields', max_length: 2 }, { path: 'etag', exists: true }],
      save: { fnb_mt_code: 'code', fnb_mt_etag: 'etag' },
      description: 'make a message type by hand', text: 'Make a message type with an amount and a currency, under a code unique to this run',
      expected: 'The message type is made, in the custom family, at version 1, with its two fields.', testData: 'Code "TE.FNB.MT" plus this run\'s mark; fields amount (required number) and currency (text).' },
    { action: 'request', method: 'POST', url: MT, headers: OP, body: { code: 'te.fnb.mt.{{rand}}.{{ts}}', name: 'TE FNB copy {{rand}}', fields: [{ id: 'amount' }] }, expected_status: 409,
      expect_json: says('conflict', 'Message type code already exists'),
      description: 'the same code in other capitals is refused', text: 'Try to make another message type with the same code in small letters', expected: 'The application refuses: the code already exists.' },
    { action: 'request', method: 'PUT', url: `${MT}/{{fnb_mt_code}}`, headers: { ...OP, 'if-match': '"te-fnb-made-up-version"' }, body: { name: MT_NAME_2 }, expected_status: 412,
      expect_json: says('precondition_failed', 'If-Match does not match the current resource version'),
      description: 'a rename with a made-up version is refused', text: 'Try to rename it with a made-up version', expected: 'The application refuses: the version does not match.' },
    { action: 'request', method: 'PUT', url: `${MT}/{{fnb_mt_code}}`, headers: { ...OP, 'if-match': '{{fnb_mt_etag}}' }, body: { name: MT_NAME_2, familyCode: 'te-fnb-no-such-family' }, expected_status: 422,
      expect_json: says('validation_failed', 'familyCode \'te-fnb-no-such-family\' is not a registered message family', [{ path: 'error.fields.familyCode', equals: 'unknown' }]),
      description: 'a move to an unknown message family is refused', text: 'Try to rename it and move it to a message family that does not exist', expected: 'The application refuses and names the unknown family.' },
    { action: 'request', method: 'PUT', url: `${MT}/{{fnb_mt_code}}`, headers: { ...OP, 'if-match': '{{fnb_mt_etag}}' }, body: { name: MT_NAME_2, version: '2' }, expected_status: 200,
      expect_json: [{ path: 'code', equals: MT_CODE }, { path: 'name', equals: MT_NAME_2 }, { path: 'version', equals: '2' }, { path: 'family_code', equals: 'custom' }],
      description: 'a rename with the current version is saved', text: 'Rename it and set version 2, giving the current version', expected: 'The new name and version are saved; it stays in the custom family.' },
    { action: 'request', method: 'GET', url: `${MT}/{{fnb_mt_code}}`, headers: OP, expected_status: 200,
      expect_json: [{ path: 'name', equals: MT_NAME_2 }, { path: 'version', equals: '2' }, { path: 'fields', min_length: 2 }, { path: 'fields', some: { id: 'amount', required: true } }],
      description: 'the renamed message type keeps its fields', text: 'Open the message type again', expected: 'It has the new name and version and still has its two fields.' },
    { action: 'request', method: 'DELETE', url: `${MT}/{{fnb_mt_code}}`, headers: OP, expected_status: 200,
      expect_json: [{ path: 'deleted', equals: true }],
      description: 'remove the message type', text: 'Remove the message type', expected: 'The application confirms it was removed.' },
    { action: 'request', method: 'GET', url: `${MT}/{{fnb_mt_code}}`, headers: OP, expected_status: 404,
      expect_json: says('not_found', 'Message type not found'),
      description: 'the removed message type is gone', text: 'Try to open the removed message type', expected: 'The application says the message type was not found.' },
  ],
  cleanupSteps: [
    { action: 'request', method: 'DELETE', url: `${MT}/{{fnb_mt_code}}`, headers: OP, skip_if_missing: ['fnb_mt_code'], expected_status: [200, 404],
      description: 'remove the case-owned message type', text: 'Remove the message type this test made', expected: 'It is removed, or was already gone.' },
    { action: 'request', method: 'GET', url: `${MT}/{{fnb_mt_code}}`, headers: OP, skip_if_missing: ['fnb_mt_code'], expected_status: 404,
      description: 'verify the message type is gone', text: 'Check that the message type can no longer be opened', expected: 'The application reports there is nothing there.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'auth-required', 'message-types', 'lifecycle', 'negative'],
  dataProfile: { profile: 'synthetic', data: 'One message type with two fields under a code unique to this run; a second one with the same code in small letters; renames with a made-up version, an unknown family and the current version.', source: 'generated at run time' },
  expected: 'Only the rename with the current version is saved; the reused code, the made-up version and the unknown family are refused; the removed type is not found.',
  commonFailureCauses: 'The operator lost the permission to change the message catalogue; message type codes became case-sensitive.',
});

/* ------------------------------------------------------------------------------------------------------------------ */
/* session/profile                                                                                                    */
/* ------------------------------------------------------------------------------------------------------------------ */

const PROFILE = '{{api}}/api/v1/session/profile';

C.push({
  key: 'SB-FN-B-PROFILE-REFUSED-CHANGE-KEEPS-PROFILE',
  name: 'A blank display name or a malformed contact email is refused and the profile stays exactly as it was',
  objective: 'Make sure a person cannot blank out their display name or save a contact email that is not an email address, and that when a good new name is sent together with a bad email, nothing at all is saved: the profile still shows the name it had before.',
  description:
    'As the lane operator: GET /api/v1/session/profile (save data.displayName); PATCH {displayName "   "} answers 422 validation_failed "Display name cannot be empty." (fields.displayName required); PATCH {contactEmail "not-an-email-address"} answers 422 "Contact email is not a valid email address." (fields.contactEmail format); PATCH {displayName "TE FNB should not be saved …", contactEmail "still wrong"} answers the same 422, because updateOwnProfile checks every field before it writes; GET then still answers the saved display name. Cleanup writes the saved display name back in case a refused change was stored by mistake. Source: apps/api/src/app.ts (session/profile routes), modules/identity.ts (getOwnProfile, updateOwnProfile, EMAIL_FORMAT).',
  suiteKey: SB_NEW_API_B_SUITE.key, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running and the operator can sign in with a personal session.',
  steps: [
    OPERATOR_LOGIN,
    { action: 'request', method: 'GET', url: PROFILE, headers: OP, expected_status: 200,
      expect_json: [{ path: 'data.displayName', min_length: 1 }], save: { fnb_display: 'data.displayName' },
      description: 'read the operator\'s profile', text: 'Read the operator\'s profile', expected: 'It shows a display name, kept to compare with at the end.' },
    { action: 'request', method: 'PATCH', url: PROFILE, headers: OP, body: { displayName: '   ' }, expected_status: 422,
      expect_json: says('validation_failed', 'Display name cannot be empty.', [{ path: 'error.fields.displayName', equals: 'required' }]),
      description: 'a blank display name is refused', text: 'Try to save a display name made only of spaces', expected: 'The application refuses: the display name cannot be empty.' },
    { action: 'request', method: 'PATCH', url: PROFILE, headers: OP, body: { contactEmail: 'not-an-email-address' }, expected_status: 422,
      expect_json: says('validation_failed', 'Contact email is not a valid email address.', [{ path: 'error.fields.contactEmail', equals: 'format' }]),
      description: 'a malformed contact email is refused', text: 'Try to save "not-an-email-address" as the contact email', expected: 'The application refuses: that is not an email address.' },
    { action: 'request', method: 'PATCH', url: PROFILE, headers: OP, body: { displayName: 'TE FNB should not be saved {{rand}}', contactEmail: 'still wrong' }, expected_status: 422,
      expect_json: says('validation_failed', 'Contact email is not a valid email address.'),
      description: 'a good name sent with a bad email is refused as a whole', text: 'Try to save a good new display name together with a bad contact email', expected: 'The application refuses because of the email.' },
    { action: 'request', method: 'GET', url: PROFILE, headers: OP, expected_status: 200,
      expect_json: [{ path: 'data.displayName', equals: '{{fnb_display}}' }], expected_body_not_contains: 'TE FNB should not be saved',
      description: 'the profile is unchanged', text: 'Read the profile again', expected: 'It still shows the display name it had at the start.' },
  ],
  cleanupSteps: [
    { action: 'request', method: 'PATCH', url: PROFILE, headers: OP, skip_if_missing: ['fnb_display'], body: { displayName: '{{fnb_display}}' }, expected_status: 200,
      description: 'write the original display name back', text: 'Put the operator\'s original display name back', expected: 'The original display name is saved.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'auth-required', 'profile', 'negative', 'validation'],
  dataProfile: { profile: 'boundary', data: 'A display name of spaces only; the email "not-an-email-address"; a good name sent with the email "still wrong".', source: 'inline; the original display name is read at the start' },
  expected: 'Every change is refused and the profile keeps its display name.',
  commonFailureCauses: 'The profile saves the good field of a request whose other field is refused.',
});

export const SB_NEW_API_B_CASES: CaseDef[] = tagSource(FILE, C);
