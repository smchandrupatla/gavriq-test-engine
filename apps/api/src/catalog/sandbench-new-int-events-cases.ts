/**
 * Integration cases: connections, application events and data feeders working together.
 *
 * Every case crosses more than one part of Sand Bench (and, where it says so, a companion service) and was written
 * from the product source of the build under test (D:\smchandrupatla\sbe-local-stack, apps/api/src/modules):
 *
 *   connections   registerExternalSystems.ts, externalSystems.ts, externalSystemCheck.ts, deliveryGuard.ts and the
 *                 save / delete / dummy routes in liveConsole.ts. A connection is saved with PUT
 *                 /api/v1/external-systems/{id} (administrators only), so every case that needs one saves its own under
 *                 an id unique to the run and deletes it afterwards.
 *   events        registerEventRoutes.ts, eventBus.ts, guiEventInput.ts, attachDomainEvents.ts, eventActions.ts. Every
 *                 request to the application is itself recorded as an event (attachDomainEvents.ts onResponse hook), a
 *                 browser may record gui.* events only, and GET /api/v1/events (administrators only) filters on class,
 *                 screenId, assetId and limit.
 *   test hub      apps/testhub/server.mjs: POST /stubs/{id} keeps what it received, GET /hub/inbox?channel= lists it.
 *   data feeders  registerDataFeeders.ts, dataFeeders.ts, feederStart.ts. A feeder names the connection it sends to;
 *                 starting it re-checks that connection.
 *
 * What is NOT here, and why, is listed in the author's hand-over (a full feeder -> responder send, the Kafka relay of
 * the event outbox, switching the whole event framework off): each needs either a broker that could not be confirmed
 * with the stack down, or a tenant-wide switch that would silence the events other running cases look for.
 * "Eventing switched off stops delivery" has no case because, in this build, nothing reads the eventing settings'
 * enabled switch except the two test sends, and testEventingConnection (eventing.ts) ignores it: there is no delivery
 * for the switch to stop. The case for draft eventing settings sends its test with a draft ({value}) so no shared
 * setting is changed.
 *
 * Shared-setting care. One case changes the event framework (the invalid-change case is refused and changes nothing). SB-INT-EVT-ONE-EVENT-SWITCHED-OFF-AND-BACK-ON switches a
 * single browser event (gui.open.repScheduled, which no other case records or reads) off for the two requests it
 * needs and back on, and its cleanup switches it on again whatever happened. The catalogue has no way to mark a case
 * "run alone" (the engine's only serial group is for the application team's own SIT files), so the case is written to
 * be harmless beside others rather than to exclude them.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';
import { cleanupVersionedFixture } from './sandbench-cleanup.js';

const FILE = 'apps/api/src/catalog/sandbench-new-int-events-cases.ts';

export const SB_NEW_INT_EVENTS_SUITE: SuiteDef = {
  key: 'sb-new-int-events',
  name: 'Connections, events and data feeders working together',
  description:
    'Round trips that cross more than one part of Sand Bench: a connection to an outside system is saved, checked, used and removed; what people do is recorded in the application event list; one event can be switched off and on; and a data feeder refuses to send when its destination is not usable.',
  typeKey: 'integration',
  category: 'qa',
};

const SUITE = SB_NEW_INT_EVENTS_SUITE.key;
const OWNER = 'Sand Bench team';

/* ------------------------------------------------------------------------- */
/* Shared steps                                                              */
/* ------------------------------------------------------------------------- */

const BEARER = { authorization: 'Bearer {{token}}' };
const ADMIN_BEARER = { authorization: 'Bearer {{adminToken}}' };

/** The lane operator: an ordinary signed-in person, not an administrator. */
const OPERATOR_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{username}}', password: '{{password}}' },
  expected_status: 200,
  expect_json: [{ path: 'token', exists: true }, { path: 'user.id', exists: true }],
  save: { token: 'token', evt_operator_id: 'user.id' },
  description: 'operator login',
  text: 'Sign in as the operator',
  expected: 'The sign-in is accepted and the application says who signed in.',
} as const;

/** Saving, checking and removing a connection, reading the event list and changing the event framework are administrators-only. */
const ADMIN_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{admin_username}}', password: '{{admin_password}}' },
  expected_status: 200,
  expect_json: [{ path: 'token', exists: true }, { path: 'user.id', exists: true }],
  save: { adminToken: 'token', evt_admin_id: 'user.id' },
  description: 'administrator login',
  text: 'Sign in as the administrator, for the steps only an administrator may take',
  expected: 'The sign-in is accepted and the application says who signed in.',
} as const;

/** The application's own clock: the lower time bound of an event search, so a clock difference between machines cannot hide an event. */
const READ_CLOCK = {
  action: 'request', method: 'GET', url: '{{api}}/api/v1/ux/clock', headers: ADMIN_BEARER,
  expected_status: 200,
  expect_json: [{ path: 'epochMs', min: 1 }],
  save: { evt_since: 'epochMs' },
  description: 'read the application clock (lower time bound for the event search)',
  text: 'Note the application\'s current time, so that only events recorded from now on count',
  expected: 'The application reports its current time.',
} as const;

/** A connection id unique to the run; `part` keeps the ids of different cases apart. */
const connectionId = (part: string) => `ext_te_evt_${part}_{{rand}}{{ts}}`;

/** Save a case-owned connection (administrator). The body is the whole connection; the id comes from the address. */
function saveConnection(part: string, body: Record<string, unknown>, words: { text: string; expected: string; testData?: string }, expectMore: unknown[] = []) {
  return {
    action: 'request', method: 'PUT', url: `{{api}}/api/v1/external-systems/${connectionId(part)}`, headers: ADMIN_BEARER,
    body: { kind: 'desk', channel: 'api', family: 'api', endpoint: '', headers: {}, enabled: true, ...body },
    expected_status: 200,
    expect_json: [{ path: 'id', equals: connectionId(part) }, { path: 'channel', equals: 'api' }, { path: 'family', equals: 'api' }, ...expectMore],
    save: { evt_connection_id: 'id' },
    description: 'save a case-owned connection under an id unique to this run',
    text: words.text,
    expected: words.expected,
    testData: words.testData ?? 'A connection whose name and identity are unique to this run.',
  };
}

/** Remove the case-owned connection and check it is no longer listed. Runs whatever the main steps did. */
function connectionCleanup() {
  return [
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}', headers: ADMIN_BEARER,
      skip_if_missing: ['evt_connection_id'], expected_status: 200,
      expect_json: [{ path: 'deleted', exists: true }],
      description: 'delete the case-owned connection (answers deleted:false when the case already removed it)',
      text: 'Remove the connection this test saved', expected: 'The connection is removed, or was already gone.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems', headers: ADMIN_BEARER,
      skip_if_missing: ['evt_connection_id'], expected_status: 200,
      expected_body_not_contains: '{{evt_connection_id}}',
      description: 'verify the connection is no longer listed',
      text: 'Check that the connection is no longer listed', expected: 'The list of connections does not contain it.' },
  ];
}

/** An empty dataset owned by the operator: the least a data feeder needs in order to be saved. */
const CREATE_DATASET = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets', headers: BEARER,
  body: { name: 'TE-EVT-DS-{{rand}}-{{ts}}' },
  expected_status: 200,
  expect_json: [{ path: 'id', exists: true }, { path: 'row_count', equals: 0 }],
  save: { evt_dataset_id: 'id' },
  description: 'create an empty case-owned dataset',
  text: 'Create an empty dataset with a name unique to this run, for the feeder to draw from',
  expected: 'The dataset is created, with no rows.',
  testData: 'A dataset name unique to this run.',
} as const;

/** The settings of a small feeder: one dataset, one pass, one message a second, a one-hour planned window. */
function feederBody(destination: string | null) {
  return {
    name: 'TE-EVT-FEEDER-{{rand}}-{{ts}}',
    description: 'Temporary feeder of an automated check; safe to remove.',
    datasets: [{ datasetId: '{{evt_dataset_id}}', weight: 100 }],
    repeatCount: 1,
    sendOrder: 'sequential',
    ...(destination ? { externalSystemId: destination } : {}),
    windowStart: '2031-01-06T09:00:00.000Z',
    windowEnd: '2031-01-06T10:00:00.000Z',
    pacing: { mode: 'fixed', intervalSeconds: 1 },
    spikes: [],
    seed: 7,
  };
}

/** Save a case-owned feeder (operator). */
function createFeeder(destination: string | null, words: { text: string; expected: string }, expectMore: unknown[] = []) {
  return {
    action: 'request', method: 'POST', url: '{{api}}/api/v1/data-feeders', headers: BEARER,
    body: feederBody(destination),
    expected_status: 201,
    expect_json: [{ path: 'id', exists: true }, { path: 'name', equals: 'TE-EVT-FEEDER-{{rand}}-{{ts}}' }, { path: 'status', equals: 'draft' }, { path: 'etag', exists: true }, ...expectMore],
    save: { evt_feeder_id: 'id', evt_feeder_etag: 'etag' },
    description: 'save a case-owned data feeder',
    text: words.text,
    expected: words.expected,
    testData: 'A feeder whose name is unique to this run: one dataset, sent once, one message a second.',
  };
}

/** Ask the application to start sending the feeder right away. */
const START_FEEDER_URL = '{{api}}/api/v1/data-feeders/{{evt_feeder_id}}/runs';

const NO_FEED_WAS_STARTED = {
  action: 'request', method: 'GET', url: START_FEEDER_URL, headers: BEARER,
  expected_status: 200,
  expect_json: [{ path: 'data', exists: true }, { path: 'data', max_length: 0 }],
  description: 'the feeder has no run: the refused start created nothing',
  text: 'Open the list of sends this feeder has made',
  expected: 'The list is empty: nothing was started.',
} as const;

/** Remove the case-owned feeder (it is deleted with its current version tag) and check it is gone. */
function feederCleanup() {
  return [
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/data-feeders/{{evt_feeder_id}}', headers: { ...BEARER, 'if-match': '{{evt_feeder_etag}}' },
      skip_if_missing: ['evt_feeder_id', 'evt_feeder_etag'], expected_status: [200, 404],
      description: 'delete the case-owned data feeder',
      text: 'Remove the feeder this test saved', expected: 'The feeder is removed, or was already gone.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{evt_feeder_id}}', headers: BEARER,
      skip_if_missing: ['evt_feeder_id'], expected_status: 404,
      expect_json: [{ path: 'error.message', equals: 'Data feeder not found' }],
      description: 'verify the feeder is gone',
      text: 'Check that the feeder can no longer be opened', expected: 'The application reports that the feeder does not exist.' },
  ];
}

