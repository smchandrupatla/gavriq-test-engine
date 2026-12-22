/**
 * Actions on records through the application's API: archive one record, archive or delete many at once, refused bulk
 * actions, copy, activate / pause / resume. (Bringing a drill back to an earlier version is covered by
 * SB-FN-HIST-DRILL-MAKE-OLD-VERSION-CURRENT in sandbench-new-api-history-cases.ts, so it is not repeated here.)
 * Every case makes its own records
 * (names unique to the run), runs the action, reads the state afterwards, undoes it where the product allows, and
 * removes what it made. Nothing shared is ever archived, paused or deleted.
 *
 * Written from the product source of the build under test (D:\smchandrupatla\sbe-local-stack, apps/api/src), the
 * stack being down at the time of writing:
 *
 *   generic archive / bulk   modules/registerSpecComplete.ts (POST /api/v1/{rules|datasets|test-cases|test-suites|
 *                            data-files|reports|schedules}/bulk/:action and /:id/archive; archive answers
 *                            {id, deleted_at, status:"archived"}; rules need If-Match: "If-Match is required"),
 *                            modules/bulkActions.ts (DELETABLE, BULK_DELETE_ACTIONS archive|delete, NOT_IMPLEMENTED_BULK
 *                            duplicate|add-to-suite|run|merge -> 501 not_implemented "Bulk <action> is not available for
 *                            <resource> yet", "unsupported bulk action", "ids is required", ids de-duplicated, an unknown
 *                            or already-removed id is listed in failed with its message), modules/specContracts.ts
 *                            (bulkResult {requested, succeeded, failed}), modules/detectionRules.ts
 *                            (bulkDeleteDetectionRules: "If-Match is required for each rule id"; deleteDetectionRule:
 *                            "Rule not found", "Stale If-Match"), modules/dataAccess.ts (requireManage / requireView:
 *                            "<label> not found" for a removed row; labels Drill, Drill set, Dataset),
 *                            modules/scheduleStore.ts (deleteSchedule / setScheduleEnabled "Schedule not found").
 *   drills                   modules/registerTestCases.ts, modules/collections.ts (createCase answers {id, name, etag};
 *                            getCase "Drill not found"; updateCase), modules/assetActivity.ts (GET …/versions oldest
 *                            first with versionNumber, action, after, isCurrent, meta.supportsRestore; POST
 *                            …/versions/:versionId/restore answers {data:<updated drill>}, "Version not found",
 *                            records asset.version.made_current), modules/versionRestore.ts (casePatchFromSnapshot),
 *                            modules/auditedUpdate.ts + audit.ts (create stores {id, name, etag} as version 1).
 *   drill sets / datasets    modules/registerTestSuites.ts ("Drill set not found"), modules/collections.ts
 *                            (getDataset "Dataset not found").
 *   message definitions      modules/registerDefinitionRoutes.ts (POST /api/v1/definitions/bulk/:action: delete |
 *                            export, else 'Unknown bulk action "<action>"; use delete or export.'),
 *                            modules/messageDefinitions.ts (deleteSavedDefinitions answers {deleted, notFound}).
 *   data responder stubs     modules/registerDataResponders.ts (create, duplicate, archive, revisions, publish, activate,
 *                            pause, resume, consumer-status), modules/dataResponders.ts (duplicateStub "Copy of <name>",
 *                            sourceStubId; archiveStub; updateStub), modules/dataResponderRevisions.ts
 *                            (createDraftRevision, publishRevision -> stub active), modules/dataResponderApiStub.ts
 *                            (activateStub "Publish a revision before activating this stub." / "Archived Data Responder
 *                            stubs cannot be activated."; pauseStub "This stub is not currently answering. Activate it
 *                            first."; resumeStub "This stub is not currently paused."), modules/dataResponderConsumer.ts
 *                            (getConsumerStatus {activated, status}; archive stops the consumer: not_activated).
 *   errors                   kernel/errors.ts + app.ts envelope {error:{code, message}}; an empty JSON body is read as {}.
 *
 * Etags of this product carry their own double quotes (kernel/ids.ts etagFrom), which is why the rule bulk archive
 * writes the saved etag unquoted inside body_json.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';
import { cleanupVersionedFixture } from './sandbench-cleanup.js';

export const SB_NEW_API_ACT_SUITE: SuiteDef = {
  key: 'sb-new-api-actions',
  name: 'Actions on records: archive, changes to many records at once, copies, pause and resume',
  description:
    'Archiving one record or many at once, refused actions on many records, copying a test stub, and switching a test stub on, pausing and resuming it, each on records the check makes and removes itself.',
  typeKey: 'integration',
  category: 'qa',
};

const SUITE = SB_NEW_API_ACT_SUITE.key;
const OWNER = 'Sand Bench team';

/* ------------------------------------------------------------------------- */
/* Shared steps                                                              */
/* ------------------------------------------------------------------------- */

const BEARER = { authorization: 'Bearer {{token}}' };

const OPERATOR_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{username}}', password: '{{password}}' },
  expected_status: 200,
  expect_json: [{ path: 'token', exists: true }],
  save: { token: 'token' },
  description: 'operator login',
  text: 'Sign in as the operator',
  expected: 'The sign-in is accepted.',
} as const;

/** An id that never exists, used to show how a list action reports a record that is not there. */
const NO_DRILL = 'tc_00000000-0000-0000-0000-000000000000';

/* Drills -------------------------------------------------------------------- */

function createDrill(saveAs: string, name: string, words: { text: string; expected: string }) {
  return {
    action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases', headers: BEARER,
    body: { name, objective: 'Temporary drill of an automated check; safe to remove.' },
    expected_status: 200,
    expect_json: [{ path: 'id', matches: '^tc_' }, { path: 'name', equals: name }, { path: 'etag', exists: true }],
    save: { [saveAs]: 'id', [`${saveAs}_etag`]: 'etag' },
    description: `create a temporary drill (${saveAs})`,
    text: words.text,
    expected: words.expected,
    testData: 'A drill name unique to this run.',
  };
}

/** Remove a drill this case made: read its current version, delete with it, confirm it is gone. Archived counts as gone. */
function drillCleanup(id: string) {
  const etag = `${id}_cleanup_etag`;
  const url = `{{api}}/api/v1/test-cases/{{${id}}}`;
  return [
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: [id], expected_status: [200, 404],
      save: { [etag]: 'data.etag' },
      description: 'read the current version of the temporary drill',
      text: 'Read the current version of the drill this test made', expected: 'The drill is found, or was already archived or removed.' },
    { action: 'request', method: 'DELETE', url, headers: { ...BEARER, 'if-match': `{{${etag}}}` }, skip_if_missing: [id, etag],
      expected_status: [200, 404],
      description: 'delete the temporary drill',
      text: 'Remove the drill this test made', expected: 'The drill is removed, or was already gone.' },
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: [id], expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Drill not found' }],
      description: 'verify the drill is gone',
      text: 'Check that the drill can no longer be opened', expected: 'The application reports that the drill does not exist.' },
  ];
}

/* Drill sets ---------------------------------------------------------------- */

function createDrillSet(saveAs: string, name: string, caseIds?: string[]) {
  return {
    action: 'request', method: 'POST', url: '{{api}}/api/v1/test-suites', headers: BEARER,
    body: caseIds ? { name, caseIds } : { name },
    expected_status: 201,
    expect_json: [{ path: 'id', matches: '^su_' }, { path: 'name', equals: name }],
    save: { [saveAs]: 'id' },
    description: `create a temporary drill set (${saveAs})`,
    text: caseIds ? 'Create a drill set that holds the drill' : 'Create an empty drill set with a name unique to this run',
    expected: 'The drill set is created.',
    testData: 'A drill set name unique to this run.',
  };
}

