/**
 * Event streaming end to end: Sand Bench's Kafka features together with the standalone Kafka desk
 * (gavriq-kafka-desk), as integration checks with an external system.
 *
 * Everything below was read from the source of the build under test (the local stack was down, nothing was run):
 *
 *   Kafka desk, D:\smchandrupatla\gavriq-kafka-desk (HEAD 1d73af0):
 *     apps/kafkaportal/server.mjs  — /health, /app/status, /app/send, /app/send-repeat, /app/send-fixture, /app/fixtures,
 *                                    /app/inbox (source=testhub reads the test hub's Kafka inbox; q / topic filters and
 *                                    "chips"), /app/ledger?q=, /app/inspect, /app/diff, /app/replay.
 *                                    An unknown wire answers 400 "target must be redpanda, testhub, or both" before anything
 *                                    is sent or recorded; an unknown fixture 404 {"error":"unknown fixture", ids}; inspect of
 *                                    an unread message 404 "message not found"; replay 404 "message not found — poll receive
 *                                    first"; diff without both sides 400 "left and right messages required".
 *     apps/kafkaportal/headers.mjs — the standard header set used when a send names none (KAFKA_HEADER_CATALOG), empty
 *                                    values left out, x-sandbench-sent-at and x-sandbench-origin always filled.
 *     apps/kafkaportal/fixtures.mjs, payload.mjs, diff.mjs, search.mjs, messages.mjs, telemetry.mjs, auth.mjs
 *                                    (authFeatureFlags returns on/off flags only, never a user name or password).
 *     The local layout points the desk's test hub wire at the Sand Bench test hub (deploy/portals/local.kafka-desk.override.yaml).
 *
 *   Sand Bench, D:\smchandrupatla\sbe-local-stack (main at 6427323c):
 *     apps/api/src/modules/liveConsole.ts — POST /api/v1/settings/eventing/dummy and /test take the settings from the
 *                                    request ({value}) without storing them and send through the test hub (admin:tenant);
 *                                    PUT/DELETE /api/v1/external-systems/:id, POST /:id/dummy (test hub /stubs/kafka for a
 *                                    Kafka desk connection), GET /api/v1/external-systems/kafka/console-status and
 *                                    GET /kafka/connectivity-check/:correlationId (both admin:tenant, 403
 *                                    "Missing permission admin:tenant" otherwise).
 *     apps/api/src/modules/eventing.ts — testEventingConnection: probe payload {MsgId:"EVT-TEST", source:"configuration"},
 *                                    dummy payload {MsgId:"DUM-…", Ccy:"USD", dummy:true}, header x-sandbench-kind probe|dummy.
 *     apps/api/src/modules/externalSystems.ts + security/sensitiveFields.ts — redactSystem: sensitive header and technical
 *                                    detail values become "[stored securely]", credentials are removed from brokerProxy.
 *     apps/api/src/modules/kafkaConsoleStatus.ts, kafkaConnectivity.ts.
 *     apps/testhub/server.mjs — /hub/send (channel kafka keeps the topic, sentFrom "testhub-ui"), /stubs/kafka,
 *                                    /hub/inbox?channel=kafka (the latest 200 rows).
 *
 * The desk's send history and the test hub's inbox have no delete route, so the rows these cases add stay; every case finds
 * only its own rows by a tag or topic unique to the run.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

const FILE = 'sandbench-new-int-kafka-cases.ts';

export const SB_NEW_INT_KAFKA_SUITE: SuiteDef = {
  key: 'sb-new-int-kafka',
  name: 'Kafka messages between Sand Bench and the Kafka desk',
  description: 'Messages Sand Bench sends for Kafka are seen through the Kafka desk, the desk sends, reads, compares and refuses messages correctly, and no connection secret is ever shown.',
  typeKey: 'kafkaPortalIntegration',
  category: 'qa',
};

const SUITE = SB_NEW_INT_KAFKA_SUITE.key;

/* ------------------------------------------------------------------------- */
/* Shared steps and wording                                                  */
/* ------------------------------------------------------------------------- */

const BEARER = { authorization: 'Bearer {{token}}' };
const ADMIN_BEARER = { authorization: 'Bearer {{adminToken}}' };

const OPERATOR_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{username}}', password: '{{password}}' },
  expected_status: 200,
  expect_json: [{ path: 'token', exists: true }],
  save: { token: 'token' },
  description: 'operator login',
  text: 'Sign in as the operator',
  expected: 'The sign-in is accepted.',
};

const ADMIN_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{admin_username}}', password: '{{admin_password}}' },
  expected_status: 200,
  expect_json: [{ path: 'token', exists: true }],
  save: { adminToken: 'token' },
  description: 'administrator login',
  text: 'Sign in as the administrator, for the steps only an administrator may take',
  expected: 'The sign-in is accepted.',
};

const ADMIN_ONLY = [{ path: 'error.code', equals: 'forbidden' }, { path: 'error.message', equals: 'Missing permission admin:tenant' }];

const HISTORY_STAYS = {
  reason: 'no-cleanup-endpoint' as const,
  detail: 'The Kafka desk keeps its send history and the test hub its inbox with no delete operation. The rows this case adds stay; the case finds only its own rows by a tag or topic unique to the run.',
};

const NOTHING_STORED = {
  reason: 'no-cleanup-endpoint' as const,
  detail: 'The desk works out its answer from the message given in the request and stores nothing, so there is nothing to remove.',
};

const SYNTHETIC =(data: string) => ({ profile: 'synthetic', data, source: 'generated at run time' });
const READ_ONLY = { profile: 'none (read-only)', data: 'Reads only; nothing is created.', source: 'n/a' };

/** The desk's own record holds exactly `count` rows carrying this tag. */
function deskRecordHas(tag: string, count: number, checks: Record<string, unknown>[], words: { text: string; expected: string }) {
  return {
    action: 'request', method: 'GET', url: `{{kafkaPortal}}/app/ledger?q=${tag}`, expected_status: 200,
    expect_json: [{ path: 'query', equals: tag }, { path: 'data', min_length: count, max_length: count }, ...checks],
    ...(count > 0 ? { poll: { timeout_ms: 5000, interval_ms: 500 } } : {}),
    description: `the Kafka desk's record holds ${count} row(s) with this run's tag`,
    text: words.text,
    expected: words.expected,
  };
}

/** The desk reads the test hub's Kafka inbox, narrowed to one topic unique to this run. */
function deskInboxOnTopic(topic: string, checks: Record<string, unknown>[], words: { text: string; expected: string }) {
  return {
    action: 'request', method: 'GET', url: `{{kafkaPortal}}/app/inbox?source=testhub&topic=${topic}`, expected_status: 200,
    expect_json: [
      { path: 'filtered', equals: 1 },
      { path: 'data', min_length: 1, max_length: 1 },
      { path: 'data.0.topic', equals: topic },
      { path: 'data.0.channel', equals: 'kafka' },
      { path: 'chips', some: { id: 'topic', label: `topic:${topic}` } },
      ...checks,
    ],
    poll: { timeout_ms: 8000, interval_ms: 1000 },
    description: 'the Kafka desk reads the test hub inbox filtered to this run\'s topic and finds exactly one message',
    text: words.text,
    expected: words.expected,
  };
}

const C: CaseDef[] = [];