const NOT_FOUND = [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'External system not found' }];
const ADMIN_ONLY = [{ path: 'error.code', equals: 'forbidden' }, { path: 'error.message', equals: 'Missing permission admin:tenant' }];

const LOST_SAVE_NOTE = 'Connections are kept as one list that the application reads, changes and writes back without a lock (externalSystems.ts, upsertExternalSystem). Two saves or removals landing in the same few milliseconds can drop one of them, so a later step may be told the connection does not exist.';
const LOST_SAVE_WORKAROUND = 'Run the case again. If it keeps happening, report the unlocked connection list to the application team: it is a product defect, not a test fault.';

const C: CaseDef[] = [];

/* ------------------------------------------------------------------------- */
/* 1. A connection is used: the receiving system holds the message and the    */
/*    event list records who sent it                                          */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-EVT-CONNECTION-TEST-MESSAGE-REACHES-TEST-HUB',
  name: 'A test message sent through a new connection arrives at the test hub and the sending is recorded',
  objective: 'Confirm the whole path of a new connection to an outside system: once saved, a test message sent through it really arrives at the test hub, which stands in for the outside system, and the application event list records that this administrator sent it.',
  description: 'PUT /api/v1/external-systems/{id} (channel api, no endpoint) saves a case-owned connection. POST /api/v1/external-systems/{id}/dummy (liveConsole.ts) posts a test payload carrying target:{id} to the test hub stand-in chosen by testhubStubFor (http-delivery for an api connection of kind desk) and answers 200 {ok:true, status:200, stub:"http-delivery", system:{id}}. GET {{testhub}}/hub/inbox?channel=api (apps/testhub/server.mjs) then lists an entry with stub http-delivery, channel api, payload.target {id} and payload.dummy true. GET /api/v1/events?class=technical holds the request\'s own event (attachDomainEvents.ts): eventCode api.post.external.systems.id.dummy, entity.id {id}, actor.userId the administrator, telemetry.status 200. Cleanup deletes the connection.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
  owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
  preconditions: 'The application and the test hub are running and can reach each other; the administrator can sign in.',
  steps: [
    ADMIN_LOGIN,
    READ_CLOCK,
    saveConnection('hub', { name: 'TE hub delivery {{rand}}-{{ts}}' },
      { text: 'Save a new connection to an outside system, for this test only', expected: 'The connection is saved and switched on.' },
      [{ path: 'enabled', equals: true }]),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}/dummy', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'ok', equals: true }, { path: 'status', equals: 200 }, { path: 'stub', equals: 'http-delivery' }, { path: 'system', equals: '{{evt_connection_id}}' }],
      // The application gives the test hub two seconds to answer (liveConsole.ts); on a busy machine a person presses the button again, and so does this step.
      poll: { timeout_ms: 12000, interval_ms: 2000 },
      description: 'send the built-in test message through the connection: the test hub takes it',
      text: 'Ask the application to send its test message through that connection, and again if the test hub did not answer in time',
      expected: 'The application reports that the test hub took the message.',
      testData: 'The application\'s own test message, addressed to this connection.' },
    { action: 'request', method: 'GET', url: '{{testhub}}/hub/inbox?channel=api', expected_status: 200,
      expect_json: [{ path: 'data', some: { stub: 'http-delivery', channel: 'api', status: 200, 'payload.target': '{{evt_connection_id}}', 'payload.dummy': true } }],
      poll: { timeout_ms: 10000, interval_ms: 1000 },
      description: 'the test hub holds the message addressed to this connection',
      text: 'Open the test hub\'s list of received messages',
      expected: 'A message addressed to this connection is listed there, marked as a test message.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/events?class=technical&limit=500', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data', some: {
        eventCode: 'api.post.external.systems.id.dummy',
        'entity.id': '{{evt_connection_id}}',
        'actor.userId': '{{evt_admin_id}}',
        outcome: 'success',
        'telemetry.status': 200,
        occurredAt: { at_or_after: '{{evt_since}}' },
      } }],
      poll: { timeout_ms: 8000, interval_ms: 1000 },
      description: 'the event list holds the send, for this connection and this administrator',
      text: 'Search the application event list for the entry of this send',
      expected: 'The entry is there: it names this connection, this administrator and a successful outcome.' },
  ],
  cleanupSteps: connectionCleanup(),
  timeoutSeconds: 90,
  atomicityNote: {
    reason: 'no-cleanup-endpoint',
    detail: 'The connection is deleted afterwards and checked to be gone; the message the test hub received and the entry in the event list stay, because neither has a delete operation, and both are found by the connection identity unique to this run.',
  },
  tags: ['integration', 'sand-bench', 'connections', 'test-hub', 'events', 'round-trip', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One connection with an identity unique to this run and the application\'s built-in test message.', source: 'generated at run time' },
  expected: 'The test hub holds the message addressed to this connection; the event list names the connection and the administrator; the connection is removed.',
  flakinessNotes: `The application waits two seconds for the test hub; the send step therefore tries again for up to 12 seconds. ${LOST_SAVE_NOTE}`,
  knownWorkarounds: LOST_SAVE_WORKAROUND,
  commonFailureCauses: 'The test hub is not running, or the application reaches a different test hub from the one this check reads.',
});

/* ------------------------------------------------------------------------- */
/* 2. Registered, changed and removed: the history names each step            */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-EVT-CONNECTION-HISTORY-NAMES-SAVE-CHANGE-REMOVAL',
  name: 'The history of a connection names who saved it, who changed it and who removed it',
  objective: 'Confirm that a connection to an outside system leaves a trail: after it is saved, changed and removed, its history lists all three actions with the administrator who took them, and the history can still be read once the connection is gone.',
  description: 'PUT /api/v1/external-systems/{id} twice (first save, then a new name and enabled:false) and DELETE /api/v1/external-systems/{id}. upsertExternalSystem and deleteExternalSystem write the audit rows external_system.created, external_system.updated and external_system.deleted in the same transaction as the change (externalSystems.ts); GET /api/v1/external-systems/{id}/history (assetActivity.ts, administrators only) returns them as {action, actorUserId, timestamp}. The delete answers {deleted:true, id} and the connection leaves GET /api/v1/external-systems.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running and the administrator can sign in.',
  steps: [
    ADMIN_LOGIN,
    saveConnection('hist', { name: 'TE history first {{rand}}-{{ts}}' },
      { text: 'Save a new connection to an outside system, for this test only', expected: 'The connection is saved.' },
      [{ path: 'name', equals: 'TE history first {{rand}}-{{ts}}' }, { path: 'enabled', equals: true }]),
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}/history', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data', some: { action: 'external_system.created', actorUserId: '{{evt_admin_id}}' } }],
      description: 'the history shows the first save, by this administrator',
      text: 'Open the history of the connection',
      expected: 'It shows that this administrator created the connection.' },
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}', headers: ADMIN_BEARER,
      body: { name: 'TE history second {{rand}}-{{ts}}', kind: 'desk', channel: 'api', family: 'api', endpoint: '', headers: {}, enabled: false },
      expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{evt_connection_id}}' }, { path: 'name', equals: 'TE history second {{rand}}-{{ts}}' }, { path: 'enabled', equals: false }],
      description: 'change the connection: a new name, switched off',
      text: 'Give the connection a new name and switch it off',
      expected: 'The change is saved.',
      testData: 'A second name unique to this run.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}/history', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 2 },
        { path: 'data', some: { action: 'external_system.created', actorUserId: '{{evt_admin_id}}' } },
        { path: 'data', some: { action: 'external_system.updated', actorUserId: '{{evt_admin_id}}' } },
      ],
      description: 'the history shows the change as well as the first save',
      text: 'Open the history again',
      expected: 'It now shows both the creation and the change, each by this administrator.' },
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'deleted', equals: true }, { path: 'id', equals: '{{evt_connection_id}}' }],
      description: 'remove the connection',
      text: 'Remove the connection',
      expected: 'The application confirms the removal.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data', min_length: 1 }],
      expected_body_not_contains: '{{evt_connection_id}}',
      description: 'the removed connection is no longer listed',
      text: 'Open the list of connections',
      expected: 'The removed connection is not in it.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}/history', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 3 },
        { path: 'data', some: { action: 'external_system.deleted', actorUserId: '{{evt_admin_id}}' } },
      ],
      description: 'the history outlives the connection and shows the removal',
      text: 'Open the history of the removed connection',
      expected: 'It can still be read, and shows that this administrator removed the connection.' },
  ],
  cleanupSteps: connectionCleanup(),
  timeoutSeconds: 60,
  atomicityNote: {
    reason: 'no-cleanup-endpoint',
    detail: 'The connection itself is removed inside the case and again in cleanup; its three history entries stay, because a history is kept on purpose and has no delete operation.',
  },
  tags: ['integration', 'sand-bench', 'connections', 'audit', 'history', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One connection with an identity unique to this run, saved under two names and then removed.', source: 'generated at run time' },
  expected: 'The history lists creation, change and removal, each by this administrator; the connection is no longer listed.',
  flakinessNotes: LOST_SAVE_NOTE,
  knownWorkarounds: LOST_SAVE_WORKAROUND,
  commonFailureCauses: 'The history route stopped reading the audit rows of connections, or the save no longer writes them.',
});

