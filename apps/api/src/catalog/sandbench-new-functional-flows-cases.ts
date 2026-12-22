/**
 * Functional flows through the application's API that cross more than one kind of record: a dataset feeding a data
 * feeder and its send plan, a schedule pointing at a drill set, a rule moving through its life cycle, a message
 * definition exported and imported again. Every flow checks the state after each step and removes what it made.
 *
 * Written from the product source of the build under test (D:\smchandrupatla\sbe-local-stack, apps/api/src), the
 * stack being down at the time of writing:
 *
 *   datasets        modules/registerCollections.ts (POST/GET/DELETE /api/v1/datasets, If-Match on delete),
 *                   modules/collections.ts (createDataset answers {id, name, etag, row_count}; soft delete),
 *                   modules/registerDatasetItems.ts (POST /api/v1/datasets/:id/messages, validateNamedMessages:
 *                   "A message name already exists in this dataset; change the prefix or starting counter",
 *                   "Message names must be unique within the batch"), modules/specPersist.ts (listDatasetMessages).
 *   data feeders    modules/registerDataFeeders.ts (routes, If-Match), modules/dataFeeders.ts (normalizeFeederInput,
 *                   resolveDatasets "Dataset not found: <id>" / dataset_not_found, withDatasetMessageCount = rows x
 *                   repeatCount, updateFeeder "Archived feeders cannot be edited; duplicate it instead.",
 *                   duplicateFeeder keepSeed / sourceFeederId), modules/feederStart.ts ("Archived feeders cannot be
 *                   sent; duplicate it instead."), modules/dataFeederPlan.ts (buildPlan summary/sample/warnings,
 *                   planCsv header "seq,send_at_utc,gap_seconds,dataset_id,dataset_name,record"),
 *                   modules/contentDisposition.ts (attachment file name).
 *   schedules       modules/liveOps.ts (POST/GET/PUT/DELETE /api/v1/schedules, /pause, /resume, If-Match),
 *                   modules/scheduleStore.ts (status paused/scheduled, next_run_at kept when not behind, assertTarget
 *                   "Drill set <id> not found" / targetId not_found, audit actions schedule.paused / .resumed),
 *                   modules/assetActivity.ts (GET …/:id/history).
 *   rules           modules/liveConsole.ts (POST/GET/PUT/DELETE /api/v1/rules, /transitions, /export),
 *                   modules/registerSpecGaps.ts (/stage and /promote aliases, environment "lab"),
 *                   modules/detectionRules.ts ("A rule with this name already exists" case-insensitive, "Only a rule
 *                   in review can be edited directly. Move it back to review first.", exportDetectionRules),
 *                   modules/ruleLifecycle.ts (allowed moves, "comment required when publishing a rule",
 *                   "maker-checker: author cannot publish their own rule", "published rules are immutable; deprecate
 *                   first or create a new draft").
 *   definitions     modules/registerDefinitionRoutes.ts (POST /api/v1/definitions 201, GET :id/export {fileName,
 *                   template}, POST /import with onConflict rename|skip|replace, DELETE :id "Definition not found"),
 *                   modules/messageDefinitions.ts (importDefinitions, definitionsForExport "Definition not found: <id>"),
 *                   modules/definitionTemplate.ts (format "sandbench.message-definition-template", checksum,
 *                   uniqueImportName "<name> (imported)").
 *   errors          kernel/errors.ts + app.ts envelope: {error:{code, message, details, fields?}}; 422 validation_failed,
 *                   409 conflict, 412 precondition_failed ("If-Match does not match the current resource version").
 *
 * Values from one step are kept with `save` and used later as {{name}}; the exported definition template is kept as
 * JSON text and sent back as the import's template (parseTemplate accepts JSON text). All dates used for plans and
 * schedules are fixed in 2031 so nothing ever becomes due and fires while a case runs.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';
import { cleanupVersionedFixture } from './sandbench-cleanup.js';

const FILE = 'apps/api/src/catalog/sandbench-new-functional-flows-cases.ts';

export const SB_NEW_FN_FLOWS_SUITE: SuiteDef = {
  key: 'sb-new-functional-flows',
  name: 'Business flows across datasets, feeders, schedules, rules and definitions',
  description:
    'Step-by-step business flows that cross more than one kind of record: a dataset feeding a data feeder and its send plan, a schedule for a drill set being paused and resumed, a rule moving through review, staging and publishing, and a message definition exported and imported again.',
  typeKey: 'integration',
  category: 'qa',
};

const SUITE = SB_NEW_FN_FLOWS_SUITE.key;
const OWNER = 'Sand Bench team';

/* ------------------------------------------------------------------------- */
/* Shared steps                                                              */
/* ------------------------------------------------------------------------- */

const BEARER = { authorization: 'Bearer {{token}}' };
const ADMIN_BEARER = { authorization: 'Bearer {{adminToken}}' };

const OPERATOR_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{username}}', password: '{{password}}' },
  expected_status: 200,
  expect_json: [{ path: 'token', exists: true }, { path: 'user.id', exists: true }],
  save: { token: 'token', fnf_operator_id: 'user.id' },
  description: 'operator login',
  text: 'Sign in as the operator',
  expected: 'The sign-in is accepted.',
} as const;

const ADMIN_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{admin_username}}', password: '{{admin_password}}' },
  expected_status: 200,
  expect_json: [{ path: 'token', exists: true }],
  save: { adminToken: 'token' },
  description: 'administrator login',
  text: 'Sign in as the administrator, for the one step only a second person may take',
  expected: 'The sign-in is accepted.',
} as const;

const DS_NAME = 'TE-FNF-DS-{{rand}}-{{ts}}';
const FEEDER_NAME = 'TE-FNF-FEEDER-{{rand}}-{{ts}}';

/** An empty dataset owned by the operator, named uniquely for the run. */
const CREATE_DATASET = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets', headers: BEARER,
  body: { name: DS_NAME },
  expected_status: 200,
  expect_json: [{ path: 'id', matches: '^ds_' }, { path: 'name', equals: DS_NAME }, { path: 'row_count', equals: 0 }],
  save: { fnf_ds_id: 'id', fnf_ds_etag: 'etag' },
  description: 'create an empty temporarydataset',
  text: 'Create an empty dataset with a name unique to this run',
  expected: 'The dataset is created and holds no messages yet.',
  testData: 'A dataset name unique to this run.',
} as const;

/** Two small named messages put into the dataset. */
const ADD_TWO_MESSAGES = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets/{{fnf_ds_id}}/messages', headers: BEARER,
  body: { messages: [
    { name: 'TE-FNF-MSG-1', format: 'json', content: '{"orderId":"PO-00000001","amount":10}' },
    { name: 'TE-FNF-MSG-2', format: 'json', content: '{"orderId":"PO-00000002","amount":20}' },
  ] },
  expected_status: 200,
  expect_json: [{ path: 'datasetId', equals: '{{fnf_ds_id}}' }, { path: 'stored', equals: 2 }],
  description: 'put two named messages into the dataset',
  text: 'Add two small messages to the dataset, each with its own name',
  expected: 'The application stores both messages in the dataset.',
  testData: 'Two small order messages named TE-FNF-MSG-1 and TE-FNF-MSG-2.',
} as const;

/**
 * Settings of a small feeder: the case's dataset, `repeatCount` passes over it, in order, one message a minute,
 * stretched over a fixed one-hour window in 2031 (so a planned start is always in the future), seed 7.
 */
function feederBody(repeatCount: number, name = FEEDER_NAME) {
  return {
    name,
    description: 'Temporary feeder of an automated check; safe to remove.',
    datasets: [{ datasetId: '{{fnf_ds_id}}', weight: 100 }],
    repeatCount,
    sendOrder: 'sequential',
    windowStart: '2031-01-06T09:00:00.000Z',
    windowEnd: '2031-01-06T10:00:00.000Z',
    pacing: { mode: 'fixed', intervalSeconds: 60 },
    spikes: [],
    seed: 7,
  };
}

function createFeeder(repeatCount: number, messageCount: number, words: { text: string; expected: string }) {
  return {
    action: 'request', method: 'POST', url: '{{api}}/api/v1/data-feeders', headers: BEARER,
    body: feederBody(repeatCount),
    expected_status: 201,
    expect_json: [
      { path: 'id', matches: '^dfd_' },
      { path: 'name', equals: FEEDER_NAME },
      { path: 'status', equals: 'draft' },
      { path: 'repeatCount', equals: repeatCount },
      { path: 'messageCount', equals: messageCount },
      { path: 'etag', exists: true },
    ],
    save: { fnf_feeder_id: 'id', fnf_feeder_etag: 'etag' },
    description: 'save a temporarydata feeder on the dataset',
    text: words.text,
    expected: words.expected,
    testData: `A feeder unique to this run: the dataset above, sent ${repeatCount === 1 ? 'once' : `${repeatCount} times over`}, in order, one message a minute, over one hour on 6 January 2031.`,
  };
}