function drillSetCleanup(id: string) {
  const etag = `${id}_cleanup_etag`;
  const url = `{{api}}/api/v1/test-suites/{{${id}}}`;
  return [
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: [id], expected_status: [200, 404],
      save: { [etag]: 'data.etag' },
      description: 'read the current version of the temporary drill set',
      text: 'Read the current version of the drill set this test made', expected: 'The drill set is found, or was already archived or removed.' },
    { action: 'request', method: 'DELETE', url, headers: { ...BEARER, 'if-match': `{{${etag}}}` }, skip_if_missing: [id, etag],
      expected_status: [200, 404],
      description: 'delete the temporary drill set',
      text: 'Remove the drill set this test made', expected: 'The drill set is removed, or was already gone.' },
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: [id], expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Drill set not found' }],
      description: 'verify the drill set is gone',
      text: 'Check that the drill set can no longer be opened', expected: 'The application reports that the drill set does not exist.' },
  ];
}

/* Rules --------------------------------------------------------------------- */

const RULE_NAME = 'TE-ACT-RULE-{{rand}}-{{ts}}';

const CREATE_RULE = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/rules', headers: BEARER,
  body: { name: RULE_NAME, category: 'fraud', severity: 'medium', condition: { kind: 'amount_gte', field: 'instdAmt', value: 10000 } },
  expected_status: 200,
  expect_json: [{ path: 'id', matches: '^drl_' }, { path: 'name', equals: RULE_NAME }, { path: 'status', equals: 'in_review' }, { path: 'etag', exists: true }],
  save: { act_rule_id: 'id', act_rule_etag: 'etag' },
  description: 'create a temporary rule (amounts of 10,000 or more)',
  text: 'Create a rule that flags payments of 10,000 or more',
  expected: 'The rule is saved and starts in review.',
  testData: 'A fraud rule with a name unique to this run: amount at least 10,000, severity medium.',
} as const;

const RULE_CLEANUP = [
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{act_rule_id}}', headers: BEARER, skip_if_missing: ['act_rule_id'], expected_status: [200, 404],
    save: { act_rule_cleanup_etag: 'data.etag' },
    description: 'read the current version of the temporary rule',
    text: 'Read the current version of the rule this test made', expected: 'The rule is found, or was already archived.' },
  { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/rules/{{act_rule_id}}', headers: { ...BEARER, 'if-match': '{{act_rule_cleanup_etag}}' },
    skip_if_missing: ['act_rule_id', 'act_rule_cleanup_etag'], expected_status: [200, 404],
    description: 'delete the temporary rule',
    text: 'Remove the rule this test made', expected: 'The rule is removed, or was already gone.' },
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{act_rule_id}}', headers: BEARER, skip_if_missing: ['act_rule_id'], expected_status: 404,
    expect_json: [{ path: 'error.message', equals: 'Rule not found' }],
    description: 'verify the rule is gone',
    text: 'Check that the rule can no longer be opened', expected: 'The application reports that the rule does not exist.' },
];

/* Message definitions ------------------------------------------------------- */

const DEF_FIELDS = [
  { name: 'OrderId', path: '/Order/OrderId', type: 'text', mandatory: true, maxLength: 35 },
  { name: 'Amount', path: '/Order/Amount', type: 'amount', mandatory: true },
];

function createDefinition(saveAs: string, name: string) {
  return {
    action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions', headers: BEARER,
    body: { name, description: 'Temporary definition of an automated check; safe to remove.', msgTypeCode: 'pain.001.001.09', fields: DEF_FIELDS },
    expected_status: 201,
    expect_json: [{ path: 'id', matches: '^def_' }, { path: 'name', equals: name }],
    save: { [saveAs]: 'id' },
    description: `save a temporary message definition (${saveAs})`,
    text: 'Save a small message definition with a name unique to this run',
    expected: 'The definition is saved.',
    testData: 'A definition name unique to this run; two fields, an order number and an amount.',
  };
}

function definitionCleanup(id: string) {
  const url = `{{api}}/api/v1/definitions/{{${id}}}`;
  return [
    { action: 'request', method: 'DELETE', url, headers: BEARER, skip_if_missing: [id], expected_status: [200, 404],
      description: 'delete the temporary message definition',
      text: 'Remove the message definition this test made', expected: 'It is removed, or was already gone.' },
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: [id], expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Definition not found' }],
      description: 'verify the message definition is gone',
      text: 'Check that the message definition can no longer be opened', expected: 'The application reports that it does not exist.' },
  ];
}

/* Data responder stubs ------------------------------------------------------ */

const STUB_NAME = 'TE-ACT-STUB-{{rand}}-{{ts}}';

const CREATE_STUB = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders', headers: BEARER,
  body: { name: STUB_NAME, description: 'Temporary test stub of an automated check; safe to remove.', technology: 'api' },
  expected_status: 201,
  expect_json: [{ path: 'id', matches: '^drs_' }, { path: 'name', equals: STUB_NAME }, { path: 'status', equals: 'draft' }, { path: 'technology', equals: 'api' }],
  save: { act_stub_id: 'id', act_stub_etag: 'etag' },
  description: 'create a temporary test stub that answers web requests',
  text: 'Create a test stub that answers web requests, with a name unique to this run',
  expected: 'The test stub is saved as a draft.',
  testData: 'A test stub name unique to this run; it answers web requests.',
} as const;

/** Branch a first draft revision of the stub and publish it, so the stub becomes active. */
const PUBLISH_STUB = [
  { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/revisions', headers: BEARER, body: {},
    expected_status: 201,
    expect_json: [{ path: 'id', exists: true }, { path: 'stubId', equals: '{{act_stub_id}}' }, { path: 'state', equals: 'draft' }, { path: 'revisionNumber', equals: 1 }],
    save: { act_rev_id: 'id', act_rev_etag: 'etag' },
    description: 'start a first draft of the stub\'s answers',
    text: 'Start a first draft of what the test stub answers', expected: 'Draft number 1 is created.' },
  { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/revisions/{{act_rev_id}}/publish', headers: { ...BEARER, 'if-match': '{{act_rev_etag}}' }, body: {},
    expected_status: 200,
    expect_json: [{ path: 'id', equals: '{{act_rev_id}}' }, { path: 'state', equals: 'published' }],
    description: 'publish the draft',
    text: 'Publish the draft', expected: 'The draft is published.' },
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}', headers: BEARER, expected_status: 200,
    expect_json: [{ path: 'status', equals: 'active' }, { path: 'activeRevisionId', equals: '{{act_rev_id}}' }],
    save: { act_stub_etag: 'etag' },
    description: 'the stub is now active on the published draft',
    text: 'Open the test stub', expected: 'It is now active and uses the published draft.' },
];

const ACTIVATE_STUB = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/activate', headers: BEARER, body: {},
  expected_status: 200,
  expect_json: [{ path: 'status', equals: 'answering' }, { path: 'consumerStateId', exists: true }],
  description: 'switch the stub on',
  text: 'Switch the test stub on', expected: 'The test stub starts answering.',
} as const;

function consumerStatus(activated: boolean, status: string, expected: string) {
  return {
    action: 'request', method: 'GET', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/consumer-status', headers: BEARER, expected_status: 200,
    expect_json: [{ path: 'activated', equals: activated }, { path: 'status', equals: status }],
    description: `the stub reports ${status}`,
    text: 'Ask the test stub whether it is answering', expected,
  };
}

/** A stub is removed in two moves (archive, then delete), each with the stub's current version (copied from sandbench-new-api-a-cases.ts). */
function stubCleanup(idVar: string) {
  const first = `${idVar}_cleanup_etag`;
  const second = `${idVar}_cleanup_etag2`;
  const url = `{{api}}/api/v1/data-responders/{{${idVar}}}`;
  return [
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: [idVar], expected_status: [200, 404], save: { [first]: 'etag' },
      description: 'read the current version of the temporary test stub', text: 'Read the current version of the test stub this test made',
      expected: 'The stub and its current version are shown.' },
    { action: 'request', method: 'POST', url: `${url}/archive`, headers: { ...BEARER, 'if-match': `{{${first}}}` }, body: {},
      skip_if_missing: [idVar, first], expected_status: [200, 409],
      description: 'archive the temporary test stub (already archived or deleted is fine)', text: 'Archive the test stub',
      expected: 'The stub is archived, or was already archived or deleted.' },
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: [idVar], expected_status: [200, 404], save: { [second]: 'etag' },
      description: 'read the stub version after archiving', text: 'Read the test stub again to get its new version', expected: 'The stub is shown with its new version.' },
    { action: 'request', method: 'DELETE', url, headers: { ...BEARER, 'if-match': `{{${second}}}` },
      skip_if_missing: [idVar, second], expected_status: [204, 409],
      description: 'delete the temporary test stub (already deleted is fine)', text: 'Delete the test stub', expected: 'The stub is deleted, or was already deleted.' },
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: [idVar], expected_status: 200,
      expect_json: [{ path: 'status', equals: 'deleted' }],
      description: 'verify the stub is marked deleted', text: 'Open the test stub once more', expected: 'It is marked deleted.' },
  ];
}

