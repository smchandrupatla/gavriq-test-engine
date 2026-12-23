/**
 * The shared "History, Versions and Notes" routes of the application's API, checked one kind of record at a time:
 * drills (test cases), drill sets (test suites), datasets, rules, message definitions, data feeders and schedules.
 * Each case creates its own record, changes it, reads its version list and one old version, compares or restores
 * versions where the product allows it, adds and reads back a note, reads the merged history, and removes the record.
 * One case checks the not-found answers for identities that do not exist.
 *
 * Written from the product source of the build under test (D:\smchandrupatla\sbe-local-stack, apps/api/src); the
 * stack was down at the time of writing, so nothing here has been run yet:
 *
 *   shared routes   modules/assetActivity.ts registerAssetActivityRoutes: GET :base/:id/history, GET :base/:id/versions
 *                   ({data, meta:{supportsRestore}}), POST :base/:id/versions (save current as new version, "snapshot is
 *                   required", answers {data:{saved:true}}), DELETE :base/:id/versions/:versionId (hides it, {data:
 *                   {deleted:true}}, idempotent), POST …/:versionId/restore (501 restore_not_supported "Restore is not
 *                   available for this asset type yet." when the type wires no restore; 404 "Version not found"; records
 *                   asset.version.made_current), GET …/:versionId/export (JSON file: resourceType, resourceId, versionId,
 *                   versionNumber, action, savedBy, snapshot; content-disposition "<type>-<id>-v<n>.json"),
 *                   POST …/:versionId/saved-as-new ("newResourceId is required"), POST :base/:id/notes (answers {data:
 *                   {id note_…, author, text, createdAt}}). The record-level check (assertVisible) runs before every
 *                   route for drills, drill sets, datasets, definitions, schedules; rules and feeders have none, so
 *                   their history of an unknown identity is an empty list (getHistory "never 404s on an unknown id").
 *   versions        getVersions: oldest first, versionNumber 1..n, isCurrent on the newest, hidden versions left out
 *                   with the others keeping their numbers. assetVersionStore.ts: every audited change with an after
 *                   state stores a numbered version (writeAudit). assetVersionRecord.ts: saveCurrentAsVersion action
 *                   asset.version.saved_as, "snapshot must be an object".
 *   compare         modules/assetVersionCompare.ts ("left and right (two version ids) are required", "Choose two
 *                   different versions to compare", "format must be txt or json", 404 "Version not found"; format=txt
 *                   is a file "<type>-<id>-v<l>-vs-v<r>.txt"), modules/versionCompare.ts (fields sorted, status added /
 *                   removed / changed / same, summary counts, label "v<n>, saved … (current)", text "Sand Bench version
 *                   comparison", "Summary : a added, r removed, c changed, u unchanged").
 *   notes           modules/assetNotes.ts addNote ("text is required"); a note appears in history as note.added with
 *                   detail.text.
 *   restore         modules/versionRestore.ts (drill: content fields only, "This version has no saved content to
 *                   restore"; drill set: name, case ids, setup; definition: name, description, fields …),
 *                   modules/liveConsole.ts (rule restore goes through updateDetectionRule, so only a rule in review
 *                   can be restored: "Only a rule in review can be edited directly. Move it back to review first.");
 *                   POST /rules/:id/stage is the alias in registerSpecGaps.ts (transitionDetectionRule, environment lab).
 *   activity reads  recordVersionAction (export, compare as text, made current) writes an audit row with no after
 *                   state, so none of them adds a version (assetVersionRecord.ts); auditedView (GET by id) neither.
 *   records         collections.ts (createCase/updateCase test-case.create/test-case.update, "Drill not found";
 *                   createSuite/updateSuite test-suite.create/.update, "Drill set not found"; createDataset/updateDataset
 *                   dataset.create/dataset.update, "Dataset not found"), registerCollections.ts (PATCH /datasets/:id
 *                   rename, If-Match), detectionRules.ts (detection-rule.create/.update), messageDefinitions.ts
 *                   (definition.created/definition.updated, "Definition not found"), dataFeeders.ts
 *                   (data_feeder.created/.updated), scheduleStore.ts (schedule.created/schedule.updated).
 *   errors          kernel/errors.ts: 422 validation_failed, 404 not_found, 412 precondition_failed.
 *
 * Notes written by these cases stay in the application's notes store after the record is removed: the product has no
 * route that deletes a note, and a note on a removed record can no longer be read through that record.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';
import { cleanupVersionedFixture } from './sandbench-cleanup.js';

const FILE = 'apps/api/src/catalog/sandbench-new-api-history-cases.ts';

export const SB_NEW_API_HIST_SUITE: SuiteDef = {
  key: 'sb-new-api-history',
  name: 'Saved versions, notes and history of records',
  description:
    'For drills, drill sets, datasets, rules, message definitions, data feeders and schedules: every change is kept as a numbered version that can be read, compared, exported, removed from the list or made current again, notes can be added, and the history shows all of it.',
  typeKey: 'integration',
  category: 'qa',
};

const SUITE = SB_NEW_API_HIST_SUITE.key;
const OWNER = 'Sand Bench team';

/* ------------------------------------------------------------------------- */
/* Shared steps                                                              */
/* ------------------------------------------------------------------------- */

const BEARER = { authorization: 'Bearer {{token}}' };

const OPERATOR_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{username}}', password: '{{password}}' },
  expected_status: 200,
  expect_json: [{ path: 'token', exists: true }, { path: 'user.id', exists: true }],
  save: { token: 'token', hist_operator_id: 'user.id' },
  description: 'operator login',
  text: 'Sign in as the operator',
  expected: 'The sign-in is accepted.',
} as const;

/** A note added to a record, then expected back in its history. */
function addNote(base: string, idVar: string, what: string) {
  const text = `TE-HIST-NOTE-{{rand}}-{{ts}}: checked by an automated test of the ${what} history.`;
  return {
    step: {
      action: 'request', method: 'POST', url: `{{api}}/api/v1/${base}/{{${idVar}}}/notes`, headers: BEARER,
      body: { text }, expected_status: 200,
      expect_json: [
        { path: 'data.id', matches: '^note_' },
        { path: 'data.text', equals: text },
        { path: 'data.author', equals: '{{hist_operator_id}}' },
      ],
      description: `add a note to the ${what}`,
      text: `Add a short note to the ${what}`,
      expected: 'The note is saved and shows this operator as its author.',
      testData: 'A note text unique to this run.',
    },
    inHistory: { path: 'data', some: { action: 'note.added', 'detail.text': text } },
  };
}

/* Drills (test cases) -------------------------------------------------------- */

const TC_NAME = 'TE-HIST-TC-{{rand}}-{{ts}}';
const TC_NAME_2 = 'TE-HIST-TC-RENAMED-{{rand}}-{{ts}}';
const TC_NAME_3 = 'TE-HIST-TC-THIRD-{{rand}}-{{ts}}';

const CREATE_DRILL = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases', headers: BEARER,
  body: { name: TC_NAME, objective: 'Temporary drill of an automated check; safe to remove.', priority: 'Low' },
  expected_status: 200,
  expect_json: [{ path: 'id', matches: '^tc_' }, { path: 'name', equals: TC_NAME }, { path: 'etag', exists: true }],
  save: { hist_tc_id: 'id', hist_tc_etag: 'etag' },
  description: 'create a temporary drill',
  text: 'Create a drill with a name unique to this run',
  expected: 'The drill is created.',
  testData: 'A drill name unique to this run.',
} as const;

function renameDrill(name: string, words: string) {
  return {
    action: 'request', method: 'PUT', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}', headers: { ...BEARER, 'if-match': '{{hist_tc_etag}}' },
    body: { name }, expected_status: 200,
    expect_json: [{ path: 'data.id', equals: '{{hist_tc_id}}' }, { path: 'data.name', equals: name }],
    save: { hist_tc_etag: 'data.etag' },
    description: `rename the drill (${words})`,
    text: `Rename the drill (${words}) and save`,
    expected: 'The new name is saved.',
    testData: 'A new drill name unique to this run.',
  };
}

const DRILL_CLEANUP = [
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}', headers: BEARER, skip_if_missing: ['hist_tc_id'],
    expected_status: [200, 404], save: { hist_tc_cleanup_etag: 'data.etag' },
    description: 'read the current version of the temporary drill',
    text: 'Read the current version of the drill this test made', expected: 'The drill is found, or was already gone.' },
  { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}', headers: { ...BEARER, 'if-match': '{{hist_tc_cleanup_etag}}' },
    skip_if_missing: ['hist_tc_id', 'hist_tc_cleanup_etag'], expected_status: [200, 404],
    description: 'delete the temporary drill',
    text: 'Remove the drill this test made', expected: 'The drill is removed, or was already gone.' },
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}', headers: BEARER, skip_if_missing: ['hist_tc_id'],
    expected_status: 404, expect_json: [{ path: 'error.message', equals: 'Drill not found' }],
    description: 'verify the drill is gone',
    text: 'Check that the drill can no longer be opened', expected: 'The application reports that the drill does not exist.' },
];

/* Drill sets (test suites) -------------------------------------------------- */

const SU_NAME = 'TE-HIST-SU-{{rand}}-{{ts}}';
const SU_NAME_2 = 'TE-HIST-SU-RENAMED-{{rand}}-{{ts}}';

const CREATE_DRILL_SET = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/test-suites', headers: BEARER,
  body: { name: SU_NAME },
  expected_status: 201,
  expect_json: [{ path: 'id', matches: '^su_' }, { path: 'name', equals: SU_NAME }, { path: 'etag', exists: true }],
  save: { hist_su_id: 'id', hist_su_etag: 'etag' },
  description: 'create a temporary empty drill set',
  text: 'Create an empty drill set with a name unique to this run',
  expected: 'The drill set is created.',
  testData: 'A drill set name unique to this run.',
} as const;