/** Remove a temporaryfeeder: read its current version first (an edit or an archive changes it), delete, confirm gone. */
function feederCleanup(id = 'fnf_feeder_id') {
  const etag = `${id}_cleanup_etag`;
  const url = `{{api}}/api/v1/data-feeders/{{${id}}}`;
  return [
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: [id], expected_status: [200, 404],
      save: { [etag]: 'etag' },
      description: 'read the current version of the temporaryfeeder',
      text: 'Read the current version of the feeder this test saved', expected: 'The feeder is found, or was already gone.' },
    { action: 'request', method: 'DELETE', url, headers: { ...BEARER, 'if-match': `{{${etag}}}` }, skip_if_missing: [id, etag],
      expected_status: [200, 404],
      description: 'delete the temporaryfeeder',
      text: 'Remove the feeder this test saved', expected: 'The feeder is removed, or was already gone.' },
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: [id], expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Data feeder not found' }],
      description: 'verify the feeder is gone',
      text: 'Check that the feeder can no longer be opened', expected: 'The application reports that the feeder does not exist.' },
  ];
}

const DATASET_CLEANUP = cleanupVersionedFixture('datasets', 'fnf_ds_id');

/* Schedules ----------------------------------------------------------------- */

const SCHEDULE_START = '2031-01-06T09:00:00.000Z';
const SCHEDULE_NAME = 'TE-FNF-SCH-{{rand}}-{{ts}}';

const CREATE_TARGET_SUITE = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/test-suites', headers: BEARER,
  body: { name: 'TE-FNF-SCH-TARGET-{{rand}}-{{ts}}' },
  expected_status: 201,
  expect_json: [{ path: 'id', matches: '^su_' }, { path: 'name', equals: 'TE-FNF-SCH-TARGET-{{rand}}-{{ts}}' }],
  save: { fnf_suite_id: 'id', fnf_suite_etag: 'etag' },
  description: 'create a temporarydrill set for the schedule to run',
  text: 'Create an empty drill set for the schedule to point at',
  expected: 'The drill set is created.',
  testData: 'A drill set name unique to this run.',
} as const;

const CREATE_SCHEDULE = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/schedules', headers: BEARER,
  body: { name: SCHEDULE_NAME, cadence: 'weekly', targetType: 'suite', targetId: '{{fnf_suite_id}}', startsAt: SCHEDULE_START },
  expected_status: 201,
  expect_json: [
    { path: 'id', matches: '^sch_' },
    { path: 'name', equals: SCHEDULE_NAME },
    { path: 'cadence', equals: 'weekly' },
    { path: 'target_id', equals: '{{fnf_suite_id}}' },
    { path: 'enabled', equals: true },
    { path: 'status', equals: 'scheduled' },
    { path: 'next_run_at', equals: SCHEDULE_START },
  ],
  save: { fnf_schedule_id: 'id', fnf_schedule_etag: 'etag' },
  description: 'create a weekly schedule for the drill set, first run on 6 January 2031',
  text: 'Create a weekly schedule for that drill set, starting on 6 January 2031',
  expected: 'The schedule is saved, switched on, and its first run is planned for 6 January 2031 at 09:00.',
  testData: 'A schedule name unique to this run; weekly; first run 2031-01-06 09:00 UTC (far in the future, so it never fires during the test).',
} as const;

function scheduleCleanup() {
  const url = '{{api}}/api/v1/schedules/{{fnf_schedule_id}}';
  return [
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: ['fnf_schedule_id'], expected_status: [200, 404],
      save: { fnf_schedule_cleanup_etag: 'etag' },
      description: 'read the current version of the temporaryschedule',
      text: 'Read the current version of the schedule this test made', expected: 'The schedule is found, or was already gone.' },
    { action: 'request', method: 'DELETE', url, headers: { ...BEARER, 'if-match': '{{fnf_schedule_cleanup_etag}}' },
      skip_if_missing: ['fnf_schedule_id', 'fnf_schedule_cleanup_etag'], expected_status: [200, 404],
      description: 'delete the temporaryschedule',
      text: 'Remove the schedule this test made', expected: 'The schedule is removed, or was already gone.' },
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: ['fnf_schedule_id'], expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Schedule not found' }],
      description: 'verify the schedule is gone',
      text: 'Check that the schedule can no longer be opened', expected: 'The application reports that the schedule does not exist.' },
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/test-suites/{{fnf_suite_id}}', headers: { ...BEARER, 'if-match': '{{fnf_suite_etag}}' },
      skip_if_missing: ['fnf_suite_id', 'fnf_suite_etag'], expected_status: [200, 404],
      description: 'delete the temporarydrill set',
      text: 'Remove the drill set this test made', expected: 'The drill set is removed, or was already gone.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/test-suites/{{fnf_suite_id}}', headers: BEARER, skip_if_missing: ['fnf_suite_id'], expected_status: 404,
      description: 'verify the drill set is gone',
      text: 'Check that the drill set can no longer be opened', expected: 'The application reports that the drill set does not exist.' },
  ];
}

/* Rules --------------------------------------------------------------------- */

const RULE_NAME = 'TE-FNF-RULE-{{rand}}-{{ts}}';
const RULE_CONDITION = { kind: 'amount_gte', field: 'instdAmt', value: 10000 };

const CREATE_RULE = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/rules', headers: BEARER,
  body: { name: RULE_NAME, category: 'fraud', severity: 'medium', condition: RULE_CONDITION },
  expected_status: 200,
  expect_json: [{ path: 'id', matches: '^drl_' }, { path: 'name', equals: RULE_NAME }, { path: 'status', equals: 'in_review' }, { path: 'severity', equals: 'medium' }],
  save: { fnf_rule_id: 'id', fnf_rule_etag: 'etag' },
  description: 'create a temporaryrule (amounts of 10,000 or more)',
  text: 'Create a rule that flags payments of 10,000 or more',
  expected: 'The rule is saved and starts in review.',
  testData: 'A fraud rule with a name unique to this run: amount at least 10,000, severity medium.',
} as const;

const STAGE_RULE = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/{{fnf_rule_id}}/stage', headers: { ...BEARER, 'if-match': '{{fnf_rule_etag}}' },
  expected_status: 200,
  expect_json: [{ path: 'id', equals: '{{fnf_rule_id}}' }, { path: 'status', equals: 'staged' }, { path: 'staged_environment', equals: 'lab' }],
  save: { fnf_rule_etag: 'etag' },
  description: 'stage the rule (test environment "lab")',
  text: 'Move the rule on to the staged step',
  expected: 'The rule is now staged, in the test environment called lab.',
} as const;

function ruleCleanup() {
  const url = '{{api}}/api/v1/rules/{{fnf_rule_id}}';
  return [
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: ['fnf_rule_id'], expected_status: [200, 404],
      save: { fnf_rule_cleanup_etag: 'data.etag' },
      description: 'read the current version of the temporaryrule',
      text: 'Read the current version of the rule this test made', expected: 'The rule is found, or was already gone.' },
    { action: 'request', method: 'DELETE', url, headers: { ...BEARER, 'if-match': '{{fnf_rule_cleanup_etag}}' },
      skip_if_missing: ['fnf_rule_id', 'fnf_rule_cleanup_etag'], expected_status: [200, 404],
      description: 'delete the temporaryrule',
      text: 'Remove the rule this test made', expected: 'The rule is removed, or was already gone.' },
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: ['fnf_rule_id'], expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Rule not found' }],
      description: 'verify the rule is gone',
      text: 'Check that the rule can no longer be opened', expected: 'The application reports that the rule does not exist.' },
  ];
}

/* Message definitions --------------------------------------------------------- */

const DEF_NAME = 'TE-FNF-DEF-{{rand}}-{{ts}}';
const DEF_FIELDS = [
  { name: 'OrderId', path: '/Order/OrderId', type: 'text', mandatory: true, maxLength: 35 },
  { name: 'Amount', path: '/Order/Amount', type: 'amount', mandatory: true },
];

function definitionCleanup(id: string, what: string) {
  const url = `{{api}}/api/v1/definitions/{{${id}}}`;
  return [
    { action: 'request', method: 'DELETE', url, headers: BEARER, skip_if_missing: [id], expected_status: [200, 404],
      description: `delete the temporary${what}`,
      text: `Remove the ${what} this test made`, expected: 'It is removed, or was already gone.' },
    { action: 'request', method: 'GET', url, headers: BEARER, skip_if_missing: [id], expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Definition not found' }],
      description: `verify the ${what} is gone`,
      text: `Check that the ${what} can no longer be opened`, expected: 'The application reports that it does not exist.' },
  ];
}

const C: CaseDef[] = [];