/* ------------------------------------------------------------------------- */
/* 3. Checked for health: a real check that is remembered                     */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-EVT-CONNECTION-HEALTH-CHECK-PASSES-AND-IS-REMEMBERED',
  name: 'A connection that points at the API portal passes its health check and the result is remembered',
  objective: 'Confirm the health check of a connection really asks the outside address whether it answers: a connection pointing at the API portal passes with the two checks named in plain words, and the same result is shown again when the connection is looked at later.',
  description: 'GET /api/v1/channel-targets gives the API portal address as the application reaches it (entry api). The case saves a connection whose endpoint is that address plus /health. GET /api/v1/external-systems/{id}/last-test answers {data:null} before any check. POST /api/v1/external-systems/{id}/test (externalSystemCheck.ts checkApi) answers 200 {data:{systemId, family:"api", status:"passed", summary "The address at <host> answered.", steps:[Address is allowed, Address answers], checkedAt}}; the check allows three seconds, so the step repeats. GET …/last-test then returns the stored result with the same checkedAt, and GET /api/v1/external-systems/grouped carries it under lastChecks. Cleanup deletes the connection.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
  owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
  preconditions: 'The application and the API portal are running and the application can reach the portal; the administrator can sign in.',
  steps: [
    ADMIN_LOGIN,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/channel-targets', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data.1.channel', equals: 'api' }, { path: 'data.1.portal', matches: '^https?://' }],
      save: { evt_portal_address: 'data.1.portal' },
      description: 'read the address at which the application reaches the API portal',
      text: 'Ask the application where it reaches the API portal',
      expected: 'The application names the API portal\'s address.' },
    saveConnection('health', { name: 'TE health check {{rand}}-{{ts}}', endpoint: '{{evt_portal_address}}/health' },
      { text: 'Save a new connection that points at the API portal, for this test only', expected: 'The connection is saved.' },
      [{ path: 'endpoint', equals: '{{evt_portal_address}}/health' }]),
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}/last-test', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data', exists: false }],
      expected_body_contains: '"data":null',
      description: 'a connection that was never checked has no remembered result',
      text: 'Look up the last health check of the new connection',
      expected: 'There is none yet: nothing is claimed about a connection nobody has checked.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}/test', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [
        { path: 'data.systemId', equals: '{{evt_connection_id}}' },
        { path: 'data.family', equals: 'api' },
        { path: 'data.status', equals: 'passed' },
        { path: 'data.summary', matches: '^The address at .+ answered\\.$' },
        { path: 'data.steps', min_length: 2, max_length: 2 },
        { path: 'data.steps.0.name', equals: 'Address is allowed' },
        { path: 'data.steps.0.ok', equals: true },
        { path: 'data.steps.1.name', equals: 'Address answers' },
        { path: 'data.steps.1.ok', equals: true },
        { path: 'data.checkedAt', exists: true },
      ],
      save: { evt_checked_at: 'data.checkedAt' },
      // The check allows the address three seconds (externalSystemCheck.ts); on a busy machine a person presses Test again.
      poll: { timeout_ms: 15000, interval_ms: 3000 },
      description: 'run the health check: the address is allowed and it answers',
      text: 'Run the health check of the connection, and again if the portal did not answer in time',
      expected: 'The check passes and says, in plain words, that the address may be contacted and that it answered.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}/last-test', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [
        { path: 'data.systemId', equals: '{{evt_connection_id}}' },
        { path: 'data.status', equals: 'passed' },
        { path: 'data.checkedAt', equals: '{{evt_checked_at}}' },
      ],
      description: 'the result is remembered for the connection',
      text: 'Look up the last health check of the connection again',
      expected: 'The passed check is remembered, with the time it was made.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/grouped', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'lastChecks', exists: true }, { path: 'groups.api', some: { id: '{{evt_connection_id}}', name: 'TE health check {{rand}}-{{ts}}' } }],
      expected_body_contains: '"systemId":"{{evt_connection_id}}"',
      description: 'the Connections screen data lists the connection under API with its remembered check',
      text: 'Open the data the Connections screen shows',
      expected: 'The connection is listed among the API connections, and its last check is included.' },
  ],
  cleanupSteps: connectionCleanup(),
  timeoutSeconds: 90,
  atomicityNote: {
    reason: 'no-cleanup-endpoint',
    detail: 'The connection is deleted afterwards and checked to be gone; the remembered check result stays stored under the connection identity unique to this run, because the application has no operation to forget one.',
  },
  tags: ['integration', 'sand-bench', 'connections', 'health-check', 'api-portal', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One connection with an identity unique to this run, pointing at the API portal\'s health address.', source: 'generated at run time; the portal address is read from the application' },
  expected: 'The check passes with both parts named; the same result is remembered and shown with the connection; the connection is removed.',
  flakinessNotes: `The check gives the address three seconds; the step repeats it for up to 15 seconds. ${LOST_SAVE_NOTE}`,
  knownWorkarounds: LOST_SAVE_WORKAROUND,
  commonFailureCauses: 'The API portal is not running, or the application cannot reach it at the address it reports.',
});

/* ------------------------------------------------------------------------- */
/* 4. Checked for health: an address that may not be contacted is refused     */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-EVT-CONNECTION-HEALTH-CHECK-REFUSES-FORBIDDEN-ADDRESS',
  name: 'A connection that points at a forbidden internal address fails its health check without being contacted',
  objective: 'Confirm the health check protects the installation: a connection pointing at an address reserved for a hosting provider\'s internal services is reported as failed, with a plain sentence saying the address may not be contacted, and that verdict is remembered.',
  description: 'The case saves a connection whose endpoint is http://169.254.169.254/<unique path> (the link-local range cloud metadata services live in). POST /api/v1/external-systems/{id}/test runs checkApi -> reach -> checkDeliveryDestination (deliveryGuard.ts blockedAddress: 169.254.x.x is refused before any request is made) and answers 200 {data:{status:"failed", family:"api", summary:"The address at 169.254.169.254 is not allowed to be contacted from here.", steps:[{name:"Address is allowed", ok:false}]}}. GET …/last-test returns the same failed result. Cleanup deletes the connection.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
  owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running and the administrator can sign in.',
  steps: [
    ADMIN_LOGIN,
    saveConnection('guard', { name: 'TE forbidden address {{rand}}-{{ts}}', endpoint: 'http://169.254.169.254/te-evt-{{rand}}-{{ts}}' },
      { text: 'Save a new connection that points at an internal address no connection may use, for this test only', expected: 'The connection is saved: saving does not contact anything.',
        testData: 'A connection with an identity unique to this run, pointing at an address in the range reserved for a hosting provider\'s internal services.' },
      [{ path: 'endpoint', equals: 'http://169.254.169.254/te-evt-{{rand}}-{{ts}}' }]),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}/test', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [
        { path: 'data.systemId', equals: '{{evt_connection_id}}' },
        { path: 'data.family', equals: 'api' },
        { path: 'data.status', equals: 'failed' },
        { path: 'data.summary', equals: 'The address at 169.254.169.254 is not allowed to be contacted from here.' },
        { path: 'data.steps', min_length: 1, max_length: 1 },
        { path: 'data.steps.0.name', equals: 'Address is allowed' },
        { path: 'data.steps.0.ok', equals: false },
      ],
      description: 'run the health check: the address is refused before anything is sent',
      text: 'Run the health check of the connection',
      expected: 'The check fails and says, in plain words, that this address may not be contacted from here; no attempt to reach it is listed.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}/last-test', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [
        { path: 'data.systemId', equals: '{{evt_connection_id}}' },
        { path: 'data.status', equals: 'failed' },
        { path: 'data.summary', contains: 'is not allowed to be contacted from here' },
      ],
      description: 'the failed result is remembered for the connection',
      text: 'Look up the last health check of the connection',
      expected: 'The failed check is remembered, with the same plain explanation.' },
  ],
  cleanupSteps: connectionCleanup(),
  timeoutSeconds: 60,
  atomicityNote: {
    reason: 'no-cleanup-endpoint',
    detail: 'The connection is deleted afterwards and checked to be gone; the remembered check result stays stored under the connection identity unique to this run, because the application has no operation to forget one.',
  },
  tags: ['integration', 'sand-bench', 'connections', 'health-check', 'security', 'refusal', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One connection with an identity unique to this run, pointing at a forbidden internal address; nothing is sent to that address.', source: 'generated at run time' },
  expected: 'The check reports failed with the plain reason, lists no attempt to reach the address, and the verdict is remembered; the connection is removed.',
  flakinessNotes: LOST_SAVE_NOTE,
  knownWorkarounds: LOST_SAVE_WORKAROUND,
  commonFailureCauses: 'The outbound address guard no longer refuses the internal range, which would be a security defect.',
});

/* ------------------------------------------------------------------------- */
/* 5. A connection that does not exist                                        */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-EVT-CONNECTION-UNKNOWN-IS-REFUSED-BY-EVERY-ACTION',
  name: 'Checking, sampling or sending through a connection that does not exist is refused and creates nothing',
  objective: 'Confirm that every action on a connection that was never saved is answered with a clear "not found", that no result is remembered for it, and that asking does not quietly create the connection.',
  description: 'For an id unique to the run that was never saved: POST /api/v1/external-systems/{id}/test, POST …/probe, GET …/sample and POST …/send (registerExternalSystems.ts) each answer 404 {error:{code:"not_found", message:"External system not found"}}; GET …/last-test answers 200 {data:null}; GET /api/v1/external-systems does not list the id. Nothing is created, so there is nothing to clean up.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running and the administrator can sign in.',
  steps: [
    ADMIN_LOGIN,
    { action: 'request', method: 'POST', url: `{{api}}/api/v1/external-systems/${connectionId('missing')}/test`, headers: ADMIN_BEARER,
      expected_status: 404, expect_json: NOT_FOUND,
      description: 'health check of a connection that does not exist',
      text: 'Ask for a health check of a connection that was never saved',
      expected: 'The application answers that the connection was not found.',
      testData: 'A made-up connection identity, unique to this run.' },
    { action: 'request', method: 'POST', url: `{{api}}/api/v1/external-systems/${connectionId('missing')}/probe`, headers: ADMIN_BEARER,
      expected_status: 404, expect_json: NOT_FOUND,
      description: 'desk check of a connection that does not exist',
      text: 'Ask whether the companion desk of that connection is up',
      expected: 'The application answers that the connection was not found.' },
    { action: 'request', method: 'GET', url: `{{api}}/api/v1/external-systems/${connectionId('missing')}/sample`, headers: ADMIN_BEARER,
      expected_status: 404, expect_json: NOT_FOUND,
      description: 'sample message of a connection that does not exist',
      text: 'Ask for the sample message of that connection',
      expected: 'The application answers that the connection was not found.' },
    { action: 'request', method: 'POST', url: `{{api}}/api/v1/external-systems/${connectionId('missing')}/send`, headers: ADMIN_BEARER,
      body: { payload: { note: 'te-evt-{{rand}}-{{ts}}' } },
      expected_status: 404, expect_json: NOT_FOUND,
      description: 'send through a connection that does not exist',
      text: 'Try to send a message through that connection',
      expected: 'The application answers that the connection was not found; nothing is sent.',
      testData: 'One small message with a note unique to this run.' },
    { action: 'request', method: 'GET', url: `{{api}}/api/v1/external-systems/${connectionId('missing')}/last-test`, headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data', exists: false }],
      expected_body_contains: '"data":null',
      description: 'no check result is remembered for it',
      text: 'Look up the last health check of that connection',
      expected: 'There is none: the refused check left nothing behind.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data', min_length: 1 }],
      expected_body_not_contains: connectionId('missing'),
      description: 'asking did not create the connection',
      text: 'Open the list of connections',
      expected: 'The made-up connection is not in it.' },
  ],
  timeoutSeconds: 60,
  atomicityNote: { reason: 'reads-baseline', detail: 'Every step asks about a connection that was never saved and is refused or answered with "none", so the case creates nothing and needs no cleanup.' },
  tags: ['integration', 'sand-bench', 'connections', 'refusal', 'not-found', 'auth-required'],
  dataProfile: { profile: 'none (nothing is created)', data: 'A made-up connection identity unique to this run and one small message that is never sent.', source: 'generated at run time' },
  expected: 'Four refusals saying the connection was not found, no remembered check, and no new connection in the list.',
  commonFailureCauses: 'One of the connection routes stopped checking that the connection exists before acting on it.',
});