const DRILL_SET_CLEANUP = [
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-suites/{{hist_su_id}}', headers: BEARER, skip_if_missing: ['hist_su_id'],
    expected_status: [200, 404], save: { hist_su_cleanup_etag: 'data.etag' },
    description: 'read the current version of the temporary drill set',
    text: 'Read the current version of the drill set this test made', expected: 'The drill set is found, or was already gone.' },
  { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/test-suites/{{hist_su_id}}', headers: { ...BEARER, 'if-match': '{{hist_su_cleanup_etag}}' },
    skip_if_missing: ['hist_su_id', 'hist_su_cleanup_etag'], expected_status: [200, 404],
    description: 'delete the temporary drill set',
    text: 'Remove the drill set this test made', expected: 'The drill set is removed, or was already gone.' },
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-suites/{{hist_su_id}}', headers: BEARER, skip_if_missing: ['hist_su_id'],
    expected_status: 404, expect_json: [{ path: 'error.message', equals: 'Drill set not found' }],
    description: 'verify the drill set is gone',
    text: 'Check that the drill set can no longer be opened', expected: 'The application reports that the drill set does not exist.' },
];

/* Datasets ------------------------------------------------------------------ */

const DS_NAME = 'TE-HIST-DS-{{rand}}-{{ts}}';
const DS_NAME_2 = 'TE-HIST-DS-RENAMED-{{rand}}-{{ts}}';

const CREATE_DATASET = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets', headers: BEARER,
  body: { name: DS_NAME },
  expected_status: 200,
  expect_json: [{ path: 'id', matches: '^ds_' }, { path: 'name', equals: DS_NAME }, { path: 'row_count', equals: 0 }],
  save: { hist_ds_id: 'id', hist_ds_etag: 'etag' },
  description: 'create an empty temporary dataset',
  text: 'Create an empty dataset with a name unique to this run',
  expected: 'The dataset is created and holds no messages yet.',
  testData: 'A dataset name unique to this run.',
} as const;

const DATASET_CLEANUP = cleanupVersionedFixture('datasets', 'hist_ds_id');

/* Rules --------------------------------------------------------------------- */

const RULE_NAME = 'TE-HIST-RULE-{{rand}}-{{ts}}';
const RULE_CONDITION = { kind: 'amount_gte', field: 'instdAmt', value: 10000 };

const RULE_CLEANUP = [
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{hist_rule_id}}', headers: BEARER, skip_if_missing: ['hist_rule_id'],
    expected_status: [200, 404], save: { hist_rule_cleanup_etag: 'data.etag' },
    description: 'read the current version of the temporary rule',
    text: 'Read the current version of the rule this test made', expected: 'The rule is found, or was already gone.' },
  { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/rules/{{hist_rule_id}}', headers: { ...BEARER, 'if-match': '{{hist_rule_cleanup_etag}}' },
    skip_if_missing: ['hist_rule_id', 'hist_rule_cleanup_etag'], expected_status: [200, 404],
    description: 'delete the temporary rule',
    text: 'Remove the rule this test made', expected: 'The rule is removed, or was already gone.' },
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{hist_rule_id}}', headers: BEARER, skip_if_missing: ['hist_rule_id'],
    expected_status: 404, expect_json: [{ path: 'error.message', equals: 'Rule not found' }],
    description: 'verify the rule is gone',
    text: 'Check that the rule can no longer be opened', expected: 'The application reports that the rule does not exist.' },
];

/* Message definitions --------------------------------------------------------- */

const DEF_NAME = 'TE-HIST-DEF-{{rand}}-{{ts}}';
const DEF_TEXT_1 = 'First wording of a temporary definition of an automated check; safe to remove.';
const DEF_TEXT_2 = 'Second wording of a temporary definition of an automated check; safe to remove.';

const DEFINITION_CLEANUP = [
  { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/definitions/{{hist_def_id}}', headers: BEARER, skip_if_missing: ['hist_def_id'],
    expected_status: [200, 404],
    description: 'delete the temporary message definition',
    text: 'Remove the message definition this test made', expected: 'It is removed, or was already gone.' },
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitions/{{hist_def_id}}', headers: BEARER, skip_if_missing: ['hist_def_id'],
    expected_status: 404, expect_json: [{ path: 'error.message', equals: 'Definition not found' }],
    description: 'verify the message definition is gone',
    text: 'Check that the message definition can no longer be opened', expected: 'The application reports that it does not exist.' },
];

/* Data feeders --------------------------------------------------------------- */

const FEEDER_NAME = 'TE-HIST-FEEDER-{{rand}}-{{ts}}';

function feederBody(repeatCount: number) {
  return {
    name: FEEDER_NAME,
    description: 'Temporary feeder of an automated check; safe to remove.',
    datasets: [{ datasetId: '{{hist_ds_id}}', weight: 100 }],
    repeatCount,
    sendOrder: 'sequential',
    windowStart: '2031-01-06T09:00:00.000Z',
    windowEnd: '2031-01-06T10:00:00.000Z',
    pacing: { mode: 'fixed', intervalSeconds: 60 },
    spikes: [],
    seed: 7,
  };
}

const FEEDER_CLEANUP = [
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{hist_feeder_id}}', headers: BEARER, skip_if_missing: ['hist_feeder_id'],
    expected_status: [200, 404], save: { hist_feeder_cleanup_etag: 'etag' },
    description: 'read the current version of the temporary feeder',
    text: 'Read the current version of the feeder this test saved', expected: 'The feeder is found, or was already gone.' },
  { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/data-feeders/{{hist_feeder_id}}', headers: { ...BEARER, 'if-match': '{{hist_feeder_cleanup_etag}}' },
    skip_if_missing: ['hist_feeder_id', 'hist_feeder_cleanup_etag'], expected_status: [200, 404],
    description: 'delete the temporary feeder',
    text: 'Remove the feeder this test saved', expected: 'The feeder is removed, or was already gone.' },
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{hist_feeder_id}}', headers: BEARER, skip_if_missing: ['hist_feeder_id'],
    expected_status: 404, expect_json: [{ path: 'error.message', equals: 'Data feeder not found' }],
    description: 'verify the feeder is gone',
    text: 'Check that the feeder can no longer be opened', expected: 'The application reports that the feeder does not exist.' },
];

/* Schedules ----------------------------------------------------------------- */

const SCHEDULE_START = '2031-01-06T09:00:00.000Z';
const SCHEDULE_NAME = 'TE-HIST-SCH-{{rand}}-{{ts}}';
const SCHEDULE_NAME_2 = 'TE-HIST-SCH-RENAMED-{{rand}}-{{ts}}';

const SCHEDULE_CLEANUP = [
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/schedules/{{hist_schedule_id}}', headers: BEARER, skip_if_missing: ['hist_schedule_id'],
    expected_status: [200, 404], save: { hist_schedule_cleanup_etag: 'etag' },
    description: 'read the current version of the temporary schedule',
    text: 'Read the current version of the schedule this test made', expected: 'The schedule is found, or was already gone.' },
  { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/schedules/{{hist_schedule_id}}', headers: { ...BEARER, 'if-match': '{{hist_schedule_cleanup_etag}}' },
    skip_if_missing: ['hist_schedule_id', 'hist_schedule_cleanup_etag'], expected_status: [200, 404],
    description: 'delete the temporary schedule',
    text: 'Remove the schedule this test made', expected: 'The schedule is removed, or was already gone.' },
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/schedules/{{hist_schedule_id}}', headers: BEARER, skip_if_missing: ['hist_schedule_id'],
    expected_status: 404, expect_json: [{ path: 'error.message', equals: 'Schedule not found' }],
    description: 'verify the schedule is gone',
    text: 'Check that the schedule can no longer be opened', expected: 'The application reports that the schedule does not exist.' },
  ...DRILL_SET_CLEANUP,
];

/** Notes cannot be removed: the product has no route that deletes one (assetActivity.ts registers only POST :id/notes). */
const NOTE_STAYS = {
  reason: 'no-cleanup-endpoint',
  detail: 'The record the case creates is removed, but the one note it adds stays in the notes store: Sand Bench has no way to delete a note, and the note carries a tag unique to the run so it never affects another case.',
} as const;

/** The answer of a record type that has no "make current": pinned to its documented refusal. */
const RESTORE_NOT_SUPPORTED = [
  { path: 'error.code', equals: 'restore_not_supported' },
  { path: 'error.message', equals: 'Restore is not available for this asset type yet.' },
];

const C: CaseDef[] = [];