/* ------------------------------------------------------------------------- */
/* 1. Sand Bench publishes, the Kafka desk reads it                          */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-KAFKA-EVENTING-DUMMY-READ-THROUGH-DESK',
  name: 'A sample event Sand Bench sends for Kafka can be read through the Kafka desk',
  objective: 'Make sure that when an administrator asks Sand Bench to send a sample event for Kafka, the message arrives at the test hub on the chosen topic and a person using the Kafka desk can find and read it there, marked as a sample.',
  description: 'POST {{api}}/api/v1/settings/eventing/dummy (administrator) with {value:{channel:"kafka", topic:<per-run topic>, headers:{x-te-run:<tag>}}}: the settings are taken from the request and not stored (liveConsole.ts, eventing.ts testEventingConnection). It answers 200 {ok:true, target:"testhub", channel:"kafka", destination:<topic>, status:200, captured:true}. {{testhub}}/hub/inbox?channel=kafka then holds the row carrying the run tag in header x-te-run, with header x-sandbench-kind "dummy" and payload.dummy true (the topic is not matched in the hub inbox, which lists the latest rows; it is checked at the desk in the next step); {{kafkaPortal}}/app/inbox?source=testhub&topic=<topic> returns exactly that message (status Success, payload Ccy USD, the run tag in its headers).',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'critical', priority: 'p1',
  preconditions: 'The application, its test hub and the Kafka desk are running, and the desk reads from the same test hub. The administrator can sign in.',
  steps: [
    ADMIN_LOGIN,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/settings/eventing/dummy', headers: ADMIN_BEARER,
      body: { value: { enabled: true, channel: 'kafka', topic: 'te.kafka.dummy.{{rand}}{{ts}}', headers: { 'x-te-run': 'TE-KAFKA-DUM-{{rand}}-{{ts}}' } } },
      expected_status: 200,
      expect_json: [
        { path: 'ok', equals: true },
        { path: 'target', equals: 'testhub' },
        { path: 'channel', equals: 'kafka' },
        { path: 'destination', equals: 'te.kafka.dummy.{{rand}}{{ts}}' },
        { path: 'status', equals: 200 },
        { path: 'captured', equals: true },
      ],
      description: 'send a sample event for Kafka to a topic unique to this run, without saving any settings',
      text: 'Ask the application to send a sample event for Kafka to a topic made for this run only',
      expected: 'The application reports that the test hub took the message on that topic.',
      testData: 'A topic name and a tag unique to this run; the stored settings are not changed.' },
    { action: 'request', method: 'GET', url: '{{testhub}}/hub/inbox?channel=kafka', expected_status: 200,
      expect_json: [{ path: 'data', some: { channel: 'kafka', 'headers.x-te-run': 'TE-KAFKA-DUM-{{rand}}-{{ts}}', 'headers.x-sandbench-kind': 'dummy', 'payload.dummy': true } }],
      poll: { timeout_ms: 10000, interval_ms: 1000 },
      description: 'the test hub inbox holds the sample event carrying this run\'s tag, marked as a sample',
      text: 'Look for the message in the test hub\'s inbox for Kafka',
      expected: 'The message is there, carrying this run\'s tag and marked as a sample. Its topic is checked at the Kafka desk in the next step.' },
    deskInboxOnTopic('te.kafka.dummy.{{rand}}{{ts}}', [
      { path: 'data.0.status', equals: 'Success' },
      { path: 'data.0.payload.dummy', equals: true },
      { path: 'data.0.payload.Ccy', equals: 'USD' },
      { path: 'data.0.headers.x-te-run', equals: 'TE-KAFKA-DUM-{{rand}}-{{ts}}' },
      { path: 'data.0.headers.x-sandbench-kind', equals: 'dummy' },
    ], {
      text: 'Open the Kafka desk\'s inbox, reading from the test hub, filtered to this run\'s topic',
      expected: 'Exactly one message is shown: the sample event Sand Bench sent, delivered successfully and carrying this run\'s tag.',
    }),
  ],
  atomicityNote: HISTORY_STAYS,
  timeoutSeconds: 45,
  tags: ['integration', 'sand-bench', 'kafka', 'portal', 'eventing', 'round-trip', 'auth-required'],
  dataProfile: SYNTHETIC('One sample event on a Kafka topic unique to this run, tagged with a value unique to this run.'),
  expected: 'Sand Bench sends the sample event; the test hub holds it with the run\'s tag and the Kafka desk shows exactly that message on the run\'s topic.',
  commonFailureCauses: 'The test hub is not running (it is an optional part of the local stack), or the Kafka desk is pointed at a different test hub than the application.',
});

C.push({
  key: 'SB-INT-KAFKA-EVENTING-PROBE-MARKED-AS-CHECK-AT-DESK',
  name: 'A Kafka connection check from Sand Bench reaches the Kafka desk marked as a check, not as a business message',
  objective: 'Check that the connection test Sand Bench offers for outgoing Kafka events reaches the Kafka desk as a clearly labelled check message, so nobody reading the desk mistakes it for a real payment or for a sample event.',
  description: 'POST {{api}}/api/v1/settings/eventing/test (administrator) with {value:{channel:"kafka", topic:<per-run topic>, headers:{x-te-run:<tag>}}} answers 200 {ok:true, target:"testhub", channel:"kafka", destination:<topic>, captured:true}; nothing is stored. The probe payload is {MsgId:"EVT-TEST", source:"configuration", channel:"kafka"} with header x-sandbench-kind "probe" (eventing.ts). The test hub does not keep the per-run topic on this message, so the message is found at the desk by the run tag it carries in header x-te-run: {{kafkaPortal}}/app/inbox?source=testhub&q=<tag> returns exactly that message, with no "dummy" field.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p2',
  preconditions: 'The application, its test hub and the Kafka desk are running, and the desk reads from the same test hub. The administrator can sign in.',
  steps: [
    ADMIN_LOGIN,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/settings/eventing/test', headers: ADMIN_BEARER,
      body: { value: { enabled: true, channel: 'kafka', topic: 'te.kafka.probe.{{rand}}{{ts}}', headers: { 'x-te-run': 'TE-KAFKA-PRB-{{rand}}-{{ts}}' } } },
      expected_status: 200,
      expect_json: [
        { path: 'ok', equals: true },
        { path: 'target', equals: 'testhub' },
        { path: 'channel', equals: 'kafka' },
        { path: 'destination', equals: 'te.kafka.probe.{{rand}}{{ts}}' },
        { path: 'captured', equals: true },
      ],
      description: 'run the Kafka connection test against a topic unique to this run, without saving any settings',
      text: 'Ask the application to test the Kafka connection, using a topic made for this run only',
      expected: 'The application reports that the test hub took the check message on that topic.',
      testData: 'A topic name and a tag unique to this run; the stored settings are not changed.' },
    { action: 'request', method: 'GET', url: '{{kafkaPortal}}/app/inbox?source=testhub&q=TE-KAFKA-PRB-{{rand}}-{{ts}}', expected_status: 200,
      expect_json: [
        { path: 'filtered', equals: 1 },
        { path: 'data', min_length: 1, max_length: 1 },
        { path: 'data.0.channel', equals: 'kafka' },
        { path: 'chips', some: { id: 'q', label: 'text:TE-KAFKA-PRB-{{rand}}-{{ts}}' } },
        { path: 'data.0.payload.MsgId', equals: 'EVT-TEST' },
        { path: 'data.0.payload.source', equals: 'configuration' },
        { path: 'data.0.payload.dummy', exists: false },
        { path: 'data.0.headers.x-sandbench-kind', equals: 'probe' },
        { path: 'data.0.headers.x-te-run', equals: 'TE-KAFKA-PRB-{{rand}}-{{ts}}' },
      ],
      poll: { timeout_ms: 8000, interval_ms: 1000 },
      description: 'the Kafka desk reads the test hub inbox searched for this run\'s tag and finds exactly one message',
      text: 'Open the Kafka desk\'s inbox, reading from the test hub, and search it for this run\'s tag',
      expected: 'Exactly one message is shown, and it is labelled as a connection check from the configuration screen, not as a sample or a business message.' },
  ],
  atomicityNote: HISTORY_STAYS,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'portal', 'eventing', 'auth-required'],
  dataProfile: SYNTHETIC('One connection-check message on a Kafka topic unique to this run.'),
  expected: 'The check message reaches the Kafka desk, found by the run\'s tag, labelled as a check.',
  commonFailureCauses: 'The test hub is not running, or the Kafka desk is pointed at a different test hub than the application.',
});