/* ------------------------------------------------------------------------- */
/* 6. The sample message offered for a connection                             */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-EVT-CONNECTION-SAMPLE-MESSAGE-IS-ADDRESSED-TO-IT',
  name: 'The sample message offered for a connection is addressed to that connection and marked as a test',
  objective: 'Confirm the ready-made sample message the Connections screen offers before a send belongs to the connection it is shown for: it carries that connection\'s name and identity, says how it would travel, and is clearly marked as a test message.',
  description: 'The case saves an api connection, then GET /api/v1/external-systems/{id}/sample (sampleDummyPayload in externalSystems.ts, administrators only) answers 200 {data:{MsgId "DUM-<number>", name and CdtrNm = the connection name, target = the id, channel "api", family "api", scheme "sben.001.001.01", InstdAmt 99000, Ccy "USD", dummy true}}. Cleanup deletes the connection.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running and the administrator can sign in.',
  steps: [
    ADMIN_LOGIN,
    saveConnection('sample', { name: 'TE sample message {{rand}}-{{ts}}' },
      { text: 'Save a new connection to an outside system, for this test only', expected: 'The connection is saved.' },
      [{ path: 'name', equals: 'TE sample message {{rand}}-{{ts}}' }]),
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}/sample', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [
        { path: 'data.target', equals: '{{evt_connection_id}}' },
        { path: 'data.name', equals: 'TE sample message {{rand}}-{{ts}}' },
        { path: 'data.CdtrNm', equals: 'TE sample message {{rand}}-{{ts}}' },
        { path: 'data.channel', equals: 'api' },
        { path: 'data.family', equals: 'api' },
        { path: 'data.dummy', equals: true },
        { path: 'data.MsgId', matches: '^DUM-[0-9]+$' },
        { path: 'data.scheme', equals: 'sben.001.001.01' },
        { path: 'data.InstdAmt', equals: 99000 },
        { path: 'data.Ccy', equals: 'USD' },
      ],
      description: 'the sample message names this connection and is marked as a test',
      text: 'Ask for the sample message of the connection',
      expected: 'The sample carries this connection\'s name and identity, says it travels over the API channel, and is marked as a test message.' },
  ],
  cleanupSteps: connectionCleanup(),
  timeoutSeconds: 60,
  tags: ['integration', 'sand-bench', 'connections', 'sample-message', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One connection with a name and identity unique to this run; the sample message is produced by the application.', source: 'generated at run time' },
  expected: 'The sample message is addressed to the connection, names it, and is marked as a test; the connection is removed.',
  flakinessNotes: LOST_SAVE_NOTE,
  knownWorkarounds: LOST_SAVE_WORKAROUND,
  commonFailureCauses: 'The sample is built from a different connection than the one asked for.',
});

/* ------------------------------------------------------------------------- */
/* 7. The desk check never claims a delivery                                  */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-EVT-CONNECTION-DESK-CHECK-NEVER-CLAIMS-A-DELIVERY',
  name: 'Checking a connection\'s companion desk reports the desk as up but never claims a message was delivered',
  objective: 'Confirm the quick check of a connection is honest about what it looked at: it reports that the companion API desk is up and that a real route for sending exists, but it never says the route was proven, because no message was sent.',
  description: 'The case saves an api connection with a relative endpoint. POST /api/v1/external-systems/{id}/probe (probeExternalSystem in externalSystems.ts) asks the API desk for its /health and answers 200 {ok:false, deskConfigured:true, deskOk:true, transportConfigured:true, transportVerified:false, system:{id}, family:"api", channel:"api", destination:<the endpoint>, results:[{name:"api-desk", url ".../health", ok:true}]}. ok and transportVerified are always false: the route says so in code. The desk is given 1.5 seconds, so the step repeats. Cleanup deletes the connection.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
  preconditions: 'The application and the API desk (the API portal) are running and the application can reach the desk; the administrator can sign in.',
  steps: [
    ADMIN_LOGIN,
    saveConnection('desk', { name: 'TE desk check {{rand}}-{{ts}}', endpoint: '/inbound/te-evt-desk-{{rand}}-{{ts}}' },
      { text: 'Save a new connection to an outside system, for this test only', expected: 'The connection is saved.' },
      [{ path: 'endpoint', equals: '/inbound/te-evt-desk-{{rand}}-{{ts}}' }]),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}/probe', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [
        { path: 'system', equals: '{{evt_connection_id}}' },
        { path: 'family', equals: 'api' },
        { path: 'channel', equals: 'api' },
        { path: 'destination', equals: '/inbound/te-evt-desk-{{rand}}-{{ts}}' },
        { path: 'deskConfigured', equals: true },
        { path: 'deskOk', equals: true },
        { path: 'transportConfigured', equals: true },
        { path: 'transportVerified', equals: false },
        { path: 'ok', equals: false },
        { path: 'results', min_length: 1, max_length: 1 },
        { path: 'results.0.name', equals: 'api-desk' },
        { path: 'results.0.url', matches: '/health$' },
        { path: 'results.0.ok', equals: true },
      ],
      // The desk gets one and a half seconds to answer (externalSystems.ts probeUrl); on a busy machine a person checks again.
      poll: { timeout_ms: 12000, interval_ms: 2000 },
      description: 'the desk is up and a real route exists, but nothing is claimed as delivered or verified',
      text: 'Ask whether the companion desk of the connection is up, and again if the desk did not answer in time',
      expected: 'The desk is reported as up and a real route for sending as present, while the answer plainly says the route was not proven.' },
  ],
  cleanupSteps: connectionCleanup(),
  timeoutSeconds: 60,
  tags: ['integration', 'sand-bench', 'connections', 'api-portal', 'honest-reporting', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One connection with an identity unique to this run; no message is sent.', source: 'generated at run time' },
  expected: 'Desk reported up, route present, nothing reported as proven or delivered; the connection is removed.',
  flakinessNotes: `The desk gets one and a half seconds to answer; the step repeats the check for up to 12 seconds. ${LOST_SAVE_NOTE}`,
  knownWorkarounds: LOST_SAVE_WORKAROUND,
  commonFailureCauses: 'The API desk is not running, or the application is not told where the desk is.',
});

/* ------------------------------------------------------------------------- */
/* 8. What an ordinary operator may see and do                                */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-EVT-CONNECTION-OPERATOR-SEES-THE-CHOICE-NOT-THE-ADDRESS',
  name: 'An operator can pick a connection by name but cannot see its address, change it or remove it',
  objective: 'Confirm the split between using a connection and managing it: an ordinary operator sees a connection\'s name so they can choose it as a destination, but not its address or its extra settings, and their attempts to open the management view, change the connection or remove it are refused and change nothing.',
  description: 'The administrator saves a connection whose endpoint and one header value both carry a marker unique to the run. GET /api/v1/external-systems as the administrator returns the full row (endpoint included); as the operator it returns the picker projection {id, name, kind, channel, family, enabled} only (pickerExternalSystems, KAN-2439), so the marker is absent. As the operator GET /api/v1/external-systems/grouped, GET …/{id}/sample, PUT …/{id} and DELETE …/{id} each answer 403 {error:{code:"forbidden", message:"Missing permission admin:tenant"}}; the administrator then still sees the connection under its original name. Cleanup deletes the connection.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
  owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator and the administrator can sign in, and the operator is not an administrator.',
  steps: [
    OPERATOR_LOGIN,
    ADMIN_LOGIN,
    saveConnection('picker', { name: 'TE picker {{rand}}-{{ts}}', endpoint: '/inbound/te-evt-private-{{rand}}-{{ts}}', headers: { 'x-te-evt-route': 'te-evt-private-{{rand}}-{{ts}}' } },
      { text: 'As the administrator, save a new connection whose address and extra setting carry a marker unique to this run', expected: 'The connection is saved.',
        testData: 'A connection whose name, address and one extra setting are unique to this run.' },
      [{ path: 'endpoint', equals: '/inbound/te-evt-private-{{rand}}-{{ts}}' }]),
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data', some: { id: '{{evt_connection_id}}', name: 'TE picker {{rand}}-{{ts}}', endpoint: '/inbound/te-evt-private-{{rand}}-{{ts}}' } }],
      description: 'the administrator sees the whole connection, address included',
      text: 'As the administrator, open the list of connections',
      expected: 'The new connection is listed with its address.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems', headers: BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data', some: { id: '{{evt_connection_id}}', name: 'TE picker {{rand}}-{{ts}}', kind: 'desk', channel: 'api', family: 'api', enabled: true } }],
      expected_body_not_contains: 'te-evt-private-{{rand}}-{{ts}}',
      description: 'the operator sees the choice only: no address, no extra settings',
      text: 'As the operator, open the list of connections to choose from',
      expected: 'The new connection is listed by name and kind, and neither its address nor its extra setting appears anywhere.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/grouped', headers: BEARER,
      expected_status: 403, expect_json: ADMIN_ONLY,
      description: 'the management view of connections is refused to the operator',
      text: 'As the operator, try to open the management view of connections',
      expected: 'The application refuses: this is for administrators only.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}/sample', headers: BEARER,
      expected_status: 403, expect_json: ADMIN_ONLY,
      description: 'the sample message of a connection is refused to the operator',
      text: 'As the operator, ask for the sample message of the connection',
      expected: 'The application refuses: this is for administrators only.' },
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}', headers: BEARER,
      body: { name: 'TE picker changed by operator {{rand}}-{{ts}}', kind: 'desk', channel: 'api', family: 'api', endpoint: '', headers: {}, enabled: false },
      expected_status: 403, expect_json: ADMIN_ONLY,
      description: 'the operator may not change a connection',
      text: 'As the operator, try to rename the connection and switch it off',
      expected: 'The application refuses: only an administrator may change a connection.' },
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}', headers: BEARER,
      expected_status: 403, expect_json: ADMIN_ONLY,
      description: 'the operator may not remove a connection',
      text: 'As the operator, try to remove the connection',
      expected: 'The application refuses: only an administrator may remove a connection.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data', some: { id: '{{evt_connection_id}}', name: 'TE picker {{rand}}-{{ts}}', enabled: true, endpoint: '/inbound/te-evt-private-{{rand}}-{{ts}}' } }],
      expected_body_not_contains: 'TE picker changed by operator {{rand}}-{{ts}}',
      description: 'the refused change and removal left the connection as it was',
      text: 'As the administrator, open the list of connections again',
      expected: 'The connection is still there, switched on, under its original name and address.' },
  ],
  cleanupSteps: connectionCleanup(),
  timeoutSeconds: 60,
  tags: ['integration', 'sand-bench', 'connections', 'permissions', 'refusal', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One connection whose name, address and one extra setting carry a marker unique to this run; read as two different people.', source: 'generated at run time' },
  expected: 'The operator sees name and kind only and is refused four times; the administrator sees the unchanged connection; the connection is removed.',
  flakinessNotes: LOST_SAVE_NOTE,
  knownWorkarounds: LOST_SAVE_WORKAROUND,
  commonFailureCauses: 'The operator account was given administrator rights, or the list of connections stopped hiding the address from non-administrators.',
});