/* ------------------------------------------------------------------------- */
/* 1. Drill: version list and export of an old version                       */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-HIST-DRILL-VERSIONS-AND-EXPORT',
  name: 'Renaming a drill keeps the first name as version one, and that old version can be downloaded as a file',
  objective: 'Confirm that after a drill is renamed its version list holds exactly two numbered versions, the first with the original name and the second, marked current, with the new name, and that the first version can be downloaded as a file holding the original name. Asking to download a version that does not exist is refused.',
  description: 'POST /api/v1/test-cases (200 tc_…, test-case.create audited with after {id,name,etag}); PUT /test-cases/{id} with If-Match and a new name (data.name). GET /test-cases/{id}/versions answers data of 2, oldest first: data.0 versionNumber 1, action test-case.create, after.name the first name, isCurrent false; data.1 versionNumber 2, action test-case.update, after.name the new name, isCurrent true; meta.supportsRestore true (assetActivity.ts getVersions, test cases wire restore). GET …/versions/{v1}/export answers the JSON file {resourceType "test_case", resourceId, versionId, versionNumber 1, action test-case.create, savedBy the operator, snapshot.name the first name} with content-disposition "attachment; filename=\"test_case-<id>-v1.json\"…". GET …/versions/does-not-exist-<run>/export answers 404 not_found "Version not found". Cleanup deletes the drill (current If-Match) and checks it is gone.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Drills', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create drills.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DRILL,
    renameDrill(TC_NAME_2, 'second name'),
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 2, max_length: 2 },
        { path: 'data.0.versionNumber', equals: 1 },
        { path: 'data.0.action', equals: 'test-case.create' },
        { path: 'data.0.after.name', equals: TC_NAME },
        { path: 'data.0.isCurrent', equals: false },
        { path: 'data.1.versionNumber', equals: 2 },
        { path: 'data.1.action', equals: 'test-case.update' },
        { path: 'data.1.after.name', equals: TC_NAME_2 },
        { path: 'data.1.isCurrent', equals: true },
        { path: 'meta.supportsRestore', equals: true },
      ],
      save: { hist_v1_id: 'data.0.id' },
      description: 'the version list holds the original and the renamed drill',
      text: 'Open the list of saved versions of the drill',
      expected: 'Two versions are listed: number 1 with the first name, and number 2, marked current, with the new name. Making an old version current is offered.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/{{hist_v1_id}}/export', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'resourceType', equals: 'test_case' },
        { path: 'resourceId', equals: '{{hist_tc_id}}' },
        { path: 'versionId', equals: '{{hist_v1_id}}' },
        { path: 'versionNumber', equals: 1 },
        { path: 'action', equals: 'test-case.create' },
        { path: 'savedBy', equals: '{{hist_operator_id}}' },
        { path: 'snapshot.name', equals: TC_NAME },
      ],
      expect_headers: [{ name: 'content-disposition', contains: 'attachment' }, { name: 'content-disposition', contains: '-v1.json' }],
      description: 'download version 1 as a file',
      text: 'Download version 1 of the drill as a file',
      expected: 'A file named after version 1 is downloaded; it holds the original name and says this operator saved it.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/does-not-exist-{{rand}}{{ts}}/export', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Version not found' }],
      description: 'a version that does not exist cannot be downloaded',
      text: 'Try to download a version of the drill that does not exist',
      expected: 'The application reports that the version was not found.',
      testData: 'A made-up version identity, unique to this run.' },
  ],
  cleanupSteps: DRILL_CLEANUP,
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'versions', 'drills', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One drill with a name unique to this run, renamed once.', source: 'generated at run time' },
  expected: 'Two numbered versions with the right names; version 1 downloads with the original name; an unknown version is refused; the drill is removed.',
  commonFailureCauses: 'A change to a drill stopped being stored as a version, or the version numbers or the current marker are wrong.',
});

/* ------------------------------------------------------------------------- */
/* 2. Drill: make an old version current                                     */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-HIST-DRILL-MAKE-OLD-VERSION-CURRENT',
  name: 'Making the first version of a renamed drill current brings back its first name and adds a third version',
  objective: 'Confirm that choosing to make an older version of a drill current really puts the drill back as it was: the first name returns, the change is kept as a new third version marked current, and the history records which version was made current.',
  description: 'POST /api/v1/test-cases; PUT rename. GET …/versions saves data.0.id (v1). POST /test-cases/{id}/versions/{v1}/restore answers 200 {data: the updated row} with data.name the first name (versionRestore.ts restoreTestCaseVersion applies the content fields through updateCase with the current etag). GET /test-cases/{id} data.name is the first name. GET …/versions answers 3 entries: data.2 versionNumber 3, action test-case.update, after.name the first name, isCurrent true. GET …/history has an entry action asset.version.made_current with detail.versionNumber 1 by the operator (assetActivity.ts recordVersionAction). Cleanup deletes the drill with its current If-Match.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Drills', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create and change drills.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DRILL,
    renameDrill(TC_NAME_2, 'second name'),
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', min_length: 2, max_length: 2 }, { path: 'data.0.after.name', equals: TC_NAME }],
      save: { hist_v1_id: 'data.0.id' },
      description: 'find version 1 of the drill',
      text: 'Open the list of saved versions and pick version 1',
      expected: 'Two versions are listed; version 1 has the first name.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/{{hist_v1_id}}/restore', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.id', equals: '{{hist_tc_id}}' }, { path: 'data.name', equals: TC_NAME }],
      description: 'make version 1 current',
      text: 'Make version 1 the current version of the drill',
      expected: 'The drill is saved again with its first name.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.name', equals: TC_NAME }],
      description: 'the drill reads back with its first name',
      text: 'Open the drill', expected: 'It shows its first name again.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 3, max_length: 3 },
        { path: 'data.2.versionNumber', equals: 3 },
        { path: 'data.2.action', equals: 'test-case.update' },
        { path: 'data.2.after.name', equals: TC_NAME },
        { path: 'data.2.isCurrent', equals: true },
        { path: 'data.1.isCurrent', equals: false },
      ],
      description: 'making a version current adds a new third version',
      text: 'Open the list of saved versions again',
      expected: 'Three versions are listed; the newest, number 3, has the first name and is marked current. Nothing earlier was overwritten.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/history', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', some: { action: 'asset.version.made_current', 'detail.versionNumber': 1, actorUserId: '{{hist_operator_id}}' } },
        { path: 'data', some: { action: 'test-case.update', actorUserId: '{{hist_operator_id}}' } },
      ],
      description: 'the history records which version was made current',
      text: 'Open the history of the drill',
      expected: 'It records that this operator made version 1 current.' },
  ],
  cleanupSteps: DRILL_CLEANUP,
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'versions', 'restore', 'drills', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One drill with a name unique to this run, renamed once and then put back.', source: 'generated at run time' },
  expected: 'The drill returns to its first name, a third version is added and marked current, the history names the version made current, and the drill is removed.',
  commonFailureCauses: 'Making a version current changed nothing, overwrote an earlier version, or was not recorded in the history.',
});

/* ------------------------------------------------------------------------- */
/* 3. Drill: notes and the merged history                                     */
/* ------------------------------------------------------------------------- */

const DRILL_NOTE = addNote('test-cases', 'hist_tc_id', 'drill');

C.push({
  key: 'SB-FN-HIST-DRILL-NOTE-AND-HISTORY',
  name: 'A note on a drill appears in its history next to its creation and its rename, and an empty note is refused',
  objective: 'Confirm that the history of a drill brings together everything that happened to it: that it was created, that it was renamed (showing the old and the new name), and a note added to it. Also check that a note with no text is refused.',
  description: 'POST /api/v1/test-cases (emits biz.case.created and audits test-case.create); PUT rename (test-case.update with changes [{field:"name", before, after}], assetFieldDiff.ts diffStates). POST /test-cases/{id}/notes {text:"   "} answers 422 validation_failed "text is required" (assetNotes.ts addNote). POST …/notes {text} answers 200 data {id note_…, text, author the operator}. GET /test-cases/{id}/history answers data holding biz.case.created, test-case.create, test-case.update by the operator, and note.added with detail.text the note; the raw answer contains "field":"name","before":"<first name>","after":"<new name>". Cleanup deletes the drill.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p1',
  owner: OWNER, component: 'Drills', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create drills and add notes.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DRILL,
    renameDrill(TC_NAME_2, 'second name'),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/notes', headers: BEARER,
      body: { text: '   ' }, expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'text is required' }],
      description: 'a note with no text is refused',
      text: 'Try to add a note that contains only spaces',
      expected: 'The application refuses and says the note text is required.',
      testData: 'A note of three spaces.' },
    DRILL_NOTE.step,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/history', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', some: { action: 'biz.case.created' } },
        { path: 'data', some: { action: 'test-case.create', actorUserId: '{{hist_operator_id}}' } },
        { path: 'data', some: { action: 'test-case.update', actorUserId: '{{hist_operator_id}}' } },
        DRILL_NOTE.inHistory,
      ],
      expected_body_contains: `"field":"name","before":"${TC_NAME}","after":"${TC_NAME_2}"`,
      description: 'the history shows the creation, the rename with both names, and the note',
      text: 'Open the history of the drill',
      expected: 'It shows the drill was created and renamed by this operator, with the old and the new name, and it shows the note. The empty note does not appear.' },
  ],
  atomicityNote: NOTE_STAYS,
  cleanupSteps: DRILL_CLEANUP,
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'history', 'notes', 'drills', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One drill with a name unique to this run, renamed once, and one note unique to this run.', source: 'generated at run time' },
  expected: 'The empty note is refused; the history lists creation, rename (with both names) and the note; the drill is removed.',
  commonFailureCauses: 'Notes or changes stopped appearing in the merged history, or an empty note was accepted.',
});

/* ------------------------------------------------------------------------- */
/* 4. Drill: compare two saved versions                                      */
/* ------------------------------------------------------------------------- */

const SNAP_NAME = 'TE-HIST-SNAP-{{rand}}-{{ts}}';