/* ------------------------------------------------------------------------- */
/* 1. Dataset -> feeder -> send plan                                          */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-FLOW-FEEDER-PLAN-FOLLOWS-DATASET',
  name: 'A data feeder built on a two-message dataset plans six evenly spaced sends when told to go through it three times',
  objective: 'Walk through building a data feeder on a dataset of two messages, set to go through it three times over one hour. Confirm the preview and the saved feeder both plan six sends, twelve minutes apart, alternating between the two messages, and that the plan warns each message is sent about three times.',
  description: 'POST /api/v1/datasets {name} (200, row_count 0); POST /datasets/{id}/messages with two json messages (200 {datasetId, stored:2}); GET /datasets/{id} row_count 2. POST /api/v1/data-feeders/plan with the unsaved settings (repeatCount 3, sequential, fixed 60 s, window 2031-01-06 09:00-10:00Z, seed 7) answers {seed:7, plan.summary.messageCount 6}. POST /api/v1/data-feeders answers 201 draft, messageCount 6 (withDatasetMessageCount: 2 rows x 3). GET /data-feeders/{id}/plan (dataFeederPlan.ts buildPlan): granularity minute, summary.messageCount 6, durationSeconds 3600, naturalDurationSeconds 300, stretchFactor 12, averageIntervalSeconds 720, sample[0] at 09:00 record 1 with no gap, sample[1] 09:12 record 2 gap 720, sample[5] 10:00 record 2, summary.datasets[0] {datasetId, name, messages 6}, warnings holds "The selected datasets hold 2 records, so each record is sent about 3.0 times.". Cleanup deletes the feeder (current If-Match) and the dataset.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Data feeders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create datasets and data feeders.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DATASET,
    ADD_TWO_MESSAGES,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets/{{fnf_ds_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{fnf_ds_id}}' }, { path: 'row_count', equals: 2 }],
      description: 'the dataset now counts two messages',
      text: 'Open the dataset', expected: 'It now holds two messages.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-feeders/plan', headers: BEARER,
      body: feederBody(3), expected_status: 200,
      expect_json: [{ path: 'seed', equals: 7 }, { path: 'plan.summary.messageCount', equals: 6 }, { path: 'plan.summary.durationSeconds', equals: 3600 }],
      description: 'preview the plan before saving: six sends over one hour',
      text: 'Ask for a preview of the send plan before saving the feeder',
      expected: 'The preview plans six sends over one hour.',
      testData: 'The feeder settings, not yet saved.' },
    createFeeder(3, 6, { text: 'Save the data feeder with the same settings', expected: 'The feeder is saved as a draft and will send six messages: two messages, three times over.' }),
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}/plan', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'feederId', equals: '{{fnf_feeder_id}}' },
        { path: 'plan.granularity', equals: 'minute' },
        { path: 'plan.summary.messageCount', equals: 6 },
        { path: 'plan.summary.naturalDurationSeconds', equals: 300 },
        { path: 'plan.summary.stretchFactor', equals: 12 },
        { path: 'plan.summary.averageIntervalSeconds', equals: 720 },
        { path: 'plan.summary.datasets.0.datasetId', equals: '{{fnf_ds_id}}' },
        { path: 'plan.summary.datasets.0.name', equals: DS_NAME },
        { path: 'plan.summary.datasets.0.messages', equals: 6 },
        { path: 'plan.sample', min_length: 6, max_length: 6 },
        { path: 'plan.sample.0.at', equals: '2031-01-06T09:00:00.000Z' },
        { path: 'plan.sample.0.gapSeconds', exists: false },
        { path: 'plan.sample.0.record', equals: 1 },
        { path: 'plan.sample.1.at', equals: '2031-01-06T09:12:00.000Z' },
        { path: 'plan.sample.1.gapSeconds', equals: 720 },
        { path: 'plan.sample.1.record', equals: 2 },
        { path: 'plan.sample.5.at', equals: '2031-01-06T10:00:00.000Z' },
        { path: 'plan.sample.5.record', equals: 2 },
        { path: 'plan.warnings', contains: 'The selected datasets hold 2 records, so each record is sent about 3.0 times.' },
      ],
      description: 'the saved plan: six sends twelve minutes apart, alternating the two messages, with a repeat warning',
      text: 'Open the send plan of the saved feeder',
      expected: 'Six sends are planned from 09:00 to 10:00, twelve minutes apart, alternating between the first and second message, and the plan warns that each message is sent about three times.' },
  ],
  cleanupSteps: [...feederCleanup(), ...DATASET_CLEANUP],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'functional-flow', 'data-feeders', 'datasets', 'plan', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One dataset of two small messages and one feeder, each with a name unique to this run.', source: 'generated at run time' },
  expected: 'Preview and saved plan agree: six sends, twelve minutes apart, alternating the two messages, with the repeat warning; feeder and dataset are removed.',
  commonFailureCauses: 'The send total stopped following the dataset size times the number of passes, or the plan no longer stretches the sends evenly over the window.',
});

/* ------------------------------------------------------------------------- */
/* 2. The plan as a downloadable file                                         */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-FLOW-FEEDER-PLAN-DOWNLOAD',
  name: 'The send plan of a data feeder can be downloaded as a spreadsheet file listing every send time',
  objective: 'Check that a person can download the full send plan of a data feeder as a spreadsheet file named after the feeder, and that the file lists every send with its time, the gap since the previous one, the dataset it comes from and which message it is.',
  description: 'Dataset with two messages; feeder repeatCount 3 (six sends, fixed 60 s pacing stretched to the 2031-01-06 09:00-10:00Z window). GET /api/v1/data-feeders/{id}/plan.csv (registerDataFeeders.ts, planCsv): content-type text/csv, content-disposition attachment; filename "<feeder name>-plan.csv"; body starts with the header "seq,send_at_utc,gap_seconds,dataset_id,dataset_name,record" then "1,2031-01-06T09:00:00.000Z,,<dataset id>,<dataset name>,1"; the last row is "6,2031-01-06T10:00:00.000Z,720,<dataset id>,<dataset name>,2". Cleanup deletes the feeder and the dataset.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Data feeders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create datasets and data feeders.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DATASET,
    ADD_TWO_MESSAGES,
    createFeeder(3, 6, { text: 'Save a data feeder that goes through the dataset three times', expected: 'The feeder is saved as a draft and will send six messages.' }),
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}/plan.csv', headers: BEARER, expected_status: 200,
      expect_headers: [{ name: 'content-type', contains: 'text/csv' }, { name: 'content-disposition', contains: 'attachment' }, { name: 'content-disposition', contains: '-plan.csv' }],
      expected_body_contains: `seq,send_at_utc,gap_seconds,dataset_id,dataset_name,record\n1,2031-01-06T09:00:00.000Z,,{{fnf_ds_id}},${DS_NAME},1\n2,2031-01-06T09:12:00.000Z,720,{{fnf_ds_id}},${DS_NAME},2\n`,
      description: 'download the plan file: header, then the first sends with time, gap, dataset and message number',
      text: 'Download the send plan as a spreadsheet file',
      expected: 'A spreadsheet file named after the feeder is returned; it starts with its column titles, then the first send at 09:00 (first message) and the second at 09:12 (second message, twelve minutes later).' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}/plan.csv', headers: BEARER, expected_status: 200,
      expected_body_contains: `6,2031-01-06T10:00:00.000Z,720,{{fnf_ds_id}},${DS_NAME},2\n`,
      description: 'the plan file ends with the sixth send at the end of the window',
      text: 'Look at the last line of the downloaded plan',
      expected: 'The sixth and last send is at 10:00, the end of the window, using the second message.' },
  ],
  cleanupSteps: [...feederCleanup(), ...DATASET_CLEANUP],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'functional-flow', 'data-feeders', 'download', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One dataset of two small messages and one feeder, each with a name unique to this run.', source: 'generated at run time' },
  expected: 'The plan file is a named spreadsheet download listing all six sends with times, gaps, dataset and message number; everything is removed.',
  commonFailureCauses: 'The download stopped naming the file after the feeder, or its columns changed.',
});

/* ------------------------------------------------------------------------- */
/* 3. Editing a feeder re-plans it; a stale edit is refused                   */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-FLOW-FEEDER-EDIT-REPLANS',
  name: 'Changing how many times a data feeder goes through its dataset changes its plan, and an edit made from an old copy is refused',
  objective: 'Confirm that editing a saved data feeder from three passes over its dataset down to one changes the number of planned sends from six to two, and that a second edit sent from the copy read before the first edit is refused instead of silently overwriting it.',
  description: 'Dataset with two messages; feeder repeatCount 3 (201, messageCount 6, etag E1). PUT /api/v1/data-feeders/{id} with If-Match E1 and repeatCount 1 answers 200 with repeatCount 1, messageCount 2 and a new etag E2. A second PUT with If-Match E1 answers 412 {error:{code:"precondition_failed", message:"If-Match does not match the current resource version"}} (dataFeeders.ts updateFeeder sameEtag). GET /data-feeders/{id} still shows repeatCount 1 and messageCount 2, and GET …/plan has summary.messageCount 2 and two sample rows. Cleanup deletes the feeder (current If-Match) and the dataset.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Data feeders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create datasets and data feeders.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DATASET,
    ADD_TWO_MESSAGES,
    createFeeder(3, 6, { text: 'Save a data feeder that goes through the dataset three times', expected: 'The feeder is saved and will send six messages.' }),
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}', headers: { ...BEARER, 'if-match': '{{fnf_feeder_etag}}' },
      body: feederBody(1), expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{fnf_feeder_id}}' }, { path: 'repeatCount', equals: 1 }, { path: 'messageCount', equals: 2 }, { path: 'status', equals: 'draft' }],
      save: { fnf_feeder_new_etag: 'etag' },
      description: 'edit the feeder to one pass: two sends',
      text: 'Change the feeder to go through the dataset only once, and save',
      expected: 'The change is saved: the feeder will now send two messages.',
      testData: 'The same settings with one pass instead of three.' },
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}', headers: { ...BEARER, 'if-match': '{{fnf_feeder_etag}}' },
      body: feederBody(2), expected_status: 412,
      expect_json: [{ path: 'error.code', equals: 'precondition_failed' }, { path: 'error.message', equals: 'If-Match does not match the current resource version' }],
      description: 'an edit based on the version read before the first edit is refused',
      text: 'Try to save another change based on the feeder as it was before the first change',
      expected: 'The application refuses because the feeder has changed since that copy was read.',
      testData: 'Two passes, sent with the old version marker.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'repeatCount', equals: 1 }, { path: 'messageCount', equals: 2 }, { path: 'etag', equals: '{{fnf_feeder_new_etag}}' }],
      description: 'the feeder keeps the first edit only',
      text: 'Open the feeder', expected: 'It shows one pass and two sends: the refused edit changed nothing.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}/plan', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'plan.summary.messageCount', equals: 2 }, { path: 'plan.sample', min_length: 2, max_length: 2 }, { path: 'plan.sample.1.at', equals: '2031-01-06T10:00:00.000Z' }],
      description: 'the plan now holds two sends, the second at the end of the window',
      text: 'Open the send plan', expected: 'Two sends are planned: one at 09:00 and one at 10:00.' },
  ],
  cleanupSteps: [...feederCleanup(), ...DATASET_CLEANUP],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'functional-flow', 'data-feeders', 'concurrency', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One dataset of two small messages and one feeder, each with a name unique to this run.', source: 'generated at run time' },
  expected: 'The edit re-plans the feeder to two sends; the edit from an old copy is refused and changes nothing; everything is removed.',
  commonFailureCauses: 'The feeder edit stopped checking the version marker, so the last writer silently wins.',
});