/* ------------------------------------------------------------------------- */
/* 9. A browser event appears in the event list; a forged one does not        */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-EVT-SCREEN-EVENT-APPEARS-IN-EVENT-LIST-FORGED-ONE-REFUSED',
  name: 'A screen event reported by an operator appears in the event list under that operator, and a forged business event is refused',
  objective: 'Confirm what a person does on a screen reaches the application event list: a "screen opened" event sent as the operator is listed for that screen with the operator named and marked as coming from a browser, while an attempt to pass off a business event the same way is refused and never listed.',
  description: 'POST /api/v1/events/emit as the operator with code gui.open.help, outcome info, context.screenId unique to the run and an entity name unique to the run answers 202 {accepted:true, event:{eventCode, actor.userId = the operator, supplementary.source "client", context.screenId, context.direction "inbound"}} (registerEventRoutes.ts, guiEventInput.ts). The same route with code biz.run.completed answers 422 {error:{code:"validation_failed", message:"Only gui.* events can be emitted from the browser"}}. GET /api/v1/events?screenId=<unique> as the administrator returns exactly one event, the gui.open.help one; as the operator the list answers 403 "Missing permission admin:tenant". The stored event has no delete route.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Application events', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator and the administrator can sign in; the "Help screen opened" event is switched on in the event framework (its normal state).',
  steps: [
    OPERATOR_LOGIN,
    ADMIN_LOGIN,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/events/emit', headers: BEARER,
      body: { code: 'gui.open.help', outcome: 'info', context: { screenId: 'te-evt-screen-{{rand}}{{ts}}', label: 'Help' }, entity: { type: 'screen_action', name: 'te-evt-opened-{{rand}}{{ts}}' } },
      expected_status: 202,
      expect_json: [
        { path: 'accepted', equals: true },
        { path: 'event.eventId', exists: true },
        { path: 'event.eventCode', equals: 'gui.open.help' },
        { path: 'event.outcome', equals: 'info' },
        { path: 'event.actor.userId', equals: '{{evt_operator_id}}' },
        { path: 'event.supplementary.source', equals: 'client' },
        { path: 'event.context.screenId', equals: 'te-evt-screen-{{rand}}{{ts}}' },
        { path: 'event.context.direction', equals: 'inbound' },
        { path: 'event.entity.name', equals: 'te-evt-opened-{{rand}}{{ts}}' },
      ],
      description: 'report a "Help screen opened" event as the operator, for a screen name unique to this run',
      text: 'As the operator, report that a screen was opened, the way the web console does, using a screen name unique to this run',
      expected: 'The application accepts the event, names the operator as the person, and marks it as reported by a browser.',
      testData: 'A screen name and an entry name unique to this run.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/events/emit', headers: BEARER,
      body: { code: 'biz.run.completed', context: { screenId: 'te-evt-screen-{{rand}}{{ts}}' }, entity: { type: 'run', name: 'te-evt-forged-{{rand}}{{ts}}' } },
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Only gui.* events can be emitted from the browser' }],
      description: 'a business event cannot be reported through the browser door',
      text: 'As the operator, try to report a "test run finished" business event the same way, for the same screen name',
      expected: 'The application refuses: only screen events may be reported from a browser.',
      testData: 'A forged entry name unique to this run.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/events?screenId=te-evt-screen-{{rand}}{{ts}}&limit=50', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 1, max_length: 1 },
        { path: 'data.0.eventCode', equals: 'gui.open.help' },
        { path: 'data.0.class', equals: 'business' },
        { path: 'data.0.actor.userId', equals: '{{evt_operator_id}}' },
        { path: 'data.0.supplementary.source', equals: 'client' },
        { path: 'data.0.entity.name', equals: 'te-evt-opened-{{rand}}{{ts}}' },
      ],
      expected_body_not_contains: 'te-evt-forged-{{rand}}{{ts}}',
      poll: { timeout_ms: 8000, interval_ms: 1000 },
      description: 'the event list for that screen holds exactly the screen event, and not the forged one',
      text: 'As the administrator, open the application event list for that screen name',
      expected: 'Exactly one entry is listed: the screen event, under the operator\'s name. The forged business event is not there.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/events?screenId=te-evt-screen-{{rand}}{{ts}}&limit=50', headers: BEARER,
      expected_status: 403, expect_json: ADMIN_ONLY,
      description: 'the event list is for administrators only',
      text: 'As the operator, try to open the application event list',
      expected: 'The application refuses: the event list is for administrators only.' },
  ],
  timeoutSeconds: 60,
  atomicityNote: {
    reason: 'no-cleanup-endpoint',
    detail: 'The application event list is a record kept on purpose and has no delete operation; the one entry this case adds carries a screen name unique to the run and is never read by another case.',
  },
  tags: ['integration', 'sand-bench', 'events', 'event-list', 'permissions', 'refusal', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One screen event and one refused forged event, both under a screen name unique to this run.', source: 'generated at run time' },
  expected: 'The screen event is accepted and listed once under the operator; the forged business event is refused and not listed; the operator cannot read the list.',
  commonFailureCauses: 'The "Help screen opened" event was switched off in the event framework, or the operator account was given administrator rights.',
});

/* ------------------------------------------------------------------------- */
/* 10. One event switched off stops being recorded, and is switched back on   */
/* ------------------------------------------------------------------------- */

const SWITCHED_EVENT = 'gui.open.repScheduled';
const SWITCH_SCREEN = 'te-evt-switch-{{rand}}{{ts}}';

function reportSwitchedEvent(marker: string) {
  return {
    action: 'request', method: 'POST', url: '{{api}}/api/v1/events/emit', headers: ADMIN_BEARER,
    body: { code: SWITCHED_EVENT, context: { screenId: SWITCH_SCREEN }, entity: { type: 'screen_action', name: `te-evt-${marker}-{{rand}}{{ts}}` } },
    expected_status: 202,
  };
}

const switchEvent = (enabled: boolean) => ({
  action: 'request', method: 'PATCH', url: '{{api}}/api/v1/events/framework', headers: ADMIN_BEARER,
  body: { events: { [SWITCHED_EVENT]: { enabled } } },
  expected_status: 200,
  expect_json: [{ path: 'enabled', equals: true }, { path: 'persisted', equals: true }],
  expected_body_contains: `"${SWITCHED_EVENT}":{"enabled":${enabled}`,
});