C.push({
  key: 'SB-INT-KAFKA-CONNECTION-TEST-MESSAGE-READ-THROUGH-DESK',
  name: 'A test message sent through a saved Kafka connection can be read through the Kafka desk and names that connection',
  objective: 'Confirm that when an administrator saves a Kafka connection and presses "send a test message", the message travels on the connection\'s own topic with its own labels, and the Kafka desk shows it with the name of the connection it came from. The connection is removed afterwards.',
  description: 'PUT {{api}}/api/v1/external-systems/ext_te_kafka_dum_<run> {kind:desk, channel:kafka, family:kafka, endpoint:"", topic:<per-run topic>, headers:{x-te-run:<tag>}} answers 200. POST /api/v1/external-systems/{id}/dummy answers 200 {ok:true, status:200, stub:"kafka", system:<id>}: the application posts to the test hub\'s /stubs/kafka with the connection\'s topic and headers and payload.target = the connection id (liveConsole.ts, externalSystems.ts testhubStubFor). {{kafkaPortal}}/app/inbox?source=testhub&topic=<topic> then returns exactly that message. Cleanup deletes the connection and checks it is no longer listed.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'The application, its test hub and the Kafka desk are running, and the desk reads from the same test hub. The administrator can sign in and may save connections.',
  steps: [
    ADMIN_LOGIN,
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/external-systems/ext_te_kafka_dum_{{rand}}{{ts}}', headers: ADMIN_BEARER,
      body: { name: 'TE kafka desk test message {{rand}}-{{ts}}', kind: 'desk', channel: 'kafka', family: 'kafka', endpoint: '', topic: 'te.kafka.conn.{{rand}}{{ts}}', headers: { 'x-te-run': 'TE-KAFKA-CON-{{rand}}-{{ts}}' }, enabled: true },
      expected_status: 200,
      expect_json: [
        { path: 'id', equals: 'ext_te_kafka_dum_{{rand}}{{ts}}' },
        { path: 'channel', equals: 'kafka' },
        { path: 'family', equals: 'kafka' },
        { path: 'topic', equals: 'te.kafka.conn.{{rand}}{{ts}}' },
      ],
      save: { kafka_conn_id: 'id' },
      description: 'save a case-owned Kafka connection on a topic unique to this run',
      text: 'Save a Kafka connection for this test only, sending to a topic made for this run',
      expected: 'The connection is saved with that topic.',
      testData: 'A connection whose name, identity, topic and label are unique to this run.' },
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/{{kafka_conn_id}}/dummy', headers: ADMIN_BEARER,
      body: {},
      expected_status: 200,
      expect_json: [
        { path: 'ok', equals: true },
        { path: 'status', equals: 200 },
        { path: 'stub', equals: 'kafka' },
        { path: 'system', equals: '{{kafka_conn_id}}' },
      ],
      description: 'send a test message through the connection',
      text: 'Press "send a test message" for that connection',
      expected: 'The application reports that the test hub took the message for Kafka.' },
    deskInboxOnTopic('te.kafka.conn.{{rand}}{{ts}}', [
      { path: 'data.0.payload.target', equals: '{{kafka_conn_id}}' },
      { path: 'data.0.payload.Ccy', equals: 'USD' },
      { path: 'data.0.headers.x-te-run', equals: 'TE-KAFKA-CON-{{rand}}-{{ts}}' },
      { path: 'data.0.status', equals: 'Success' },
    ], {
      text: 'Open the Kafka desk\'s inbox, reading from the test hub, filtered to the connection\'s topic',
      expected: 'Exactly one message is shown; it names the connection it came from and carries the connection\'s label.',
    }),
  ],
  cleanupSteps: [
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/external-systems/{{kafka_conn_id}}', headers: ADMIN_BEARER,
      skip_if_missing: ['kafka_conn_id'], expected_status: 200,
      expect_json: [{ path: 'deleted', exists: true }],
      description: 'delete the case-owned Kafka connection',
      text: 'Remove the connection this test saved', expected: 'The connection is removed, or was already gone.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems?channel=kafka', headers: ADMIN_BEARER,
      skip_if_missing: ['kafka_conn_id'], expected_status: 200,
      expected_body_not_contains: '{{kafka_conn_id}}',
      description: 'verify the connection is no longer listed',
      text: 'Check that the connection is no longer listed', expected: 'The list of Kafka connections does not contain it.' },
  ],
  atomicityNote: HISTORY_STAYS,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'portal', 'connections', 'round-trip', 'auth-required'],
  dataProfile: SYNTHETIC('One case-owned Kafka connection and one test message on a topic unique to this run.'),
  expected: 'The test message reaches the Kafka desk on the connection\'s topic and names the connection; the connection is removed.',
  commonFailureCauses: 'The test hub is not running, the tenant\'s stored integration settings point the application at another test hub, or the Kafka desk reads a different test hub.',
  flakinessNotes: 'Connections are kept as one list that the application reads, changes and writes back without a lock (externalSystems.ts). Two saves landing at the same moment can drop one, so the test message may be refused as "not found".',
  knownWorkarounds: 'Run the case again; if it keeps happening, report the unlocked connection list to the application team.',
});

/* ------------------------------------------------------------------------- */
/* 2. Secrets of a Kafka connection are never shown                          */
/* ------------------------------------------------------------------------- */

// The http runner's expected_body_not_contains takes ONE text (apps/worker/src/runners/http.ts checkExpectations), so the
// three made-up secrets share one marker unique to the run: an answer that leaks any of them contains the marker.
const SECRET_MARK = 'zk{{rand}}{{ts}}q';
const SECRET_TOKEN = `te-tok-${SECRET_MARK}`;
const SECRET_PW = `te-pw-${SECRET_MARK}`;
const SECRET_USER = `te-usr-${SECRET_MARK}`;

C.push({
  key: 'SB-INT-KAFKA-CONNECTION-SECRETS-NEVER-SHOWN',
  name: 'The secrets of a Kafka connection are never shown back, not when saved, not in the list and not in its versions',
  objective: 'Confirm that a Kafka connection saved with a broker password, an access token and a sign-in inside the broker address never shows those secrets again: the answer to the save, the list of connections and the connection\'s saved versions all hide them, while ordinary settings stay readable.',
  description: 'PUT {{api}}/api/v1/external-systems/ext_te_kafka_sec_<run> (administrator) with headers {authorization:"Bearer <per-run token>", x-te-run:<tag>}, technicalDetails {saslMechanism:"PLAIN", saslPassword:<per-run>} and brokerProxy "http://<user>:<password>@redpanda-te.invalid:8082", enabled false. The three made-up secrets share one per-run marker, so a single "body must not contain <marker>" check catches a leak of any of them. The answer (externalSystems.ts redactSystem, security/sensitiveFields.ts isSensitiveFieldName/isSensitiveHeaderName) shows "[stored securely]" for headers.authorization and technicalDetails.saslPassword, keeps saslMechanism and x-te-run, gives brokerProxy as "http://redpanda-te.invalid:8082", has no technicalDetailsEncrypted field, and does not contain the marker. GET /api/v1/external-systems?channel=kafka and GET /api/v1/external-systems/{id}/versions (assetActivity.ts, administrator only) do not contain it either. Cleanup deletes the connection and checks it is gone.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'critical', priority: 'p1',
  preconditions: 'The application is running and the administrator can sign in and may save connections. No broker is contacted: the connection is saved switched off, at an address that does not exist.',
  steps: [
    ADMIN_LOGIN,
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/external-systems/ext_te_kafka_sec_{{rand}}{{ts}}', headers: ADMIN_BEARER,
      body: {
        name: 'TE kafka secrets {{rand}}-{{ts}}', kind: 'desk', channel: 'kafka', family: 'kafka', endpoint: '', topic: 'te.kafka.sec.{{rand}}{{ts}}',
        headers: { authorization: `Bearer ${SECRET_TOKEN}`, 'x-te-run': 'TE-KAFKA-SEC-{{rand}}-{{ts}}' },
        technicalDetails: { saslMechanism: 'PLAIN', saslPassword: SECRET_PW },
        brokerProxy: `http://${SECRET_USER}:${SECRET_PW}@redpanda-te.invalid:8082`,
        enabled: false,
      },
      expected_status: 200,
      expect_json: [
        { path: 'id', equals: 'ext_te_kafka_sec_{{rand}}{{ts}}' },
        { path: 'headers.authorization', equals: '[stored securely]' },
        { path: 'headers.x-te-run', equals: 'TE-KAFKA-SEC-{{rand}}-{{ts}}' },
        { path: 'technicalDetails.saslPassword', equals: '[stored securely]' },
        { path: 'technicalDetails.saslMechanism', equals: 'PLAIN' },
        { path: 'brokerProxy', equals: 'http://redpanda-te.invalid:8082' },
        { path: 'technicalDetailsEncrypted', exists: false },
      ],
      expected_body_not_contains: SECRET_MARK,
      save: { kafka_sec_id: 'id' },
      description: 'save a switched-off Kafka connection carrying three secrets; the answer hides every one of them',
      text: 'Save a Kafka connection for this test only, with an access token, a broker password and a sign-in inside the broker address',
      expected: 'The connection is saved. The answer shows "[stored securely]" where the token and password were, the broker address without its sign-in, and the ordinary settings as they were given.',
      testData: 'A token, a password and a user name made up for this run; an address that does not exist.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems?channel=kafka', headers: ADMIN_BEARER, expected_status: 200,
      expect_json: [{ path: 'data', some: { id: '{{kafka_sec_id}}', 'headers.authorization': '[stored securely]', 'technicalDetails.saslPassword': '[stored securely]', brokerProxy: 'http://redpanda-te.invalid:8082' } }],
      expected_body_not_contains: SECRET_MARK,
      description: 'the list of Kafka connections shows the connection with its secrets hidden',
      text: 'Open the list of Kafka connections',
      expected: 'The connection is listed with its secrets hidden; none of the three secret values appears anywhere in the list.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/{{kafka_sec_id}}/versions', headers: ADMIN_BEARER, expected_status: 200,
      expect_json: [{ path: 'data', min_length: 1 }],
      expected_body_not_contains: SECRET_MARK,
      description: 'the saved versions of the connection do not contain the secrets',
      text: 'Open the saved versions of the connection',
      expected: 'At least one version is listed, and none of the three secret values appears in it.' },
  ],
  cleanupSteps: [
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/external-systems/{{kafka_sec_id}}', headers: ADMIN_BEARER,
      skip_if_missing: ['kafka_sec_id'], expected_status: 200,
      expect_json: [{ path: 'deleted', exists: true }],
      description: 'delete the case-owned Kafka connection',
      text: 'Remove the connection this test saved', expected: 'The connection is removed, or was already gone.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems?channel=kafka', headers: ADMIN_BEARER,
      skip_if_missing: ['kafka_sec_id'], expected_status: 200,
      expected_body_not_contains: '{{kafka_sec_id}}',
      description: 'verify the connection is no longer listed',
      text: 'Check that the connection is no longer listed', expected: 'The list of Kafka connections does not contain it.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'connections', 'security', 'secrets', 'auth-required'],
  dataProfile: SYNTHETIC('One switched-off Kafka connection with a made-up token, password and user name, all unique to this run.'),
  expected: 'The token, the password and the user name never come back: not in the save, not in the list, not in the versions; the connection is removed.',
  commonFailureCauses: 'A change to how connection secrets are stored or hidden; or the secret store is unavailable, so the save is refused.',
});