/* ------------------------------------------------------------------------- */
/* 4. An archived feeder can be neither edited nor sent                       */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-FLOW-FEEDER-ARCHIVED-IS-LOCKED',
  name: 'An archived data feeder leaves the normal list and can be neither edited nor sent',
  objective: 'Confirm what archiving a data feeder does: it disappears from the normal list of feeders but is still shown when archived ones are asked for, and both editing it and starting it are refused with a sentence telling the person to make a copy instead.',
  description: 'Empty dataset; feeder (201, draft). POST /api/v1/data-feeders/{id}/archive with If-Match answers 200 status archived and a new etag. GET /api/v1/data-feeders does not contain the id (status <> archived); GET …?include=archived lists it with status archived. PUT /data-feeders/{id} with the current If-Match answers 409 {error:{code:"conflict", message:"Archived feeders cannot be edited; duplicate it instead."}}. POST /data-feeders/{id}/runs {startMode:"now"} answers 409 "Archived feeders cannot be sent; duplicate it instead." (feederStart.ts, checked before the destination), and GET …/runs is empty. Cleanup deletes the feeder (delete does not depend on status) and the dataset.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Data feeders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create datasets and data feeders.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DATASET,
    createFeeder(1, 1, { text: 'Save a data feeder on the empty dataset', expected: 'The feeder is saved as a draft.' }),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}/archive', headers: { ...BEARER, 'if-match': '{{fnf_feeder_etag}}' },
      expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{fnf_feeder_id}}' }, { path: 'status', equals: 'archived' }, { path: 'etag', exists: true }],
      save: { fnf_feeder_etag: 'etag' },
      description: 'archive the feeder',
      text: 'Archive the feeder', expected: 'The feeder is now archived.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', exists: true }],
      expected_body_not_contains: '{{fnf_feeder_id}}',
      description: 'the normal list of feeders leaves the archived one out',
      text: 'Open the list of data feeders', expected: 'The archived feeder is not in the list.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders?include=archived', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', some: { id: '{{fnf_feeder_id}}', name: FEEDER_NAME, status: 'archived' } }],
      description: 'the list including archived feeders shows it as archived',
      text: 'Open the list of data feeders including archived ones', expected: 'The feeder is listed there, marked as archived.' },
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}', headers: { ...BEARER, 'if-match': '{{fnf_feeder_etag}}' },
      body: feederBody(1, 'TE-FNF-FEEDER-EDITED-{{rand}}-{{ts}}'), expected_status: 409,
      expect_json: [{ path: 'error.code', equals: 'conflict' }, { path: 'error.message', equals: 'Archived feeders cannot be edited; duplicate it instead.' }],
      description: 'editing the archived feeder is refused',
      text: 'Try to rename the archived feeder and save',
      expected: 'The application refuses and says to make a copy instead.',
      testData: 'A new name for the feeder.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}/runs', headers: BEARER,
      body: { startMode: 'now' }, expected_status: 409,
      expect_json: [{ path: 'error.code', equals: 'conflict' }, { path: 'error.message', equals: 'Archived feeders cannot be sent; duplicate it instead.' }],
      description: 'starting the archived feeder is refused',
      text: 'Try to start sending from the archived feeder',
      expected: 'The application refuses and says to make a copy instead.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}/runs', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', exists: true }, { path: 'data', max_length: 0 }],
      description: 'nothing was sent',
      text: 'Open the list of sends this feeder has made', expected: 'The list is empty.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'name', equals: FEEDER_NAME }, { path: 'status', equals: 'archived' }],
      description: 'the feeder keeps its name and stays archived',
      text: 'Open the feeder', expected: 'It still has its original name and is still archived.' },
  ],
  cleanupSteps: [...feederCleanup(), ...DATASET_CLEANUP],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'functional-flow', 'data-feeders', 'archive', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One empty dataset and one feeder, each with a name unique to this run.', source: 'generated at run time' },
  expected: 'The archived feeder leaves the normal list, is listed among archived ones, refuses edits and sends, and nothing is sent; everything is removed.',
  commonFailureCauses: 'Archiving no longer locks the feeder, or the normal list started showing archived feeders.',
});

/* ------------------------------------------------------------------------- */
/* 5. "Duplicate it instead": a copy of an archived feeder can be edited      */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-FLOW-FEEDER-COPY-OF-ARCHIVED',
  name: 'A copy of an archived data feeder is a new draft with the same settings that can be changed',
  objective: 'Follow the advice the application gives for an archived data feeder: make a copy of it. Confirm the copy is a new draft under the name given, remembers which feeder it came from, keeps the same dataset, number of sends and timing, and, unlike the original, can be changed and saved.',
  description: 'Dataset with two messages; feeder repeatCount 3 (messageCount 6, seed 7), then archived (If-Match). POST /api/v1/data-feeders/{id}/duplicate {name, keepSeed:true} (duplicateFeeder: archived sources included) answers 201 with a new id, status draft, sourceFeederId = original id, datasets[0].datasetId the dataset, repeatCount 3, messageCount 6, seed 7, the same window. PUT on the copy with its etag and repeatCount 1 answers 200 messageCount 2. GET the original: still archived, repeatCount 3. Cleanup deletes both feeders and the dataset.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Data feeders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create datasets and data feeders.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DATASET,
    ADD_TWO_MESSAGES,
    createFeeder(3, 6, { text: 'Save a data feeder that goes through the dataset three times', expected: 'The feeder is saved and will send six messages.' }),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}/archive', headers: { ...BEARER, 'if-match': '{{fnf_feeder_etag}}' },
      expected_status: 200, expect_json: [{ path: 'status', equals: 'archived' }],
      description: 'archive the original feeder',
      text: 'Archive the feeder', expected: 'The feeder is now archived.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}/duplicate', headers: BEARER,
      body: { name: 'TE-FNF-FEEDER-COPY-{{rand}}-{{ts}}', keepSeed: true }, expected_status: 201,
      expect_json: [
        { path: 'id', matches: '^dfd_' },
        { path: 'name', equals: 'TE-FNF-FEEDER-COPY-{{rand}}-{{ts}}' },
        { path: 'status', equals: 'draft' },
        { path: 'sourceFeederId', equals: '{{fnf_feeder_id}}' },
        { path: 'datasets.0.datasetId', equals: '{{fnf_ds_id}}' },
        { path: 'repeatCount', equals: 3 },
        { path: 'messageCount', equals: 6 },
        { path: 'seed', equals: 7 },
        { path: 'windowStart', equals: '2031-01-06T09:00:00.000Z' },
      ],
      save: { fnf_copy_id: 'id', fnf_copy_etag: 'etag' },
      description: 'copy the archived feeder under a new name, keeping its timing',
      text: 'Make a copy of the archived feeder under a new name, keeping the same timing',
      expected: 'A new draft feeder is made: it names the original as its source and has the same dataset, six sends and the same timing.',
      testData: 'A new name unique to this run.' },
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/data-feeders/{{fnf_copy_id}}', headers: { ...BEARER, 'if-match': '{{fnf_copy_etag}}' },
      body: feederBody(1, 'TE-FNF-FEEDER-COPY-{{rand}}-{{ts}}'), expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{fnf_copy_id}}' }, { path: 'repeatCount', equals: 1 }, { path: 'messageCount', equals: 2 }, { path: 'status', equals: 'draft' }],
      description: 'the copy can be changed: one pass, two sends',
      text: 'Change the copy to go through the dataset only once, and save',
      expected: 'The change is saved: the copy will now send two messages.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'status', equals: 'archived' }, { path: 'repeatCount', equals: 3 }, { path: 'messageCount', equals: 6 }],
      description: 'the original stays archived and unchanged',
      text: 'Open the original feeder', expected: 'It is still archived, with three passes and six sends.' },
  ],
  cleanupSteps: [...feederCleanup('fnf_copy_id'), ...feederCleanup(), ...DATASET_CLEANUP],
  cleanupTimeoutSeconds: 90,
  timeoutSeconds: 30,
  atomicityNote: { reason: 'tests-interaction', detail: 'The behaviour is the copy itself: the case makes a feeder and its copy on purpose, and removes both (and the dataset) afterwards.' },
  tags: ['integration', 'sand-bench', 'functional-flow', 'data-feeders', 'archive', 'duplicate', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One dataset of two small messages, one feeder and its copy, each with a name unique to this run.', source: 'generated at run time' },
  expected: 'The copy of the archived feeder is an editable draft with the original\'s settings and a link back to it; the original is untouched; everything is removed.',
  commonFailureCauses: 'Copying an archived feeder was refused, or the copy lost the dataset, the number of sends or the timing.',
});