C.push({
  key: 'SB-FN-HIST-DRILL-COMPARE-TWO-VERSIONS',
  name: 'Comparing two saved versions of a drill lists what was added, removed, changed and left the same, and can be downloaded as text',
  objective: 'Save two versions of a drill by hand, the second with a different priority, a new owner and without the tags of the first. Confirm the comparison counts one field added, one removed, one changed and one unchanged, shows the priority moving from Low to High, and that the same comparison can be downloaded as a text file with that summary.',
  description: 'POST /api/v1/test-cases (v1). POST /test-cases/{id}/versions {snapshot:{name, priority:"Low", tags:["alpha"]}, label} and {snapshot:{name, priority:"High", owner:"Payments team"}} each answer data.saved true (assetVersionRecord.ts saveCurrentAsVersion, action asset.version.saved_as). GET …/versions: 3 entries, data.1 and data.2 are the two saved versions. GET …/versions/compare?left=v2&right=v3 answers data.left.versionNumber 2, data.right.versionNumber 3, data.right.label containing "(current)", comparison.summary {added 1, removed 1, changed 1, unchanged 1}, fields containing priority changed Low→High, owner added, tags removed, name same (versionCompare.ts compareSnapshots), data.text starting "Sand Bench version comparison". With &format=txt: text/plain, content-disposition "…-v2-vs-v3.txt", body containing "Summary : 1 added, 1 removed, 1 changed, 1 unchanged". Cleanup deletes the drill.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Drills', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create drills.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DRILL,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER,
      body: { snapshot: { name: SNAP_NAME, priority: 'Low', tags: ['alpha'] }, label: 'first hand-saved version' }, expected_status: 200,
      expect_json: [{ path: 'data.saved', equals: true }],
      description: 'save a first version by hand',
      text: 'Save the drill as a new version: priority Low, one tag "alpha"',
      expected: 'The version is saved.',
      testData: 'A drill name unique to this run, priority Low, tag alpha.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER,
      body: { snapshot: { name: SNAP_NAME, priority: 'High', owner: 'Payments team' }, label: 'second hand-saved version' }, expected_status: 200,
      expect_json: [{ path: 'data.saved', equals: true }],
      description: 'save a second version by hand',
      text: 'Save another version: priority High, owner "Payments team", no tags',
      expected: 'The version is saved.',
      testData: 'The same name, priority High, owner Payments team.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 3, max_length: 3 },
        { path: 'data.1.action', equals: 'asset.version.saved_as' },
        { path: 'data.1.after.priority', equals: 'Low' },
        { path: 'data.2.after.priority', equals: 'High' },
        { path: 'data.2.isCurrent', equals: true },
      ],
      save: { hist_va_id: 'data.1.id', hist_vb_id: 'data.2.id' },
      description: 'both hand-saved versions are listed after the first',
      text: 'Open the list of saved versions',
      expected: 'Three versions: the original, then the two saved by hand, the last one marked current.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/compare?left={{hist_va_id}}&right={{hist_vb_id}}', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data.left.versionNumber', equals: 2 },
        { path: 'data.right.versionNumber', equals: 3 },
        { path: 'data.right.label', contains: '(current)' },
        { path: 'data.comparison.summary.added', equals: 1 },
        { path: 'data.comparison.summary.removed', equals: 1 },
        { path: 'data.comparison.summary.changed', equals: 1 },
        { path: 'data.comparison.summary.unchanged', equals: 1 },
        { path: 'data.comparison.fields', some: { field: 'priority', status: 'changed', left: 'Low', right: 'High' } },
        { path: 'data.comparison.fields', some: { field: 'owner', status: 'added' } },
        { path: 'data.comparison.fields', some: { field: 'tags', status: 'removed' } },
        { path: 'data.comparison.fields', some: { field: 'name', status: 'same' } },
        { path: 'data.text', contains: 'Sand Bench version comparison' },
      ],
      description: 'compare version 2 with version 3',
      text: 'Compare version 2 with version 3',
      expected: 'The comparison shows one field added (owner), one removed (tags), one changed (priority Low to High) and one the same (name).' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/compare?left={{hist_va_id}}&right={{hist_vb_id}}&format=txt', headers: BEARER, expected_status: 200,
      expect_headers: [{ name: 'content-type', contains: 'text/plain' }, { name: 'content-disposition', contains: '-v2-vs-v3.txt' }],
      expected_body_contains: 'Summary : 1 added, 1 removed, 1 changed, 1 unchanged',
      description: 'download the comparison as a text file',
      text: 'Download the same comparison as a text file',
      expected: 'A text file named after versions 2 and 3 is downloaded, with the same summary line.' },
  ],
  cleanupSteps: DRILL_CLEANUP,
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'versions', 'compare', 'drills', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One drill and two hand-saved versions with fixed, known differences; names unique to this run.', source: 'generated at run time' },
  expected: 'The comparison counts 1 added, 1 removed, 1 changed, 1 unchanged and names each field; the text download carries the same summary; the drill is removed.',
  commonFailureCauses: 'The comparison miscounted fields, or the text download lost its file name or summary.',
});

/* ------------------------------------------------------------------------- */
/* 5. Drill: comparison refusals                                             */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-HIST-DRILL-COMPARE-REFUSALS',
  name: 'A comparison of drill versions is refused when a version is missing, the same version is chosen twice, or an unknown file type is asked for',
  objective: 'Try four wrong ways of comparing versions of a drill and confirm each is refused with a plain reason: only one version given, the same version on both sides, a file type other than text or data, and a version that does not exist.',
  description: 'POST /api/v1/test-cases (v1); POST …/versions {snapshot:{name}} (v2); GET …/versions saves data.0.id and data.1.id (asked again until both versions are listed). GET …/versions/compare?left=v1 answers 422 "left and right (two version ids) are required"; ?left=v1&right=v1 answers 422 "Choose two different versions to compare"; ?left=v1&right=v2&format=pdf answers 422 "format must be txt or json"; ?left=v1&right=does-not-exist-<run> answers 404 "Version not found" (assetVersionCompare.ts, checked in that order). Cleanup deletes the drill.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Drills', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create drills.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DRILL,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER,
      body: { snapshot: { name: SNAP_NAME, priority: 'High' } }, expected_status: 200,
      expect_json: [{ path: 'data.saved', equals: true }],
      description: 'save a second version by hand',
      text: 'Save the drill as a new version', expected: 'The version is saved.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', min_length: 2, max_length: 2 }],
      save: { hist_v1_id: 'data.0.id', hist_v2_id: 'data.1.id' },
      // The version list can be read a moment before the version just saved is listed; a person opens the list again, and so does this step.
      poll: { timeout_ms: 8000, interval_ms: 1000 },
      description: 'the drill has two versions',
      text: 'Open the list of saved versions, and again if the version just saved is not listed yet', expected: 'Two versions are listed.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/compare?left={{hist_v1_id}}', headers: BEARER, expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'left and right (two version ids) are required' }],
      description: 'a comparison with only one version is refused',
      text: 'Ask for a comparison giving only one version',
      expected: 'The application refuses and says two versions are needed.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/compare?left={{hist_v1_id}}&right={{hist_v1_id}}', headers: BEARER, expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Choose two different versions to compare' }],
      description: 'comparing a version with itself is refused',
      text: 'Ask to compare version 1 with version 1',
      expected: 'The application refuses and asks for two different versions.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/compare?left={{hist_v1_id}}&right={{hist_v2_id}}&format=pdf', headers: BEARER, expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'format must be txt or json' }],
      description: 'an unknown download type is refused',
      text: 'Ask for the comparison as a PDF file',
      expected: 'The application refuses and says only text or data files are offered.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/compare?left={{hist_v1_id}}&right=does-not-exist-{{rand}}{{ts}}', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Version not found' }],
      description: 'comparing with a version that does not exist is refused',
      text: 'Ask to compare version 1 with a version that does not exist',
      expected: 'The application reports that the version was not found.',
      testData: 'A made-up version identity, unique to this run.' },
  ],
  cleanupSteps: DRILL_CLEANUP,
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'versions', 'compare', 'drills', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One drill with two versions, a name unique to this run, and a made-up version identity.', source: 'generated at run time' },
  expected: 'All four wrong comparisons are refused with their own reason; the drill is removed.',
  commonFailureCauses: 'A wrong comparison request was answered with a comparison, or failed with an internal error instead of a reason.',
});

/* ------------------------------------------------------------------------- */
/* 6. Drill: remove one version from the list                                */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-HIST-DRILL-REMOVE-ONE-VERSION',
  name: 'Removing the middle version of a drill keeps the numbers of the others, and the removed version can no longer be used',
  objective: 'Rename a drill twice so it has three versions, then remove version 2 from its list. Confirm versions 1 and 3 keep their numbers, that version 2 can no longer be downloaded or made current, that removing it again is harmless, and that the history records the removal.',
  description: 'POST /api/v1/test-cases; PUT rename twice (v2, v3). GET …/versions saves data.1.id (v2). DELETE /test-cases/{id}/versions/{v2} answers 200 data.deleted true (assetActivity.ts hideVersion adds a hidden marker; the audit trail is untouched); a second DELETE also answers data.deleted true (idempotent). GET …/versions answers 2 entries: data.0 versionNumber 1, data.1 versionNumber 3 with after.name the third name and isCurrent true. GET …/versions/{v2}/export and POST …/versions/{v2}/restore both answer 404 "Version not found". GET …/history has asset.version.deleted with detail.versionId v2. Cleanup deletes the drill.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Drills', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create and change drills.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DRILL,
    renameDrill(TC_NAME_2, 'second name'),
    renameDrill(TC_NAME_3, 'third name'),
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', min_length: 3, max_length: 3 }, { path: 'data.1.versionNumber', equals: 2 }, { path: 'data.1.after.name', equals: TC_NAME_2 }],
      save: { hist_v2_id: 'data.1.id' },
      description: 'the drill has three versions',
      text: 'Open the list of saved versions and pick version 2',
      expected: 'Three versions are listed; version 2 has the second name.' },
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/{{hist_v2_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.deleted', equals: true }],
      description: 'remove version 2 from the list',
      text: 'Remove version 2 from the version list', expected: 'The application confirms the version is removed.' },
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/{{hist_v2_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.deleted', equals: true }],
      description: 'removing it again is harmless',
      text: 'Remove version 2 a second time', expected: 'The application again confirms it is removed; nothing else changes.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 2, max_length: 2 },
        { path: 'data.0.versionNumber', equals: 1 },
        { path: 'data.1.versionNumber', equals: 3 },
        { path: 'data.1.after.name', equals: TC_NAME_3 },
        { path: 'data.1.isCurrent', equals: true },
      ],
      description: 'versions 1 and 3 remain, with their own numbers',
      text: 'Open the list of saved versions again',
      expected: 'Only versions 1 and 3 are listed; they keep their numbers and version 3 is still current.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/{{hist_v2_id}}/export', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Version not found' }],
      description: 'the removed version cannot be downloaded',
      text: 'Try to download the removed version 2', expected: 'The application reports that the version was not found.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/{{hist_v2_id}}/restore', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Version not found' }],
      description: 'the removed version cannot be made current',
      text: 'Try to make the removed version 2 current', expected: 'The application reports that the version was not found, and the drill keeps its third name.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/history', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', some: { action: 'asset.version.deleted', 'detail.versionId': '{{hist_v2_id}}', actorUserId: '{{hist_operator_id}}' } }],
      description: 'the history records the removal of version 2',
      text: 'Open the history of the drill', expected: 'It records that this operator removed version 2.' },
  ],
  cleanupSteps: DRILL_CLEANUP,
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'versions', 'drills', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One drill with a name unique to this run, renamed twice.', source: 'generated at run time' },
  expected: 'Version 2 disappears from the list while 1 and 3 keep their numbers; it can be neither downloaded nor made current; the removal is in the history; the drill is removed.',
  commonFailureCauses: 'Removing a version renumbered the others, or a removed version could still be made current.',
});