/* ------------------------------------------------------------------------- */
/* 3. The Kafka checks in Sand Bench: administrators only, honest answers     */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-KAFKA-CONSOLE-STATUS-ADMIN-ONLY-NO-CREDENTIALS',
  name: 'The live Kafka status badge is for administrators only and never shows a password',
  objective: 'Check that the live status of the Kafka broker and its browsing console, shown on the Connections screen, is given to an administrator as a plain state with a short reason and no sign-in details, and is refused to an ordinary operator.',
  description: 'GET {{api}}/api/v1/external-systems/kafka/console-status as the operator answers 403 {error:{code:"forbidden", message:"Missing permission admin:tenant"}} (liveConsole.ts). As the administrator it answers 200 {data:{state, consoleUrl, console:{configured, reachable, detail}, broker:{configured, reachable, detail}, checkedAt}} (kafkaConsoleStatus.ts): state is one of connected, broker_unreachable, console_unreachable, broker_not_configured, console_not_configured, not_configured; the broker is configured (SBE_REDPANDA_PROXY has a default in the local compose file); the details are "Answered", "Answered with status N", "No answer", "Not configured" or "The configured address is not a valid URL"; consoleUrl is null or an address with no "@" (withoutCredentials strips a user name and password); the answer never contains the word "authorization" (the Basic header the module builds for its own probe from credentials in a configured address stays inside the server).',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p2',
  preconditions: 'The application is running; the operator and the administrator can sign in. The broker and its console may be up or down: the badge must answer either way.',
  steps: [
    OPERATOR_LOGIN,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/kafka/console-status', headers: BEARER, expected_status: 403,
      expect_json: ADMIN_ONLY,
      expected_body_not_contains: 'broker',
      description: 'the operator is refused the Kafka status',
      text: 'Ask for the live Kafka status as the operator',
      expected: 'The application refuses: only an administrator may see it, and nothing about the broker is given away.' },
    ADMIN_LOGIN,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/kafka/console-status', headers: ADMIN_BEARER, expected_status: 200,
      expect_json: [
        { path: 'data.state', matches: '^(connected|broker_unreachable|console_unreachable|broker_not_configured|console_not_configured|not_configured)$' },
        { path: 'data.broker.configured', equals: true },
        { path: 'data.broker.detail', matches: '^(Answered|Answered with status [0-9]+|No answer|The configured address is not a valid URL)$' },
        { path: 'data.console.detail', matches: '^(Answered|Answered with status [0-9]+|No answer|Not configured|The configured address is not a valid URL)$' },
        { path: 'data.checkedAt', exists: true },
        { path: 'data.consoleUrl', matches: '^(null|[^@]*)$' },
      ],
      expected_body_not_contains: 'authorization',
      description: 'the administrator gets a plain state, a short reason per part and no credentials',
      text: 'Ask for the live Kafka status as the administrator',
      expected: 'The application answers with one of its known states, a short reason for the broker and for the console, and the time of the check, and with no sign-in details.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'connections', 'security', 'negative', 'auth-required'],
  dataProfile: READ_ONLY,
  expected: 'Operator refused; administrator shown a known state, short reasons and no credentials.',
  commonFailureCauses: 'The operator identity has been given administrator rights, or the status answer changed shape.',
});

C.push({
  key: 'SB-INT-KAFKA-UNKNOWN-CHECK-NEVER-REPORTED-VERIFIED',
  name: 'A Kafka connectivity check that was never sent is never reported as verified',
  objective: 'Make sure Sand Bench never claims that a Kafka message arrived when it did not: asking whether the Kafka desk saw a check message that was never sent gives a clear "not verified" with a reason, and an ordinary operator may not ask at all.',
  description: 'GET {{api}}/api/v1/external-systems/kafka/connectivity-check/SBE-KAFKA-CHECK-NEVER-SENT-<run> as the operator answers 403 Missing permission admin:tenant. As the administrator it answers 200 {verified:false, reason:<text>} with no matching record: verifyKafkaConnectivityCheck (kafkaConnectivity.ts) asks the Kafka desk (/app/ledger?q=, /app/log, /app/inbox?q=) and finds nothing carrying that reference. The reason is "portal returned no matching record", "portal returned <status> for <path>" or an unreachable-desk message.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p2',
  preconditions: 'The application is running; the operator and the administrator can sign in. The Kafka desk may be up or down: the answer must be "not verified" either way.',
  steps: [
    OPERATOR_LOGIN,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/kafka/connectivity-check/SBE-KAFKA-CHECK-NEVER-SENT-{{rand}}-{{ts}}', headers: BEARER, expected_status: 403,
      expect_json: ADMIN_ONLY,
      expected_body_not_contains: 'verified',
      description: 'the operator may not ask for a connectivity check result',
      text: 'Ask, as the operator, whether a Kafka check message arrived',
      expected: 'The application refuses: only an administrator may ask.' },
    ADMIN_LOGIN,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/kafka/connectivity-check/SBE-KAFKA-CHECK-NEVER-SENT-{{rand}}-{{ts}}', headers: ADMIN_BEARER, expected_status: 200,
      expect_json: [
        { path: 'verified', equals: false },
        { path: 'reason', exists: true },
        { path: 'reason', min_length: 5 },
        { path: 'record', exists: false },
      ],
      expected_body_not_contains: '"verified":true',
      description: 'the administrator is told the never-sent check is not verified, with a reason',
      text: 'Ask, as the administrator, whether a Kafka check message that was never sent arrived at the Kafka desk',
      expected: 'The application answers "not verified" and says why; it shows no message.',
      testData: 'A check reference made up for this run, which no message carries.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'portal', 'connectivity', 'negative', 'auth-required'],
  dataProfile: SYNTHETIC('A check reference unique to this run that no message carries.'),
  expected: 'Operator refused; administrator told "not verified" with a reason and no record.',
  commonFailureCauses: 'The Kafka desk is very slow (each of its three lookups may take 2.5 seconds), or the verification now matches records too loosely.',
});