/* ------------------------------------------------------------------------- */
/* 6. A feeder whose dataset was removed cannot be planned                    */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-FLOW-FEEDER-DATASET-REMOVED',
  name: 'A data feeder whose dataset has been removed still opens, but its send plan is refused and names the missing dataset',
  objective: 'Confirm a data feeder does not quietly plan nothing when its dataset is gone: while the dataset exists the plan warns it is still empty, and after the dataset is removed the feeder can still be opened but asking for its plan is refused with a sentence naming the dataset that was not found.',
  description: 'Empty dataset; feeder (201, messageCount 1). GET /api/v1/data-feeders/{id}/plan answers 200 summary.messageCount 1 and warnings holding "A selected dataset has no records yet; its messages cannot be sent until it is filled.". DELETE /api/v1/datasets/{id} with its If-Match answers {deleted:true, id}. GET /data-feeders/{id} still answers 200 with datasets[0].datasetId the removed dataset. GET …/plan answers 422 {error:{code:"validation_failed", message:"Dataset not found: <id>", fields:{datasets:"dataset_not_found"}}} (dataFeeders.ts resolveDatasets). Cleanup deletes the feeder; the dataset cleanup tolerates it being gone already.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Data feeders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create datasets and data feeders.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DATASET,
    createFeeder(1, 1, { text: 'Save a data feeder on the empty dataset', expected: 'The feeder is saved as a draft.' }),
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}/plan', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'plan.summary.messageCount', equals: 1 }, { path: 'plan.warnings', contains: 'A selected dataset has no records yet; its messages cannot be sent until it is filled.' }],
      description: 'the plan warns the dataset is still empty',
      text: 'Open the send plan of the feeder',
      expected: 'The plan warns that the dataset has no messages yet, so nothing can be sent until it is filled.' },
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/datasets/{{fnf_ds_id}}', headers: { ...BEARER, 'if-match': '{{fnf_ds_etag}}' },
      expected_status: 200, expect_json: [{ path: 'deleted', equals: true }, { path: 'id', equals: '{{fnf_ds_id}}' }],
      description: 'remove the dataset the feeder uses',
      text: 'Remove the dataset', expected: 'The application confirms the dataset is removed.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{fnf_feeder_id}}' }, { path: 'datasets.0.datasetId', equals: '{{fnf_ds_id}}' }],
      description: 'the feeder still opens and still names the removed dataset',
      text: 'Open the feeder', expected: 'The feeder is still there and still names the dataset that was removed.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{fnf_feeder_id}}/plan', headers: BEARER, expected_status: 422,
      expect_json: [
        { path: 'error.code', equals: 'validation_failed' },
        { path: 'error.message', equals: 'Dataset not found: {{fnf_ds_id}}' },
        { path: 'error.fields.datasets', equals: 'dataset_not_found' },
      ],
      description: 'the plan is refused and names the missing dataset',
      text: 'Open the send plan again',
      expected: 'The application refuses and says which dataset could not be found.' },
  ],
  cleanupSteps: [...feederCleanup(), ...DATASET_CLEANUP],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'functional-flow', 'data-feeders', 'datasets', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One empty dataset and one feeder, each with a name unique to this run; the dataset is removed mid-way.', source: 'generated at run time' },
  expected: 'The plan warns about the empty dataset, then is refused naming the removed dataset while the feeder still opens; the feeder is removed.',
  commonFailureCauses: 'A feeder whose dataset is gone started planning zero sends silently instead of refusing.',
});

/* ------------------------------------------------------------------------- */
/* 7. Named messages in a dataset                                             */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-FLOW-DATASET-NAMED-MESSAGES',
  name: 'A dataset keeps named messages in the order they were added and refuses a message whose name it already holds',
  objective: 'Check that messages added to a dataset are kept in the order given and counted, and that adding a message whose name the dataset already holds, or two messages with the same name at once, is refused with a clear sentence and leaves the dataset unchanged.',
  description: 'POST /api/v1/datasets (row_count 0). POST /datasets/{id}/messages with two json messages answers {datasetId, stored:2}; GET /datasets/{id} row_count 2; GET /datasets/{id}/messages lists two rows, seq 1 and 2, payload.name and payload.format kept. POST …/messages with a message named TE-FNF-MSG-1 again answers 422 {error:{code:"validation_failed", message:"A message name already exists in this dataset; change the prefix or starting counter"}}; POST with two messages sharing one new name answers 422 "Message names must be unique within the batch" (registerDatasetItems.ts validateNamedMessages). GET /datasets/{id} still row_count 2 and the message list still holds two rows. Cleanup deletes the dataset (current If-Match).',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Datasets', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create datasets.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DATASET,
    ADD_TWO_MESSAGES,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets/{{fnf_ds_id}}/messages', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 2, max_length: 2 },
        { path: 'data.0.seq', equals: 1 },
        { path: 'data.0.payload.name', equals: 'TE-FNF-MSG-1' },
        { path: 'data.0.payload.format', equals: 'json' },
        { path: 'data.1.seq', equals: 2 },
        { path: 'data.1.payload.name', equals: 'TE-FNF-MSG-2' },
      ],
      description: 'the dataset lists both messages, in the order added',
      text: 'Open the list of messages in the dataset',
      expected: 'Both messages are listed, first TE-FNF-MSG-1 then TE-FNF-MSG-2.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets/{{fnf_ds_id}}/messages', headers: BEARER,
      body: { messages: [{ name: 'TE-FNF-MSG-1', format: 'json', content: '{"orderId":"PO-00000003","amount":30}' }] },
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'A message name already exists in this dataset; change the prefix or starting counter' }],
      description: 'a message with a name the dataset already holds is refused',
      text: 'Try to add another message called TE-FNF-MSG-1',
      expected: 'The application refuses and says that name is already used in this dataset.',
      testData: 'One message reusing the name TE-FNF-MSG-1.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets/{{fnf_ds_id}}/messages', headers: BEARER,
      body: { messages: [
        { name: 'TE-FNF-MSG-3', format: 'json', content: '{"orderId":"PO-00000003","amount":30}' },
        { name: 'TE-FNF-MSG-3', format: 'json', content: '{"orderId":"PO-00000004","amount":40}' },
      ] },
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Message names must be unique within the batch' }],
      description: 'two messages sharing one name in the same batch are refused',
      text: 'Try to add two messages that are both called TE-FNF-MSG-3',
      expected: 'The application refuses and says the names in one batch must be different.',
      testData: 'Two messages both named TE-FNF-MSG-3.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets/{{fnf_ds_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'row_count', equals: 2 }],
      description: 'the dataset still counts two messages',
      text: 'Open the dataset', expected: 'It still holds two messages: the refused additions changed nothing.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets/{{fnf_ds_id}}/messages', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', min_length: 2, max_length: 2 }],
      expected_body_not_contains: 'TE-FNF-MSG-3',
      description: 'the refused messages were not stored',
      text: 'Open the list of messages again', expected: 'Still two messages, and none called TE-FNF-MSG-3.' },
  ],
  cleanupSteps: DATASET_CLEANUP,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'functional-flow', 'datasets', 'validation', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One dataset with a name unique to this run and two small named messages.', source: 'generated at run time' },
  expected: 'Two messages are kept in order and counted; a repeated name and a batch with a shared name are refused; nothing else is stored; the dataset is removed.',
  commonFailureCauses: 'The dataset stopped checking message names, so two messages with one name can be stored.',
});