/* ------------------------------------------------------------------------- */
/* 7. Drill: saving a version by hand, refusals                              */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-HIST-DRILL-SAVED-VERSION-REFUSALS',
  name: 'A hand-saved drill version must hold content, and one that holds nothing a drill uses cannot be made current',
  objective: 'Confirm that saving a drill version by hand is refused when nothing is sent or when what is sent is a plain list, that a version holding only a field drills do not have is listed but refused when someone tries to make it current, that the drill is left unchanged, and that reporting a copy without saying which new record it became is refused.',
  description: 'POST /api/v1/test-cases. POST /test-cases/{id}/versions {} answers 422 "snapshot is required"; {snapshot:["x"]} answers 422 "snapshot must be an object" (assetVersionRecord.ts). {snapshot:{colour:"blue"}} answers data.saved true. GET …/versions: 2 entries, data.1 action asset.version.saved_as with after.colour blue. POST …/versions/{v2}/restore answers 422 "This version has no saved content to restore" (versionRestore.ts casePatchFromSnapshot finds no drill field). GET /test-cases/{id} data.name is still the first name. POST …/versions/{v2}/saved-as-new {} answers 422 "newResourceId is required". Cleanup deletes the drill.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Drills', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create drills.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DRILL,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER,
      body: {}, expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'snapshot is required' }],
      description: 'saving a version with nothing in it is refused',
      text: 'Try to save a new version without sending any content', expected: 'The application refuses and says the content is required.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER,
      body: { snapshot: ['x'] }, expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'snapshot must be an object' }],
      description: 'saving a plain list as a version is refused',
      text: 'Try to save a new version whose content is a plain list', expected: 'The application refuses and says the content must be a set of named fields.',
      testData: 'A list holding the single letter x.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER,
      body: { snapshot: { colour: 'blue' } }, expected_status: 200,
      expect_json: [{ path: 'data.saved', equals: true }],
      description: 'save a version holding only a field drills do not have',
      text: 'Save a new version that holds only a colour', expected: 'The version is saved.',
      testData: 'One field, colour, set to blue.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 2, max_length: 2 },
        { path: 'data.1.action', equals: 'asset.version.saved_as' },
        { path: 'data.1.after.colour', equals: 'blue' },
        { path: 'data.1.versionNumber', equals: 2 },
      ],
      save: { hist_v2_id: 'data.1.id' },
      description: 'the hand-saved version is listed as version 2',
      text: 'Open the list of saved versions', expected: 'Two versions are listed; version 2 holds the colour.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/{{hist_v2_id}}/restore', headers: BEARER, expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'This version has no saved content to restore' }],
      description: 'a version with nothing a drill uses cannot be made current',
      text: 'Try to make version 2 current', expected: 'The application refuses and says the version has no content it can put back.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.name', equals: TC_NAME }],
      description: 'the drill is unchanged',
      text: 'Open the drill', expected: 'It still has its first name.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/{{hist_v2_id}}/saved-as-new', headers: BEARER,
      body: {}, expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'newResourceId is required' }],
      description: 'reporting a copy without naming the new record is refused',
      text: 'Try to record that version 2 was copied into a new drill, without saying which one', expected: 'The application refuses and asks which new record it became.' },
  ],
  cleanupSteps: DRILL_CLEANUP,
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'versions', 'restore', 'drills', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One drill with a name unique to this run and one hand-saved version holding only a colour.', source: 'generated at run time' },
  expected: 'Empty and list-shaped versions are refused; the colour-only version is listed but cannot be made current; the drill is unchanged; the copy report without a record is refused; the drill is removed.',
  commonFailureCauses: 'Making a version with no drill content current wiped the drill, or empty versions were accepted.',
});

/* ------------------------------------------------------------------------- */
/* 8. Drill: activity of a removed drill                                     */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-HIST-DRILL-REMOVED-ACTIVITY-REFUSED',
  name: 'Once a drill is removed, its history, versions and notes can no longer be read or added to',
  objective: 'Confirm that after a drill is removed, nobody can still read its history or its saved versions, download one of its old versions, or add a note to it: each request reports that the drill does not exist.',
  description: 'POST /api/v1/test-cases; GET …/versions saves data.0.id (v1). DELETE /test-cases/{id} with If-Match answers 200 {deleted:true, id}. Then GET …/history, GET …/versions, GET …/versions/{v1}/export and POST …/notes each answer 404 not_found "Drill not found": the record check (assetActivity.ts assertVisible → collections.ts getCase, deleted_at IS NULL) runs before every activity route. Cleanup is a guarded re-delete that accepts "already gone", then a check that the drill is gone.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Drills', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create and remove drills.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DRILL,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', min_length: 1, max_length: 1 }, { path: 'data.0.action', equals: 'test-case.create' }],
      save: { hist_v1_id: 'data.0.id' },
      description: 'the new drill has one version',
      text: 'Open the list of saved versions', expected: 'One version is listed: the drill as created.' },
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}', headers: { ...BEARER, 'if-match': '{{hist_tc_etag}}' }, expected_status: 200,
      expect_json: [{ path: 'deleted', equals: true }, { path: 'id', equals: '{{hist_tc_id}}' }],
      description: 'remove the drill',
      text: 'Remove the drill', expected: 'The application confirms the drill is removed.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/history', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Drill not found' }],
      description: 'the history of the removed drill is refused',
      text: 'Try to open the history of the removed drill', expected: 'The application reports that the drill was not found.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Drill not found' }],
      description: 'the version list of the removed drill is refused',
      text: 'Try to open the list of saved versions of the removed drill', expected: 'The application reports that the drill was not found.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/versions/{{hist_v1_id}}/export', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Drill not found' }],
      description: 'an old version of the removed drill cannot be downloaded',
      text: 'Try to download version 1 of the removed drill', expected: 'The application reports that the drill was not found.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{hist_tc_id}}/notes', headers: BEARER,
      body: { text: 'TE-HIST-NOTE-{{rand}}-{{ts}}: should be refused.' }, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Drill not found' }],
      description: 'a note cannot be added to the removed drill',
      text: 'Try to add a note to the removed drill', expected: 'The application reports that the drill was not found, and no note is kept.' },
  ],
  cleanupSteps: DRILL_CLEANUP,
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'history', 'versions', 'notes', 'drills', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One drill with a name unique to this run, removed during the test.', source: 'generated at run time' },
  expected: 'After removal, history, versions, version download and notes all report that the drill does not exist.',
  commonFailureCauses: 'The activity routes stopped checking that the drill still exists, so a removed drill\'s content could still be read.',
});

/* ------------------------------------------------------------------------- */
/* 9. Drill set: versions, make current, note, history                        */
/* ------------------------------------------------------------------------- */

const SU_NOTE = addNote('test-suites', 'hist_su_id', 'drill set');

C.push({
  key: 'SB-FN-HIST-DRILL-SET-VERSIONS-NOTE-HISTORY',
  name: 'A renamed drill set lists both versions, can be put back to its first name, and shows a note in its history',
  objective: 'Rename a drill set, then confirm its version list holds the first and the new name, that making the first version current brings the first name back, and that a note added to it appears in its history together with the rename and the version made current.',
  description: 'POST /api/v1/test-suites (201 su_…, test-suite.create); PUT /test-suites/{id} with If-Match and a new name (data.name, data.etag). GET …/versions: 2 entries, data.0 versionNumber 1 action test-suite.create after.name first name, data.1 versionNumber 2 action test-suite.update after.name new name isCurrent true, meta.supportsRestore true. POST …/versions/{v1}/restore answers data.name the first name (versionRestore.ts restoreSuiteVersion). GET /test-suites/{id} data.name first name. POST …/notes; GET …/history has test-suite.update, asset.version.made_current (detail.versionNumber 1) and note.added with the note text. Cleanup deletes the drill set.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Drill sets', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create and change drill sets.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DRILL_SET,
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/test-suites/{{hist_su_id}}', headers: { ...BEARER, 'if-match': '{{hist_su_etag}}' },
      body: { name: SU_NAME_2 }, expected_status: 200,
      expect_json: [{ path: 'data.id', equals: '{{hist_su_id}}' }, { path: 'data.name', equals: SU_NAME_2 }],
      save: { hist_su_etag: 'data.etag' },
      description: 'rename the drill set',
      text: 'Rename the drill set and save', expected: 'The new name is saved.', testData: 'A new drill set name unique to this run.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-suites/{{hist_su_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 2, max_length: 2 },
        { path: 'data.0.versionNumber', equals: 1 },
        { path: 'data.0.action', equals: 'test-suite.create' },
        { path: 'data.0.after.name', equals: SU_NAME },
        { path: 'data.1.versionNumber', equals: 2 },
        { path: 'data.1.action', equals: 'test-suite.update' },
        { path: 'data.1.after.name', equals: SU_NAME_2 },
        { path: 'data.1.isCurrent', equals: true },
        { path: 'meta.supportsRestore', equals: true },
      ],
      save: { hist_v1_id: 'data.0.id' },
      description: 'the version list holds the first and the new name',
      text: 'Open the list of saved versions of the drill set',
      expected: 'Two versions: number 1 with the first name, number 2, current, with the new name.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-suites/{{hist_su_id}}/versions/{{hist_v1_id}}/restore', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.id', equals: '{{hist_su_id}}' }, { path: 'data.name', equals: SU_NAME }],
      description: 'make version 1 current',
      text: 'Make version 1 the current version of the drill set', expected: 'The drill set is saved again with its first name.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-suites/{{hist_su_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.name', equals: SU_NAME }],
      description: 'the drill set reads back with its first name',
      text: 'Open the drill set', expected: 'It shows its first name again.' },
    SU_NOTE.step,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-suites/{{hist_su_id}}/history', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', some: { action: 'test-suite.update', actorUserId: '{{hist_operator_id}}' } },
        { path: 'data', some: { action: 'asset.version.made_current', 'detail.versionNumber': 1 } },
        SU_NOTE.inHistory,
      ],
      description: 'the history shows the rename, the version made current and the note',
      text: 'Open the history of the drill set',
      expected: 'It shows the rename by this operator, that version 1 was made current, and the note.' },
  ],
  atomicityNote: NOTE_STAYS,
  cleanupSteps: DRILL_SET_CLEANUP,
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'versions', 'restore', 'notes', 'history', 'drill-sets', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One empty drill set with a name unique to this run, renamed once, and one note unique to this run.', source: 'generated at run time' },
  expected: 'Both versions listed; version 1 made current brings the first name back; the history shows rename, restore and note; the drill set is removed.',
  commonFailureCauses: 'Drill set changes stopped producing versions, or making one current did not change the name back.',
});