/* ------------------------------------------------------------------------- */
/* 4. Sending through the Kafka desk                                         */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-KAFKA-DESK-UNKNOWN-WIRE-REFUSED-NOTHING-SENT',
  name: 'The Kafka desk refuses to send by a route it does not have, and records nothing',
  objective: 'Try to send a message through the Kafka desk by a route it does not offer and confirm the desk refuses with a message naming the three routes it does offer, and that nothing was sent or written to its record.',
  description: 'POST {{kafkaPortal}}/app/send {target:"carrier-pigeon", payload:{echo:<tag>}} answers 400 {"error":"target must be redpanda, testhub, or both"} (server.mjs parseTarget, checked before dispatchSend). {{kafkaPortal}}/app/ledger?q=<tag> is then empty, and the test hub\'s Kafka inbox does not contain the tag.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The Kafka desk and the test hub are running.',
  steps: [
    { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/send',
      body: { target: 'carrier-pigeon', payload: { echo: 'TE-KAFKA-WIRE-{{rand}}-{{ts}}' } },
      expected_status: 400,
      expect_json: [{ path: 'error', equals: 'target must be redpanda, testhub, or both' }, { path: 'direction', exists: false }, { path: 'results', exists: false }],
      expected_body_not_contains: 'TE-KAFKA-WIRE-{{rand}}-{{ts}}',
      description: 'a send by an unknown route is refused with the list of known routes',
      text: 'Ask the Kafka desk to send a message by a route called "carrier-pigeon"',
      expected: 'The desk refuses and names the three routes it does offer: the broker ("redpanda"), the test hub ("testhub") or both.',
      testData: 'A message with a tag unique to this run.' },
    deskRecordHas('TE-KAFKA-WIRE-{{rand}}-{{ts}}', 0, [], {
      text: 'Search the Kafka desk\'s record for this run\'s tag',
      expected: 'Nothing is found: the refused message was not recorded.',
    }),
    { action: 'request', method: 'GET', url: '{{testhub}}/hub/inbox?channel=kafka', expected_status: 200,
      expect_json: [{ path: 'data', exists: true }],
      expected_body_not_contains: 'TE-KAFKA-WIRE-{{rand}}-{{ts}}',
      description: 'the test hub never received the refused message',
      text: 'Look in the test hub\'s inbox for Kafka',
      expected: 'The refused message is not there.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'portal', 'negative', 'error-handling'],
  dataProfile: { profile: 'adversarial', data: 'A send naming a route the desk does not have, tagged with a value unique to this run.', source: 'generated at run time' },
  expected: 'Refused with the list of known routes; nothing recorded and nothing sent.',
  commonFailureCauses: 'The Kafka desk now accepts any route name, or falls back to its default route.',
});

C.push({
  key: 'SB-INT-KAFKA-DESK-CUSTOM-TOPIC-AND-LABELS-REACH-TEST-HUB',
  name: 'A message the Kafka desk sends to a chosen topic with chosen labels arrives with that topic and those labels',
  objective: 'Confirm that a person using the Kafka desk can choose the topic and the labels of a message, and that the message arrives at the test hub on exactly that topic with exactly those labels, plus the two labels the desk always adds: where it came from and when it was sent.',
  description: 'POST {{kafkaPortal}}/app/send {target:"testhub", topic:<per-run topic>, headers:[{x-sandbench-message-id:<tag>}, {x-te-run:<tag>}], payload:{echo:<tag>}} answers 200 with the stored row: direction send, topic <topic>, headers x-sandbench-kafka-topic <topic> (dispatchSend), x-sandbench-origin "kafka" and x-sandbench-sent-at filled in (headers.mjs headerMap), one result {via:"testhub", ok:true, status:200}. {{testhub}}/hub/inbox?channel=kafka then holds the row on that topic with the label and sentFrom "testhub-ui"; {{kafkaPortal}}/app/ledger?q=<tag> holds exactly one row.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'The Kafka desk and the test hub are running, and the desk\'s test hub route points at that test hub.',
  steps: [
    { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/send',
      body: {
        target: 'testhub', topic: 'te.kafka.desk.{{rand}}{{ts}}',
        headers: [{ name: 'x-sandbench-message-id', value: 'TE-KAFKA-TOP-{{rand}}-{{ts}}' }, { name: 'x-te-run', value: 'TE-KAFKA-TOP-{{rand}}-{{ts}}' }],
        payload: { echo: 'TE-KAFKA-TOP-{{rand}}-{{ts}}' },
      },
      expected_status: 200,
      expect_json: [
        { path: 'direction', equals: 'send' },
        { path: 'topic', equals: 'te.kafka.desk.{{rand}}{{ts}}' },
        { path: 'headers.x-sandbench-kafka-topic', equals: 'te.kafka.desk.{{rand}}{{ts}}' },
        { path: 'headers.x-sandbench-message-id', equals: 'TE-KAFKA-TOP-{{rand}}-{{ts}}' },
        { path: 'headers.x-te-run', equals: 'TE-KAFKA-TOP-{{rand}}-{{ts}}' },
        { path: 'headers.x-sandbench-origin', equals: 'kafka' },
        { path: 'headers.x-sandbench-sent-at', exists: true },
        { path: 'results', min_length: 1, max_length: 1 },
        { path: 'results.0.via', equals: 'testhub' },
        { path: 'results.0.ok', equals: true },
        { path: 'results.0.status', equals: 200 },
      ],
      description: 'send one message by the test hub route to a topic and with labels chosen for this run',
      text: 'Ask the Kafka desk to send one message to a topic made for this run, with two labels carrying this run\'s tag',
      expected: 'The desk sends it once, by the test hub, and reports the topic, the two labels and the two labels it always adds.',
      testData: 'A topic and a tag unique to this run.' },
    { action: 'request', method: 'GET', url: '{{testhub}}/hub/inbox?channel=kafka', expected_status: 200,
      expect_json: [{ path: 'data', some: { channel: 'kafka', topic: 'te.kafka.desk.{{rand}}{{ts}}', 'headers.x-te-run': 'TE-KAFKA-TOP-{{rand}}-{{ts}}', 'headers.x-sandbench-origin': 'kafka', 'payload.echo': 'TE-KAFKA-TOP-{{rand}}-{{ts}}', sentFrom: 'testhub-ui' } }],
      poll: { timeout_ms: 5000, interval_ms: 500 },
      description: 'the test hub holds the message on the chosen topic with the chosen labels',
      text: 'Look for the message in the test hub\'s inbox for Kafka',
      expected: 'The message is there, on this run\'s topic, with this run\'s label.' },
    deskRecordHas('TE-KAFKA-TOP-{{rand}}-{{ts}}', 1, [{ path: 'data.0.direction', equals: 'send' }, { path: 'data.0.topic', equals: 'te.kafka.desk.{{rand}}{{ts}}' }], {
      text: 'Search the Kafka desk\'s record for this run\'s tag',
      expected: 'Exactly one sent message is recorded, on this run\'s topic.',
    }),
  ],
  atomicityNote: HISTORY_STAYS,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'portal', 'round-trip', 'headers'],
  dataProfile: SYNTHETIC('One message on a topic unique to this run with two labels carrying a tag unique to this run.'),
  expected: 'The message arrives on the chosen topic with the chosen labels plus origin and send time; the desk records it once.',
  commonFailureCauses: 'The test hub is not running, or the desk\'s test hub route points somewhere else.',
});