/* Schedules ----------------------------------------------------------------- */

const SCHEDULE_START = '2031-01-06T09:00:00.000Z';
const SCHEDULE_NAME = 'TE-ACT-SCH-{{rand}}-{{ts}}';

/* ------------------------------------------------------------------------- */
/* Cases                                                                     */
/* ------------------------------------------------------------------------- */

const C: CaseDef[] = [];

/* 1. Archive one drill ------------------------------------------------------ */

C.push({
  key: 'SB-FN-ACT-DRILL-ARCHIVE-HIDES-AND-LOCKS',
  name: 'An archived drill can no longer be opened, archived again or brought back from one of its earlier versions',
  objective: 'Archive a drill made for this check and confirm it is really put away: it can no longer be opened, archiving it a second time says it is not found, and bringing back the first saved version of it is refused in the same way.',
  description: 'POST /api/v1/test-cases (200, tc_…, etag). GET /test-cases/{id}/versions answers data[0].action test-case.create, versionNumber 1, meta.supportsRestore true; data[0].id is kept. POST /test-cases/{id}/archive (registerSpecComplete.ts → bulkActions.softDelete, requireManage) answers 200 {id, deleted_at, status:"archived"}. GET /test-cases/{id} answers 404 not_found "Drill not found"; a second archive answers 404 "Drill not found"; POST …/versions/{v1}/restore answers 404 "Drill not found" (assetActivity assertVisible → getCase, which skips deleted rows). Cleanup: the drill is already archived, so the delete is skipped and the final read confirms 404.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Drills', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create drills.',
  steps: [
    OPERATOR_LOGIN,
    createDrill('act_drill_id', 'TE-ACT-DRILL-{{rand}}-{{ts}}', { text: 'Create a drill with a name unique to this run', expected: 'The drill is created.' }),
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{act_drill_id}}/versions', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 1 },
        { path: 'data.0.action', equals: 'test-case.create' },
        { path: 'data.0.versionNumber', equals: 1 },
        { path: 'meta.supportsRestore', equals: true },
      ],
      save: { act_drill_v1: 'data.0.id' },
      description: 'the drill has a first saved version',
      text: 'Open the list of saved versions of the drill', expected: 'Version 1, made when the drill was created, is listed and can be brought back.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{act_drill_id}}/archive', headers: BEARER, body: {},
      expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{act_drill_id}}' }, { path: 'status', equals: 'archived' }, { path: 'deleted_at', exists: true }],
      description: 'archive the drill',
      text: 'Archive the drill', expected: 'The application confirms the drill is archived.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{act_drill_id}}', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Drill not found' }],
      description: 'the archived drill can no longer be opened',
      text: 'Try to open the drill', expected: 'The application says the drill is not found.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{act_drill_id}}/archive', headers: BEARER, body: {},
      expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Drill not found' }],
      description: 'archiving it again is refused: it is not found',
      text: 'Try to archive the drill a second time', expected: 'The application refuses and says the drill is not found; it does not pretend to archive it again.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/{{act_drill_id}}/versions/{{act_drill_v1}}/restore', headers: BEARER, body: {},
      expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Drill not found' }],
      description: 'bringing back version 1 of the archived drill is refused',
      text: 'Try to bring back the first saved version of the archived drill', expected: 'The application refuses and says the drill is not found.' },
  ],
  cleanupSteps: drillCleanup('act_drill_id'),
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'actions', 'archive', 'drills', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One drill with a name unique to this run.', source: 'generated at run time' },
  expected: 'The drill is archived; opening it, archiving it again and bringing back an old version are each refused as not found.',
  commonFailureCauses: 'Archiving stopped hiding the drill, or a second archive started answering success for a drill that is already gone.',
});

/* 2. Archive many drills at once --------------------------------------------- */

C.push({
  key: 'SB-FN-ACT-DRILL-BULK-ARCHIVE-REPORTS-EACH',
  name: 'Archiving several drills at once counts each drill once and names the one that could not be found',
  objective: 'Select two drills made for this check, one of them twice, plus a drill that does not exist, and archive them all in one go. Confirm the answer counts three different drills, says two were archived, names the missing one as not found, and that both real drills can no longer be opened.',
  description: `Two drills (POST /api/v1/test-cases, 200). POST /api/v1/test-cases/bulk/archive {ids:[a, b, a, "${NO_DRILL}"]} (bulkActions.bulkSoftDelete: ids de-duplicated, each softDeleted, failures collected) answers 200 {action:"archive", requested:3, succeeded:2, failed:[{id:"${NO_DRILL}", error:"Drill not found"}]}. GET /test-cases/{a} and /{b} each answer 404 "Drill not found". Cleanup finds both already archived and confirms 404.`,
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Drills', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create drills.',
  steps: [
    OPERATOR_LOGIN,
    createDrill('act_drill_a', 'TE-ACT-BULK-A-{{rand}}-{{ts}}', { text: 'Create a first drill with a name unique to this run', expected: 'The first drill is created.' }),
    createDrill('act_drill_b', 'TE-ACT-BULK-B-{{rand}}-{{ts}}', { text: 'Create a second drill with a name unique to this run', expected: 'The second drill is created.' }),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/bulk/archive', headers: BEARER,
      body: { ids: ['{{act_drill_a}}', '{{act_drill_b}}', '{{act_drill_a}}', NO_DRILL] },
      expected_status: 200,
      expect_json: [
        { path: 'action', equals: 'archive' },
        { path: 'requested', equals: 3 },
        { path: 'succeeded', equals: 2 },
        { path: 'failed', min_length: 1, max_length: 1 },
        { path: 'failed.0.id', equals: NO_DRILL },
        { path: 'failed.0.error', equals: 'Drill not found' },
      ],
      description: 'archive the selection: three different drills, two archived, one not found',
      text: 'Archive, in one go, the first drill, the second drill, the first drill again and a drill that does not exist',
      expected: 'The answer counts three different drills, two archived, and names the one that does not exist as not found.',
      testData: 'The two drills of this run (the first one listed twice) and an id that never exists.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{act_drill_a}}', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Drill not found' }],
      description: 'the first drill is archived',
      text: 'Try to open the first drill', expected: 'The application says it is not found.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{act_drill_b}}', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Drill not found' }],
      description: 'the second drill is archived',
      text: 'Try to open the second drill', expected: 'The application says it is not found.' },
  ],
  cleanupSteps: [...drillCleanup('act_drill_a'), ...drillCleanup('act_drill_b')],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  atomicityNote: { reason: 'tests-interaction', detail: 'The behaviour is an action on several drills at once, so the case makes two drills on purpose; both are archived by the case and confirmed gone in cleanup.' },
  tags: ['integration', 'sand-bench', 'api', 'actions', 'bulk', 'archive', 'drills', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'Two drills with names unique to this run, and one id that never exists.', source: 'generated at run time' },
  expected: 'Three different drills counted, two archived, the missing one reported by id; both drills are gone.',
  commonFailureCauses: 'The bulk action stopped removing repeated ids, or started reporting a missing drill as archived.',
});

/* 3. Bulk actions that do no work are refused ------------------------------- */