/* ------------------------------------------------------------------------- */
/* 10. Dataset: versions, no make-current, note                              */
/* ------------------------------------------------------------------------- */

const DS_NOTE = addNote('datasets', 'hist_ds_id', 'dataset');

C.push({
  key: 'SB-FN-HIST-DATASET-VERSIONS-NO-RESTORE',
  name: 'A renamed dataset keeps both names as versions, but making an old one current is plainly refused for datasets',
  objective: 'Rename a dataset and confirm its version list holds the first and the new name and says that making an old version current is not offered. Trying it anyway is refused with a plain sentence and leaves the new name in place. A note added to the dataset appears in its history with the rename.',
  description: 'POST /api/v1/datasets (200 ds_…, dataset.create); PATCH /datasets/{id} with If-Match and a new name (registerCollections.ts; answers the row with name and etag). GET …/versions: 2 entries, data.0 action dataset.create after.name first name, data.1 action dataset.update after.name new name isCurrent true, meta.supportsRestore false (registerCollections.ts wires no restore). POST …/versions/{v1}/restore answers 501 {error:{code:"restore_not_supported", message:"Restore is not available for this asset type yet."}} (assetActivity.ts). GET /datasets/{id} name is still the new name. POST …/notes; GET …/history has dataset.update by the operator and note.added. Cleanup deletes the dataset (current If-Match) and checks it is gone.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Datasets', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create datasets.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DATASET,
    { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/datasets/{{hist_ds_id}}', headers: { ...BEARER, 'if-match': '{{hist_ds_etag}}' },
      body: { name: DS_NAME_2 }, expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{hist_ds_id}}' }, { path: 'name', equals: DS_NAME_2 }],
      description: 'rename the dataset',
      text: 'Rename the dataset and save', expected: 'The new name is saved.', testData: 'A new dataset name unique to this run.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets/{{hist_ds_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 2, max_length: 2 },
        { path: 'data.0.action', equals: 'dataset.create' },
        { path: 'data.0.after.name', equals: DS_NAME },
        { path: 'data.1.action', equals: 'dataset.update' },
        { path: 'data.1.after.name', equals: DS_NAME_2 },
        { path: 'data.1.isCurrent', equals: true },
        { path: 'meta.supportsRestore', equals: false },
      ],
      save: { hist_v1_id: 'data.0.id' },
      description: 'the version list holds both names and offers no make-current',
      text: 'Open the list of saved versions of the dataset',
      expected: 'Two versions with the first and the new name; making an old version current is not offered for datasets.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets/{{hist_ds_id}}/versions/{{hist_v1_id}}/restore', headers: BEARER, expected_status: 501,
      expect_json: RESTORE_NOT_SUPPORTED,
      expect_by_status: { '501': { expect_json: RESTORE_NOT_SUPPORTED } },
      description: 'making an old dataset version current is refused in plain words',
      text: 'Try to make version 1 of the dataset current anyway',
      expected: 'The application says this is not available for datasets yet.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets/{{hist_ds_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'name', equals: DS_NAME_2 }],
      description: 'the dataset keeps its new name',
      text: 'Open the dataset', expected: 'It still has the new name.' },
    DS_NOTE.step,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets/{{hist_ds_id}}/history', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', some: { action: 'dataset.create' } },
        { path: 'data', some: { action: 'dataset.update', actorUserId: '{{hist_operator_id}}' } },
        DS_NOTE.inHistory,
      ],
      description: 'the history shows the creation, the rename and the note',
      text: 'Open the history of the dataset', expected: 'It shows the dataset was created and renamed by this operator, and the note.' },
  ],
  atomicityNote: NOTE_STAYS,
  cleanupSteps: DATASET_CLEANUP,
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'versions', 'notes', 'history', 'datasets', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One empty dataset with a name unique to this run, renamed once, and one note unique to this run.', source: 'generated at run time' },
  expected: 'Both versions listed with no make-current offered; the attempt is refused in plain words and changes nothing; the history shows the rename and the note; the dataset is removed.',
  commonFailureCauses: 'The dataset version list stopped saying make-current is unavailable, or the refusal turned into an internal error.',
});

/* ------------------------------------------------------------------------- */
/* 11. Rule: make current only while in review                               */
/* ------------------------------------------------------------------------- */

const RULE_NOTE = addNote('rules', 'hist_rule_id', 'rule');

C.push({
  key: 'SB-FN-HIST-RULE-RESTORE-ONLY-IN-REVIEW',
  name: 'An old version of a rule can be made current while the rule is in review, but not once it is staged',
  objective: 'Raise a rule\'s severity, then confirm making its first version current puts the severity back to medium. After the rule is moved on to staged, making the higher-severity version current is refused with the same sentence a normal edit gets, and the rule stays as it was. A note on the rule appears in its history.',
  description: 'POST /api/v1/rules (in_review, severity medium, detection-rule.create); PUT /rules/{id} with If-Match severity high (detection-rule.update). GET …/versions: data.0 action detection-rule.create after.severity medium, data.1 action detection-rule.update after.severity high, meta.supportsRestore true; saves both ids. POST …/versions/{v1}/restore answers data.severity medium, data.status in_review (liveConsole.ts restore → updateDetectionRule with the current etag). GET /rules/{id} saves data.etag; POST /rules/{id}/stage with If-Match answers status staged. POST …/versions/{v2}/restore answers 422 "Only a rule in review can be edited directly. Move it back to review first." GET /rules/{id} data.status staged, data.severity medium. POST …/notes; GET …/history has asset.version.made_current and note.added. Cleanup deletes the rule with its current If-Match.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Rule Bench', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create rules.',
  steps: [
    OPERATOR_LOGIN,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules', headers: BEARER,
      body: { name: RULE_NAME, category: 'fraud', severity: 'medium', condition: RULE_CONDITION },
      expected_status: 200,
      expect_json: [{ path: 'id', matches: '^drl_' }, { path: 'status', equals: 'in_review' }, { path: 'severity', equals: 'medium' }],
      save: { hist_rule_id: 'id', hist_rule_etag: 'etag' },
      description: 'create a temporary rule (amounts of 10,000 or more), severity medium',
      text: 'Create a rule that flags payments of 10,000 or more, with severity medium',
      expected: 'The rule is saved and starts in review.',
      testData: 'A fraud rule with a name unique to this run.' },
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/rules/{{hist_rule_id}}', headers: { ...BEARER, 'if-match': '{{hist_rule_etag}}' },
      body: { name: RULE_NAME, category: 'fraud', severity: 'high', condition: RULE_CONDITION }, expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{hist_rule_id}}' }, { path: 'severity', equals: 'high' }],
      description: 'raise the severity to high',
      text: 'Raise the rule\'s severity to high and save', expected: 'The change is saved.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{hist_rule_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 2, max_length: 2 },
        { path: 'data.0.action', equals: 'detection-rule.create' },
        { path: 'data.0.after.severity', equals: 'medium' },
        { path: 'data.1.action', equals: 'detection-rule.update' },
        { path: 'data.1.after.severity', equals: 'high' },
        { path: 'meta.supportsRestore', equals: true },
      ],
      save: { hist_v1_id: 'data.0.id', hist_v2_id: 'data.1.id' },
      description: 'the version list holds medium then high',
      text: 'Open the list of saved versions of the rule', expected: 'Two versions: severity medium, then severity high.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/{{hist_rule_id}}/versions/{{hist_v1_id}}/restore', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.id', equals: '{{hist_rule_id}}' }, { path: 'data.severity', equals: 'medium' }, { path: 'data.status', equals: 'in_review' }],
      description: 'make version 1 current while the rule is in review',
      text: 'Make version 1 the current version of the rule', expected: 'The rule is back to severity medium and still in review.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{hist_rule_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.severity', equals: 'medium' }],
      save: { hist_rule_etag: 'data.etag' },
      description: 'read the rule as it is now',
      text: 'Open the rule', expected: 'It shows severity medium.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/{{hist_rule_id}}/stage', headers: { ...BEARER, 'if-match': '{{hist_rule_etag}}' },
      expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{hist_rule_id}}' }, { path: 'status', equals: 'staged' }],
      description: 'stage the rule',
      text: 'Move the rule on to the staged step', expected: 'The rule is now staged.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/{{hist_rule_id}}/versions/{{hist_v2_id}}/restore', headers: BEARER, expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Only a rule in review can be edited directly. Move it back to review first.' }],
      description: 'making a version current on a staged rule is refused',
      text: 'Try to make version 2 (severity high) current while the rule is staged',
      expected: 'The application refuses and says the rule must be moved back to review first.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{hist_rule_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.status', equals: 'staged' }, { path: 'data.severity', equals: 'medium' }],
      description: 'the staged rule is unchanged',
      text: 'Open the rule again', expected: 'It is still staged with severity medium.' },
    RULE_NOTE.step,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{hist_rule_id}}/history', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', some: { action: 'asset.version.made_current', 'detail.versionNumber': 1, actorUserId: '{{hist_operator_id}}' } },
        RULE_NOTE.inHistory,
      ],
      description: 'the history shows the version made current and the note',
      text: 'Open the history of the rule', expected: 'It records that this operator made version 1 current, and shows the note.' },
  ],
  atomicityNote: NOTE_STAYS,
  cleanupSteps: RULE_CLEANUP,
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'versions', 'restore', 'notes', 'history', 'rules', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One fraud rule with a name unique to this run, changed once, and one note unique to this run.', source: 'generated at run time' },
  expected: 'Version 1 is made current in review; on a staged rule the same action is refused and changes nothing; the history shows it; the rule is removed.',
  commonFailureCauses: 'Making a version current became a way round the rule review step, or stopped working for rules in review.',
});