C.push({
  key: 'SB-INT-EVT-ONE-EVENT-SWITCHED-OFF-AND-BACK-ON',
  name: 'Switching one event off stops it being recorded, switching it back on records it again, and the change is itself recorded',
  objective: 'Confirm the per-event switch of the event framework does what it says: while one screen event is switched off it is quietly not recorded, as soon as it is switched back on it is recorded again, the rest of the framework stays on throughout, and the event list shows that an administrator changed the framework.',
  description: `Uses the single browser event ${SWITCHED_EVENT}, which no other case records or reads, under a screen name unique to the run. POST /api/v1/events/emit answers 202 {accepted:true} and the event is listed by GET /api/v1/events?screenId=<unique>. PATCH /api/v1/events/framework {events:{"${SWITCHED_EVENT}":{enabled:false}}} answers 200 with the framework still enabled, persisted:true and that event's switch off (mergeFramework changes only the fields sent). The same emit then answers 202 {accepted:false, event:null} and nothing is added. PATCH …{enabled:true} switches it back on; the emit is accepted again and listed. GET /api/v1/events?class=business&screenId=eventFramework holds biz.eventing.framework.updated (outcome success) by this administrator, an event a tenant cannot switch off. Cleanup switches the event on again whatever happened.`,
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
  owner: OWNER, component: 'Event framework', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running and the administrator can sign in; the event framework as a whole is switched on (its normal state).',
  steps: [
    ADMIN_LOGIN,
    READ_CLOCK,
    { ...reportSwitchedEvent('before'),
      expect_json: [{ path: 'accepted', equals: true }, { path: 'event.eventCode', equals: SWITCHED_EVENT }, { path: 'event.entity.name', equals: 'te-evt-before-{{rand}}{{ts}}' }],
      // Another run of this same check may have the event switched off for a moment; it is switched back on within a second or two.
      poll: { timeout_ms: 10000, interval_ms: 2000 },
      description: 'while the event is switched on, reporting it is accepted',
      text: 'Report the "scheduled reports screen opened" event under a screen name unique to this run',
      expected: 'The application accepts and records the event.',
      testData: 'A screen name and an entry name unique to this run.' },
    { action: 'request', method: 'GET', url: `{{api}}/api/v1/events?class=business&screenId=${SWITCH_SCREEN}&limit=50`, headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data', some: { eventCode: SWITCHED_EVENT, 'entity.name': 'te-evt-before-{{rand}}{{ts}}' } }],
      poll: { timeout_ms: 8000, interval_ms: 1000 },
      description: 'the event is in the event list',
      text: 'Open the application event list for that screen name',
      expected: 'The event just reported is listed.' },
    { ...switchEvent(false),
      description: 'switch this one event off; the framework as a whole stays on',
      text: 'In the event framework, switch off this one event and nothing else',
      expected: 'The change is saved: this event is off, and the framework as a whole is still on.' },
    { ...reportSwitchedEvent('while-off'),
      expect_json: [{ path: 'accepted', equals: false }, { path: 'event', exists: false }],
      expected_body_contains: '"event":null',
      description: 'while the event is switched off, reporting it is quietly not recorded',
      text: 'Report the same event again, under the same screen name',
      expected: 'The application answers without an error but says it recorded nothing.' },
    { ...switchEvent(true),
      description: 'switch the event back on',
      text: 'In the event framework, switch that event back on',
      expected: 'The change is saved: the event is on again.' },
    { ...reportSwitchedEvent('after'),
      expect_json: [{ path: 'accepted', equals: true }, { path: 'event.eventCode', equals: SWITCHED_EVENT }, { path: 'event.entity.name', equals: 'te-evt-after-{{rand}}{{ts}}' }],
      // The application re-reads its saved switches every 30 seconds; a re-read begun just before the change can briefly bring the old state back.
      poll: { timeout_ms: 20000, interval_ms: 2000 },
      description: 'once switched back on, reporting the event is accepted again',
      text: 'Report the event a third time, under the same screen name',
      expected: 'The application accepts and records the event again.' },
    { action: 'request', method: 'GET', url: `{{api}}/api/v1/events?class=business&screenId=${SWITCH_SCREEN}&limit=50`, headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [
        { path: 'data', some: { eventCode: SWITCHED_EVENT, 'entity.name': 'te-evt-before-{{rand}}{{ts}}' } },
        { path: 'data', some: { eventCode: SWITCHED_EVENT, 'entity.name': 'te-evt-after-{{rand}}{{ts}}' } },
      ],
      expected_body_not_contains: 'te-evt-while-off-{{rand}}{{ts}}',
      poll: { timeout_ms: 8000, interval_ms: 1000 },
      description: 'the list holds the events reported while switched on, and not the one reported while switched off',
      text: 'Open the application event list for that screen name again',
      expected: 'The first and the third event are listed; the one reported while the event was switched off is not.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/events?class=business&screenId=eventFramework&limit=100', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data', some: {
        eventCode: 'biz.eventing.framework.updated',
        'entity.type': 'event_framework',
        'actor.userId': '{{evt_admin_id}}',
        outcome: 'success',
        occurredAt: { at_or_after: '{{evt_since}}' },
      } }],
      poll: { timeout_ms: 8000, interval_ms: 1000 },
      description: 'the framework change itself is in the event list, by this administrator',
      text: 'Search the application event list for the "event framework changed" entry',
      expected: 'The entry is there, made by this administrator after this test began.' },
  ],
  cleanupSteps: [
    { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/events/framework', headers: ADMIN_BEARER,
      body: { events: { [SWITCHED_EVENT]: { enabled: true } } },
      skip_if_missing: ['adminToken'], expected_status: 200,
      expect_json: [{ path: 'enabled', equals: true }, { path: 'persisted', equals: true }],
      expected_body_contains: `"${SWITCHED_EVENT}":{"enabled":true`,
      description: 'switch the event on again, whatever the main steps did',
      text: 'Switch the event on again, so the setting is left as it was found',
      expected: 'The event is on.' },
  ],
  timeoutSeconds: 120,
  atomicityNote: {
    reason: 'tests-interaction',
    detail: 'The same event is reported three times on purpose, once before, once while and once after it is switched off, because the check is how the switch changes what the reporting does; the switch is restored in cleanup, and the two recorded entries stay because the event list has no delete operation.',
  },
  tags: ['integration', 'sand-bench', 'events', 'event-framework', 'shared-setting', 'restores-setting', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'Three reports of one screen event under a screen name unique to this run, and two changes to that event\'s switch.', source: 'generated at run time' },
  expected: 'Recorded while on, not recorded while off, recorded again once back on; the framework change is in the event list; the event is left switched on.',
  flakinessNotes: 'The switch is shared by everyone in the organisation. It is off only between two consecutive requests, for an event nothing else uses, and the steps that expect it to be on try again; two runs of this same check started in the same second can still cross, in which case one of them reports the event as unexpectedly recorded. The application also keeps its own copy of the switches and re-reads them every 30 seconds; a re-read that started just before a change and finishes just after it can bring the old switch back for up to 30 seconds, so a switched-off event is briefly recorded, or a switched-on one briefly is not.',
  knownWorkarounds: 'Run the case again on its own. The cleanup always leaves the event switched on, so a failed run does not need repair by hand.',
  commonFailureCauses: 'The event framework as a whole was switched off by someone, or the per-event switch stopped being applied to events reported from a browser.',
});

/* ------------------------------------------------------------------------- */
/* 11. An invalid change to the event framework                               */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-EVT-FRAMEWORK-INVALID-CHANGE-REFUSED-AND-RECORDED',
  name: 'An invalid change to the event framework is refused, leaves the settings alone, and the attempt is recorded',
  objective: 'Confirm the event framework cannot be damaged by a bad change: a switch for an event that does not exist, and an on/off value that is not a yes or no, are both refused with the reason; the saved settings stay as they were; and the event list records that this administrator tried.',
  description: 'PATCH /api/v1/events/framework {events:{"gui.open.teEvtNoSuchScreen":{enabled:false}}} answers 422 {error:{code:"validation_failed", message:"Event framework settings are invalid"}} naming the field as an unknown event code (mergeFramework in eventBus.ts); PATCH …{enabled:"yes"} answers 422 with fields.enabled "must be true or false". Both run inside the locked save, so nothing is stored. The route records biz.eventing.framework.updated with outcome failure and error.code framework_invalid (stored durably, KAN-2751), found by GET /api/v1/events?class=business&screenId=eventFramework. GET /api/v1/events/framework afterwards is still enabled and does not contain the made-up event.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Event framework', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running and the administrator can sign in; the event framework as a whole is switched on (its normal state).',
  steps: [
    ADMIN_LOGIN,
    READ_CLOCK,
    { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/events/framework', headers: ADMIN_BEARER,
      body: { events: { 'gui.open.teEvtNoSuchScreen': { enabled: false } } },
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Event framework settings are invalid' }],
      expected_body_contains: 'unknown event code',
      description: 'a switch for an event that does not exist is refused',
      text: 'Try to switch off an event the application does not have',
      expected: 'The application refuses and says the event is unknown.',
      testData: 'A made-up event name.' },
    { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/events/framework', headers: ADMIN_BEARER,
      body: { enabled: 'yes' },
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Event framework settings are invalid' }, { path: 'error.fields.enabled', equals: 'must be true or false' }],
      description: 'an on/off value that is not a yes or no is refused',
      text: 'Try to set the framework\'s main switch to the word "yes" instead of on or off',
      expected: 'The application refuses and says the switch must be on or off.',
      testData: 'The word "yes" where on or off is expected.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/events?class=business&screenId=eventFramework&limit=100', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data', some: {
        eventCode: 'biz.eventing.framework.updated',
        'entity.type': 'event_framework',
        'actor.userId': '{{evt_admin_id}}',
        outcome: 'failure',
        'error.code': 'framework_invalid',
        occurredAt: { at_or_after: '{{evt_since}}' },
      } }],
      poll: { timeout_ms: 8000, interval_ms: 1000 },
      description: 'the refused attempt is in the event list, by this administrator',
      text: 'Search the application event list for the "event framework changed" entry of the refused attempt',
      expected: 'The entry is there, marked as a failure with the reason "invalid", made by this administrator after this test began.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/framework', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'enabled', equals: true }, { path: 'events', exists: true }, { path: 'formats', min_length: 1 }],
      expected_body_not_contains: 'teEvtNoSuchScreen',
      description: 'the saved framework is unchanged',
      text: 'Open the event framework settings',
      expected: 'The framework is still on, and the made-up event was not added.' },
  ],
  timeoutSeconds: 60,
  atomicityNote: {
    reason: 'no-cleanup-endpoint',
    detail: 'Both changes are refused, so no setting is altered; the entries recording the refused attempts stay in the event list, which is kept on purpose and has no delete operation.',
  },
  tags: ['integration', 'sand-bench', 'events', 'event-framework', 'refusal', 'validation', 'auth-required'],
  dataProfile: { profile: 'negative', data: 'Two invalid changes: a made-up event name, and the word "yes" as an on/off value. Nothing is saved.', source: 'fixed values written for this check' },
  expected: 'Both changes are refused with the reason; the attempt is in the event list as a failure by this administrator; the settings are unchanged.',
  commonFailureCauses: 'The event framework as a whole was switched off by someone, so the final check of the main switch fails.',
});

/* ------------------------------------------------------------------------- */
/* 12. An invalid change to where outgoing events go                          */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-EVT-EVENTING-INVALID-SETTINGS-REFUSED-AND-UNCHANGED',
  name: 'An invalid change to the settings for outgoing events is refused field by field and the settings stay as they were',
  objective: 'Confirm the settings that say where outgoing events are sent cannot be saved in a broken state: an unknown way of sending and an empty queue name are each refused with the field and the reason, and reading the settings afterwards shows exactly what was there before.',
  description: 'GET /api/v1/settings/eventing (administrators only) reads channel, queue and topic. PATCH /api/v1/settings/eventing {channel:"pigeon"} answers 422 {error:{code:"validation_failed", message:"Eventing settings are invalid", fields:{channel:"must be one of file, api, mq, kafka"}}}; PATCH …{queue:"   "} answers 422 with fields.queue "must be a non-empty text" (mergeEventing in eventing.ts, run inside the locked save so nothing is stored). GET afterwards returns the same channel, queue and topic.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Eventing settings', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running and the administrator can sign in.',
  steps: [
    ADMIN_LOGIN,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'channel', matches: '^(file|api|mq|kafka)$' }, { path: 'queue', exists: true }, { path: 'topic', exists: true }],
      save: { evt_channel: 'channel', evt_queue: 'queue', evt_topic: 'topic' },
      description: 'read the settings in effect',
      text: 'Read the current settings for outgoing events',
      expected: 'The application returns the way of sending, the queue and the topic in effect.' },
    { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER,
      body: { channel: 'pigeon' },
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Eventing settings are invalid' }, { path: 'error.fields.channel', equals: 'must be one of file, api, mq, kafka' }],
      description: 'an unknown way of sending is refused, naming the allowed ones',
      text: 'Try to change the way of sending to one the application does not have',
      expected: 'The application refuses and lists the four ways of sending it accepts.',
      testData: 'The made-up way of sending "pigeon".' },
    { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER,
      body: { queue: '   ' },
      expected_status: 422,
      expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Eventing settings are invalid' }, { path: 'error.fields.queue', equals: 'must be a non-empty text' }],
      description: 'a queue name made of spaces is refused',
      text: 'Try to change the queue name to nothing but spaces',
      expected: 'The application refuses and says the queue name must not be empty.',
      testData: 'A queue name of three spaces.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'channel', equals: '{{evt_channel}}' }, { path: 'queue', equals: '{{evt_queue}}' }, { path: 'topic', equals: '{{evt_topic}}' }],
      description: 'the settings are exactly as before',
      text: 'Read the settings for outgoing events again',
      expected: 'The way of sending, the queue and the topic are the same as at the start.' },
  ],
  timeoutSeconds: 60,
  atomicityNote: { reason: 'reads-baseline', detail: 'Both changes are refused before anything is stored, so the case alters no setting and needs no cleanup.' },
  tags: ['integration', 'sand-bench', 'eventing', 'settings', 'refusal', 'validation', 'auth-required'],
  dataProfile: { profile: 'negative', data: 'Two invalid changes: the way of sending "pigeon", and a queue name of three spaces. Nothing is saved.', source: 'fixed values written for this check' },
  expected: 'Both changes are refused with the field and the reason; the settings read back unchanged.',
  commonFailureCauses: 'Another administrator changed the settings for outgoing events between the two reads.',
});