/* ------------------------------------------------------------------------- */
/* 8. Schedule: pause, resume, history                                        */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-FLOW-SCHEDULE-PAUSE-RESUME',
  name: 'A schedule for a drill set can be paused and resumed without losing its next run, and its history records both',
  objective: 'Walk through pausing and resuming a weekly schedule for a drill set. Confirm that pausing switches it off and resuming switches it back on, that its planned next run stays the same throughout, that a pause sent from an out-of-date copy is refused, and that its history records the pause and the resume.',
  description: 'POST /api/v1/test-suites (201, su_…). POST /api/v1/schedules {name, cadence weekly, targetType suite, targetId, startsAt 2031-01-06T09:00:00.000Z} answers 201 enabled true, status scheduled, next_run_at the start. POST /schedules/{id}/pause with If-Match answers 200 enabled false, status paused, next_run_at unchanged, new etag. A second pause with the creation etag answers 412 precondition_failed (scheduleStore.ts lockCurrent). POST /schedules/{id}/resume with the current If-Match answers 200 enabled true, status scheduled, next_run_at unchanged (not behind, so not re-planned). GET /schedules/{id} shows the same. GET /schedules/{id}/history (assetActivity.ts) holds schedule.created, schedule.paused and schedule.resumed. Cleanup deletes the schedule (current If-Match) and the drill set.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Schedules', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create drill sets and schedules.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_TARGET_SUITE,
    CREATE_SCHEDULE,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/schedules/{{fnf_schedule_id}}/pause', headers: { ...BEARER, 'if-match': '{{fnf_schedule_etag}}' },
      expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{fnf_schedule_id}}' }, { path: 'enabled', equals: false }, { path: 'status', equals: 'paused' }, { path: 'next_run_at', equals: SCHEDULE_START }],
      save: { fnf_schedule_paused_etag: 'etag' },
      description: 'pause the schedule: switched off, next run kept',
      text: 'Pause the schedule',
      expected: 'The schedule is paused and switched off; its planned next run is still 6 January 2031 at 09:00.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/schedules/{{fnf_schedule_id}}/pause', headers: { ...BEARER, 'if-match': '{{fnf_schedule_etag}}' },
      expected_status: 412,
      expect_json: [{ path: 'error.code', equals: 'precondition_failed' }, { path: 'error.message', equals: 'If-Match does not match the current resource version' }],
      description: 'a pause sent from the copy read before the first pause is refused',
      text: 'Try to pause the schedule again from the copy read before it was paused',
      expected: 'The application refuses because the schedule has changed since that copy was read.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/schedules/{{fnf_schedule_id}}/resume', headers: { ...BEARER, 'if-match': '{{fnf_schedule_paused_etag}}' },
      expected_status: 200,
      expect_json: [{ path: 'enabled', equals: true }, { path: 'status', equals: 'scheduled' }, { path: 'next_run_at', equals: SCHEDULE_START }],
      description: 'resume the schedule: switched on, next run unchanged',
      text: 'Resume the schedule',
      expected: 'The schedule is switched on again and its next run is still 6 January 2031 at 09:00.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/schedules/{{fnf_schedule_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'name', equals: SCHEDULE_NAME }, { path: 'enabled', equals: true }, { path: 'status', equals: 'scheduled' }, { path: 'target_id', equals: '{{fnf_suite_id}}' }],
      description: 'the schedule reads back as active, still pointing at the drill set',
      text: 'Open the schedule', expected: 'It is active again and still runs the same drill set.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/schedules/{{fnf_schedule_id}}/history', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'data', some: { action: 'schedule.created' } },
        { path: 'data', some: { action: 'schedule.paused', actorUserId: '{{fnf_operator_id}}' } },
        { path: 'data', some: { action: 'schedule.resumed', actorUserId: '{{fnf_operator_id}}' } },
      ],
      description: 'the history records the creation, the pause and the resume by this operator',
      text: 'Open the history of the schedule',
      expected: 'It shows the schedule was created, then paused and resumed by this operator.' },
  ],
  cleanupSteps: scheduleCleanup(),
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'functional-flow', 'schedules', 'history', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One empty drill set and one weekly schedule far in the future, each with a name unique to this run.', source: 'generated at run time' },
  expected: 'Pause and resume switch the schedule off and on without moving its next run; the out-of-date pause is refused; the history records both; everything is removed.',
  commonFailureCauses: 'Pausing or resuming re-planned the next run, or the history stopped recording these changes.',
});

/* ------------------------------------------------------------------------- */
/* 9. Schedule: edit, target checked                                          */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-FLOW-SCHEDULE-EDIT-TARGET-CHECKED',
  name: 'A schedule cannot be pointed at a drill set that does not exist, while a plain rename keeps its target and next run',
  objective: 'Confirm that editing a schedule checks what it will run: pointing it at a drill set that does not exist is refused with a sentence naming that drill set and changes nothing, while renaming it is saved and keeps the same drill set and the same planned next run.',
  description: 'POST /api/v1/test-suites; POST /api/v1/schedules (weekly, startsAt 2031-01-06T09:00:00.000Z). PUT /schedules/{id} with If-Match and targetId su_fnf_missing_<run> answers 422 {error:{code:"validation_failed", message:"Drill set su_fnf_missing_<run> not found", fields:{targetId:"not_found"}}} (scheduleStore.ts assertTarget; the transaction is rolled back, the etag is unchanged). PUT with the same If-Match and a new name answers 200 with that name, target_id the drill set, cadence weekly, next_run_at unchanged (no cadence or start in the edit). GET /schedules/{id} shows the new name. Cleanup deletes the schedule and the drill set.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Schedules', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create drill sets and schedules.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_TARGET_SUITE,
    CREATE_SCHEDULE,
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/schedules/{{fnf_schedule_id}}', headers: { ...BEARER, 'if-match': '{{fnf_schedule_etag}}' },
      body: { targetType: 'suite', targetId: 'su_fnf_missing_{{rand}}{{ts}}' }, expected_status: 422,
      expect_json: [
        { path: 'error.code', equals: 'validation_failed' },
        { path: 'error.message', equals: 'Drill set su_fnf_missing_{{rand}}{{ts}} not found' },
        { path: 'error.fields.targetId', equals: 'not_found' },
      ],
      description: 'pointing the schedule at a drill set that does not exist is refused',
      text: 'Try to change the schedule to run a drill set that does not exist',
      expected: 'The application refuses and names the drill set it could not find.',
      testData: 'A made-up drill set identity, unique to this run.' },
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/schedules/{{fnf_schedule_id}}', headers: { ...BEARER, 'if-match': '{{fnf_schedule_etag}}' },
      body: { name: 'TE-FNF-SCH-RENAMED-{{rand}}-{{ts}}' }, expected_status: 200,
      expect_json: [
        { path: 'name', equals: 'TE-FNF-SCH-RENAMED-{{rand}}-{{ts}}' },
        { path: 'target_id', equals: '{{fnf_suite_id}}' },
        { path: 'cadence', equals: 'weekly' },
        { path: 'next_run_at', equals: SCHEDULE_START },
      ],
      description: 'renaming the schedule is saved; target and next run are kept',
      text: 'Rename the schedule and save',
      expected: 'The new name is saved; the schedule still runs the same drill set weekly, next on 6 January 2031 at 09:00.',
      testData: 'A new schedule name unique to this run.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/schedules/{{fnf_schedule_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'name', equals: 'TE-FNF-SCH-RENAMED-{{rand}}-{{ts}}' }, { path: 'target_type', equals: 'suite' }, { path: 'target_id', equals: '{{fnf_suite_id}}' }],
      description: 'the schedule reads back renamed, with its original target',
      text: 'Open the schedule', expected: 'It has the new name and still runs the original drill set.' },
  ],
  cleanupSteps: scheduleCleanup(),
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'functional-flow', 'schedules', 'validation', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One empty drill set and one weekly schedule far in the future, each with a name unique to this run, plus a made-up drill set identity.', source: 'generated at run time' },
  expected: 'The edit to a missing drill set is refused and changes nothing; the rename is saved with target and next run kept; everything is removed.',
  commonFailureCauses: 'The schedule edit stopped checking that its drill set exists, so it could be saved pointing at nothing.',
});

/* ------------------------------------------------------------------------- */
/* 10. Rule: staged is locked until sent back to review                       */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-FLOW-RULE-STAGED-IS-LOCKED',
  name: 'A staged rule cannot be edited until it is sent back to review, after which the change is saved',
  objective: 'Walk a rule from review to staged and back. Confirm that once a rule is staged a change to it is refused with a sentence asking for it to be moved back to review first, that the rule is unchanged, and that after it is sent back to review the same change is saved.',
  description: 'POST /api/v1/rules {name, category fraud, severity medium, condition amount_gte instdAmt 10000} answers 200 status in_review. POST /rules/{id}/stage with If-Match answers status staged, staged_environment lab. PUT /rules/{id} with the current If-Match and severity high answers 422 {error:{code:"validation_failed", message:"Only a rule in review can be edited directly. Move it back to review first."}} (detectionRules.ts updateDetectionRule). GET /rules/{id} data.status staged, data.severity medium. POST /rules/{id}/transitions {transition:"review"} with If-Match answers status in_review. PUT with the new If-Match answers 200 severity high, status in_review; GET shows severity high. Cleanup deletes the rule with its current If-Match.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Rule Bench', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create rules.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_RULE,
    STAGE_RULE,
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/rules/{{fnf_rule_id}}', headers: { ...BEARER, 'if-match': '{{fnf_rule_etag}}' },
      body: { name: RULE_NAME, category: 'fraud', severity: 'high', condition: RULE_CONDITION }, expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Only a rule in review can be edited directly. Move it back to review first.' }],
      description: 'changing the staged rule is refused',
      text: 'Try to raise the staged rule\'s severity to high and save',
      expected: 'The application refuses and says the rule must be moved back to review first.',
      testData: 'The same rule with severity high.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{fnf_rule_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.status', equals: 'staged' }, { path: 'data.severity', equals: 'medium' }],
      description: 'the rule is unchanged: still staged, still medium',
      text: 'Open the rule', expected: 'It is still staged and its severity is still medium.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/{{fnf_rule_id}}/transitions', headers: { ...BEARER, 'if-match': '{{fnf_rule_etag}}' },
      body: { transition: 'review', reason: 'Severity to be raised by an automated check.' }, expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{fnf_rule_id}}' }, { path: 'status', equals: 'in_review' }],
      save: { fnf_rule_etag: 'etag' },
      description: 'send the rule back to review',
      text: 'Send the rule back to review, with a short reason',
      expected: 'The rule is back in review.' },
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/rules/{{fnf_rule_id}}', headers: { ...BEARER, 'if-match': '{{fnf_rule_etag}}' },
      body: { name: RULE_NAME, category: 'fraud', severity: 'high', condition: RULE_CONDITION }, expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{fnf_rule_id}}' }, { path: 'severity', equals: 'high' }, { path: 'status', equals: 'in_review' }],
      description: 'the same change is now saved',
      text: 'Raise the severity to high again and save',
      expected: 'The change is saved: the rule is in review with severity high.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{fnf_rule_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.severity', equals: 'high' }, { path: 'data.status', equals: 'in_review' }],
      description: 'the rule reads back with the saved change',
      text: 'Open the rule', expected: 'It shows severity high and is in review.' },
  ],
  cleanupSteps: ruleCleanup(),
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'functional-flow', 'rules', 'lifecycle', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One fraud rule with a name unique to this run.', source: 'generated at run time' },
  expected: 'The staged rule refuses the change and stays as it was; once back in review the change is saved; the rule is removed.',
  commonFailureCauses: 'A staged rule could be edited in place, changing a rule other steps were checked against.',
});