/* ------------------------------------------------------------------------- */
/* 12. Message definition: export old version, make current                  */
/* ------------------------------------------------------------------------- */

const DEF_NOTE = addNote('definitions', 'hist_def_id', 'message definition');

C.push({
  key: 'SB-FN-HIST-DEFINITION-OLD-WORDING-BACK',
  name: 'The first description of a message definition can be downloaded from its versions and made current again',
  objective: 'Change the description of a message definition, then confirm its version list holds both descriptions, that the first version can be downloaded with the first description, and that making it current puts the first description back. A note on the definition appears in its history.',
  description: 'POST /api/v1/definitions (201 def_…, definition.created audited with the definition as after). PUT /definitions/{id} {description: second} answers the definition with the second description (definition.updated). GET …/versions: 2 entries, data.0 action definition.created after.description first, data.1 action definition.updated after.description second, meta.supportsRestore true. GET …/versions/{v1}/export: resourceType message_definition, versionNumber 1, snapshot.description first. POST …/versions/{v1}/restore answers data.description first (versionRestore.ts restoreDefinitionVersion). GET /definitions/{id} description first. POST …/notes; GET …/history has definition.updated and note.added. Cleanup deletes the definition.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Message definitions', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create message definitions.',
  steps: [
    OPERATOR_LOGIN,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions', headers: BEARER,
      body: { name: DEF_NAME, description: DEF_TEXT_1, msgTypeCode: 'pain.001.001.09', fields: [
        { name: 'OrderId', path: '/Order/OrderId', type: 'text', mandatory: true, maxLength: 35 },
        { name: 'Amount', path: '/Order/Amount', type: 'amount', mandatory: true },
      ] },
      expected_status: 201,
      expect_json: [{ path: 'id', matches: '^def_' }, { path: 'name', equals: DEF_NAME }, { path: 'description', equals: DEF_TEXT_1 }],
      save: { hist_def_id: 'id' },
      description: 'save a temporary message definition with its first description',
      text: 'Save a message definition with two fields and a first description',
      expected: 'The definition is saved with the first description.',
      testData: 'A definition name unique to this run; fields OrderId and Amount.' },
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/definitions/{{hist_def_id}}', headers: BEARER,
      body: { description: DEF_TEXT_2 }, expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{hist_def_id}}' }, { path: 'description', equals: DEF_TEXT_2 }],
      description: 'change the description',
      text: 'Change the description and save', expected: 'The second description is saved.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitions/{{hist_def_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 2, max_length: 2 },
        { path: 'data.0.action', equals: 'definition.created' },
        { path: 'data.0.after.description', equals: DEF_TEXT_1 },
        { path: 'data.1.action', equals: 'definition.updated' },
        { path: 'data.1.after.description', equals: DEF_TEXT_2 },
        { path: 'meta.supportsRestore', equals: true },
      ],
      save: { hist_v1_id: 'data.0.id' },
      description: 'the version list holds both descriptions',
      text: 'Open the list of saved versions of the definition', expected: 'Two versions: the first description, then the second.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitions/{{hist_def_id}}/versions/{{hist_v1_id}}/export', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'resourceType', equals: 'message_definition' },
        { path: 'versionNumber', equals: 1 },
        { path: 'snapshot.description', equals: DEF_TEXT_1 },
        { path: 'snapshot.name', equals: DEF_NAME },
      ],
      expect_headers: [{ name: 'content-disposition', contains: '-v1.json' }],
      description: 'download version 1 with the first description',
      text: 'Download version 1 of the definition as a file', expected: 'The file holds the first description.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/{{hist_def_id}}/versions/{{hist_v1_id}}/restore', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.id', equals: '{{hist_def_id}}' }, { path: 'data.description', equals: DEF_TEXT_1 }],
      description: 'make version 1 current',
      text: 'Make version 1 the current version of the definition', expected: 'The definition has its first description again.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitions/{{hist_def_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'description', equals: DEF_TEXT_1 }, { path: 'fieldCount', equals: 2 }],
      description: 'the definition reads back with its first description and both fields',
      text: 'Open the definition', expected: 'It shows the first description and still has both fields.' },
    DEF_NOTE.step,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitions/{{hist_def_id}}/history', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', some: { action: 'definition.updated', actorUserId: '{{hist_operator_id}}' } },
        DEF_NOTE.inHistory,
      ],
      description: 'the history shows the change and the note',
      text: 'Open the history of the definition', expected: 'It shows the description changes by this operator and the note.' },
  ],
  atomicityNote: NOTE_STAYS,
  cleanupSteps: DEFINITION_CLEANUP,
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'versions', 'restore', 'notes', 'history', 'definitions', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One message definition with a name unique to this run and two fixed descriptions, and one note unique to this run.', source: 'generated at run time' },
  expected: 'Both descriptions are kept as versions; version 1 downloads and is made current with the first description; the history shows the note; the definition is removed.',
  commonFailureCauses: 'A full save of a definition stopped being kept as a version, or making it current lost its fields.',
});

/* ------------------------------------------------------------------------- */
/* 13. Data feeder: compare, no make-current, note                           */
/* ------------------------------------------------------------------------- */

const FEEDER_NOTE = addNote('data-feeders', 'hist_feeder_id', 'data feeder');

C.push({
  key: 'SB-FN-HIST-FEEDER-COMPARE-PASSES',
  name: 'Comparing the two versions of an edited data feeder shows the passes going from three to one and the sends from six to two',
  objective: 'Edit a data feeder from three passes over its two-message dataset down to one, then compare its two versions and confirm the comparison shows the passes changed from three to one and the planned sends from six to two. Making the old version current is plainly refused for feeders, and a note appears in its history.',
  description: 'POST /api/v1/datasets; POST /datasets/{id}/messages (two messages); POST /api/v1/data-feeders repeatCount 3 (201, messageCount 6, data_feeder.created after {id, …feeder}); PUT /data-feeders/{id} with If-Match repeatCount 1 (messageCount 2; data_feeder.updated). GET …/versions: 2 entries, data.0 after.repeatCount 3, data.1 after.repeatCount 1, meta.supportsRestore false. GET …/versions/compare?left=v1&right=v2: comparison.fields has repeatCount changed 3→1 and messageCount changed 6→2, summary.changed at least 2. POST …/versions/{v1}/restore answers 501 restore_not_supported (registerDataFeeders.ts wires no restore). POST …/notes; GET …/history has data_feeder.updated and note.added. Cleanup deletes the feeder and the dataset.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Data feeders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create datasets and data feeders.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DATASET,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets/{{hist_ds_id}}/messages', headers: BEARER,
      body: { messages: [
        { name: 'TE-HIST-MSG-1', format: 'json', content: '{"orderId":"PO-00000001","amount":10}' },
        { name: 'TE-HIST-MSG-2', format: 'json', content: '{"orderId":"PO-00000002","amount":20}' },
      ] },
      expected_status: 200,
      expect_json: [{ path: 'datasetId', equals: '{{hist_ds_id}}' }, { path: 'stored', equals: 2 }],
      description: 'put two named messages into the dataset',
      text: 'Add two small messages to the dataset', expected: 'Both messages are stored.',
      testData: 'Two small order messages.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-feeders', headers: BEARER,
      body: feederBody(3), expected_status: 201,
      expect_json: [{ path: 'id', matches: '^dfd_' }, { path: 'repeatCount', equals: 3 }, { path: 'messageCount', equals: 6 }],
      save: { hist_feeder_id: 'id', hist_feeder_etag: 'etag' },
      description: 'save a feeder that goes through the dataset three times',
      text: 'Save a data feeder that goes through the dataset three times, in 2031',
      expected: 'The feeder is saved and will send six messages.',
      testData: 'A feeder name unique to this run; one message a minute on 6 January 2031.' },
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/data-feeders/{{hist_feeder_id}}', headers: { ...BEARER, 'if-match': '{{hist_feeder_etag}}' },
      body: feederBody(1), expected_status: 200,
      expect_json: [{ path: 'repeatCount', equals: 1 }, { path: 'messageCount', equals: 2 }],
      description: 'edit the feeder to one pass',
      text: 'Change the feeder to go through the dataset once, and save', expected: 'The feeder now sends two messages.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{hist_feeder_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 2, max_length: 2 },
        { path: 'data.0.after.repeatCount', equals: 3 },
        { path: 'data.1.after.repeatCount', equals: 1 },
        { path: 'meta.supportsRestore', equals: false },
      ],
      save: { hist_v1_id: 'data.0.id', hist_v2_id: 'data.1.id' },
      description: 'the version list holds three passes, then one',
      text: 'Open the list of saved versions of the feeder', expected: 'Two versions: three passes, then one pass.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{hist_feeder_id}}/versions/compare?left={{hist_v1_id}}&right={{hist_v2_id}}', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data.comparison.fields', some: { field: 'repeatCount', status: 'changed', left: 3, right: 1 } },
        { path: 'data.comparison.fields', some: { field: 'messageCount', status: 'changed', left: 6, right: 2 } },
        { path: 'data.comparison.summary.changed', min: 2 },
      ],
      description: 'compare the two feeder versions',
      text: 'Compare version 1 with version 2',
      expected: 'The comparison shows the passes going from three to one and the sends from six to two.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-feeders/{{hist_feeder_id}}/versions/{{hist_v1_id}}/restore', headers: BEARER, expected_status: 501,
      expect_json: RESTORE_NOT_SUPPORTED,
      expect_by_status: { '501': { expect_json: RESTORE_NOT_SUPPORTED } },
      description: 'making an old feeder version current is refused in plain words',
      text: 'Try to make version 1 of the feeder current', expected: 'The application says this is not available for feeders yet.' },
    FEEDER_NOTE.step,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{hist_feeder_id}}/history', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', some: { action: 'data_feeder.updated', actorUserId: '{{hist_operator_id}}' } }, FEEDER_NOTE.inHistory],
      description: 'the history shows the edit and the note',
      text: 'Open the history of the feeder', expected: 'It shows the edit by this operator and the note.' },
  ],
  atomicityNote: NOTE_STAYS,
  cleanupSteps: [...FEEDER_CLEANUP, ...DATASET_CLEANUP],
  cleanupTimeoutSeconds: 90,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'versions', 'compare', 'notes', 'history', 'data-feeders', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One dataset of two small messages and one data feeder in 2031, names unique to this run, and one note unique to this run.', source: 'generated at run time' },
  expected: 'The comparison shows passes 3 to 1 and sends 6 to 2; make-current is refused in plain words; the note is in the history; feeder and dataset are removed.',
  commonFailureCauses: 'A feeder edit stopped being kept as a version, or the comparison no longer shows the changed fields.',
});