/* ------------------------------------------------------------------------- */
/* 13. A test message sent with draft eventing settings reaches the test hub  */
/* ------------------------------------------------------------------------- */

const EVT_DRAFT_TAG = 'te-evt-draft-{{rand}}{{ts}}';

C.push({
  key: 'SB-INT-EVT-EVENTING-DRAFT-TEST-MESSAGE-REACHES-TEST-HUB-UNSAVED',
  name: 'A test message sent with draft settings for outgoing events reaches the test hub with the draft\'s extra setting, and nothing is saved',
  objective: 'Confirm an administrator can try out settings for outgoing events before saving them: a test message sent with draft settings really arrives at the test hub, which stands in for the receiving system, carrying the extra setting typed into the draft, while the saved settings stay exactly as they were.',
  description: `GET /api/v1/settings/eventing (administrators only) reads channel, queue and topic. POST /api/v1/settings/eventing/dummy {value:{channel:"api", headers:{"x-te-evt-tag":<per-run tag>}}} (liveConsole.ts) parses the draft with parseEventing and calls testEventingConnection(settings, "dummy") (eventing.ts), which posts {channel, headers:{...draft headers, "x-sandbench-kind":"dummy"}, payload:dummyEventingPayload()} to the test hub's /stubs/http-delivery and answers 200 {ok:true, target:"testhub", status:200, channel:"api", destination:"http-delivery", captured:true}. GET {{testhub}}/hub/inbox?channel=api (apps/testhub/server.mjs, /stubs handler) lists an entry with stub http-delivery, headers.x-te-evt-tag = the tag, headers.x-sandbench-kind dummy and payload.dummy true. The draft is never stored: GET /api/v1/settings/eventing afterwards returns the same channel, queue and topic and does not contain the tag. Nothing is created in Sand Bench.`,
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Eventing settings', estimatedDuration: 'Under 1m',
  preconditions: 'The application and the test hub are running and can reach each other; the administrator can sign in.',
  steps: [
    ADMIN_LOGIN,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'channel', matches: '^(file|api|mq|kafka)$' }, { path: 'queue', exists: true }, { path: 'topic', exists: true }],
      save: { evt_channel: 'channel', evt_queue: 'queue', evt_topic: 'topic' },
      description: 'read the settings in effect',
      text: 'Read the current settings for outgoing events',
      expected: 'The application returns the way of sending, the queue and the topic in effect.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/settings/eventing/dummy', headers: ADMIN_BEARER,
      body: { value: { channel: 'api', headers: { 'x-te-evt-tag': EVT_DRAFT_TAG } } },
      expected_status: 200,
      expect_json: [
        { path: 'ok', equals: true },
        { path: 'target', equals: 'testhub' },
        { path: 'status', equals: 200 },
        { path: 'channel', equals: 'api' },
        { path: 'destination', equals: 'http-delivery' },
        { path: 'captured', equals: true },
      ],
      // The application gives the test hub two seconds to answer (eventing.ts sendToTesthub); on a busy machine a person presses the button again, and so does this step.
      poll: { timeout_ms: 12000, interval_ms: 2000 },
      description: 'send the test message with draft settings: the test hub takes it',
      text: 'Without saving anything, send the test message using draft settings that choose the API way of sending and add one extra setting with a tag unique to this run, and again if the test hub did not answer in time',
      expected: 'The application reports that the test hub took the message.',
      testData: 'Draft settings: the API way of sending and one extra setting carrying a tag unique to this run.' },
    { action: 'request', method: 'GET', url: '{{testhub}}/hub/inbox?channel=api', expected_status: 200,
      expect_json: [{ path: 'data', some: { stub: 'http-delivery', channel: 'api', 'headers.x-te-evt-tag': EVT_DRAFT_TAG, 'headers.x-sandbench-kind': 'dummy', 'payload.dummy': true } }],
      poll: { timeout_ms: 10000, interval_ms: 1000 },
      description: 'the test hub holds the test message with the draft\'s extra setting',
      text: 'Open the test hub\'s list of received messages',
      expected: 'A test message carrying this run\'s tag is listed there, marked as a test message.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/eventing', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'channel', equals: '{{evt_channel}}' }, { path: 'queue', equals: '{{evt_queue}}' }, { path: 'topic', equals: '{{evt_topic}}' }],
      expected_body_not_contains: EVT_DRAFT_TAG,
      description: 'the draft was not saved',
      text: 'Read the settings for outgoing events again',
      expected: 'They are the same as at the start, and the extra setting from the draft is not among them.' },
  ],
  timeoutSeconds: 60,
  atomicityNote: {
    reason: 'no-cleanup-endpoint',
    detail: 'Nothing is saved in Sand Bench: the draft settings are used for one test send only. The message the test hub received stays in its list, which has no delete operation, and is found by a tag unique to this run.',
  },
  tags: ['integration', 'sand-bench', 'eventing', 'settings', 'test-hub', 'round-trip', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'Draft settings for outgoing events with one extra setting carrying a tag unique to this run; the application\'s built-in test message.', source: 'generated at run time' },
  expected: 'The test hub holds the test message with the draft\'s tag; the saved settings are unchanged.',
  flakinessNotes: 'The application waits two seconds for the test hub; the send step therefore tries again for up to 12 seconds.',
  knownWorkarounds: 'Run the case again when the machine is less busy.',
  commonFailureCauses: 'The test hub is not running, or the application reaches a different test hub from the one this check reads; or another administrator changed the settings for outgoing events between the two reads.',
});

/* ------------------------------------------------------------------------- */
/* 14-17. A data feeder and the connection it sends to                        */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-EVT-FEEDER-REFUSES-TO-SEND-TO-SWITCHED-OFF-CONNECTION',
  name: 'A data feeder refuses to start sending when the connection it sends to is switched off',
  objective: 'Confirm a data feeder respects the state of its destination: a feeder can be saved against a connection that is switched off, but starting it is refused with a sentence that names the connection and says to switch it on first, and no send is recorded.',
  description: 'The administrator saves a connection with enabled:false. The operator creates an empty dataset (POST /api/v1/datasets) and a feeder naming that connection (POST /api/v1/data-feeders, 201, status draft). POST /api/v1/data-feeders/{id}/runs {startMode:"immediate"} (feederStart.ts) answers 422 {error:{code:"validation_failed", message:"<connection name> is disabled. Enable it under External systems first.", fields:{externalSystemId:"external_system_disabled"}}}; GET …/runs returns an empty list. Cleanup deletes the feeder (If-Match), the dataset and the connection.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Data feeders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator and the administrator can sign in; the operator may create datasets and data feeders.',
  steps: [
    OPERATOR_LOGIN,
    ADMIN_LOGIN,
    saveConnection('feedoff', { name: 'TE feeder target {{rand}}-{{ts}}', enabled: false },
      { text: 'As the administrator, save a new connection that is switched off, for this test only', expected: 'The connection is saved, switched off.' },
      [{ path: 'enabled', equals: false }]),
    CREATE_DATASET,
    createFeeder('{{evt_connection_id}}',
      { text: 'As the operator, save a data feeder that sends to that connection', expected: 'The feeder is saved as a draft: saving does not check whether the destination is switched on.' },
      [{ path: 'externalSystemId', equals: '{{evt_connection_id}}' }]),
    { action: 'request', method: 'POST', url: START_FEEDER_URL, headers: BEARER,
      body: { startMode: 'immediate' },
      expected_status: 422,
      expect_json: [
        { path: 'error.code', equals: 'validation_failed' },
        { path: 'error.message', equals: 'TE feeder target {{rand}}-{{ts}} is disabled. Enable it under External systems first.' },
        { path: 'error.fields.externalSystemId', equals: 'external_system_disabled' },
      ],
      description: 'starting the feeder is refused because its destination is switched off',
      text: 'Ask the application to start sending from the feeder straight away',
      expected: 'The application refuses, names the connection and says it must be switched on first.' },
    NO_FEED_WAS_STARTED,
  ],
  cleanupSteps: [...feederCleanup(), ...cleanupVersionedFixture('datasets', 'evt_dataset_id'), ...connectionCleanup()],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 60,
  tags: ['integration', 'sand-bench', 'data-feeders', 'connections', 'refusal', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One switched-off connection, one empty dataset and one feeder, each with a name unique to this run.', source: 'generated at run time' },
  expected: 'The start is refused with the connection named; no send is recorded; feeder, dataset and connection are removed.',
  flakinessNotes: LOST_SAVE_NOTE,
  knownWorkarounds: LOST_SAVE_WORKAROUND,
  commonFailureCauses: 'The feeder start no longer checks whether the connection is switched on, which would send messages to a destination someone deliberately switched off.',
});