C.push({
  key: 'SB-FN-ACT-BULK-UNSUPPORTED-REFUSED',
  name: 'Bulk actions the application cannot really do are refused instead of reporting a made-up success',
  objective: 'Ask the application to copy several drills at once, to run several drill sets at once, to do an action it does not know, and to archive an empty selection. Confirm each request is refused with a plain sentence saying why, so the screen can never show a success for work that was not done.',
  description: `POST /api/v1/test-cases/bulk/duplicate {ids:["${NO_DRILL}"]} answers 501 {error:{code:"not_implemented", message:"Bulk duplicate is not available for test-cases yet"}}; POST /api/v1/test-suites/bulk/run answers 501 "Bulk run is not available for test-suites yet" (bulkActions.NOT_IMPLEMENTED_BULK, checked before the ids); POST /test-cases/bulk/explode answers 422 validation_failed "unsupported bulk action"; POST /test-cases/bulk/archive {ids:[]} answers 422 "ids is required" (registerSpecComplete.ts). Nothing is created or changed.`,
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Drills', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may change drills.',
  steps: [
    OPERATOR_LOGIN,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/bulk/duplicate', headers: BEARER, body: { ids: [NO_DRILL] },
      expected_status: 501,
      expect_json: [{ path: 'error.code', equals: 'not_implemented' }, { path: 'error.message', equals: 'Bulk duplicate is not available for test-cases yet' }],
      expect_by_status: { '501': { expect_json: [{ path: 'error.code', equals: 'not_implemented' }, { path: 'error.message', equals: 'Bulk duplicate is not available for test-cases yet' }] } },
      description: 'copying several drills at once is refused as not available',
      text: 'Ask to copy several drills at once', expected: 'The application refuses and says copying several drills at once is not available yet.',
      testData: 'An id that never exists; nothing is copied.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-suites/bulk/run', headers: BEARER, body: { ids: ['su_00000000-0000-0000-0000-000000000000'] },
      expected_status: 501,
      expect_json: [{ path: 'error.code', equals: 'not_implemented' }, { path: 'error.message', equals: 'Bulk run is not available for test-suites yet' }],
      expect_by_status: { '501': { expect_json: [{ path: 'error.code', equals: 'not_implemented' }, { path: 'error.message', equals: 'Bulk run is not available for test-suites yet' }] } },
      description: 'running several drill sets at once is refused as not available',
      text: 'Ask to run several drill sets at once', expected: 'The application refuses and says running several drill sets at once is not available yet.',
      testData: 'An id that never exists; nothing is run.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/bulk/explode', headers: BEARER, body: { ids: [NO_DRILL] },
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'unsupported bulk action' }],
      description: 'an action the application does not know is refused',
      text: 'Ask for an action on several drills that the application does not offer', expected: 'The application refuses and says the action is not supported.',
      testData: 'A made-up action name, "explode".' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-cases/bulk/archive', headers: BEARER, body: { ids: [] },
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'ids is required' }],
      description: 'archiving an empty selection is refused',
      text: 'Ask to archive drills without selecting any', expected: 'The application refuses and says at least one drill must be selected.',
      testData: 'An empty selection.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'actions', 'bulk', 'drills', 'negative', 'auth-required'],
  dataProfile: { profile: 'none (read-only)', data: 'Ids that never exist and an empty selection; nothing is created.', source: 'n/a' },
  expected: 'Copy-many and run-many are refused as not available yet; an unknown action and an empty selection are refused as invalid.',
  commonFailureCauses: 'A bulk action went back to answering success without doing anything.',
});

/* 4. Bulk delete of drill sets, then again -------------------------------- */

C.push({
  key: 'SB-FN-ACT-DRILL-SET-BULK-DELETE-TWICE',
  name: 'Deleting two drill sets at once removes both, and asking again reports both as not found',
  objective: 'Delete two drill sets made for this check in one go and confirm both are removed. Then ask to delete the same two again and confirm the application reports that neither was found, instead of claiming it deleted them a second time.',
  description: 'Two drill sets (POST /api/v1/test-suites, 201). POST /api/v1/test-suites/bulk/delete {ids:[a, b]} answers 200 {action:"delete", requested:2, succeeded:2, failed:[]}. GET /test-suites/{a} and /{b} answer 404 "Drill set not found". The same request again answers 200 requested 2, succeeded 0, failed holding both ids with error "Drill set not found" (softDelete → requireManage skips deleted rows). Cleanup confirms both are gone.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Drill sets', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create drill sets.',
  steps: [
    OPERATOR_LOGIN,
    createDrillSet('act_set_a', 'TE-ACT-SET-A-{{rand}}-{{ts}}'),
    createDrillSet('act_set_b', 'TE-ACT-SET-B-{{rand}}-{{ts}}'),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-suites/bulk/delete', headers: BEARER,
      body: { ids: ['{{act_set_a}}', '{{act_set_b}}'] },
      expected_status: 200,
      expect_json: [{ path: 'action', equals: 'delete' }, { path: 'requested', equals: 2 }, { path: 'succeeded', equals: 2 }, { path: 'failed', max_length: 0 }],
      description: 'delete both drill sets in one go',
      text: 'Delete both drill sets in one go', expected: 'The application reports two drill sets asked for and two deleted, none failed.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-suites/{{act_set_a}}', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Drill set not found' }],
      description: 'the first drill set is gone',
      text: 'Try to open the first drill set', expected: 'The application says it is not found.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-suites/{{act_set_b}}', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Drill set not found' }],
      description: 'the second drill set is gone',
      text: 'Try to open the second drill set', expected: 'The application says it is not found.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-suites/bulk/delete', headers: BEARER,
      body: { ids: ['{{act_set_a}}', '{{act_set_b}}'] },
      expected_status: 200,
      expect_json: [
        { path: 'requested', equals: 2 },
        { path: 'succeeded', equals: 0 },
        { path: 'failed', min_length: 2, max_length: 2 },
        { path: 'failed', some: { id: '{{act_set_a}}', error: 'Drill set not found' } },
        { path: 'failed', some: { id: '{{act_set_b}}', error: 'Drill set not found' } },
      ],
      description: 'deleting them again reports both as not found',
      text: 'Ask to delete the same two drill sets again', expected: 'Nothing is deleted; both are reported as not found.' },
  ],
  cleanupSteps: [...drillSetCleanup('act_set_a'), ...drillSetCleanup('act_set_b')],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  atomicityNote: { reason: 'tests-interaction', detail: 'The behaviour is an action on several drill sets at once, so the case makes two on purpose; the case deletes both and cleanup confirms they are gone.' },
  tags: ['integration', 'sand-bench', 'api', 'actions', 'bulk', 'drill-sets', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'Two empty drill sets with names unique to this run.', source: 'generated at run time' },
  expected: 'Both drill sets are deleted at once; the repeat deletes nothing and names both as not found.',
  commonFailureCauses: 'A repeated delete started counting already-removed drill sets as deleted.',
});

/* 5. Archiving a drill set leaves its drills alone -------------------------- */