/* ------------------------------------------------------------------------- */
/* 11. Rule: four-eyes publishing, then retirement                            */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-FLOW-RULE-FOUR-EYES-PUBLISH',
  name: 'The author of a rule cannot publish it, a second person can, and a published rule can only be retired',
  objective: 'Walk a rule through publishing with two people. Confirm that publishing without a comment is refused, that the person who wrote the rule cannot publish it even with a comment, that a second person (the administrator) can, and that a published rule cannot be sent back to review but can be retired.',
  description: 'Operator: POST /api/v1/rules (in_review), POST /rules/{id}/stage (staged). POST /rules/{id}/promote with no reason answers 422 "comment required when publishing a rule"; with a reason answers 422 "maker-checker: author cannot publish their own rule" (ruleLifecycle.ts); GET shows status staged. Administrator: POST /rules/{id}/promote with If-Match and a reason answers 200 status active. Operator: POST /rules/{id}/transitions {transition:"review"} answers 409 {error:{code:"conflict", message:"published rules are immutable; deprecate first or create a new draft"}}; {transition:"deprecate"} answers 200 status deprecated. Cleanup deletes the rule (any status) with its current If-Match.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'critical', priority: 'p1',
  owner: OWNER, component: 'Rule Bench', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator and the administrator can sign in and belong to the same tenant; the operator may create rules.',
  steps: [
    OPERATOR_LOGIN,
    ADMIN_LOGIN,
    CREATE_RULE,
    STAGE_RULE,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/{{fnf_rule_id}}/promote', headers: { ...BEARER, 'if-match': '{{fnf_rule_etag}}' },
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'comment required when publishing a rule' }],
      description: 'publishing without a comment is refused',
      text: 'As the author, try to publish the rule without writing a comment',
      expected: 'The application refuses and asks for a comment.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/{{fnf_rule_id}}/promote', headers: { ...BEARER, 'if-match': '{{fnf_rule_etag}}' },
      body: { reason: 'Reviewed by an automated check.' }, expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'maker-checker: author cannot publish their own rule' }],
      description: 'the author cannot publish their own rule, even with a comment',
      text: 'As the author, try to publish the rule with a comment',
      expected: 'The application refuses: the person who wrote a rule may not publish it.',
      testData: 'A one-line comment.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{fnf_rule_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data.status', equals: 'staged' }],
      description: 'the rule is still staged',
      text: 'Open the rule', expected: 'It is still staged, not published.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/{{fnf_rule_id}}/promote', headers: { ...ADMIN_BEARER, 'if-match': '{{fnf_rule_etag}}' },
      body: { reason: 'Second pair of eyes: approved by an automated check.' }, expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{fnf_rule_id}}' }, { path: 'status', equals: 'active' }],
      save: { fnf_rule_etag: 'etag' },
      description: 'a second person (the administrator) publishes the rule',
      text: 'As the administrator, publish the rule with a comment',
      expected: 'The rule is published and now active.',
      testData: 'A one-line approval comment.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/{{fnf_rule_id}}/transitions', headers: { ...BEARER, 'if-match': '{{fnf_rule_etag}}' },
      body: { transition: 'review' }, expected_status: 409,
      expect_json: [{ path: 'error.code', equals: 'conflict' }, { path: 'error.message', equals: 'published rules are immutable; deprecate first or create a new draft' }],
      description: 'a published rule cannot be sent back to review',
      text: 'As the author, try to send the published rule back to review',
      expected: 'The application refuses: a published rule cannot be changed, only retired.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules/{{fnf_rule_id}}/transitions', headers: { ...BEARER, 'if-match': '{{fnf_rule_etag}}' },
      body: { transition: 'deprecate', reason: 'Retired by an automated check.' }, expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{fnf_rule_id}}' }, { path: 'status', equals: 'deprecated' }],
      description: 'the published rule is retired',
      text: 'Retire the published rule',
      expected: 'The rule is now retired.' },
  ],
  cleanupSteps: ruleCleanup(),
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'functional-flow', 'rules', 'lifecycle', 'four-eyes', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One fraud rule with a name unique to this run, and short comments.', source: 'generated at run time' },
  expected: 'Publishing needs a comment and a second person; the administrator publishes it; the published rule refuses review and is retired; the rule is removed.',
  commonFailureCauses: 'The author could publish their own rule, or a published rule could be reopened for editing.',
});

/* ------------------------------------------------------------------------- */
/* 12. Rule: one name, listed in the export until removed                     */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-FLOW-RULE-NAME-ONCE-AND-EXPORT',
  name: 'A new rule appears in the rules export, its name cannot be reused in other letter case, and it leaves the export once removed',
  objective: 'Confirm that a newly created rule is included in the export of all rules with its settings, that a second rule with the same name written in small letters is refused, and that once the rule is removed it is no longer in the export.',
  description: 'POST /api/v1/rules (in_review). GET /api/v1/rules/export (detectionRules.ts exportDetectionRules) answers format json and rules[] holding {name, category fraud, severity medium, status in_review, messageTypeCode pain.001.001.09}. POST /api/v1/rules with the same name in lower case answers 409 {error:{code:"conflict", message:"A rule with this name already exists"}} (lower(name) comparison). DELETE /rules/{id} with the creation If-Match answers {deleted:true, id}; GET /rules/{id} answers 404 "Rule not found"; GET /rules/export no longer contains the name. Cleanup tolerates the rule being gone already.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Rule Bench', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create rules.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_RULE,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/export', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'format', equals: 'json' },
        { path: 'rules', some: { name: RULE_NAME, category: 'fraud', severity: 'medium', status: 'in_review', messageTypeCode: 'pain.001.001.09' } },
      ],
      description: 'the export of all rules includes the new rule with its settings',
      text: 'Export all rules',
      expected: 'The export includes the new rule, in review, with its category, severity and message type.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/rules', headers: BEARER,
      body: { name: 'te-fnf-rule-{{rand}}-{{ts}}', category: 'fraud', severity: 'low', condition: RULE_CONDITION }, expected_status: 409,
      expect_json: [{ path: 'error.code', equals: 'conflict' }, { path: 'error.message', equals: 'A rule with this name already exists' }],
      description: 'a second rule with the same name in small letters is refused',
      text: 'Try to create another rule with the same name written in small letters',
      expected: 'The application refuses and says a rule with this name already exists.',
      testData: 'The same rule name in lower case.' },
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/rules/{{fnf_rule_id}}', headers: { ...BEARER, 'if-match': '{{fnf_rule_etag}}' },
      expected_status: 200, expect_json: [{ path: 'deleted', equals: true }, { path: 'id', equals: '{{fnf_rule_id}}' }],
      description: 'remove the rule',
      text: 'Remove the rule', expected: 'The application confirms the rule is removed.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/{{fnf_rule_id}}', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Rule not found' }],
      description: 'the removed rule can no longer be opened',
      text: 'Try to open the removed rule', expected: 'The application reports that the rule does not exist.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/rules/export', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'format', equals: 'json' }],
      expected_body_not_contains: RULE_NAME,
      description: 'the export no longer includes the removed rule',
      text: 'Export all rules again', expected: 'The removed rule is not in the export.' },
  ],
  cleanupSteps: ruleCleanup(),
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'functional-flow', 'rules', 'export', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One fraud rule with a name unique to this run.', source: 'generated at run time' },
  expected: 'The rule is exported with its settings; the same name in other letter case is refused; after removal it is gone from the export.',
  commonFailureCauses: 'Rule names became case-sensitive (two rules that look the same), or removed rules stayed in the export.',
});