C.push({
  key: 'SB-INT-EVT-FEEDER-REFUSES-TO-SEND-AFTER-CONNECTION-REMOVED',
  name: 'A data feeder refuses to start sending once the connection it was saved against has been removed',
  objective: 'Confirm a data feeder does not send into nowhere: after an administrator removes the connection a saved feeder points at, the feeder is still there, but starting it is refused with a sentence saying the destination was not found, and no send is recorded.',
  description: 'The administrator saves a connection; the operator creates an empty dataset and a feeder naming that connection (201). The administrator deletes the connection (DELETE /api/v1/external-systems/{id} answers {deleted:true}; a connection in use by a feeder is not protected). GET /api/v1/data-feeders/{id} still returns the feeder with the removed connection\'s id. POST /api/v1/data-feeders/{id}/runs {startMode:"immediate"} (feederStart.ts) answers 422 {error:{code:"validation_failed", message:"External system not found: <id>", fields:{externalSystemId:"external_system_not_found"}}}; GET …/runs is empty. Cleanup deletes the feeder and the dataset.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Data feeders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator and the administrator can sign in; the operator may create datasets and data feeders.',
  steps: [
    OPERATOR_LOGIN,
    ADMIN_LOGIN,
    saveConnection('feedgone', { name: 'TE feeder target {{rand}}-{{ts}}' },
      { text: 'As the administrator, save a new connection, for this test only', expected: 'The connection is saved and switched on.' },
      [{ path: 'enabled', equals: true }]),
    CREATE_DATASET,
    createFeeder('{{evt_connection_id}}',
      { text: 'As the operator, save a data feeder that sends to that connection', expected: 'The feeder is saved as a draft and names the connection as its destination.' },
      [{ path: 'externalSystemId', equals: '{{evt_connection_id}}' }]),
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/external-systems/{{evt_connection_id}}', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'deleted', equals: true }, { path: 'id', equals: '{{evt_connection_id}}' }],
      description: 'remove the connection the feeder points at',
      text: 'As the administrator, remove the connection',
      expected: 'The application confirms the removal.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{evt_feeder_id}}', headers: BEARER,
      expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{evt_feeder_id}}' }, { path: 'status', equals: 'draft' }, { path: 'externalSystemId', equals: '{{evt_connection_id}}' }],
      description: 'the feeder survives and still names the removed connection',
      text: 'As the operator, open the feeder',
      expected: 'The feeder is still there and still names the connection that was removed.' },
    { action: 'request', method: 'POST', url: START_FEEDER_URL, headers: BEARER,
      body: { startMode: 'immediate' },
      expected_status: 422,
      expect_json: [
        { path: 'error.code', equals: 'validation_failed' },
        { path: 'error.message', equals: 'External system not found: {{evt_connection_id}}' },
        { path: 'error.fields.externalSystemId', equals: 'external_system_not_found' },
      ],
      description: 'starting the feeder is refused because its destination no longer exists',
      text: 'Ask the application to start sending from the feeder straight away',
      expected: 'The application refuses and says the destination was not found.' },
    NO_FEED_WAS_STARTED,
  ],
  cleanupSteps: [...feederCleanup(), ...cleanupVersionedFixture('datasets', 'evt_dataset_id'), ...connectionCleanup()],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 60,
  tags: ['integration', 'sand-bench', 'data-feeders', 'connections', 'refusal', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One connection, one empty dataset and one feeder, each with a name unique to this run; the connection is removed mid-way.', source: 'generated at run time' },
  expected: 'The feeder survives the removal of its destination, its start is refused with "not found", no send is recorded; feeder and dataset are removed.',
  flakinessNotes: LOST_SAVE_NOTE,
  knownWorkarounds: LOST_SAVE_WORKAROUND,
  commonFailureCauses: 'The feeder start no longer looks the connection up before sending.',
});

C.push({
  key: 'SB-INT-EVT-FEEDER-NEEDS-A-REAL-DESTINATION-TO-SAVE-AND-TO-SEND',
  name: 'A data feeder cannot be saved against a connection that does not exist, and one saved without a destination cannot be started',
  objective: 'Confirm a data feeder is tied to a real destination: saving one that names a connection nobody has created is refused, a feeder may be saved with no destination at all while it is being prepared, and starting that feeder is refused with a sentence asking for a destination to be chosen first.',
  description: 'The operator creates an empty dataset. POST /api/v1/data-feeders naming a made-up connection id answers 422 {error:{code:"validation_failed", message:"External system not found: <id>", fields:{externalSystemId:"external_system_not_found"}}} (registerDataFeeders.ts checkExternalSystem). The same body without externalSystemId answers 201 with status draft and no destination. POST /api/v1/data-feeders/{id}/runs {startMode:"immediate"} answers 422 {message:"Choose an external system to send to, then save the feeder.", fields:{externalSystemId:"required_to_send"}} (feederStart.ts); GET …/runs is empty. Cleanup deletes the feeder and the dataset.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  owner: OWNER, component: 'Data feeders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator can sign in and may create datasets and data feeders.',
  steps: [
    OPERATOR_LOGIN,
    CREATE_DATASET,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-feeders', headers: BEARER,
      body: feederBody(connectionId('nowhere')),
      expected_status: 422,
      expect_json: [
        { path: 'error.code', equals: 'validation_failed' },
        { path: 'error.message', equals: `External system not found: ${connectionId('nowhere')}` },
        { path: 'error.fields.externalSystemId', equals: 'external_system_not_found' },
      ],
      description: 'a feeder naming a connection that does not exist is not saved',
      text: 'Try to save a data feeder that sends to a connection nobody has created',
      expected: 'The application refuses and says the destination was not found.',
      testData: 'A feeder naming a made-up connection identity, unique to this run.' },
    createFeeder(null,
      { text: 'Save the same data feeder with no destination chosen yet', expected: 'The feeder is saved as a draft, with no destination.' },
      [{ path: 'externalSystemId', exists: false }]),
    { action: 'request', method: 'POST', url: START_FEEDER_URL, headers: BEARER,
      body: { startMode: 'immediate' },
      expected_status: 422,
      expect_json: [
        { path: 'error.code', equals: 'validation_failed' },
        { path: 'error.message', equals: 'Choose an external system to send to, then save the feeder.' },
        { path: 'error.fields.externalSystemId', equals: 'required_to_send' },
      ],
      description: 'starting a feeder that has no destination is refused',
      text: 'Ask the application to start sending from the feeder straight away',
      expected: 'The application refuses and asks for a destination to be chosen and saved first.' },
    NO_FEED_WAS_STARTED,
  ],
  cleanupSteps: [...feederCleanup(), ...cleanupVersionedFixture('datasets', 'evt_dataset_id')],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 60,
  tags: ['integration', 'sand-bench', 'data-feeders', 'connections', 'refusal', 'validation', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One empty dataset and one feeder with names unique to this run, plus one refused feeder naming a made-up connection.', source: 'generated at run time' },
  expected: 'The feeder naming a missing connection is refused; the one with no destination is saved but cannot be started; no send is recorded; feeder and dataset are removed.',
  commonFailureCauses: 'The feeder save stopped checking the connection it names, or the start stopped asking for one.',
});

C.push({
  key: 'SB-INT-EVT-FEEDER-HISTORY-NAMES-WHO-SAVED-AND-REMOVED-IT',
  name: 'A data feeder saved against a connection is listed with no sends yet, and its history names who saved it and who removed it',
  objective: 'Confirm a data feeder leaves a trail from the start: once saved against a connection it appears in the list of feeders with its destination and no sends, its history names the operator who saved it, and after it is removed the history can still be read and names the operator who removed it.',
  description: 'The administrator saves a connection; the operator creates an empty dataset and a feeder naming the connection (201). GET /api/v1/data-feeders lists the feeder with externalSystemId, status draft and latestRun null. GET /api/v1/data-feeders/{id}/history (assetActivity.ts) holds action data_feeder.created with actorUserId = the operator (createFeeder writes the audit row in the same transaction). DELETE /api/v1/data-feeders/{id} with If-Match answers {id, deleted:true}; GET …/{id} answers 404 "Data feeder not found"; the history then also holds data_feeder.deleted by the operator. Cleanup deletes the dataset and the connection.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  owner: OWNER, component: 'Data feeders', estimatedDuration: 'Under 1m',
  preconditions: 'The application is running; the operator and the administrator can sign in; the operator may create datasets and data feeders.',
  steps: [
    OPERATOR_LOGIN,
    ADMIN_LOGIN,
    saveConnection('feedhist', { name: 'TE feeder target {{rand}}-{{ts}}' },
      { text: 'As the administrator, save a new connection, for this test only', expected: 'The connection is saved and switched on.' },
      [{ path: 'enabled', equals: true }]),
    CREATE_DATASET,
    createFeeder('{{evt_connection_id}}',
      { text: 'As the operator, save a data feeder that sends to that connection', expected: 'The feeder is saved as a draft and names the connection as its destination.' },
      [{ path: 'externalSystemId', equals: '{{evt_connection_id}}' }]),
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders', headers: BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data', some: { id: '{{evt_feeder_id}}', name: 'TE-EVT-FEEDER-{{rand}}-{{ts}}', externalSystemId: '{{evt_connection_id}}', status: 'draft', latestRun: null } }],
      description: 'the feeder is listed with its destination and no sends yet',
      text: 'Open the list of data feeders',
      expected: 'The new feeder is listed with its destination, as a draft, with no sends so far.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{evt_feeder_id}}/history', headers: BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data', some: { action: 'data_feeder.created', actorUserId: '{{evt_operator_id}}' } }],
      description: 'the history shows who saved the feeder',
      text: 'Open the history of the feeder',
      expected: 'It shows that this operator created the feeder.' },
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/data-feeders/{{evt_feeder_id}}', headers: { ...BEARER, 'if-match': '{{evt_feeder_etag}}' },
      expected_status: 200,
      expect_json: [{ path: 'id', equals: '{{evt_feeder_id}}' }, { path: 'deleted', equals: true }],
      description: 'remove the feeder',
      text: 'Remove the feeder',
      expected: 'The application confirms the removal.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{evt_feeder_id}}', headers: BEARER,
      expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Data feeder not found' }],
      description: 'the removed feeder can no longer be opened',
      text: 'Try to open the removed feeder',
      expected: 'The application reports that the feeder does not exist.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-feeders/{{evt_feeder_id}}/history', headers: BEARER,
      expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 2 },
        { path: 'data', some: { action: 'data_feeder.created', actorUserId: '{{evt_operator_id}}' } },
        { path: 'data', some: { action: 'data_feeder.deleted', actorUserId: '{{evt_operator_id}}' } },
      ],
      description: 'the history outlives the feeder and shows the removal',
      text: 'Open the history of the removed feeder',
      expected: 'It can still be read, and shows both the creation and the removal by this operator.' },
  ],
  cleanupSteps: [...feederCleanup(), ...cleanupVersionedFixture('datasets', 'evt_dataset_id'), ...connectionCleanup()],
  cleanupTimeoutSeconds: 60,
  timeoutSeconds: 60,
  atomicityNote: {
    reason: 'no-cleanup-endpoint',
    detail: 'The feeder, the dataset and the connection are all removed; the feeder\'s two history entries stay, because a history is kept on purpose and has no delete operation.',
  },
  tags: ['integration', 'sand-bench', 'data-feeders', 'connections', 'audit', 'history', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One connection, one empty dataset and one feeder, each with a name unique to this run.', source: 'generated at run time' },
  expected: 'The feeder is listed with its destination and no sends; its history names the operator for the creation and for the removal; everything is removed.',
  flakinessNotes: LOST_SAVE_NOTE,
  knownWorkarounds: LOST_SAVE_WORKAROUND,
  commonFailureCauses: 'The history route stopped reading the audit rows of data feeders, or the feeder save no longer writes them.',
});

export const SB_NEW_INT_EVENTS_CASES: CaseDef[] = tagSource(FILE, C);