C.push({
  key: 'SB-INT-KAFKA-DESK-STANDARD-LABELS-WHEN-NONE-GIVEN',
  name: 'A message sent through the Kafka desk without labels gets the desk\'s standard set of labels',
  objective: 'Check that when a person sends a message through the Kafka desk without choosing any labels, the desk fills in its standard labels (who sent it, from where, which key and message reference) and leaves out the ones that are only known when a message is read back.',
  description: 'POST {{kafkaPortal}}/app/send {target:"testhub", payload:{echo:<tag>}} with no headers answers 200; normalizeHeaderRows falls back to KAFKA_HEADER_CATALOG and headerMap drops empty values (headers.mjs): x-sandbench-actor "kafkaportal", x-sandbench-device-type "queue-adapter", x-sandbench-geo-country "AU", x-sandbench-kafka-key "sben.001", x-sandbench-message-id "KFK-001", x-sandbench-kafka-topic "sandbench.out", x-sandbench-sent-at filled in; x-sandbench-kafka-partition and x-sandbench-kafka-offset absent. {{kafkaPortal}}/app/ledger?q=<tag> holds exactly one row with those labels.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The Kafka desk and the test hub are running.',
  steps: [
    { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/send',
      body: { target: 'testhub', payload: { echo: 'TE-KAFKA-STD-{{rand}}-{{ts}}' } },
      expected_status: 200,
      expect_json: [
        { path: 'direction', equals: 'send' },
        { path: 'topic', equals: 'sandbench.out' },
        { path: 'headers.x-sandbench-actor', equals: 'kafkaportal' },
        { path: 'headers.x-sandbench-device-type', equals: 'queue-adapter' },
        { path: 'headers.x-sandbench-geo-country', equals: 'AU' },
        { path: 'headers.x-sandbench-kafka-key', equals: 'sben.001' },
        { path: 'headers.x-sandbench-message-id', equals: 'KFK-001' },
        { path: 'headers.x-sandbench-kafka-topic', equals: 'sandbench.out' },
        { path: 'headers.x-sandbench-sent-at', exists: true },
        { path: 'headers.x-sandbench-kafka-partition', exists: false },
        { path: 'headers.x-sandbench-kafka-offset', exists: false },
        { path: 'results.0.ok', equals: true },
      ],
      description: 'a send without labels gets the standard labels; labels only known on reading back are left out',
      text: 'Ask the Kafka desk to send one message, carrying this run\'s tag, without choosing any labels',
      expected: 'The desk sends it with its standard labels filled in and without the partition and position labels.',
      testData: 'One message with a tag unique to this run; no labels.' },
    deskRecordHas('TE-KAFKA-STD-{{rand}}-{{ts}}', 1, [{ path: 'data.0.headers.x-sandbench-actor', equals: 'kafkaportal' }, { path: 'data.0.payload.echo', equals: 'TE-KAFKA-STD-{{rand}}-{{ts}}' }], {
      text: 'Search the Kafka desk\'s record for this run\'s tag',
      expected: 'Exactly one sent message is recorded, with the standard labels.',
    }),
  ],
  atomicityNote: HISTORY_STAYS,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'portal', 'headers'],
  dataProfile: SYNTHETIC('One message with a tag unique to this run and no labels.'),
  expected: 'Standard labels filled in, read-back-only labels absent; recorded once.',
  commonFailureCauses: 'The desk\'s standard label set was changed.',
});

C.push({
  key: 'SB-INT-KAFKA-DESK-REPEAT-SEND-NUMBERS-EACH-COPY',
  name: 'Sending a message three times through the Kafka desk gives three copies, each with its own number',
  objective: 'Confirm that the Kafka desk\'s "send several times" feature sends exactly the number of copies asked for and gives each copy its own reference, ending in R1, R2 and R3, so the copies can be told apart at the receiving end.',
  description: 'POST {{kafkaPortal}}/app/send-repeat {target:"testhub", count:3, payload:{MsgId:<tag>, echo:<tag>}, headers:[{x-sandbench-message-id:<tag>}]} answers 200 {count:3, delayMs:0, sent:3, failed:0, rows:[3]} (server.mjs: MsgId and x-sandbench-message-id become <tag>-R1..R3). {{kafkaPortal}}/app/ledger?q=<tag> then holds exactly three rows, newest first (<tag>-R3 first, <tag>-R1 last); the test hub\'s Kafka inbox holds <tag>-R2.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The Kafka desk and the test hub are running.',
  steps: [
    { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/send-repeat',
      body: { target: 'testhub', count: 3, payload: { MsgId: 'TE-KAFKA-REP-{{rand}}-{{ts}}', echo: 'TE-KAFKA-REP-{{rand}}-{{ts}}' }, headers: [{ name: 'x-sandbench-message-id', value: 'TE-KAFKA-REP-{{rand}}-{{ts}}' }] },
      expected_status: 200,
      expect_json: [
        { path: 'count', equals: 3 },
        { path: 'delayMs', equals: 0 },
        { path: 'sent', equals: 3 },
        { path: 'failed', equals: 0 },
        { path: 'rows', min_length: 3, max_length: 3 },
      ],
      description: 'send the same message three times in one go',
      text: 'Ask the Kafka desk to send one message three times, with no pause in between',
      expected: 'The desk reports three copies sent and none failed.',
      testData: 'One message whose reference is unique to this run; three copies.' },
    deskRecordHas('TE-KAFKA-REP-{{rand}}-{{ts}}', 3, [
      { path: 'data.0.payload.MsgId', equals: 'TE-KAFKA-REP-{{rand}}-{{ts}}-R3' },
      { path: 'data.0.headers.x-sandbench-message-id', equals: 'TE-KAFKA-REP-{{rand}}-{{ts}}-R3' },
      { path: 'data.2.payload.MsgId', equals: 'TE-KAFKA-REP-{{rand}}-{{ts}}-R1' },
      { path: 'data', some: { 'payload.MsgId': 'TE-KAFKA-REP-{{rand}}-{{ts}}-R2' } },
    ], {
      text: 'Search the Kafka desk\'s record for this run\'s reference',
      expected: 'Exactly three sent copies are recorded, numbered R1, R2 and R3, the newest first.',
    }),
    { action: 'request', method: 'GET', url: '{{testhub}}/hub/inbox?channel=kafka', expected_status: 200,
      expect_json: [{ path: 'data', some: { channel: 'kafka', 'payload.MsgId': 'TE-KAFKA-REP-{{rand}}-{{ts}}-R2', 'headers.x-sandbench-message-id': 'TE-KAFKA-REP-{{rand}}-{{ts}}-R2' } }],
      poll: { timeout_ms: 5000, interval_ms: 500 },
      description: 'the test hub received the numbered copies',
      text: 'Look for the second copy in the test hub\'s inbox for Kafka',
      expected: 'The copy numbered R2 is there with its own reference.' },
  ],
  atomicityNote: HISTORY_STAYS,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'portal', 'multi-message'],
  dataProfile: SYNTHETIC('Three copies of one message whose reference is unique to this run.'),
  expected: 'Three copies sent and recorded, numbered R1 to R3; the test hub holds them.',
  commonFailureCauses: 'The test hub is not running, or the numbering of repeated copies changed.',
});