/* ------------------------------------------------------------------------- */
/* 13. Message definition: export, import again, compare                      */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-FLOW-DEFINITION-EXPORT-IMPORT',
  name: 'An exported message definition imported again is skipped or kept as a renamed copy with the same fields, and survives removal of the original',
  objective: 'Walk through exporting a saved message definition to a file and importing that file again. Confirm that when asked to skip existing names nothing is imported, that when asked to rename it arrives as a copy marked "(imported)" with the same fields and limits, and that the copy stays after the original is removed, which can then no longer be exported.',
  description: 'POST /api/v1/definitions {name, description, msgTypeCode pain.001.001.09, fields OrderId (text, mandatory, maxLength 35) and Amount} answers 201 def_…, status active, fieldCount 2. GET /definitions/{id}/export answers {fileName "message-definitions-1-<yyyymmdd>-<hhmm>.sbdef.json", template {format "sandbench.message-definition-template", formatVersion 1, count 1, checksum sha256-…, definitions[0] name and 2 fields}}; the template is kept as JSON text. POST /definitions/import {template, onConflict:"skip"} answers imported [] and skipped [name]. POST /definitions/import {template, onConflict:"rename"} answers imported[0] {id, name "<name> (imported)", renamedFrom name} (definitionTemplate.ts uniqueImportName). GET the copy: same description, msgTypeCode, fieldCount 2, field OrderId mandatory maxLength 35. DELETE the original answers deleted [id]; GET /definitions/{id}/export then answers 404 "Definition not found: <id>"; the copy still opens. Cleanup deletes both.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Message definitions', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create message definitions.',
  steps: [
    OPERATOR_LOGIN,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions', headers: BEARER,
      body: { name: DEF_NAME, description: 'Temporary definition of an automated check; safe to remove.', msgTypeCode: 'pain.001.001.09', fields: DEF_FIELDS },
      expected_status: 201,
      expect_json: [{ path: 'id', matches: '^def_' }, { path: 'name', equals: DEF_NAME }, { path: 'status', equals: 'active' }, { path: 'fieldCount', equals: 2 }],
      save: { fnf_def_id: 'id' },
      description: 'save a temporarymessage definition with two fields',
      text: 'Save a message definition with two fields: an order number of at most 35 characters and an amount',
      expected: 'The definition is saved, active, with two fields.',
      testData: 'A definition name unique to this run; fields OrderId (required, at most 35 characters) and Amount (required).' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitions/{{fnf_def_id}}/export', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'fileName', matches: '^message-definitions-1-[0-9]{8}-[0-9]{4}\\.sbdef\\.json$' },
        { path: 'template.format', equals: 'sandbench.message-definition-template' },
        { path: 'template.formatVersion', equals: 1 },
        { path: 'template.count', equals: 1 },
        { path: 'template.checksum', matches: '^sha256-[0-9a-f]{64}$' },
        { path: 'template.definitions.0.name', equals: DEF_NAME },
        { path: 'template.definitions.0.fields', min_length: 2, max_length: 2 },
      ],
      save: { fnf_template: 'template' },
      description: 'export the definition to a template file, protected by a checksum',
      text: 'Export the definition to a file',
      expected: 'A definition file is produced for one definition, with its name, its two fields and a checksum.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/import', headers: BEARER,
      body: { template: '{{fnf_template}}', onConflict: 'skip' }, expected_status: 200,
      expect_json: [{ path: 'imported', max_length: 0 }, { path: 'skipped', contains: DEF_NAME }],
      description: 'importing the file with "skip existing names" imports nothing',
      text: 'Import the same file, choosing to skip definitions whose name already exists',
      expected: 'Nothing is imported: the definition is reported as skipped because its name is already taken.',
      testData: 'The file just exported.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/import', headers: BEARER,
      body: { template: '{{fnf_template}}', onConflict: 'rename' }, expected_status: 200,
      expect_json: [
        { path: 'imported', min_length: 1, max_length: 1 },
        { path: 'imported.0.name', equals: `${DEF_NAME} (imported)` },
        { path: 'imported.0.renamedFrom', equals: DEF_NAME },
        { path: 'skipped', max_length: 0 },
      ],
      save: { fnf_def_copy_id: 'imported.0.id' },
      description: 'importing the file with "rename" makes a copy marked (imported)',
      text: 'Import the same file again, this time choosing to rename on a name clash',
      expected: 'One definition is imported as a copy whose name ends in "(imported)".',
      testData: 'The file just exported.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitions/{{fnf_def_copy_id}}', headers: BEARER, expected_status: 200,
      expect_json: [
        { path: 'name', equals: `${DEF_NAME} (imported)` },
        { path: 'description', equals: 'Temporary definition of an automated check; safe to remove.' },
        { path: 'msgTypeCode', equals: 'pain.001.001.09' },
        { path: 'fieldCount', equals: 2 },
        { path: 'fields', some: { name: 'OrderId', mandatory: true, maxLength: 35 } },
        { path: 'fields', some: { name: 'Amount', mandatory: true } },
      ],
      description: 'the copy has the same description, message type, fields and limits',
      text: 'Open the imported copy',
      expected: 'It carries the same description, message type and both fields, with the order number still limited to 35 characters.' },
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/definitions/{{fnf_def_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'deleted', contains: '{{fnf_def_id}}' }],
      description: 'remove the original definition',
      text: 'Remove the original definition', expected: 'The application confirms it is removed.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitions/{{fnf_def_id}}/export', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Definition not found: {{fnf_def_id}}' }],
      description: 'the removed original can no longer be exported',
      text: 'Try to export the removed original again',
      expected: 'The application reports that the definition was not found.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitions/{{fnf_def_copy_id}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{fnf_def_copy_id}}' }, { path: 'fieldCount', equals: 2 }],
      description: 'the imported copy is independent and still opens',
      text: 'Open the imported copy again', expected: 'The copy is still there, with its two fields.' },
  ],
  cleanupSteps: [...definitionCleanup('fnf_def_copy_id', 'imported copy'), ...definitionCleanup('fnf_def_id', 'original definition')],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 30,
  atomicityNote: { reason: 'tests-interaction', detail: 'The behaviour is the round trip: the case saves a definition and, on purpose, imports a copy of it; both are removed afterwards.' },
  tags: ['integration', 'sand-bench', 'functional-flow', 'definitions', 'export', 'import', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One message definition with two fields and a name unique to this run, and the file exported from it.', source: 'generated at run time' },
  expected: 'Skip imports nothing; rename imports an identical copy marked (imported); the copy outlives the original, which can no longer be exported; both are removed.',
  commonFailureCauses: 'The exported file no longer imports back (its checksum or format changed), or the import lost fields or limits.',
  flakinessNotes: 'The exported file is sent back exactly as received; if the application ever changes how it writes the file between export and import the checksum will no longer match.',
});

/* ------------------------------------------------------------------------- */
/* 14. Message definition: a damaged file imports nothing                     */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-FLOW-DEFINITION-DAMAGED-FILE-REFUSED',
  name: 'A damaged or foreign message definition file is refused with a reason and nothing is imported',
  objective: 'Try to import message definition files that cannot be trusted: one whose check value does not match its contents, one in a format Sand Bench does not know, and a request with an unknown way of handling name clashes. Confirm each is refused with a sentence saying why, and that no definition under that name appears.',
  description: 'POST /api/v1/definitions/import (registerDefinitionRoutes.ts) with: onConflict "merge" -> 422 {error:{code:"validation_failed", message:"onConflict must be rename, skip or replace", fields:{onConflict:"invalid"}}}; a template with format "sandbench.message-definition-template", formatVersion 1, count 1, checksum "sha256-0" and one definition -> 422 "Template rejected: checksum does not match the definitions; the file was changed or damaged after export." (definitionTemplate.ts parseTemplate); the same with format "other.format" -> 422 with the message: Template rejected: Unsupported format "other.format"; expected "sandbench.message-definition-template". GET /api/v1/definitions?source=saved does not contain the definition name. Nothing is created.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Message definitions', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create message definitions.',
  steps: [
    OPERATOR_LOGIN,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/import', headers: BEARER,
      body: { template: { format: 'sandbench.message-definition-template', formatVersion: 1, count: 1, checksum: 'sha256-0', definitions: [{ name: DEF_NAME, version: '1', status: 'active', fields: [{ name: 'OrderId' }] }] }, onConflict: 'merge' },
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'onConflict must be rename, skip or replace' }, { path: 'error.fields.onConflict', equals: 'invalid' }],
      description: 'an unknown way of handling name clashes is refused',
      text: 'Try to import a file asking for an unknown way of handling name clashes ("merge")',
      expected: 'The application refuses and lists the three choices it accepts: rename, skip or replace.',
      testData: 'A one-definition file with a name unique to this run.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/import', headers: BEARER,
      body: { template: { format: 'sandbench.message-definition-template', formatVersion: 1, count: 1, checksum: 'sha256-0', definitions: [{ name: DEF_NAME, version: '1', status: 'active', fields: [{ name: 'OrderId' }] }] }, onConflict: 'rename' },
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Template rejected: checksum does not match the definitions; the file was changed or damaged after export.' }],
      description: 'a file whose check value does not match its contents is refused',
      text: 'Try to import a definition file whose check value does not match what is in it',
      expected: 'The application refuses and says the file was changed or damaged after it was exported.',
      testData: 'The same file, with a check value that cannot be right.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/import', headers: BEARER,
      body: { template: { format: 'other.format', formatVersion: 1, count: 1, checksum: 'sha256-0', definitions: [{ name: DEF_NAME, version: '1', status: 'active', fields: [{ name: 'OrderId' }] }] }, onConflict: 'rename' },
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Template rejected: Unsupported format "other.format"; expected "sandbench.message-definition-template".' }],
      description: 'a file in a format the application does not know is refused',
      text: 'Try to import a file that says it is in some other format',
      expected: 'The application refuses, naming the format it found and the one it expects.',
      testData: 'A file labelled with the format "other.format".' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitions?source=saved', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', exists: true }],
      expected_body_not_contains: DEF_NAME,
      description: 'no definition under that name was imported',
      text: 'Open the list of saved message definitions',
      expected: 'No definition with the name used in the refused files is there.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'functional-flow', 'definitions', 'import', 'validation', 'negative', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'Three small hand-written definition files that are each wrong in one way, using a name unique to this run.', source: 'written into the case; the name is generated at run time' },
  expected: 'Each untrustworthy file is refused with its reason; no definition is imported.',
  commonFailureCauses: 'The import stopped checking the file\'s check value or format, so a damaged file could be half imported.',
});

export const SB_NEW_FN_FLOWS_CASES: CaseDef[] = tagSource(FILE, C);