C.push({
  key: 'SB-FN-ACT-DRILL-SET-ARCHIVE-KEEPS-DRILLS',
  name: 'Archiving a drill set puts the set away but leaves the drill it held untouched',
  objective: 'Make a drill and a drill set that holds it, then archive the drill set. Confirm the drill set can no longer be opened while the drill inside it still opens with its name, so archiving a set never takes its drills with it.',
  description: 'POST /api/v1/test-cases (200); POST /api/v1/test-suites {name, caseIds:[drill]} (201); GET /test-suites/{id} data.case_ids[0] = drill. POST /test-suites/{id}/archive answers 200 {id, status:"archived"}. GET /test-suites/{id} answers 404 "Drill set not found"; GET /test-cases/{drill} still answers 200 with its name. Cleanup removes the drill and confirms the set is gone.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Drill sets', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create drills and drill sets.',
  steps: [
    OPERATOR_LOGIN,
    createDrill('act_member_id', 'TE-ACT-MEMBER-{{rand}}-{{ts}}', { text: 'Create a drill with a name unique to this run', expected: 'The drill is created.' }),
    createDrillSet('act_set_id', 'TE-ACT-SET-{{rand}}-{{ts}}', ['{{act_member_id}}']),
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-suites/{{act_set_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.id', equals: '{{act_set_id}}' }, { path: 'data.case_ids.0', equals: '{{act_member_id}}' }],
      description: 'the drill set holds the drill',
      text: 'Open the drill set', expected: 'It holds the drill.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/test-suites/{{act_set_id}}/archive', headers: BEARER, body: {},
      expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{act_set_id}}' }, { path: 'status', equals: 'archived' }],
      description: 'archive the drill set',
      text: 'Archive the drill set', expected: 'The application confirms the drill set is archived.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-suites/{{act_set_id}}', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Drill set not found' }],
      description: 'the archived drill set can no longer be opened',
      text: 'Try to open the drill set', expected: 'The application says the drill set is not found.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-cases/{{act_member_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.id', equals: '{{act_member_id}}' }, { path: 'data.name', equals: 'TE-ACT-MEMBER-{{rand}}-{{ts}}' }],
      description: 'the drill it held still opens',
      text: 'Open the drill that was in the set', expected: 'The drill is still there, with its name.' },
  ],
  cleanupSteps: [...drillSetCleanup('act_set_id'), ...drillCleanup('act_member_id')],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'actions', 'archive', 'drill-sets', 'drills', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One drill and one drill set holding it, each with a name unique to this run.', source: 'generated at run time' },
  expected: 'The drill set is archived and cannot be opened; the drill it held is untouched; the drill is removed afterwards.',
  commonFailureCauses: 'Archiving a drill set started removing or hiding the drills it holds.',
});

/* 6. Archive a dataset ------------------------------------------------------ */

C.push({
  key: 'SB-FN-ACT-DATASET-ARCHIVE-THEN-NOTHING-THERE',
  name: 'An archived dataset can no longer be opened, removed or archived again',
  objective: 'Archive a dataset made for this check. Confirm it can no longer be opened, that removing it afterwards says it is not found, and that archiving it again in a list action names it as not found and archives nothing.',
  description: 'POST /api/v1/datasets (200, ds_…, etag). POST /datasets/{id}/archive answers 200 {id, status:"archived"} (bulkActions.softDelete, target datasets). GET /datasets/{id} answers 404 "Dataset not found" (getDataset). DELETE /datasets/{id} with the creation If-Match answers 404 "Dataset not found" (deleteDataset → requireManage). POST /datasets/bulk/archive {ids:[id]} answers 200 requested 1, succeeded 0, failed[0] {id, error:"Dataset not found"}. Cleanup (cleanupVersionedFixture) confirms 404.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Datasets', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create datasets.',
  steps: [
    OPERATOR_LOGIN,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets', headers: BEARER, body: { name: 'TE-ACT-DS-{{rand}}-{{ts}}' },
      expected_status: 200,
      expect_json: [{ path: 'id', matches: '^ds_' }, { path: 'name', equals: 'TE-ACT-DS-{{rand}}-{{ts}}' }, { path: 'row_count', equals: 0 }],
      save: { act_ds_id: 'id', act_ds_etag: 'etag' },
      description: 'create an empty temporary dataset',
      text: 'Create an empty dataset with a name unique to this run', expected: 'The dataset is created and holds no messages.',
      testData: 'A dataset name unique to this run.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets/{{act_ds_id}}/archive', headers: BEARER, body: {},
      expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{act_ds_id}}' }, { path: 'status', equals: 'archived' }],
      description: 'archive the dataset',
      text: 'Archive the dataset', expected: 'The application confirms the dataset is archived.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets/{{act_ds_id}}', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Dataset not found' }],
      description: 'the archived dataset can no longer be opened',
      text: 'Try to open the dataset', expected: 'The application says the dataset is not found.' },
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/datasets/{{act_ds_id}}', headers: { ...BEARER, 'if-match': '{{act_ds_etag}}' },
      expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Dataset not found' }],
      description: 'removing the archived dataset reports nothing there',
      text: 'Try to remove the dataset', expected: 'The application says the dataset is not found.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets/bulk/archive', headers: BEARER, body: { ids: ['{{act_ds_id}}'] },
      expected_status: 200,
      expect_json: [
        { path: 'requested', equals: 1 },
        { path: 'succeeded', equals: 0 },
        { path: 'failed.0.id', equals: '{{act_ds_id}}' },
        { path: 'failed.0.error', equals: 'Dataset not found' },
      ],
      description: 'archiving it again in a list action names it as not found',
      text: 'Select the dataset and archive it again with the list action', expected: 'Nothing is archived; the dataset is named as not found.' },
  ],
  cleanupSteps: cleanupVersionedFixture('datasets', 'act_ds_id'),
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'actions', 'archive', 'bulk', 'datasets', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One empty dataset with a name unique to this run.', source: 'generated at run time' },
  expected: 'The dataset is archived; opening, removing and archiving it again each report it as not found.',
  commonFailureCauses: 'An archived dataset still opens, or a second archive reports success.',
});

/* 7. Archive one rule: needs its current version ---------------------------- */

C.push({
  key: 'SB-FN-ACT-RULE-ARCHIVE-NEEDS-VERSION',
  name: 'A rule is archived only when the request says which version of the rule was last seen',
  objective: 'Try to archive a rule made for this check, first without saying which version of it was last read and then with an out-of-date version. Confirm both are refused and the rule stays as it was; then archive it with its current version and confirm it can no longer be opened.',
  description: 'POST /api/v1/rules (200, drl_…, status in_review, etag). POST /rules/{id}/archive without If-Match answers 412 precondition_failed "If-Match is required"; with If-Match "\\"stale-version\\"" answers 412 "Stale If-Match" (deleteDetectionRule). GET /rules/{id} still answers 200 data.status in_review. With the current etag it answers 200 {id, status:"archived"}; GET /rules/{id} then answers 404 "Rule not found". Cleanup confirms 404.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Rules', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create rules.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_RULE,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/{{act_rule_id}}/archive', headers: BEARER, body: {},
      expected_status: 412,
      expect_json: [{ path: 'error.code', equals: 'precondition_failed' }, { path: 'error.message', equals: 'If-Match is required' }],
      description: 'archiving without naming the version read is refused',
      text: 'Try to archive the rule without saying which version of it was last read', expected: 'The application refuses and asks for the version.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/{{act_rule_id}}/archive', headers: { ...BEARER, 'if-match': '"stale-version"' }, body: {},
      expected_status: 412,
      expect_json: [{ path: 'error.code', equals: 'precondition_failed' }, { path: 'error.message', equals: 'Stale If-Match' }],
      description: 'archiving with an out-of-date version is refused',
      text: 'Try to archive the rule naming a version that is out of date', expected: 'The application refuses because the version is out of date.',
      testData: 'A made-up, out-of-date version marker.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{act_rule_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.id', equals: '{{act_rule_id}}' }, { path: 'data.name', equals: RULE_NAME }, { path: 'data.status', equals: 'in_review' }],
      description: 'the rule is unchanged',
      text: 'Open the rule', expected: 'It is still there, still in review.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/{{act_rule_id}}/archive', headers: { ...BEARER, 'if-match': '{{act_rule_etag}}' }, body: {},
      expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{act_rule_id}}' }, { path: 'status', equals: 'archived' }],
      description: 'archiving with the current version succeeds',
      text: 'Archive the rule naming its current version', expected: 'The application confirms the rule is archived.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{act_rule_id}}', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Rule not found' }],
      description: 'the archived rule can no longer be opened',
      text: 'Try to open the rule', expected: 'The application says the rule is not found.' },
  ],
  cleanupSteps: RULE_CLEANUP,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'actions', 'archive', 'rules', 'concurrency', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One fraud rule with a name unique to this run.', source: 'generated at run time' },
  expected: 'Archiving without a version or with an old one is refused and changes nothing; with the current version the rule is archived and gone.',
  commonFailureCauses: 'The rule archive stopped checking the version, so a stale screen can archive a rule someone else just changed.',
});

/* 8. Archive rules in bulk: each needs its version --------------------------- */