C.push({
  key: 'SB-INT-KAFKA-DESK-READY-MADE-MESSAGES-LISTED-UNKNOWN-REFUSED',
  name: 'The Kafka desk lists its ready-made messages and refuses one it does not have',
  objective: 'Check that the Kafka desk offers its two ready-made messages ("Blank" and "Dummy") and its message templates, that asking it to send a ready-made message it does not have is refused with the names of those it does have, and that a known one is still refused when the route is wrong.',
  description: 'GET {{kafkaPortal}}/app/fixtures answers 200 {data:[blank, dummy], templates:[empty, dummy, event]} (fixtures.mjs). POST /app/send-fixture {id:"te-no-such-fixture-<run>", target:"testhub"} answers 404 {"error":"unknown fixture", ids:["blank","dummy"]}; POST /app/send-fixture {id:"dummy", target:"carrier-pigeon"} answers 400 "target must be redpanda, testhub, or both". Neither sends anything.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p3',
  preconditions: 'The Kafka desk is running.',
  steps: [
    { action: 'request', method: 'GET', url: '{{kafkaPortal}}/app/fixtures', expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 2, max_length: 2 },
        { path: 'data', some: { id: 'blank', name: 'Blank', topic: 'sandbench.out' } },
        { path: 'data', some: { id: 'dummy', name: 'Dummy', 'payload.MsgId': 'KFK-DUMMY-001' } },
        { path: 'templates', some: { id: 'event', name: 'Business event', 'payload.eventType': 'payment.posted' } },
      ],
      description: 'the desk lists its two ready-made messages and its templates',
      text: 'Open the Kafka desk\'s list of ready-made messages',
      expected: 'Two ready-made messages are offered, "Blank" and "Dummy", and the templates include a business event.' },
    { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/send-fixture', body: { id: 'te-no-such-fixture-{{rand}}', target: 'testhub' },
      expected_status: 404,
      expect_json: [{ path: 'error', equals: 'unknown fixture' }, { path: 'ids', contains: 'blank' }, { path: 'ids', contains: 'dummy' }, { path: 'direction', exists: false }],
      description: 'an unknown ready-made message is refused with the names of the known ones',
      text: 'Ask the desk to send a ready-made message that does not exist',
      expected: 'The desk refuses, says it does not know that message, and names "blank" and "dummy".',
      testData: 'A ready-made message name unique to this run.' },
    { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/send-fixture', body: { id: 'dummy', target: 'carrier-pigeon' },
      expected_status: 400,
      expect_json: [{ path: 'error', equals: 'target must be redpanda, testhub, or both' }, { path: 'fixture', exists: false }],
      description: 'a known ready-made message is still refused by an unknown route',
      text: 'Ask the desk to send the "Dummy" message by a route called "carrier-pigeon"',
      expected: 'The desk refuses and names the three routes it has.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'portal', 'negative', 'fixtures'],
  dataProfile: { profile: 'adversarial', data: 'A ready-made message name that does not exist and a route name that does not exist.', source: 'inline' },
  expected: 'Two ready-made messages and the templates are listed; the unknown one and the wrong route are refused; nothing is sent.',
  commonFailureCauses: 'The desk\'s ready-made messages were renamed or extended.',
});

/* ------------------------------------------------------------------------- */
/* 5. Reading, inspecting and comparing messages in the Kafka desk           */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-KAFKA-DESK-INBOX-SEARCH-NO-MATCH-IS-EMPTY',
  name: 'Searching the Kafka desk\'s inbox for text no message contains gives an empty list and shows the search',
  objective: 'Confirm that when a person searches the Kafka desk\'s inbox for text that no message contains, the desk shows an empty list, says how many messages it looked through, and shows the search as an active filter, instead of showing everything or failing.',
  description: 'GET {{kafkaPortal}}/app/inbox?source=testhub&q=TE-KAFKA-NONE-<run> answers 200 {total:<n>, filtered:0, data:[], query:{q:<text>}, chips:[{id:"q", label:"text:<text>"}]} (server.mjs loadNormalized, search.mjs). With source=testhub the desk reads only the test hub\'s Kafka inbox, not the broker.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The Kafka desk and the test hub are running.',
  steps: [
    { action: 'request', method: 'GET', url: '{{kafkaPortal}}/app/inbox?source=testhub&q=TE-KAFKA-NONE-{{rand}}-{{ts}}', expected_status: 200,
      expect_json: [
        { path: 'filtered', equals: 0 },
        { path: 'data', exists: true },
        { path: 'data', max_length: 0 },
        { path: 'total', min: 0 },
        { path: 'query.q', equals: 'TE-KAFKA-NONE-{{rand}}-{{ts}}' },
        { path: 'chips', some: { id: 'q', label: 'text:TE-KAFKA-NONE-{{rand}}-{{ts}}' } },
      ],
      expected_body_not_contains: '"error"',
      description: 'a search no message matches gives an empty list with the search shown as a filter',
      text: 'Search the Kafka desk\'s inbox, read from the test hub, for text made up for this run',
      expected: 'No message is listed, the number of messages looked through is shown, and the search appears as an active filter.',
      testData: 'A search text unique to this run, which no message contains.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'portal', 'search', 'empty-state'],
  dataProfile: SYNTHETIC('A search text unique to this run.'),
  expected: 'Empty list, a count of what was looked through, and the search shown as a filter.',
  commonFailureCauses: 'The test hub is not running or not reachable from the desk (the desk then reports an error).',
});

C.push({
  key: 'SB-INT-KAFKA-DESK-MESSAGE-SHOWN-IN-EVERY-FORM',
  name: 'The Kafka desk\'s message inspector shows a message as readable text and in its exact coded forms, and sorts its labels',
  objective: 'Check that the Kafka desk\'s message inspector shows a message as tidy readable text and in the two coded forms specialists use to see exactly which characters were sent, recognises what kind of message it is, and sorts its labels into Sand Bench labels, standard web labels and custom labels.',
  description: 'POST {{kafkaPortal}}/app/inspect {item:{id, topic, payload:{k:"v"}, headers:{x-sandbench-origin:"kafka", content-type:"application/json", x-te-note:"inspect"}}} answers 200 (payload.mjs, telemetry.mjs): payload.format "JSON", payload.base64 "eyJrIjoidiJ9", payload.hex "7b 22 6b 22 3a 22 76 22 7d", payload.pretty containing "\\"k\\": \\"v\\"", headers.telemetry [x-sandbench-origin], headers.system [content-type], headers.custom [x-te-note], telemetry.x-sandbench-origin "kafka". Nothing is sent or stored.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p3',
  preconditions: 'The Kafka desk is running.',
  steps: [
    { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/inspect',
      body: { item: { id: 'TE-KAFKA-INSPECT-{{rand}}-{{ts}}', topic: 'sandbench.out', payload: { k: 'v' }, headers: { 'x-sandbench-origin': 'kafka', 'content-type': 'application/json', 'x-te-note': 'inspect' } } },
      expected_status: 200,
      expect_json: [
        { path: 'item.id', equals: 'TE-KAFKA-INSPECT-{{rand}}-{{ts}}' },
        { path: 'payload.format', equals: 'JSON' },
        { path: 'payload.base64', equals: 'eyJrIjoidiJ9' },
        { path: 'payload.hex', equals: '7b 22 6b 22 3a 22 76 22 7d' },
        { path: 'payload.pretty', contains: '"k": "v"' },
        { path: 'headers.telemetry', some: { name: 'x-sandbench-origin', kind: 'telemetry' } },
        { path: 'headers.system', some: { name: 'content-type', kind: 'system' } },
        { path: 'headers.custom', some: { name: 'x-te-note', kind: 'custom' } },
        { path: 'telemetry.x-sandbench-origin', equals: 'kafka' },
      ],
      description: 'the inspector shows the message in three forms and sorts its labels',
      text: 'Open a small message in the Kafka desk\'s inspector',
      expected: 'The message is recognised as structured data (JSON) and shown as tidy text and in its two exact coded forms (hexadecimal and base64), each matching the message character for character; its labels are sorted into Sand Bench, standard and custom labels.',
      testData: 'A message whose content is {"k":"v"}, with one Sand Bench label, one standard label and one custom label.' },
  ],
  atomicityNote: NOTHING_STORED,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'portal', 'inspect'],
  dataProfile: { profile: 'synthetic', data: 'One small fixed message given to the inspector; nothing is sent.', source: 'inline' },
  expected: 'JSON recognised; base64, hexadecimal and tidy text correct; labels sorted.',
  commonFailureCauses: 'The inspector\'s encodings or label groups changed.',
});