/* ------------------------------------------------------------------------- */
/* 14. Schedule: versions, export, no make-current, note                     */
/* ------------------------------------------------------------------------- */

const SCHEDULE_NOTE = addNote('schedules', 'hist_schedule_id', 'schedule');

C.push({
  key: 'SB-FN-HIST-SCHEDULE-VERSIONS-NOTE',
  name: 'A renamed schedule keeps its first name as a downloadable version, refuses make-current, and shows a note in its history',
  objective: 'Rename a weekly schedule and confirm its version list holds the first and the new name, that the first version can be downloaded with the first name, that making it current is plainly refused for schedules, and that a note added to it appears in its history.',
  description: 'POST /api/v1/test-suites (target); POST /api/v1/schedules weekly, startsAt 2031-01-06T09:00:00.000Z (201 sch_…, schedule.created). PUT /schedules/{id} with If-Match and a new name (schedule.updated). GET …/versions: 2 entries, data.0 action schedule.created after.name first, data.1 action schedule.updated after.name new, isCurrent true, meta.supportsRestore false. GET …/versions/{v1}/export: resourceType run_schedule, versionNumber 1, snapshot.name first. POST …/versions/{v1}/restore answers 501 restore_not_supported. POST …/notes; GET …/history has schedule.updated and note.added. Cleanup deletes the schedule and the drill set.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Schedules', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create drill sets and schedules.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DRILL_SET,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/schedules', headers: BEARER,
      body: { name: SCHEDULE_NAME, cadence: 'weekly', targetType: 'suite', targetId: '{{hist_su_id}}', startsAt: SCHEDULE_START },
      expected_status: 201,
      expect_json: [{ path: 'id', matches: '^sch_' }, { path: 'name', equals: SCHEDULE_NAME }, { path: 'target_id', equals: '{{hist_su_id}}' }],
      save: { hist_schedule_id: 'id', hist_schedule_etag: 'etag' },
      description: 'create a weekly schedule for the drill set, first run in 2031',
      text: 'Create a weekly schedule for that drill set, starting on 6 January 2031',
      expected: 'The schedule is saved.',
      testData: 'A schedule name unique to this run; weekly; first run far in the future, so it never fires during the test.' },
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/schedules/{{hist_schedule_id}}', headers: { ...BEARER, 'if-match': '{{hist_schedule_etag}}' },
      body: { name: SCHEDULE_NAME_2 }, expected_status: 200,
      expect_json: [{ path: 'name', equals: SCHEDULE_NAME_2 }, { path: 'target_id', equals: '{{hist_su_id}}' }],
      description: 'rename the schedule',
      text: 'Rename the schedule and save', expected: 'The new name is saved; it still runs the same drill set.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/schedules/{{hist_schedule_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 2, max_length: 2 },
        { path: 'data.0.action', equals: 'schedule.created' },
        { path: 'data.0.after.name', equals: SCHEDULE_NAME },
        { path: 'data.1.action', equals: 'schedule.updated' },
        { path: 'data.1.after.name', equals: SCHEDULE_NAME_2 },
        { path: 'data.1.isCurrent', equals: true },
        { path: 'meta.supportsRestore', equals: false },
      ],
      save: { hist_v1_id: 'data.0.id' },
      description: 'the version list holds both names',
      text: 'Open the list of saved versions of the schedule', expected: 'Two versions with the first and the new name; make-current is not offered for schedules.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/schedules/{{hist_schedule_id}}/versions/{{hist_v1_id}}/export', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'resourceType', equals: 'run_schedule' },
        { path: 'versionNumber', equals: 1 },
        { path: 'snapshot.name', equals: SCHEDULE_NAME },
      ],
      expect_headers: [{ name: 'content-disposition', contains: '-v1.json' }],
      description: 'download version 1 with the first name',
      text: 'Download version 1 of the schedule as a file', expected: 'The file holds the first name.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/schedules/{{hist_schedule_id}}/versions/{{hist_v1_id}}/restore', headers: BEARER, expected_status: 501,
      expect_json: RESTORE_NOT_SUPPORTED,
      expect_by_status: { '501': { expect_json: RESTORE_NOT_SUPPORTED } },
      description: 'making an old schedule version current is refused in plain words',
      text: 'Try to make version 1 of the schedule current', expected: 'The application says this is not available for schedules yet.' },
    SCHEDULE_NOTE.step,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/schedules/{{hist_schedule_id}}/history', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', some: { action: 'schedule.updated', actorUserId: '{{hist_operator_id}}' } }, SCHEDULE_NOTE.inHistory],
      description: 'the history shows the rename and the note',
      text: 'Open the history of the schedule', expected: 'It shows the rename by this operator and the note.' },
  ],
  atomicityNote: NOTE_STAYS,
  cleanupSteps: SCHEDULE_CLEANUP,
  cleanupTimeoutSeconds: 90,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'versions', 'notes', 'history', 'schedules', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One empty drill set and one weekly schedule far in the future, names unique to this run, and one note unique to this run.', source: 'generated at run time' },
  expected: 'Both names are kept as versions; version 1 downloads with the first name; make-current is refused in plain words; the note is in the history; schedule and drill set are removed.',
  commonFailureCauses: 'A schedule edit stopped being kept as a version, or the refusal turned into an internal error.',
});

/* ------------------------------------------------------------------------- */
/* 15. Identities that do not exist                                          */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-HIST-UNKNOWN-RECORDS',
  name: 'History and versions of records that do not exist are refused for drills, drill sets, datasets and definitions, and empty for rules',
  objective: 'Ask for the history or saved versions of records that do not exist. Confirm drills, drill sets, datasets and message definitions each report that the record was not found, while a rule that does not exist simply has an empty history and version list, in which no version can be downloaded or made current.',
  description: 'Made-up identities "no-such-<run>" unique to each run. GET /api/v1/test-cases/{x}/history → 404 "Drill not found"; GET /test-suites/{x}/versions → 404 "Drill set not found"; GET /datasets/{x}/history → 404 "Dataset not found"; GET /definitions/{x}/versions → 404 "Definition not found" (assertVisible record checks: getCase, getSuite, getDataset, getSavedDefinition). Rules register no record check, and getHistory never refuses an unknown id: GET /rules/{x}/history → 200 data []; GET /rules/{x}/versions → 200 data [], meta.supportsRestore true; GET /rules/{x}/versions/{y}/export and POST …/{y}/restore → 404 "Version not found". Nothing is created.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Drills', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running and the operator can sign in.',
  steps: [
    OPERATOR_LOGIN,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/no-such-drill-{{rand}}{{ts}}/history', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Drill not found' }],
      description: 'history of a drill that does not exist',
      text: 'Ask for the history of a drill that does not exist', expected: 'The application reports that the drill was not found.',
      testData: 'A made-up drill identity, unique to this run.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-suites/no-such-set-{{rand}}{{ts}}/versions', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Drill set not found' }],
      description: 'versions of a drill set that does not exist',
      text: 'Ask for the saved versions of a drill set that does not exist', expected: 'The application reports that the drill set was not found.',
      testData: 'A made-up drill set identity, unique to this run.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets/no-such-dataset-{{rand}}{{ts}}/history', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Dataset not found' }],
      description: 'history of a dataset that does not exist',
      text: 'Ask for the history of a dataset that does not exist', expected: 'The application reports that the dataset was not found.',
      testData: 'A made-up dataset identity, unique to this run.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitions/no-such-definition-{{rand}}{{ts}}/versions', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Definition not found' }],
      description: 'versions of a message definition that does not exist',
      text: 'Ask for the saved versions of a message definition that does not exist', expected: 'The application reports that the definition was not found.',
      testData: 'A made-up definition identity, unique to this run.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/no-such-rule-{{rand}}{{ts}}/history', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', exists: true }, { path: 'data', max_length: 0 }],
      description: 'history of a rule that does not exist is an empty list',
      text: 'Ask for the history of a rule that does not exist', expected: 'An empty history is shown: nothing was ever recorded for it.',
      testData: 'A made-up rule identity, unique to this run.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/no-such-rule-{{rand}}{{ts}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', exists: true }, { path: 'data', max_length: 0 }, { path: 'meta.supportsRestore', equals: true }],
      description: 'versions of a rule that does not exist are an empty list',
      text: 'Ask for the saved versions of the same rule', expected: 'An empty version list is shown.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/no-such-rule-{{rand}}{{ts}}/versions/no-such-version-{{rand}}{{ts}}/export', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Version not found' }],
      description: 'no version of that rule can be downloaded',
      text: 'Try to download a version of that rule', expected: 'The application reports that the version was not found.',
      testData: 'A made-up version identity, unique to this run.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/no-such-rule-{{rand}}{{ts}}/versions/no-such-version-{{rand}}{{ts}}/restore', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Version not found' }],
      description: 'no version of that rule can be made current',
      text: 'Try to make a version of that rule current', expected: 'The application reports that the version was not found.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'history', 'versions', 'not-found', 'negative', 'auth-required'],
  dataProfile: { profile: 'none (read-only)', data: 'Made-up record identities unique to this run; nothing is created.', source: 'generated at run time' },
  expected: 'Drills, drill sets, datasets and definitions report "not found"; the unknown rule has an empty history and version list, and its versions cannot be downloaded or made current.',
  commonFailureCauses: 'A record check was dropped from the activity routes, or an unknown identity caused an internal error.',
});

export const SB_NEW_API_HIST_CASES: CaseDef[] = tagSource(FILE, C);