C.push({
  key: 'SB-FN-ACT-RULE-BULK-ARCHIVE-NEEDS-VERSION',
  name: 'Archiving rules in one go leaves a rule alone until its current version is given with it',
  objective: 'Select a rule made for this check and archive it with the list action, first without its version. Confirm the rule is reported as not archived, with the reason, and still opens; then archive it again giving its current version and confirm it is archived and can no longer be opened.',
  description: 'POST /api/v1/rules (200, etag "<hex>" with its own quotes, kernel/ids.ts). POST /api/v1/rules/bulk/archive {ids:[id]} answers 200 {action:"archive", requested:1, succeeded:0, failed:[{id, error:"If-Match is required for each rule id"}]} (bulkDeleteDetectionRules). GET /rules/{id} still 200 in_review. POST /rules/bulk/archive with body_json {"ids":[id],"ifMatch":{id: etag}} answers 200 succeeded 1, failed []. GET /rules/{id} answers 404 "Rule not found". Cleanup confirms 404.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Rules', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create rules.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_RULE,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/bulk/archive', headers: BEARER, body: { ids: ['{{act_rule_id}}'] },
      expected_status: 200,
      expect_json: [
        { path: 'action', equals: 'archive' },
        { path: 'requested', equals: 1 },
        { path: 'succeeded', equals: 0 },
        { path: 'failed.0.id', equals: '{{act_rule_id}}' },
        { path: 'failed.0.error', equals: 'If-Match is required for each rule id' },
      ],
      description: 'archiving the rule without its version: not archived, reason given',
      text: 'Select the rule and archive it with the list action, without its version',
      expected: 'Nothing is archived; the rule is named with the reason that its version is needed.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{act_rule_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.id', equals: '{{act_rule_id}}' }, { path: 'data.status', equals: 'in_review' }],
      description: 'the rule is still there',
      text: 'Open the rule', expected: 'It is still there, still in review.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/bulk/archive', headers: BEARER,
      body_json: '{"ids":["{{act_rule_id}}"],"ifMatch":{"{{act_rule_id}}":{{act_rule_etag}}}}',
      expected_status: 200,
      expect_json: [{ path: 'requested', equals: 1 }, { path: 'succeeded', equals: 1 }, { path: 'failed', max_length: 0 }],
      description: 'archiving the rule with its current version succeeds',
      text: 'Archive the rule again with the list action, this time with its current version',
      expected: 'The rule is archived; nothing failed.',
      testData: 'The rule of this run and the version it was given when it was created.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{act_rule_id}}', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Rule not found' }],
      description: 'the archived rule can no longer be opened',
      text: 'Try to open the rule', expected: 'The application says the rule is not found.' },
  ],
  cleanupSteps: RULE_CLEANUP,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'actions', 'bulk', 'archive', 'rules', 'concurrency', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One fraud rule with a name unique to this run.', source: 'generated at run time' },
  expected: 'Without its version the rule is reported and kept; with it the rule is archived and gone.',
  commonFailureCauses: 'The list action became a way round the version check on rules, or the saved version no longer carries its quotes so the second request is not valid.',
  flakinessNotes: 'The second archive writes the saved version marker into the request as is; it relies on the application keeping the quotes around its version markers.',
});

/* 9. Copy an archived test stub -------------------------------------------- */

C.push({
  key: 'SB-FN-ACT-STUB-COPY-OF-ARCHIVED',
  name: 'An archived test stub can be copied into a new draft named after it, and the copy can be changed',
  objective: 'Archive a test stub made for this check and make a copy of it without choosing a name. Confirm the copy is a new draft called "Copy of" the original name, remembers which stub it came from, can be renamed and saved, and that the original stays archived.',
  description: 'POST /api/v1/data-responders {name, technology api} (201, draft). POST /{id}/archive with If-Match answers 200 status archived. POST /{id}/duplicate {} answers 201 with a new drs_ id, name "Copy of <name>", status draft, technology api, sourceStubId = original (dataResponders.duplicateStub; archived sources allowed). PUT /{copy} {name, technology api} with the copy etag answers 200 with the new name. GET /data-responders?include=archived lists the original as archived and the copy with its source. GET /{original} still archived. Cleanup archives and deletes both.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Data responders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create test stubs.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_STUB,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/archive', headers: { ...BEARER, 'if-match': '{{act_stub_etag}}' }, body: {},
      expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{act_stub_id}}' }, { path: 'status', equals: 'archived' }],
      description: 'archive the test stub',
      text: 'Archive the test stub', expected: 'The test stub is archived.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/duplicate', headers: BEARER, body: {},
      expected_status: 201,
      expect_json: [
        { path: 'id', matches: '^drs_' },
        { path: 'name', equals: `Copy of ${STUB_NAME}` },
        { path: 'status', equals: 'draft' },
        { path: 'technology', equals: 'api' },
        { path: 'sourceStubId', equals: '{{act_stub_id}}' },
      ],
      save: { act_copy_id: 'id', act_copy_etag: 'etag' },
      description: 'copy the archived stub without choosing a name',
      text: 'Make a copy of the archived test stub without choosing a name',
      expected: 'A new draft test stub is made, called "Copy of" the original name, that names the original as its source.' },
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/data-responders/{{act_copy_id}}', headers: { ...BEARER, 'if-match': '{{act_copy_etag}}' },
      body: { name: 'TE-ACT-STUB-COPY-{{rand}}-{{ts}}', description: 'Temporary copy of an automated check; safe to remove.', technology: 'api' },
      expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{act_copy_id}}' }, { path: 'name', equals: 'TE-ACT-STUB-COPY-{{rand}}-{{ts}}' }, { path: 'status', equals: 'draft' }],
      description: 'the copy can be renamed and saved',
      text: 'Rename the copy and save', expected: 'The new name is saved; the copy is still a draft.',
      testData: 'A new name unique to this run.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-responders?include=archived', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', some: { id: '{{act_stub_id}}', status: 'archived' } },
        { path: 'data', some: { id: '{{act_copy_id}}', sourceStubId: '{{act_stub_id}}', status: 'draft' } },
      ],
      description: 'the list including archived stubs shows both',
      text: 'Open the list of test stubs including archived ones', expected: 'The original is listed as archived and the copy as a draft made from it.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'name', equals: STUB_NAME }, { path: 'status', equals: 'archived' }],
      description: 'the original keeps its name and stays archived',
      text: 'Open the original test stub', expected: 'It still has its name and is still archived.' },
  ],
  cleanupSteps: [...stubCleanup('act_copy_id'), ...stubCleanup('act_stub_id')],
  cleanupTimeoutSeconds: 90,
  timeoutSeconds: 30,
  atomicityNote: { reason: 'tests-interaction', detail: 'The behaviour is the copy itself: the case makes a test stub and its copy on purpose, and archives and deletes both afterwards.' },
  tags: ['integration', 'sand-bench', 'api', 'actions', 'duplicate', 'archive', 'data-responders', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One test stub that answers web requests, and its copy, with names unique to this run.', source: 'generated at run time' },
  expected: 'The copy of the archived stub is an editable draft named "Copy of …" that points back to it; the original stays archived; both are removed.',
  commonFailureCauses: 'Copying an archived stub was refused, or the copy lost its link to the original.',
});

/* 10. A draft test stub cannot be switched on, paused or resumed ------------ */