C.push({
  key: 'SB-INT-KAFKA-DESK-COMPARE-TWO-MESSAGES',
  name: 'The Kafka desk compares two messages and names each difference',
  objective: 'Confirm that the Kafka desk\'s compare feature lists, field by field, what changed, what was added and what stayed the same between two messages and counts the differences, and that two identical messages are reported as the same.',
  description: 'POST {{kafkaPortal}}/app/diff {left:{payload:{amount:10, ccy:"AUD"}, headers:{x-te-run:"a"}}, right:{payload:{amount:12, ccy:"AUD", note:"late"}, headers:{x-te-run:"a"}}} answers 200 (diff.mjs): payload rows amount changed (10 to 12), ccy same, note added; headers x-te-run same; changed 2, same false. The same left and right answers changed 0, same true. Nothing is sent or stored.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p3',
  preconditions: 'The Kafka desk is running.',
  steps: [
    { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/diff',
      body: {
        left: { id: 'TE-KAFKA-L-{{rand}}', payload: { amount: 10, ccy: 'AUD' }, headers: { 'x-te-run': 'a' } },
        right: { id: 'TE-KAFKA-R-{{rand}}', payload: { amount: 12, ccy: 'AUD', note: 'late' }, headers: { 'x-te-run': 'a' } },
      },
      expected_status: 200,
      expect_json: [
        { path: 'changed', equals: 2 },
        { path: 'same', equals: false },
        { path: 'payload', some: { path: 'amount', left: '10', right: '12', kind: 'changed' } },
        { path: 'payload', some: { path: 'ccy', kind: 'same' } },
        { path: 'payload', some: { path: 'note', right: 'late', kind: 'added' } },
        { path: 'headers', some: { path: 'x-te-run', kind: 'same' } },
        { path: 'left.id', equals: 'TE-KAFKA-L-{{rand}}' },
      ],
      description: 'two different messages: one changed field, one added field, the rest the same',
      text: 'Compare two messages that differ in one amount and one extra note',
      expected: 'The desk reports two differences: the amount changed from 10 to 12 and a note was added; the currency and the label are the same.',
      testData: 'Two small fixed messages.' },
    { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/diff',
      body: { left: { payload: { amount: 10, ccy: 'AUD' }, headers: { 'x-te-run': 'a' } }, right: { payload: { amount: 10, ccy: 'AUD' }, headers: { 'x-te-run': 'a' } } },
      expected_status: 200,
      expect_json: [{ path: 'changed', equals: 0 }, { path: 'same', equals: true }, { path: 'payload', some: { path: 'amount', kind: 'same' } }],
      description: 'two identical messages are reported as the same',
      text: 'Compare a message with an identical copy of itself',
      expected: 'The desk reports no differences.' },
  ],
  atomicityNote: NOTHING_STORED,
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'portal', 'diff'],
  dataProfile: { profile: 'synthetic', data: 'Two pairs of small fixed messages; nothing is sent.', source: 'inline' },
  expected: 'Differences named and counted; identical messages reported as the same.',
  commonFailureCauses: 'The compare feature\'s field naming or counting changed.',
});

C.push({
  key: 'SB-INT-KAFKA-DESK-UNREAD-MESSAGE-ACTIONS-REFUSED',
  name: 'Inspecting, re-sending or comparing a message the Kafka desk has never read is refused, and nothing is sent',
  objective: 'Try to inspect, re-send and compare a message the Kafka desk has never read and confirm that each is refused with a clear reason (re-sending tells the person to read the inbox first), and that nothing is sent or recorded.',
  description: 'POST {{kafkaPortal}}/app/inspect {id:<per-run id>} answers 404 {"error":"message not found"}; POST /app/replay {id:<per-run id>, target:"testhub"} answers 404 {"error":"message not found — poll receive first"}; POST /app/diff {leftId, rightId} (both unknown) answers 400 {"error":"left and right messages required"} (server.mjs: ids are looked up among the messages the desk last read). {{kafkaPortal}}/app/ledger?q=<id> is then empty.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The Kafka desk is running.',
  steps: [
    { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/inspect', body: { id: 'TE-KAFKA-UNREAD-{{rand}}-{{ts}}' },
      expected_status: 404,
      expect_json: [{ path: 'error', equals: 'message not found' }, { path: 'item', exists: false }],
      description: 'inspecting an unread message is refused',
      text: 'Ask the desk to inspect a message it has never read',
      expected: 'The desk says the message was not found.',
      testData: 'A message reference unique to this run.' },
    { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/replay', body: { id: 'TE-KAFKA-UNREAD-{{rand}}-{{ts}}', target: 'testhub' },
      expected_status: 404,
      expect_json: [{ path: 'error', equals: 'message not found — poll receive first' }, { path: 'replay', exists: false }],
      description: 're-sending an unread message is refused with advice to read the inbox first',
      text: 'Ask the desk to send that unread message again',
      expected: 'The desk says the message was not found and that the inbox must be read first.' },
    { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/diff', body: { leftId: 'TE-KAFKA-UNREAD-{{rand}}-{{ts}}', rightId: 'TE-KAFKA-UNREAD-B-{{rand}}-{{ts}}' },
      expected_status: 400,
      expect_json: [{ path: 'error', equals: 'left and right messages required' }, { path: 'changed', exists: false }],
      description: 'comparing two unread messages is refused',
      text: 'Ask the desk to compare two messages it has never read',
      expected: 'The desk says it needs two messages to compare.' },
    deskRecordHas('TE-KAFKA-UNREAD-{{rand}}-{{ts}}', 0, [], {
      text: 'Search the Kafka desk\'s record for this run\'s reference',
      expected: 'Nothing is found: the refused re-send did not send anything.',
    }),
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'portal', 'negative', 'error-handling'],
  dataProfile: { profile: 'adversarial', data: 'Message references unique to this run that the desk has never read.', source: 'generated at run time' },
  expected: 'All three refused with a clear reason; nothing sent or recorded.',
  commonFailureCauses: 'The desk now looks messages up somewhere else, or re-sends without a source message.',
});

/* ------------------------------------------------------------------------- */
/* 6. The Kafka desk never shows its own secrets                             */
/* ------------------------------------------------------------------------- */

C.push({
  key: 'SB-INT-KAFKA-DESK-STATUS-NEVER-SHOWS-SECRETS',
  name: 'The Kafka desk\'s health and status pages say which sign-in methods are on but never show a user name or password',
  objective: 'Confirm that the Kafka desk\'s health page and status page, which anyone who can reach the desk may open, report only whether each sign-in method is switched on, and never show a user name, a password, or an address with a sign-in inside it.',
  description: 'GET {{kafkaPortal}}/health and GET {{kafkaPortal}}/app/status answer 200 (server.mjs). auth.mjs authFeatureFlags returns on/off flags only (basic, apiKey, bearerJwt, mtls, oidc, kafkaSasl), never the SASL user or password that kafkaSaslConfig holds. Both answers carry the flags (auth.kafkaSasl is a plain true or false, not the SASL settings object), their addresses (testhub, testhub.base, redpanda.base) contain no "@" (no credentials in a URL), and neither contains the word "password".',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'The Kafka desk is running.',
  steps: [
    { action: 'request', method: 'GET', url: '{{kafkaPortal}}/health', expected_status: 200,
      expect_json: [
        { path: 'service', equals: 'kafkaportal' },
        { path: 'auth.basic', exists: true },
        { path: 'auth.kafkaSasl', exists: true },
        { path: 'auth.kafkaSasl', matches: '^(true|false)$' },
        { path: 'testhub', matches: '^[^@]*$' },
      ],
      expected_body_not_contains: 'password',
      description: 'the health page names the sign-in switches and no credentials',
      text: 'Open the Kafka desk\'s health page',
      expected: 'It says which sign-in methods are on or off, and shows no user name, no password and no address with a sign-in inside it.' },
    { action: 'request', method: 'GET', url: '{{kafkaPortal}}/app/status', expected_status: 200,
      expect_json: [
        { path: 'auth.basic', exists: true },
        { path: 'auth.kafkaSasl', exists: true },
        { path: 'defaultWire', equals: 'redpanda' },
        { path: 'testhub.base', matches: '^[^@]*$' },
        { path: 'redpanda.base', matches: '^[^@]*$' },
        { path: 'auth.kafkaSasl', matches: '^(true|false)$' },
      ],
      expected_body_not_contains: 'password',
      description: 'the status page names the sign-in switches and its addresses, with no credentials',
      text: 'Open the Kafka desk\'s status page',
      expected: 'It says which sign-in methods are on or off and which addresses it uses, and shows no user name, no password and no sign-in inside an address.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'kafka', 'portal', 'security', 'secrets'],
  dataProfile: READ_ONLY,
  expected: 'Both pages show on/off flags and plain addresses only; no credentials appear.',
  commonFailureCauses: 'A change to the desk that returns its sign-in settings, or a desk address configured with a sign-in inside it.',
});

export const SB_NEW_INT_KAFKA_CASES: CaseDef[] = tagSource(FILE, C);