C.push({
  key: 'SB-FN-ACT-STUB-DRAFT-CANNOT-ANSWER',
  name: 'A draft test stub cannot be switched on, paused or resumed, and each refusal says what to do',
  objective: 'Take a new test stub that has never been published and try to switch it on, pause it and resume it. Confirm each is refused with a sentence that says what is missing, and that the stub still reports it is not switched on.',
  description: 'POST /api/v1/data-responders {technology api} (201, draft). GET /{id}/consumer-status answers activated false, status not_activated. POST /{id}/activate answers 422 validation_failed "Publish a revision before activating this stub." (dataResponderApiStub.activateStub); POST /{id}/pause answers 409 conflict "This stub is not currently answering. Activate it first."; POST /{id}/resume answers 409 "This stub is not currently paused.". GET /{id} still status draft with no activeRevisionId; consumer-status still not_activated. Cleanup archives and deletes the stub.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Data responders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create test stubs.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_STUB,
    consumerStatus(false, 'not_activated', 'It says it has never been switched on.'),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/activate', headers: BEARER, body: {},
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Publish a revision before activating this stub.' }],
      description: 'switching on an unpublished stub is refused',
      text: 'Try to switch the test stub on', expected: 'The application refuses and says to publish it first.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/pause', headers: BEARER, body: {},
      expected_status: 409,
      expect_json: [{ path: 'error.code', equals: 'conflict' }, { path: 'error.message', equals: 'This stub is not currently answering. Activate it first.' }],
      description: 'pausing a stub that is not answering is refused',
      text: 'Try to pause the test stub', expected: 'The application refuses and says the stub is not answering yet.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/resume', headers: BEARER, body: {},
      expected_status: 409,
      expect_json: [{ path: 'error.code', equals: 'conflict' }, { path: 'error.message', equals: 'This stub is not currently paused.' }],
      description: 'resuming a stub that is not paused is refused',
      text: 'Try to resume the test stub', expected: 'The application refuses and says the stub is not paused.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'status', equals: 'draft' }, { path: 'activeRevisionId', exists: false }],
      description: 'the stub is still a draft with nothing published',
      text: 'Open the test stub', expected: 'It is still a draft, with nothing published.' },
    consumerStatus(false, 'not_activated', 'It still says it has never been switched on.'),
  ],
  cleanupSteps: stubCleanup('act_stub_id'),
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'actions', 'activate', 'pause', 'resume', 'data-responders', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One test stub that answers web requests, with a name unique to this run.', source: 'generated at run time' },
  expected: 'Switching on, pausing and resuming the draft are each refused with a reason; the stub stays a draft and is removed.',
  commonFailureCauses: 'A draft stub could be switched on without anything published, or pause and resume started answering success when nothing changed.',
});

/* 11. Pause and resume a live test stub -------------------------------------- */

C.push({
  key: 'SB-FN-ACT-STUB-PAUSE-RESUME',
  name: 'A published test stub can be switched on, paused and resumed, and pausing or resuming twice is refused',
  objective: 'Publish a test stub made for this check and switch it on. Confirm it reports answering, that pausing it makes it report paused and a second pause is refused, and that resuming it makes it answer again and a second resume is refused.',
  description: 'POST /api/v1/data-responders {technology api} (201); POST /{id}/revisions (201, draft, revisionNumber 1); POST /{id}/revisions/{rev}/publish with If-Match (200, state published); GET /{id} status active, activeRevisionId rev. POST /{id}/activate answers 200 {status:"answering", consumerStateId}; consumer-status activated true, status answering. POST /{id}/pause answers 200 {status:"paused"}; consumer-status paused; a second pause answers 409 "This stub is not currently answering. Activate it first." (pauseStub only updates rows not paused). POST /{id}/resume answers 200 {status:"answering"}; a second resume answers 409 "This stub is not currently paused."; consumer-status answering. Cleanup archives (which stops the stub) and deletes it.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Data responders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create, publish and switch on test stubs.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_STUB,
    ...PUBLISH_STUB,
    ACTIVATE_STUB,
    consumerStatus(true, 'answering', 'It says it is answering.'),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/pause', headers: BEARER, body: {},
      expected_status: 200,
      expect_json: [{ path: 'status', equals: 'paused' }],
      description: 'pause the stub',
      text: 'Pause the test stub', expected: 'The application confirms it is paused.' },
    consumerStatus(true, 'paused', 'It says it is paused.'),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/pause', headers: BEARER, body: {},
      expected_status: 409,
      expect_json: [{ path: 'error.code', equals: 'conflict' }, { path: 'error.message', equals: 'This stub is not currently answering. Activate it first.' }],
      description: 'pausing it a second time is refused',
      text: 'Try to pause the test stub again', expected: 'The application refuses because it is not answering.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/resume', headers: BEARER, body: {},
      expected_status: 200,
      expect_json: [{ path: 'status', equals: 'answering' }],
      description: 'resume the stub',
      text: 'Resume the test stub', expected: 'The application confirms it is answering again.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/resume', headers: BEARER, body: {},
      expected_status: 409,
      expect_json: [{ path: 'error.code', equals: 'conflict' }, { path: 'error.message', equals: 'This stub is not currently paused.' }],
      description: 'resuming it a second time is refused',
      text: 'Try to resume the test stub again', expected: 'The application refuses because it is not paused.' },
    consumerStatus(true, 'answering', 'It says it is answering again.'),
  ],
  cleanupSteps: stubCleanup('act_stub_id'),
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'actions', 'pause', 'resume', 'activate', 'data-responders', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One test stub that answers web requests, with a name unique to this run, published with no answer rules.', source: 'generated at run time' },
  expected: 'The stub answers, pauses, refuses a second pause, answers again and refuses a second resume; it is removed.',
  commonFailureCauses: 'Pause or resume stopped changing what the stub reports, or a repeated pause or resume started answering success.',
});

/* 12. Archiving a live test stub switches it off ---------------------------- */

C.push({
  key: 'SB-FN-ACT-STUB-ARCHIVE-SWITCHES-OFF',
  name: 'Archiving a test stub that is answering switches it off, and it cannot be switched on or resumed afterwards',
  objective: 'Publish a test stub made for this check, switch it on and then archive it. Confirm archiving really switches it off, so it reports it is no longer answering, and that switching it on again or resuming it is refused.',
  description: 'POST /api/v1/data-responders {technology api} (201); revision created and published (stub active); POST /{id}/activate answers status answering. POST /{id}/archive with the current stub etag answers 200 status archived (archiveStub then stopStub removes the consumer state). GET /{id}/consumer-status answers activated false, status not_activated. POST /{id}/activate answers 409 conflict "Archived Data Responder stubs cannot be activated."; POST /{id}/resume answers 409 "This stub is not currently paused.". Cleanup deletes the archived stub.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Data responders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create, publish and switch on test stubs.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_STUB,
    ...PUBLISH_STUB,
    ACTIVATE_STUB,
    consumerStatus(true, 'answering', 'It says it is answering.'),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/archive', headers: { ...BEARER, 'if-match': '{{act_stub_etag}}' }, body: {},
      expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{act_stub_id}}' }, { path: 'status', equals: 'archived' }],
      description: 'archive the answering stub',
      text: 'Archive the test stub while it is answering', expected: 'The test stub is archived.' },
    consumerStatus(false, 'not_activated', 'It says it is no longer switched on.'),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/activate', headers: BEARER, body: {},
      expected_status: 409,
      expect_json: [{ path: 'error.code', equals: 'conflict' }, { path: 'error.message', equals: 'Archived Data Responder stubs cannot be activated.' }],
      description: 'switching the archived stub on again is refused',
      text: 'Try to switch the archived test stub on again', expected: 'The application refuses because the stub is archived.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{act_stub_id}}/resume', headers: BEARER, body: {},
      expected_status: 409,
      expect_json: [{ path: 'error.code', equals: 'conflict' }, { path: 'error.message', equals: 'This stub is not currently paused.' }],
      description: 'resuming the archived stub is refused',
      text: 'Try to resume the archived test stub', expected: 'The application refuses because there is nothing paused to resume.' },
  ],
  cleanupSteps: stubCleanup('act_stub_id'),
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'actions', 'archive', 'activate', 'resume', 'data-responders', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One test stub that answers web requests, with a name unique to this run, published with no answer rules.', source: 'generated at run time' },
  expected: 'Archiving switches the stub off; switching it on and resuming are refused; it is removed.',
  commonFailureCauses: 'An archived stub kept answering, or could be switched on again.',
});

/* 13. Delete message definitions in one go --------------------------------- */

C.push({
  key: 'SB-FN-ACT-DEFINITION-BULK-DELETE',
  name: 'Deleting message definitions in one go removes the chosen ones and lists the ones that were not there',
  objective: 'Delete two message definitions made for this check, together with one that does not exist, in a single action. Confirm both real ones are removed and the missing one is listed as not found; that repeating the action removes nothing; and that asking to archive definitions this way is refused with the actions that are offered.',
  description: 'Two definitions (POST /api/v1/definitions, 201). POST /api/v1/definitions/bulk/delete {ids:[a, b, "def_does-not-exist"]} answers 200 {deleted:[a, b], notFound:["def_does-not-exist"]} (messageDefinitions.deleteSavedDefinitions). GET /definitions/{a} answers 404 "Definition not found". The same request again answers deleted [] and notFound holding a and b. POST /definitions/bulk/archive {ids:[a]} answers 422 validation_failed \'Unknown bulk action "archive"; use delete or export.\'. Cleanup confirms both are gone.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Message definitions', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may save message definitions.',
  steps: [
    OPERATOR_LOGIN,
    createDefinition('act_def_a', 'TE-ACT-DEF-A-{{rand}}-{{ts}}'),
    createDefinition('act_def_b', 'TE-ACT-DEF-B-{{rand}}-{{ts}}'),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/bulk/delete', headers: BEARER,
      body: { ids: ['{{act_def_a}}', '{{act_def_b}}', 'def_does-not-exist'] },
      expected_status: 200,
      expect_json: [
        { path: 'deleted', min_length: 2, max_length: 2 },
        { path: 'deleted', contains: '{{act_def_a}}' },
        { path: 'deleted', contains: '{{act_def_b}}' },
        { path: 'notFound', min_length: 1, max_length: 1 },
        { path: 'notFound.0', equals: 'def_does-not-exist' },
      ],
      description: 'delete both definitions and a missing one in one go',
      text: 'Delete both definitions and one that does not exist, in one go',
      expected: 'Both definitions are deleted; the one that does not exist is listed as not found.',
      testData: 'The two definitions of this run and an id that never exists.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitions/{{act_def_a}}', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Definition not found' }],
      description: 'the first definition is gone',
      text: 'Try to open the first definition', expected: 'The application says it is not found.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/bulk/delete', headers: BEARER,
      body: { ids: ['{{act_def_a}}', '{{act_def_b}}'] },
      expected_status: 200,
      expect_json: [{ path: 'deleted', max_length: 0 }, { path: 'notFound', contains: '{{act_def_a}}' }, { path: 'notFound', contains: '{{act_def_b}}' }],
      description: 'repeating the delete removes nothing and lists both as not found',
      text: 'Ask to delete the same two definitions again', expected: 'Nothing is deleted; both are listed as not found.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/bulk/archive', headers: BEARER, body: { ids: ['{{act_def_a}}'] },
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Unknown bulk action "archive"; use delete or export.' }],
      description: 'archiving definitions in one go is not offered',
      text: 'Ask to archive message definitions in one go', expected: 'The application refuses and says only delete or export are offered.' },
  ],
  cleanupSteps: [...definitionCleanup('act_def_a'), ...definitionCleanup('act_def_b')],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  atomicityNote: { reason: 'tests-interaction', detail: 'The behaviour is a delete of several definitions at once, so the case saves two on purpose; the case deletes both and cleanup confirms they are gone.' },
  tags: ['integration', 'sand-bench', 'api', 'actions', 'bulk', 'definitions', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'Two small message definitions with names unique to this run, and one id that never exists.', source: 'generated at run time' },
  expected: 'Both definitions are deleted and the missing one is reported; the repeat deletes nothing; bulk archive is refused.',
  commonFailureCauses: 'The bulk delete stopped reporting ids it could not find, or reported already-deleted definitions as deleted again.',
});

/* 14. Archive a schedule ----------------------------------------------------- */

C.push({
  key: 'SB-FN-ACT-SCHEDULE-ARCHIVE-CANNOT-RESUME',
  name: 'An archived schedule can no longer be opened or resumed, and the drill set it ran is kept',
  objective: 'Make a weekly schedule, far in the future, for a drill set made for this check, then archive the schedule. Confirm the schedule can no longer be opened, that resuming it says it is not found, and that the drill set it pointed at is still there.',
  description: `POST /api/v1/test-suites (201); POST /api/v1/schedules {name, cadence weekly, targetType suite, targetId, startsAt ${SCHEDULE_START}} (201, enabled, scheduled). POST /schedules/{id}/archive answers 200 {id, status:"archived"} (bulkActions.softDelete → scheduleStore.deleteSchedule, no If-Match on this route). GET /schedules/{id} answers 404 "Schedule not found"; POST /schedules/{id}/resume answers 404 "Schedule not found" (setScheduleEnabled → requireEdit). GET /test-suites/{suite} still 200. Cleanup confirms the schedule is gone and deletes the drill set.`,
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Schedules', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create drill sets and schedules.',
  steps: [
    OPERATOR_LOGIN,
    createDrillSet('act_sch_set', 'TE-ACT-SCH-SET-{{rand}}-{{ts}}'),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/schedules', headers: BEARER,
      body: { name: SCHEDULE_NAME, cadence: 'weekly', targetType: 'suite', targetId: '{{act_sch_set}}', startsAt: SCHEDULE_START },
      expected_status: 201,
      expect_json: [{ path: 'id', matches: '^sch_' }, { path: 'name', equals: SCHEDULE_NAME }, { path: 'enabled', equals: true }, { path: 'status', equals: 'scheduled' }],
      save: { act_sch_id: 'id' },
      description: 'create a weekly schedule for the drill set, first run on 6 January 2031',
      text: 'Create a weekly schedule for the drill set, starting on 6 January 2031',
      expected: 'The schedule is saved and switched on.',
      testData: 'A schedule name unique to this run; weekly; first run 2031-01-06 09:00 UTC, so it never fires during the test.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/schedules/{{act_sch_id}}/archive', headers: BEARER, body: {},
      expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{act_sch_id}}' }, { path: 'status', equals: 'archived' }],
      description: 'archive the schedule',
      text: 'Archive the schedule', expected: 'The application confirms the schedule is archived.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/schedules/{{act_sch_id}}', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Schedule not found' }],
      description: 'the archived schedule can no longer be opened',
      text: 'Try to open the schedule', expected: 'The application says the schedule is not found.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/schedules/{{act_sch_id}}/resume', headers: BEARER, body: {},
      expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Schedule not found' }],
      description: 'resuming the archived schedule is refused',
      text: 'Try to resume the schedule', expected: 'The application says the schedule is not found.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-suites/{{act_sch_set}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.id', equals: '{{act_sch_set}}' }, { path: 'data.name', equals: 'TE-ACT-SCH-SET-{{rand}}-{{ts}}' }],
      description: 'the drill set the schedule ran is still there',
      text: 'Open the drill set the schedule pointed at', expected: 'It is still there, with its name.' },
  ],
  cleanupSteps: [
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/schedules/{{act_sch_id}}', headers: BEARER, skip_if_missing: ['act_sch_id'], expected_status: [200, 404],
      save: { act_sch_cleanup_etag: 'etag' },
      description: 'read the current version of the temporary schedule',
      text: 'Read the current version of the schedule this test made', expected: 'The schedule is found, or was already archived.' },
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/schedules/{{act_sch_id}}', headers: { ...BEARER, 'if-match': '{{act_sch_cleanup_etag}}' },
      skip_if_missing: ['act_sch_id', 'act_sch_cleanup_etag'], expected_status: [200, 404],
      description: 'delete the temporary schedule',
      text: 'Remove the schedule this test made', expected: 'The schedule is removed, or was already gone.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/schedules/{{act_sch_id}}', headers: BEARER, skip_if_missing: ['act_sch_id'], expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Schedule not found' }],
      description: 'verify the schedule is gone',
      text: 'Check that the schedule can no longer be opened', expected: 'The application reports that the schedule does not exist.' },
    ...drillSetCleanup('act_sch_set'),
  ],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'actions', 'archive', 'resume', 'schedules', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One empty drill set and one weekly schedule far in the future, each with a name unique to this run.', source: 'generated at run time' },
  expected: 'The schedule is archived, cannot be opened or resumed, and the drill set is untouched; both are removed.',
  commonFailureCauses: 'An archived schedule could still be resumed and would start running its drill set again.',
});

export const SB_NEW_API_ACT_CASES: CaseDef[] = tagSource('sandbench-new-api-actions-cases.ts', C);
