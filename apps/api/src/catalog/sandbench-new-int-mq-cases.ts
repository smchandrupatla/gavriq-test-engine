/**
 * Message queuing end to end: Sand Bench, the IBM MQ queue manager and the standalone MQ desk (gavriq-mq-desk).
 *
 * What the existing catalogue already holds for this area (not repeated here): the desk's health, readiness and
 * status, one accepted send to DEV.QUEUE.1 and its row in the desk's record, the refusal of an empty send, the
 * landing page, unknown paths (sandbench-portal-cases.ts, SB-MQ-PORTAL-*), and Sand Bench's send to DEV.QUEUE.1
 * being acknowledged by the queue manager (sandbench-event-roundtrip-cases.ts, SBE-RT-MQ-END-TO-END). None of them
 * reads a message back off a queue, because DEV.QUEUE.1 is shared and reading it consumes.
 *
 * What this file adds, each read from the source of the build under test:
 *   - the desk's receive route (gavriq-mq-desk apps/mqdesk/server.mjs, POST /app/receive): a message Sand Bench put on
 *     a queue is taken off through the desk, a desk put comes back unchanged, an empty queue answers "nothing waiting";
 *   - Sand Bench's own MQ behaviour (sbe-local-stack apps/api/src/modules/externalSystems.ts sendDummyToSystem and
 *     probeExternalSystem, delivery.ts MqAdapter / putToMq, externalSystemCheck.ts checkMq, registerExternalSystems.ts,
 *     liveOps.ts POST /api/v1/runs): a queue that does not exist, the default queue, the quick check, the remembered
 *     connection test, a test run over the queue;
 *   - the desk's record tools shared with the other desks (gavriq-mq-desk apps/desks/desk-kernel.mjs handleEnterprise):
 *     audit trail, download, search filters, "send again" draft;
 *   - the desk's refusals: content that is not a single record, a request cut off half way, a request from another
 *     website, "send again" for a message it never handled.
 *
 * The queue these cases read from is DEV.QUEUE.2, the second queue the IBM MQ developer image creates (named as
 * pre-created in sbe-local-stack sit/cases/127-data-feeder-responder-mq-round-trip.sit.ts and used in
 * tests/real-delivery-adapters.test.ts). Sand Bench and the desk talk to the same queue manager: Sand Bench's
 * SBE_MQ_REST default (docker-compose.yml) is the port the desk's own queue manager is published on.
 *
 * Why the read-back is written the way it is. Several of these cases can run at the same moment and share
 * DEV.QUEUE.2, and taking a message off a queue is final. So no case insists that its own "take" call returns its
 * own message. Instead: (1) the case takes messages off the queue until it meets its own message or the queue is
 * empty, and (2) it then looks in the desk's record, where every message taken through the desk is kept with its
 * full content, for a "received" entry carrying its own tag. Whichever call took the message, the record shows it.
 * Sends that can time out on a busy machine are repeated, so no check counts entries exactly. A case that puts a
 * message only to look at the desk's record takes one message back off in its cleanup, so the queue does not grow.
 *
 * Time: the engine ends a catalogue case at the limit of its test type (apps/worker/src/case-limit.ts; 30 seconds
 * unless the deployment raised it for integration), whatever timeoutSeconds says, so every retry window here is
 * short and a case that has to retry still finishes inside 30 seconds.
 *
 * Keys: this file was assigned the prefix SB-INT-MQ-. The authoring brief and its validator expect SB-NEW-INT-MQ-
 * for a file of this name; renaming every key is mechanical if the central registration prefers that prefix.
 *
 * Not written, because the validator for new files refuses a step that accepts a "bad gateway" answer: the desk's own
 * answer when the queue manager turns a send or a receive down (an unknown queue).
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';
import { cleanupRunFixture } from './sandbench-cleanup.js';

const FILE = 'apps/api/src/catalog/sandbench-new-int-mq-cases.ts';

export const SB_NEW_INT_MQ_SUITE: SuiteDef = {
  key: 'sb-new-int-mq',
  name: 'Message queue end to end: Sand Bench, the queue manager and the MQ desk',
  description:
    'Messages travel between Sand Bench, the message-queue manager and the MQ desk: what Sand Bench sends is read back through the desk, the desk puts and takes messages itself and keeps a record of them, and wrong requests are refused cleanly.',
  typeKey: 'mqPortalIntegration',
  category: 'qa',
};

/** The second developer queue: these cases are its only readers, so a message put there can be taken off again. */
const QUEUE = 'DEV.QUEUE.2';
/** The small baseline credit-transfer message type; each message carries a unique transaction reference. */
const MESSAGE_TYPE = 'pacs.008.001.08';

const BEARER = { authorization: 'Bearer {{token}}' };
const ADMIN_BEARER = { authorization: 'Bearer {{adminToken}}' };

const API_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{username}}', password: '{{password}}' },
  expected_status: 200,
  expect_json: [{ path: 'token', exists: true }],
  save: { token: 'token' },
  description: 'operator login',
  text: 'Sign in as the operator',
  expected: 'The sign-in is accepted.',
} as const;

// Saving, checking, sending through and deleting a connection are administrator-only (KAN-2038, KAN-1976, KAN-2439).
const ADMIN_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{admin_username}}', password: '{{admin_password}}' },
  expected_status: 200,
  expect_json: [{ path: 'token', exists: true }],
  save: { adminToken: 'token' },
  description: 'administrator login',
  text: 'Sign in as the administrator, who is the only one allowed to manage connections',
  expected: 'The sign-in is accepted.',
} as const;

const HISTORY_STAYS: NonNullable<CaseDef['atomicityNote']> = {
  reason: 'no-cleanup-endpoint',
  detail: 'Everything the case creates in Sand Bench is deleted afterwards and the message is taken off the queue again. The MQ desk\'s record of sends and receives has no delete operation, so those entries stay; each is found by a tag unique to the run.',
};

const QUEUE_RESTORED: NonNullable<CaseDef['atomicityNote']> = {
  reason: 'no-cleanup-endpoint',
  detail: 'After the checks one message is taken off the test queue, so the queue holds as many messages as before. The MQ desk\'s record of sends and receives has no delete operation, so those entries stay; each is found by a tag unique to the run.',
};

/**
 * Cleanup for a case that put one message on the test queue through the desk: take one message off again, so the queue
 * does not grow run after run. It may be another check's message (taking is first in, first out); every check here
 * allows for that. Skipped when the put never answered.
 */
function deskTakeOne() {
  return {
    action: 'request', method: 'POST', url: '{{mqPortal}}/app/receive',
    body: { queue: QUEUE },
    skip_if_missing: ['mq_put_entry'],
    expected_status: 200,
    expect_json: [{ path: 'direction', equals: 'receive' }, { path: 'queue', equals: QUEUE }],
    description: `take one message off ${QUEUE} so the queue is as it was`,
    text: 'Take one message off the test queue through the MQ desk, so the queue holds as many messages as before',
    expected: 'The desk takes a message off, or reports the queue already empty.',
  };
}

/** Save a message-queue connection that belongs to this run only. */
function saveConnection(id: string, queue: string, purpose: string) {
  return {
    action: 'request', method: 'PUT', url: `{{api}}/api/v1/external-systems/${id}`, headers: ADMIN_BEARER,
    body: { name: `TE MQ ${purpose} {{rand}}-{{ts}}`, kind: 'desk', channel: 'mq', family: 'mq', endpoint: '', queue, topic: '', headers: {}, enabled: true },
    expected_status: 200,
    expect_json: [{ path: 'id', equals: id }, { path: 'channel', equals: 'mq' }, { path: 'family', equals: 'mq' }, { path: 'queue', equals: queue }, { path: 'enabled', equals: true }],
    save: { mq_connection_id: 'id' },
    description: `save a case-owned mq connection (queue "${queue}")`,
    text: 'Save a message-queue connection for this test only',
    expected: 'The connection is saved with the queue it was given.',
    testData: `A connection whose name is unique to this run; queue: ${queue || 'none named'}.`,
  };
}

function connectionCleanup() {
  return [
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/external-systems/{{mq_connection_id}}', headers: ADMIN_BEARER,
      skip_if_missing: ['mq_connection_id'], expected_status: 200,
      description: 'delete the case-owned connection',
      text: 'Remove the connection this test saved', expected: 'The connection is removed.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems', headers: ADMIN_BEARER,
      skip_if_missing: ['mq_connection_id'], expected_status: 200,
      expected_body_not_contains: '{{mq_connection_id}}',
      description: 'verify the connection is no longer listed',
      text: 'Check that the connection is no longer listed', expected: 'The list of connections does not contain it.' },
  ];
}

/** Sand Bench sends one message through a saved connection and the queue manager acknowledges it. */
function sandbenchSend(id: string, payload: Record<string, unknown>, queue: string) {
  return {
    action: 'request', method: 'POST', url: `{{api}}/api/v1/external-systems/${id}/send`, headers: ADMIN_BEARER,
    body: { payload },
    expected_status: 200,
    expect_json: [
      { path: 'ok', equals: true },
      { path: 'family', equals: 'mq' },
      { path: 'results', min_length: 1, max_length: 1 },
      { path: 'results.0.target', equals: 'mq-desk' },
      { path: 'results.0.ok', equals: true },
      { path: 'results.0.status', equals: 'acknowledged' },
      { path: 'results.0.message', equals: queue },
    ],
    // On a busy machine the queue manager can answer later than Sand Bench's five-second budget; a person presses Send again.
    // Kept short: the engine ends an integration case after 30 seconds unless the deployment raised that limit.
    poll: { timeout_ms: 15000, interval_ms: 3000 },
    description: `send one tagged message through the connection: acknowledged, naming ${queue}`,
    text: 'Ask Sand Bench to send one message, carrying a tag unique to this run, through that connection (and again if it reports that the queue manager did not answer in time)',
    expected: `Sand Bench reports that the queue manager acknowledged the message on queue ${queue}.`,
    testData: 'One small message with a tag unique to this run.',
  };
}

/** The desk puts one message on the queue. */
function deskPut(tag: string, payload: Record<string, unknown>, extra: { headers?: Record<string, string>; save?: Record<string, string> } = {}) {
  return {
    action: 'request', method: 'POST', url: '{{mqPortal}}/app/send',
    body: { queue: QUEUE, payload, ...(extra.headers ? { headers: extra.headers } : {}) },
    expected_status: 200,
    expect_json: [
      { path: 'direction', equals: 'send' },
      { path: 'channel', equals: 'mq' },
      { path: 'queue', equals: QUEUE },
      { path: 'payload.echo', equals: tag },
      { path: 'result.via', equals: 'ibm-mq-rest' },
      { path: 'result.status', equals: 201 },
      { path: 'accepted', equals: true },
    ],
    // The entry number the desk gives the send; cleanup takes a message back off only when it is there.
    save: { mq_put_entry: 'id', ...(extra.save || {}) },
    // The desk gives the queue manager five seconds; on a busy machine the first try can run out of time.
    poll: { timeout_ms: 10000, interval_ms: 2000 },
    description: `desk /app/send to ${QUEUE}: accepted by the queue manager`,
    text: `Ask the MQ desk to put one message, carrying a tag unique to this run, on queue ${QUEUE}`,
    expected: 'The desk reports that the queue manager accepted the message.',
    testData: 'One small message with a tag unique to this run.',
  };
}

/**
 * Take messages off the queue through the desk until this run's own message comes out or the queue is empty.
 * `needle` is text only this run's message carries. An empty queue means another check running at the same moment
 * took the message; the desk's record (next step) shows it either way.
 */
function deskTake(needle: string) {
  return {
    action: 'request', method: 'POST', url: '{{mqPortal}}/app/receive',
    body: { queue: QUEUE },
    expected_status: 200,
    expect_json: [
      { path: 'direction', equals: 'receive' },
      { path: 'channel', equals: 'mq' },
      { path: 'queue', equals: QUEUE },
      { path: 'result.via', equals: 'ibm-mq-rest' },
      { path: 'payload', matches: `${needle}|^\\{\\}$` },
    ],
    poll: { timeout_ms: 8000, interval_ms: 250 },
    description: `desk /app/receive on ${QUEUE}, repeated until this run's message comes out or the queue is empty`,
    text: `Ask the MQ desk to take messages off queue ${QUEUE}, one at a time, until this run's message comes out or nothing is left`,
    expected: 'The desk hands over this run\'s message, or reports the queue empty because the message has already been taken.',
  };
}

/** The desk's record holds a "received" entry whose content carries this run's text. */
function deskRecordShowsReceived(needle: string, match: Record<string, unknown>, expected: string) {
  return {
    action: 'request', method: 'GET', url: `{{mqPortal}}/app/ledger?q=${needle}`,
    expected_status: 200,
    expect_json: [
      { path: 'data', min_length: 1 },
      { path: 'data', some: { direction: 'receive', channel: 'mq', queue: QUEUE, 'result.status': 200, ...match } },
    ],
    expected_body_contains: needle,
    poll: { timeout_ms: 5000, interval_ms: 500 },
    description: `desk /app/ledger?q=<run text> holds a receive row for ${QUEUE} carrying it`,
    text: 'Search the MQ desk\'s record for this run\'s message',
    expected,
  };
}

const C: CaseDef[] = [
  /* ----------------------------------------------------------------------- */
  /* Through the queue manager: Sand Bench puts, the desk reads              */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-INT-MQ-SENT-MESSAGE-READ-BACK',
    name: 'A message Sand Bench sends to a queue can be read back through the MQ desk',
    objective: 'Confirm that a message Sand Bench sends through a message-queue connection really lands on the queue: the queue manager acknowledges it, the message is taken off the queue through the MQ desk, and the desk\'s record shows its content exactly as Sand Bench sent it.',
    description: `The case saves its own mq connection (PUT /api/v1/external-systems/{id}, queue ${QUEUE}) and sends {tag, note} through it (POST /api/v1/external-systems/{id}/send): 200, ok true, one result mq-desk / acknowledged / message "${QUEUE}". POST {{mqPortal}}/app/receive {queue:"${QUEUE}"} is repeated until the answer's payload carries the tag or is empty. {{mqPortal}}/app/ledger?q=<tag> then holds a row with direction receive, queue ${QUEUE}, result.status 200 and payload.raw equal to the JSON text Sand Bench put (delivery.ts putToMq sends JSON.stringify of the payload). Cleanup deletes the connection.`,
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: `Sand Bench, the queue manager and the MQ desk are running and use the same queue manager; the administrator can sign in. Queue ${QUEUE} exists and nothing other than these checks reads from it.`,
    steps: [
      ADMIN_LOGIN,
      saveConnection('ext_te_int_mq_rb_{{rand}}{{ts}}', QUEUE, 'read back'),
      sandbenchSend('ext_te_int_mq_rb_{{rand}}{{ts}}', { tag: 'SB-INT-MQ-RB-{{rand}}-{{ts}}', note: 'read back through the desk' }, QUEUE),
      deskTake('SB-INT-MQ-RB-{{rand}}-{{ts}}'),
      deskRecordShowsReceived('SB-INT-MQ-RB-{{rand}}-{{ts}}',
        { 'payload.raw': '{"tag":"SB-INT-MQ-RB-{{rand}}-{{ts}}","note":"read back through the desk"}' },
        'The record holds a "received" entry from that queue whose content is exactly the message Sand Bench sent.'),
    ],
    cleanupSteps: connectionCleanup(),
    atomicityNote: HISTORY_STAYS,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'Connections (MQ) and MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'portal', 'round-trip', 'auth-required', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: 'One small message with a tag unique to this run, sent by Sand Bench and taken off the queue again.', source: 'generated at run time' },
    expected: 'Send acknowledged by the queue manager; the message taken off the queue through the desk; the desk\'s record shows it unchanged; the connection removed.',
    commonFailureCauses: `The queue manager is not running or not reachable from Sand Bench or from the desk; Sand Bench and the desk are pointed at different queue managers; queue ${QUEUE} does not exist; or something outside these checks reads from that queue.`,
    flakinessNotes: 'On an overloaded machine the queue manager can answer later than the five seconds Sand Bench and the desk allow; the send is then tried again for up to 15 seconds, inside the 30 seconds the engine gives an integration case.',
    knownWorkarounds: 'Run the case again when the machine is less busy.',
  },
  {
    key: 'SB-INT-MQ-RUN-MESSAGE-READ-BACK',
    name: 'The message of a test run sent over the message queue can be read back through the MQ desk',
    objective: 'Confirm that a test run sent through a message-queue connection delivers for real: the run reports its one message as acknowledged on the chosen queue, and a message with the same unique reference is then taken off that queue through the MQ desk.',
    description: `The case saves its own mq connection (queue ${QUEUE}). POST /api/v1/runs {messageTypeCode:${MESSAGE_TYPE}, count:1, connectionId} answers 202 with status completed, delivery.sent 1, delivery.failed 0 and results[0] channel mq / acknowledged / detail "${QUEUE}". GET /api/v1/runs/{runId}/deliveries gives the message's uetr. POST {{mqPortal}}/app/receive {queue:"${QUEUE}"} is repeated until the payload carries that uetr or is empty; {{mqPortal}}/app/ledger?q=<uetr> then holds a receive row for ${QUEUE}. Cleanup deletes the run and the connection.`,
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: `Sand Bench, the queue manager and the MQ desk are running and use the same queue manager; the operator and the administrator can sign in. The baseline message type ${MESSAGE_TYPE} is installed and queue ${QUEUE} exists.`,
    steps: [
      API_LOGIN,
      ADMIN_LOGIN,
      saveConnection('ext_te_int_mq_run_{{rand}}{{ts}}', QUEUE, 'run read back'),
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER,
        body: { messageTypeCode: MESSAGE_TYPE, count: 1, connectionId: 'ext_te_int_mq_run_{{rand}}{{ts}}', seed: 'SB-INT-MQ-RUN-{{rand}}-{{ts}}' },
        expected_status: 202,
        expect_json: [
          { path: 'accepted', equals: true },
          { path: 'status', equals: 'completed' },
          { path: 'generated', equals: 1 },
          { path: 'delivery.sent', equals: 1 },
          { path: 'delivery.failed', equals: 0 },
          { path: 'delivery.blocked', equals: 0 },
          { path: 'delivery.results.0.channel', equals: 'mq' },
          { path: 'delivery.results.0.status', equals: 'acknowledged' },
          { path: 'delivery.results.0.detail', equals: QUEUE },
          { path: 'runId', exists: true },
        ],
        save: { mq_run_id: 'runId' },
        description: 'run one message through the mq connection: a real put on the queue',
        text: 'Start a test run that sends one message through that connection',
        expected: `The run finishes and reports the message as acknowledged on queue ${QUEUE}.`,
        testData: `One ${MESSAGE_TYPE} message, generated by the application.` },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/runs/{{mq_run_id}}/deliveries', headers: BEARER,
        expected_status: 200,
        expect_json: [
          { path: 'data', min_length: 1, max_length: 1 },
          { path: 'data.0.channel', equals: 'mq' },
          { path: 'data.0.status', equals: 'acknowledged' },
          { path: 'data.0.request_payload.uetr', exists: true },
        ],
        save: { mq_reference: 'data.0.request_payload.uetr' },
        description: 'read the run\'s delivery record and keep the message\'s unique reference (uetr)',
        text: 'Open the run\'s delivery record and note the unique reference of the message it sent',
        expected: 'One acknowledged delivery is listed, with the message\'s unique reference.' },
      deskTake('{{mq_reference}}'),
      deskRecordShowsReceived('{{mq_reference}}', {},
        'The record holds a "received" entry from that queue carrying the run\'s unique reference.'),
    ],
    cleanupSteps: [...cleanupRunFixture('mq_run_id'), ...connectionCleanup()],
    atomicityNote: HISTORY_STAYS,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'Test runs (MQ) and MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'portal', 'round-trip', 'runs', 'auth-required', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: `One disposable ${MESSAGE_TYPE} message generated by Sand Bench, put on the queue by the run and taken off again.`, source: 'generated at run time' },
    expected: 'Run acknowledged on the queue; a message with the run\'s reference taken off the queue through the desk; run and connection removed.',
    commonFailureCauses: `The queue manager is not running or not reachable from Sand Bench (the run then reports the message as simulated or failed), queue ${QUEUE} does not exist, or the desk reads a different queue manager.`,
    flakinessNotes: 'On an overloaded machine the queue manager can answer later than Sand Bench\'s five-second budget, and the run then reports a failed delivery.',
    knownWorkarounds: 'Run the case again when the machine is less busy.',
  },

  /* ----------------------------------------------------------------------- */
  /* Through the queue manager: the desk puts and reads                      */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-INT-MQ-DESK-PUT-GET-UNCHANGED',
    name: 'A message put on a queue through the MQ desk comes back unchanged when it is taken off',
    objective: 'Confirm the MQ desk can both put a message on a queue and take it off again, and that the message that comes off is, character for character, the one that went on, including its amount and currency.',
    description: `POST {{mqPortal}}/app/send {queue:"${QUEUE}", payload:{echo:<tag>, amount:125.5, currency:"EUR"}} answers 200 with accepted true and result.status 201. POST {{mqPortal}}/app/receive {queue:"${QUEUE}"} is repeated until the payload carries the tag or is empty. {{mqPortal}}/app/ledger?q=<tag> then holds the send row (payload.echo = tag) and a receive row whose payload.raw is exactly the JSON text of the payload that was sent.`,
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: `The MQ desk and its queue manager are running. Queue ${QUEUE} exists and nothing other than these checks reads from it.`,
    steps: [
      deskPut('SB-INT-MQ-PG-{{rand}}-{{ts}}', { echo: 'SB-INT-MQ-PG-{{rand}}-{{ts}}', amount: 125.5, currency: 'EUR' }),
      deskTake('SB-INT-MQ-PG-{{rand}}-{{ts}}'),
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/ledger?q=SB-INT-MQ-PG-{{rand}}-{{ts}}', expected_status: 200,
        expect_json: [
          { path: 'data', min_length: 2 },
          { path: 'data', some: { direction: 'send', queue: QUEUE, 'payload.echo': 'SB-INT-MQ-PG-{{rand}}-{{ts}}', 'payload.amount': 125.5, 'result.status': 201 } },
          { path: 'data', some: { direction: 'receive', queue: QUEUE, 'result.status': 200, 'payload.raw': '{"echo":"SB-INT-MQ-PG-{{rand}}-{{ts}}","amount":125.5,"currency":"EUR"}' } },
        ],
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'desk /app/ledger?q=<tag> holds the send row and a receive row with the same content',
        text: 'Search the MQ desk\'s record for this run\'s tag',
        expected: 'The record holds the send and a "received" entry whose content is exactly what was sent.' },
    ],
    atomicityNote: HISTORY_STAYS,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'portal', 'round-trip', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: 'One small message with a tag unique to this run, an amount and a currency.', source: 'generated at run time' },
    expected: 'The put is accepted, the message is taken off the queue, and the record shows the content that came off equal to the content that went on.',
    commonFailureCauses: `The queue manager is not running or not reachable from the desk, queue ${QUEUE} does not exist, or something outside these checks reads from that queue.`,
    flakinessNotes: 'On an overloaded machine the queue manager can answer later than the desk\'s five-second budget; the put is then tried again for up to 10 seconds, inside the 30 seconds the engine gives an integration case.',
    knownWorkarounds: 'Run the case again when the machine is less busy.',
  },
  {
    key: 'SB-INT-MQ-DESK-EMPTY-QUEUE',
    name: 'Reading an empty queue through the MQ desk says nothing is waiting',
    objective: 'Confirm that asking the MQ desk for a message when the queue has none is answered calmly: the desk says the queue is empty and that nothing was received, instead of failing or inventing a message.',
    description: `POST {{mqPortal}}/app/receive {queue:"${QUEUE}"} is repeated (each call takes one waiting message off) until the answer is the empty one: 200 with received false, empty true, result.status 204 and no payload.raw. {{mqPortal}}/app/log then lists a receive row for ${QUEUE} marked result.empty true.`,
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: `The MQ desk and its queue manager are running. Queue ${QUEUE} exists and nothing other than these checks reads from it.`,
    steps: [
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/receive', body: { queue: QUEUE },
        expected_status: 200,
        expect_json: [
          { path: 'direction', equals: 'receive' },
          { path: 'queue', equals: QUEUE },
          { path: 'received', equals: false },
          { path: 'empty', equals: true },
          { path: 'result.via', equals: 'ibm-mq-rest' },
          { path: 'result.status', equals: 204 },
          { path: 'payload.raw', exists: false },
          { path: 'error', exists: false },
        ],
        // Half-second pace: the desk's audit trail shows only its latest 80 entries, which other checks of this suite read.
        poll: { timeout_ms: 20000, interval_ms: 500 },
        description: `desk /app/receive on ${QUEUE}, repeated until the queue is empty: received false, empty true`,
        text: `Ask the MQ desk to take messages off queue ${QUEUE} until none is left`,
        expected: 'Once the queue is empty the desk answers successfully, says the queue is empty and that nothing was received, and hands over no content.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/log', expected_status: 200,
        expect_json: [{ path: 'data', some: { direction: 'receive', queue: QUEUE, 'result.empty': true, 'result.status': 204 } }],
        description: 'desk /app/log lists the empty read as empty',
        text: 'Open the MQ desk\'s recent-activity list',
        expected: 'The list shows a read of that queue marked as empty.' },
    ],
    atomicityNote: {
      reason: 'no-cleanup-endpoint',
      detail: 'The case creates nothing; it takes whatever is waiting off the test queue, which the other cases of this suite allow for, and the MQ desk\'s record of those reads has no delete operation.',
    },
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'portal', 'empty-state', 'needs-broker'],
    dataProfile: { profile: 'none (reads only)', data: 'No message is sent; whatever is waiting on the test queue is taken off.', source: 'n/a' },
    expected: 'An empty queue is reported as empty, with nothing received and no error.',
    commonFailureCauses: `The queue manager is not running or not reachable from the desk, queue ${QUEUE} does not exist, or something keeps putting messages on that queue faster than they are taken off.`,
  },

  /* ----------------------------------------------------------------------- */
  /* Sand Bench's own handling of a message-queue connection                 */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-INT-MQ-UNKNOWN-QUEUE-REPORTED',
    name: 'Sand Bench reports a failed send when the queue of a connection does not exist',
    objective: 'Confirm Sand Bench is honest when the queue manager turns a message down: a send through a connection whose queue does not exist is reported as failed, with the reason, and never as acknowledged.',
    description: 'The case saves its own mq connection whose queue is SB.INT.MQ.NO.SUCH.QUEUE, then POST /api/v1/external-systems/{id}/send {payload:{tag}} answers 200 with ok false and one result: mq-desk, ok false, status "failed", message beginning "mq put rejected" (delivery.ts putToMq: any answer from the queue manager outside 200-299). The word "acknowledged" is nowhere in the answer. Cleanup deletes the connection.',
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench, the queue manager and the MQ desk are running; the administrator can sign in. The queue manager has no queue called SB.INT.MQ.NO.SUCH.QUEUE.',
    steps: [
      ADMIN_LOGIN,
      saveConnection('ext_te_int_mq_nq_{{rand}}{{ts}}', 'SB.INT.MQ.NO.SUCH.QUEUE', 'no such queue'),
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/ext_te_int_mq_nq_{{rand}}{{ts}}/send', headers: ADMIN_BEARER,
        body: { payload: { tag: 'SB-INT-MQ-NQ-{{rand}}-{{ts}}', note: 'sent to a queue that does not exist' } },
        expected_status: 200,
        expect_json: [
          { path: 'ok', equals: false },
          { path: 'family', equals: 'mq' },
          { path: 'results', min_length: 1, max_length: 1 },
          { path: 'results.0.target', equals: 'mq-desk' },
          { path: 'results.0.ok', equals: false },
          { path: 'results.0.status', equals: 'failed' },
          { path: 'results.0.message', contains: 'mq put rejected' },
        ],
        expected_body_not_contains: 'acknowledged',
        // "queue manager unreachable: timed out" on a busy machine is a different answer; a person presses Send again.
        poll: { timeout_ms: 15000, interval_ms: 3000 },
        description: 'send through the connection: the queue manager rejects the put and Sand Bench says so',
        text: 'Ask Sand Bench to send one message through that connection',
        expected: 'Sand Bench reports the send as failed and says the queue manager rejected the message; it does not report it as acknowledged.',
        testData: 'One small message with a tag unique to this run.' },
    ],
    cleanupSteps: connectionCleanup(),
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'Connections (MQ)', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'negative', 'error-handling', 'auth-required', 'needs-broker'],
    dataProfile: { profile: 'adversarial', data: 'A connection that names a queue the queue manager does not have, and one small tagged message.', source: 'generated at run time' },
    expected: 'The send is reported as failed with the queue manager\'s rejection as the reason; the connection is removed.',
    commonFailureCauses: 'The queue manager is not running or not reachable from Sand Bench (the reason then reads "queue manager unreachable"), or the MQ desk is down (Sand Bench checks the desk before it sends).',
  },
  {
    key: 'SB-INT-MQ-NO-QUEUE-USES-DEFAULT',
    name: 'A connection with no queue named sends to the standard queue and says so',
    objective: 'Confirm that a message-queue connection saved without a queue name still delivers: Sand Bench sends to the standard queue this installation is set up with, and its answer names that queue so the sender knows where the message went.',
    description: 'The case saves its own mq connection with an empty queue, then POST /api/v1/external-systems/{id}/send {payload:{tag}} answers 200 with ok true and one result: mq-desk, acknowledged, message "DEV.QUEUE.1" (delivery.ts MqAdapter: target.queue, else the configured default queue SBE_MQ_QUEUE, which docker-compose.yml sets to DEV.QUEUE.1). Cleanup deletes the connection and takes one message off DEV.QUEUE.1 through {{mqPortal}}/app/receive so the shared queue does not grow (DEV.QUEUE.1 cannot be read back selectively: a take returns the oldest message).',
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench, the queue manager and the MQ desk are running; the administrator can sign in. The installation\'s standard queue is DEV.QUEUE.1.',
    steps: [
      ADMIN_LOGIN,
      saveConnection('ext_te_int_mq_dq_{{rand}}{{ts}}', '', 'default queue'),
      { ...sandbenchSend('ext_te_int_mq_dq_{{rand}}{{ts}}', { tag: 'SB-INT-MQ-DQ-{{rand}}-{{ts}}', note: 'sent with no queue named' }, 'DEV.QUEUE.1'),
        save: { mq_default_sent: 'results.0.message' } },
    ],
    cleanupSteps: [
      ...connectionCleanup(),
      // Keep the shared standard queue from growing run after run: take one message back off it. It is the oldest
      // message, not necessarily this one; no case in the catalogue reads that queue's content.
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/receive', body: { queue: 'DEV.QUEUE.1' },
        skip_if_missing: ['mq_default_sent'], expected_status: 200,
        expect_json: [{ path: 'direction', equals: 'receive' }, { path: 'queue', equals: 'DEV.QUEUE.1' }],
        description: 'take one message off DEV.QUEUE.1 so the standard queue is as deep as before',
        text: 'Take one message off the standard queue through the MQ desk, so the queue holds as many messages as before',
        expected: 'The desk takes a message off, or reports the queue already empty.' },
    ],
    atomicityNote: {
      reason: 'no-cleanup-endpoint',
      detail: 'The connection is deleted afterwards, and one message is taken back off the shared standard queue so it holds as many messages as before (the oldest one, since a queue hands out its oldest message first). The MQ desk\'s record of that read has no delete operation.',
    },
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'Connections (MQ)', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'defaults', 'auth-required', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: 'A connection with no queue named, and one small message with a tag unique to this run.', source: 'generated at run time' },
    expected: 'The send is acknowledged and the answer names the standard queue DEV.QUEUE.1; the connection is removed and one message is taken back off that queue.',
    commonFailureCauses: 'The queue manager is not running or not reachable from Sand Bench, or the installation was set up with a different standard queue.',
    flakinessNotes: 'On an overloaded machine the queue manager can answer later than Sand Bench\'s five-second budget; the send is then tried again for up to 15 seconds, inside the 30 seconds the engine gives an integration case.',
    knownWorkarounds: 'Run the case again when the machine is less busy.',
  },
  {
    key: 'SB-INT-MQ-QUICK-CHECK-FINDS-DESK',
    name: 'The quick check of a message-queue connection finds the MQ desk and does not claim a delivery',
    objective: 'Confirm the quick check of a message-queue connection looks at the right place and stays honest: it reports that the MQ desk answered and that a queue manager is set up, names the queue the connection points at, and does not claim that a message was sent.',
    description: `The case saves its own mq connection (queue ${QUEUE}), then POST /api/v1/external-systems/{id}/probe answers 200 with system = the id, family mq, channel mq, destination "${QUEUE}", deskConfigured true, deskOk true, transportConfigured true, transportVerified false and one result: name "mq-desk", ok true, status 200, url ending /health (externalSystems.ts probeExternalSystem: one GET of the desk's /health within 1.5 seconds). Cleanup deletes the connection.`,
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench and the MQ desk are running and Sand Bench is set up with the desk\'s address and a queue manager address; the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      saveConnection('ext_te_int_mq_qc_{{rand}}{{ts}}', QUEUE, 'quick check'),
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/ext_te_int_mq_qc_{{rand}}{{ts}}/probe', headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [
          { path: 'system', equals: 'ext_te_int_mq_qc_{{rand}}{{ts}}' },
          { path: 'family', equals: 'mq' },
          { path: 'channel', equals: 'mq' },
          { path: 'destination', equals: QUEUE },
          { path: 'deskConfigured', equals: true },
          { path: 'deskOk', equals: true },
          { path: 'transportConfigured', equals: true },
          { path: 'transportVerified', equals: false },
          { path: 'results', min_length: 1, max_length: 1 },
          { path: 'results.0.name', equals: 'mq-desk' },
          { path: 'results.0.ok', equals: true },
          { path: 'results.0.status', equals: 200 },
          { path: 'results.0.url', matches: '/health$' },
        ],
        // The check gives the desk a second and a half to answer; on a busy machine the first try can run out of time.
        poll: { timeout_ms: 10000, interval_ms: 2000 },
        description: 'probe the connection: the MQ desk answers its health check; no delivery is claimed',
        text: 'Ask Sand Bench to run its quick check on that connection',
        expected: 'Sand Bench reports that the MQ desk answered, that a queue manager is set up, names the connection\'s queue, and does not say a message was delivered.' },
    ],
    cleanupSteps: connectionCleanup(),
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'Connections (MQ)', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'portal', 'connectivity', 'auth-required'],
    dataProfile: { profile: 'synthetic', data: 'A connection whose name is unique to this run; no message is sent.', source: 'generated at run time' },
    expected: 'The quick check finds the MQ desk healthy, reports a queue manager as set up, and claims no delivery; the connection is removed.',
    commonFailureCauses: 'The MQ desk is not running, Sand Bench is set up with a wrong address for the desk, or no queue manager address is set up in Sand Bench.',
  },
  {
    key: 'SB-INT-MQ-CONNECTION-TEST-REMEMBERED',
    name: 'Testing a message-queue connection gives a clear verdict and Sand Bench remembers it',
    objective: 'Confirm that testing a message-queue connection ends in a plain verdict about the queue manager, passed or failed and never "not tried", that the sentence shown names only the machine and no sign-in details, and that Sand Bench shows the same verdict when the last test is looked up afterwards.',
    description: 'POST /api/v1/external-systems/ext_core/test (the built-in "Dummy core banking" connection, channel mq) answers 200 with data.systemId ext_core, family mq, status passed or failed, a first step named "Address is allowed" and a summary of the form "The MQ broker at <host> answered." or "The MQ broker at <host> could not be reached." with no "@" in the host (externalSystemCheck.ts checkMq and reach; not_checked only when no queue manager address is set). GET /api/v1/external-systems/ext_core/last-test then returns the same status and summary. The built-in connection is used because the remembered result is kept per connection and is not removed when a connection is deleted.',
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench is running and set up with a queue manager address; the administrator can sign in. The built-in connection "Dummy core banking" is still a message-queue connection.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/ext_core/test', headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [
          { path: 'data.systemId', equals: 'ext_core' },
          { path: 'data.family', equals: 'mq' },
          { path: 'data.status', matches: '^(passed|failed)$' },
          { path: 'data.summary', matches: '^The MQ broker at [^\\s@]+ (answered|could not be reached)\\.$' },
          { path: 'data.steps', min_length: 1 },
          { path: 'data.steps.0.name', equals: 'Address is allowed' },
          { path: 'data.checkedAt', exists: true },
        ],
        save: { mq_check_status: 'data.status', mq_check_summary: 'data.summary' },
        description: 'test the built-in mq connection: a passed or failed verdict in plain words',
        text: 'Ask Sand Bench to test the built-in message-queue connection',
        expected: 'Sand Bench answers with a verdict of passed or failed and one sentence that names the queue manager\'s machine and nothing secret.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/ext_core/last-test', headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [
          { path: 'data.systemId', equals: 'ext_core' },
          { path: 'data.family', equals: 'mq' },
          { path: 'data.status', equals: '{{mq_check_status}}' },
          { path: 'data.summary', equals: '{{mq_check_summary}}' },
        ],
        description: 'the last test of that connection is remembered with the same verdict',
        text: 'Look up the last test of that connection',
        expected: 'Sand Bench shows the same verdict and the same sentence as the test just made.' },
    ],
    atomicityNote: {
      reason: 'no-cleanup-endpoint',
      detail: 'The remembered result of a connection test has no delete operation; the case uses the built-in connection, so every run overwrites the same single entry instead of adding one.',
    },
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'Connections (MQ)', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'connectivity', 'connection-test', 'auth-required'],
    dataProfile: { profile: 'baseline', data: 'The built-in "Dummy core banking" message-queue connection; no message is sent.', source: 'installed with the application' },
    expected: 'A passed or failed verdict in plain words, remembered unchanged.',
    commonFailureCauses: 'No queue manager address is set up in Sand Bench (the verdict is then "not tried"), or the built-in connection was changed to another kind of connection.',
  },

  /* ----------------------------------------------------------------------- */
  /* The desk's record of what it sent                                       */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-INT-MQ-DESK-AUDIT-TRAIL',
    name: 'The MQ desk writes each send into its audit trail under the sender\'s own reference',
    objective: 'Confirm that a message sent through the MQ desk leaves an entry in the desk\'s audit trail that says it was a send, names the queue, and carries the reference the sender gave the message, so a send can be traced afterwards.',
    description: `POST {{mqPortal}}/app/send {queue:"${QUEUE}", payload:{echo:<tag>}, headers:{"x-sandbench-message-id":<tag>}} answers 200 and echoes the header. GET {{mqPortal}}/app/audit (latest 80 entries) then holds an entry with action send, destination ${QUEUE} and correlationId = the tag (desk-kernel.mjs record: correlationId is the x-sandbench-message-id header when present). Cleanup takes one message off the queue (POST /app/receive) so its depth is as before.`,
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: `The MQ desk and its queue manager are running. Queue ${QUEUE} exists.`,
    steps: [
      { ...deskPut('SB-INT-MQ-AUD-{{rand}}-{{ts}}', { echo: 'SB-INT-MQ-AUD-{{rand}}-{{ts}}' }, { headers: { 'x-sandbench-message-id': 'SB-INT-MQ-AUD-{{rand}}-{{ts}}' } }),
        text: `Ask the MQ desk to put one message on queue ${QUEUE}, giving the message a reference unique to this run`,
        testData: 'One small message; its reference is a tag unique to this run.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/audit', expected_status: 200,
        expect_json: [{ path: 'data', some: { action: 'send', destination: QUEUE, correlationId: 'SB-INT-MQ-AUD-{{rand}}-{{ts}}' } }],
        expected_body_contains: '"actor"',
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'desk /app/audit holds a send entry for the queue under the message\'s own reference',
        text: 'Open the MQ desk\'s audit trail',
        expected: 'The trail holds an entry saying a message was sent to that queue, under the reference given to the message, and its entries name who acted.' },
    ],
    cleanupSteps: [deskTakeOne()],
    atomicityNote: QUEUE_RESTORED,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'portal', 'audit', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: 'One small message with a tag unique to this run as its reference.', source: 'generated at run time' },
    expected: 'The audit trail names the send, the queue and the message\'s own reference; afterwards one message is taken off the test queue so it holds as many as before.',
    commonFailureCauses: `The queue manager is not running or not reachable from the desk, or queue ${QUEUE} does not exist.`,
  },
  {
    key: 'SB-INT-MQ-DESK-RECORD-DOWNLOAD',
    name: 'The MQ desk\'s record can be downloaded as a spreadsheet file that lists a send',
    objective: 'Confirm the MQ desk\'s record can be taken away as a file a spreadsheet opens: the download carries the column headings, one line for the message just sent with its queue and content, and only the headings when the search matches nothing.',
    description: `After POST {{mqPortal}}/app/send {queue:"${QUEUE}", payload:{echo:<tag>}}: GET {{mqPortal}}/app/export.csv?q=<tag> answers 200 as text/csv with content-disposition "attachment; filename=desk-ledger.csv"; the body contains ",send,mq,${QUEUE}," and, in a second read, the payload column with the tag (quotes doubled, as CSV writes them). GET /app/export.csv?q=<tag>-NONE returns the heading line "id,at,actor,direction,channel,destination,latencyMs,payload" and no send line (desk-kernel.mjs toCsv). Cleanup takes one message off the queue (POST /app/receive) so its depth is as before.`,
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: `The MQ desk and its queue manager are running. Queue ${QUEUE} exists.`,
    steps: [
      deskPut('SB-INT-MQ-CSV-{{rand}}-{{ts}}', { echo: 'SB-INT-MQ-CSV-{{rand}}-{{ts}}' }),
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/export.csv?q=SB-INT-MQ-CSV-{{rand}}-{{ts}}', expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: 'text/csv' }, { name: 'content-disposition', contains: 'desk-ledger.csv' }],
        expected_body_contains: `,send,mq,${QUEUE},`,
        description: 'desk /app/export.csv?q=<tag>: a CSV download with a send line for the queue',
        text: 'Download the MQ desk\'s record, narrowed to this run\'s tag',
        expected: 'The desk hands over a spreadsheet file named desk-ledger.csv with a line for a send to that queue.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/export.csv?q=SB-INT-MQ-CSV-{{rand}}-{{ts}}', expected_status: 200,
        expected_body_contains: '""echo"":""SB-INT-MQ-CSV-{{rand}}-{{ts}}""',
        description: 'the same download carries the message content with this run\'s tag',
        text: 'Download the same file again and look at the content column',
        expected: 'The line carries the content of the message, with this run\'s tag.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/export.csv?q=SB-INT-MQ-CSV-{{rand}}-{{ts}}-NONE', expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: 'text/csv' }],
        expected_body_contains: 'id,at,actor,direction,channel,destination,latencyMs,payload',
        expected_body_not_contains: ',send,',
        description: 'a download narrowed to nothing has the heading line only',
        text: 'Download the record narrowed to a text that matches nothing',
        expected: 'The file has its column headings and no message lines.' },
    ],
    cleanupSteps: [deskTakeOne()],
    atomicityNote: QUEUE_RESTORED,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'portal', 'export', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: 'One small message with a tag unique to this run.', source: 'generated at run time' },
    expected: 'The download is a spreadsheet file with headings and the send; an empty search gives headings only; afterwards one message is taken off the test queue so it holds as many as before.',
    commonFailureCauses: `The queue manager is not running or not reachable from the desk, or queue ${QUEUE} does not exist.`,
  },
  {
    key: 'SB-INT-MQ-DESK-RECORD-SEARCH',
    name: 'The MQ desk\'s record can be narrowed by channel, by header and by time',
    objective: 'Confirm the search of the MQ desk\'s record really narrows: a message just sent is found under its own channel and by the header it carried, and is left out when the search asks for another channel or for a time that has not come yet.',
    description: `After POST {{mqPortal}}/app/send {queue:"${QUEUE}", payload:{echo:<tag>}, headers:{"x-sb-int-mq-run":<tag>}}: GET /app/ledger?q=<tag>&channel=mq holds the send row; ?q=<tag>&channel=kafka is empty; ?header=<tag> holds only rows whose headers carry the tag, the send first; ?q=<tag>&from=2999-01-01T00:00:00Z is empty (desk-kernel.mjs filterLedger). Cleanup takes one message off the queue (POST /app/receive) so its depth is as before.`,
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: `The MQ desk and its queue manager are running. Queue ${QUEUE} exists.`,
    steps: [
      { ...deskPut('SB-INT-MQ-FIND-{{rand}}-{{ts}}', { echo: 'SB-INT-MQ-FIND-{{rand}}-{{ts}}' }, { headers: { 'x-sb-int-mq-run': 'SB-INT-MQ-FIND-{{rand}}-{{ts}}' } }),
        text: `Ask the MQ desk to put one message on queue ${QUEUE}, with a header that carries a tag unique to this run`,
        testData: 'One small message; its tag is in the content and in one header.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/ledger?q=SB-INT-MQ-FIND-{{rand}}-{{ts}}&channel=mq', expected_status: 200,
        expect_json: [{ path: 'data', some: { direction: 'send', channel: 'mq', queue: QUEUE, 'payload.echo': 'SB-INT-MQ-FIND-{{rand}}-{{ts}}' } }],
        description: 'ledger narrowed to channel mq holds the send',
        text: 'Search the record for this run\'s tag within the message-queue channel',
        expected: 'The send is found.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/ledger?q=SB-INT-MQ-FIND-{{rand}}-{{ts}}&channel=kafka', expected_status: 200,
        expect_json: [{ path: 'data', max_length: 0 }, { path: 'error', exists: false }],
        description: 'ledger narrowed to another channel is empty',
        text: 'Search for the same tag within a different channel',
        expected: 'Nothing is found.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/ledger?header=SB-INT-MQ-FIND-{{rand}}-{{ts}}', expected_status: 200,
        expect_json: [
          { path: 'data', min_length: 1 },
          { path: 'data.0.direction', equals: 'send' },
          { path: 'data.0.headers.x-sb-int-mq-run', equals: 'SB-INT-MQ-FIND-{{rand}}-{{ts}}' },
        ],
        description: 'ledger narrowed by header value holds the send',
        text: 'Search the record by the header the message carried',
        expected: 'The send is found, with that header.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/ledger?q=SB-INT-MQ-FIND-{{rand}}-{{ts}}&from=2999-01-01T00:00:00Z', expected_status: 200,
        expect_json: [{ path: 'data', max_length: 0 }, { path: 'error', exists: false }],
        description: 'ledger narrowed to a time far in the future is empty',
        text: 'Search for the same tag, but only from a date far in the future',
        expected: 'Nothing is found.' },
    ],
    cleanupSteps: [deskTakeOne()],
    atomicityNote: QUEUE_RESTORED,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'portal', 'search', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: 'One small message with a tag unique to this run in its content and in one header.', source: 'generated at run time' },
    expected: 'The send is found by channel and by header, and left out for another channel and for a future time; afterwards one message is taken off the test queue so it holds as many as before.',
    commonFailureCauses: `The queue manager is not running or not reachable from the desk, or queue ${QUEUE} does not exist.`,
  },
  {
    key: 'SB-INT-MQ-DESK-SEND-AGAIN-DRAFT',
    name: 'The MQ desk offers an earlier message again as a draft for a new send',
    objective: 'Confirm that a message already sent through the MQ desk can be picked up again from the desk\'s record: the desk hands back a draft with the same content and the same queue, and finds the original entry when asked to send it again.',
    description: `POST {{mqPortal}}/app/send {queue:"${QUEUE}", payload:{echo:<tag>, amount:42}} answers 200 with the stored row; its id is kept. POST /app/duplicate {id} answers 200 with draft.queue ${QUEUE}, draft.payload.echo = tag and draft.payload.amount 42. POST /app/retry {id} answers 200 with replay true and row.id = the id (desk-kernel.mjs handleEnterprise; neither route puts a message on the queue). Cleanup takes one message off the queue (POST /app/receive) so its depth is as before.`,
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: `The MQ desk and its queue manager are running. Queue ${QUEUE} exists.`,
    steps: [
      deskPut('SB-INT-MQ-AGAIN-{{rand}}-{{ts}}', { echo: 'SB-INT-MQ-AGAIN-{{rand}}-{{ts}}', amount: 42 }, { save: { mq_desk_entry: 'id' } }),
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/duplicate', body: { id: '{{mq_desk_entry}}' }, expected_status: 200,
        expect_json: [
          { path: 'draft.queue', equals: QUEUE },
          { path: 'draft.payload.echo', equals: 'SB-INT-MQ-AGAIN-{{rand}}-{{ts}}' },
          { path: 'draft.payload.amount', equals: 42 },
        ],
        description: 'desk /app/duplicate {id}: a draft with the same queue and content',
        text: 'Ask the MQ desk for a copy of that message as a draft',
        expected: 'The desk hands back a draft with the same queue and the same content.' },
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/retry', body: { id: '{{mq_desk_entry}}' }, expected_status: 200,
        expect_json: [
          { path: 'replay', equals: true },
          { path: 'row.id', equals: '{{mq_desk_entry}}' },
          { path: 'row.direction', equals: 'send' },
          { path: 'row.payload.echo', equals: 'SB-INT-MQ-AGAIN-{{rand}}-{{ts}}' },
        ],
        description: 'desk /app/retry {id}: the original entry is found and offered for sending again',
        text: 'Ask the MQ desk to send that message again',
        expected: 'The desk finds the original entry and offers it for sending again.' },
    ],
    cleanupSteps: [deskTakeOne()],
    atomicityNote: QUEUE_RESTORED,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'portal', 'resend', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: 'One small message with a tag unique to this run and an amount.', source: 'generated at run time' },
    expected: 'The desk returns a draft equal to the earlier message and finds the original for sending again; afterwards one message is taken off the test queue so it holds as many as before.',
    commonFailureCauses: `The queue manager is not running or not reachable from the desk, or queue ${QUEUE} does not exist.`,
  },

  /* ----------------------------------------------------------------------- */
  /* The desk's refusals (no queue manager needed)                           */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-INT-MQ-DESK-NOT-A-RECORD-REFUSED',
    name: 'The MQ desk refuses a message that is a list or plain text and records nothing',
    objective: 'Confirm the MQ desk only sends a message that is a single record: content given as a list, or as plain text, is refused with a clear reason, nothing goes to the queue and nothing appears in the desk\'s record.',
    description: `POST {{mqPortal}}/app/send {queue:"${QUEUE}", payload:[<tag>, "second item"]} and then {payload:"<tag> as plain text"} each answer 422 {"error":"payload must be a JSON object"}, as JSON, with no stored-message fields (server.mjs refuses before it calls the queue manager or writes a row). GET {{mqPortal}}/app/ledger?q=<tag> is then empty.`,
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The MQ desk is running.',
    steps: [
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/send', body: { queue: QUEUE, payload: ['SB-INT-MQ-LIST-{{rand}}-{{ts}}', 'second item'] },
        expected_status: 422,
        expect_json: [{ path: 'error', equals: 'payload must be a JSON object' }, { path: 'accepted', exists: false }, { path: 'id', exists: false }],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expected_body_not_contains: '    at ',
        description: 'send with a list as content: refused with a clear reason',
        text: 'Ask the MQ desk to send content that is a list of two items',
        expected: 'The desk refuses it and says the content must be a single record; nothing is stored.',
        testData: 'A list of two short texts, the first carrying a tag unique to this run.' },
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/send', body: { queue: QUEUE, payload: 'SB-INT-MQ-LIST-{{rand}}-{{ts}} as plain text' },
        expected_status: 422,
        expect_json: [{ path: 'error', equals: 'payload must be a JSON object' }, { path: 'accepted', exists: false }, { path: 'id', exists: false }],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expected_body_not_contains: '    at ',
        description: 'send with plain text as content: refused with the same reason',
        text: 'Ask the MQ desk to send content that is one line of plain text',
        expected: 'The desk refuses it for the same reason.',
        testData: 'One line of text carrying the same tag.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/ledger?q=SB-INT-MQ-LIST-{{rand}}-{{ts}}', expected_status: 200,
        expect_json: [{ path: 'data', max_length: 0 }, { path: 'error', exists: false }],
        description: 'the desk\'s record holds nothing with this run\'s tag',
        text: 'Search the MQ desk\'s record for this run\'s tag',
        expected: 'Nothing is found: the refused content was neither sent nor recorded.' },
    ],
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'portal', 'negative', 'error-handling'],
    dataProfile: { profile: 'adversarial', data: 'Content that is a list, then content that is plain text, each carrying a tag unique to this run.', source: 'generated at run time' },
    expected: 'Both sends are refused with a clear reason and leave no trace in the record.',
    commonFailureCauses: 'The MQ desk is not running.',
  },
  {
    key: 'SB-INT-MQ-DESK-BROKEN-REQUEST-REFUSED',
    name: 'The MQ desk refuses a request that is cut off half way and touches nothing',
    objective: 'Confirm that a request to the MQ desk that arrives cut off half way is turned down as invalid, with a reason and without internal error details, whether it asked to put a message on a queue or to take one off, and that nothing is recorded.',
    description: 'POST {{mqPortal}}/app/send and POST {{mqPortal}}/app/receive, each with a body that stops in the middle of its JSON text, answer 400 with an error message, as JSON, with no stack trace (server.mjs readJson fails before any call to the queue manager). GET {{mqPortal}}/app/ledger?q=SB-INT-MQ-BROKEN-REQUEST, the marker inside the cut-off body, is empty.',
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The MQ desk is running.',
    steps: [
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/send', body_raw: '{"queue":"DEV.QUEUE.2","payload":{"echo":"SB-INT-MQ-BROKEN-REQUEST"',
        expected_status: 400,
        expect_json: [{ path: 'error', exists: true }, { path: 'error', min_length: 5 }, { path: 'stack', exists: false }, { path: 'accepted', exists: false }],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expected_body_not_contains: '    at ',
        description: 'send with a cut-off body: rejected as invalid, with a reason and no stack trace',
        text: 'Send the MQ desk a request to put a message on a queue, cut off before its end',
        expected: 'The desk rejects the request as invalid, gives a reason, and shows no internal error details.',
        testData: 'A request body that stops in the middle.' },
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/receive', body_raw: '{"queue":"DEV.QUEUE.2","note":"SB-INT-MQ-BROKEN-REQUEST"',
        expected_status: 400,
        expect_json: [{ path: 'error', exists: true }, { path: 'error', min_length: 5 }, { path: 'stack', exists: false }, { path: 'received', exists: false }],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expected_body_not_contains: '    at ',
        description: 'receive with a cut-off body: rejected the same way, before any message is taken',
        text: 'Send the MQ desk a request to take a message off a queue, cut off before its end',
        expected: 'The desk rejects the request as invalid in the same way and takes no message.',
        testData: 'A request body that stops in the middle.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/ledger?q=SB-INT-MQ-BROKEN-REQUEST', expected_status: 200,
        expect_json: [{ path: 'data', max_length: 0 }, { path: 'error', exists: false }],
        description: 'the desk\'s record holds nothing from the cut-off requests',
        text: 'Search the MQ desk\'s record for the marker the cut-off requests carried',
        expected: 'Nothing is found.' },
    ],
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'portal', 'negative', 'error-handling'],
    dataProfile: { profile: 'adversarial', data: 'Two request bodies that stop in the middle of their text.', source: 'inline' },
    expected: 'Both cut-off requests are rejected as invalid with a reason; nothing is sent, taken or recorded.',
    commonFailureCauses: 'The MQ desk is not running.',
  },
  {
    key: 'SB-INT-MQ-DESK-OTHER-SITE-REFUSED',
    name: 'The MQ desk refuses requests that come from another website',
    objective: 'Confirm the MQ desk cannot be driven from a web page it does not trust: a read, a send and the browser\'s advance permission check that say they come from another website are all refused, and the refused send leaves nothing in the desk\'s record.',
    description: 'With the header Origin: https://sb-int-mq-untrusted.example, GET {{mqPortal}}/app/log, POST {{mqPortal}}/app/send {payload:{echo:<tag>}} and OPTIONS {{mqPortal}}/app/send each answer 403 {"error":"cross-origin request is not allowed"} (server.mjs: an Origin outside MQDESK_ALLOWED_ORIGINS is refused before any route runs). Without the header, GET {{mqPortal}}/app/ledger?q=<tag> answers 200 with no rows.',
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The MQ desk is running. The website sb-int-mq-untrusted.example is not among the sites the desk is set up to trust.',
    steps: [
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/log', headers: { origin: 'https://sb-int-mq-untrusted.example' },
        expected_status: 403,
        expect_json: [{ path: 'error', equals: 'cross-origin request is not allowed' }, { path: 'data', exists: false }],
        description: 'read the activity list as another website: refused',
        text: 'Ask the MQ desk for its activity list, saying the request comes from another website',
        expected: 'The desk refuses and shows no activity.',
        testData: 'The request names a website the desk does not trust as where it comes from.' },
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/send', headers: { origin: 'https://sb-int-mq-untrusted.example' },
        body: { queue: QUEUE, payload: { echo: 'SB-INT-MQ-XO-{{rand}}-{{ts}}' } },
        expected_status: 403,
        expect_json: [{ path: 'error', equals: 'cross-origin request is not allowed' }, { path: 'accepted', exists: false }, { path: 'id', exists: false }],
        description: 'send as another website: refused before anything is sent',
        text: 'Ask the MQ desk to send a message, saying the request comes from another website',
        expected: 'The desk refuses and sends nothing.',
        testData: 'One small message with a tag unique to this run.' },
      { action: 'request', method: 'OPTIONS', url: '{{mqPortal}}/app/send', headers: { origin: 'https://sb-int-mq-untrusted.example' },
        expected_status: 403,
        expect_json: [{ path: 'error', equals: 'cross-origin request is not allowed' }],
        expect_headers: [{ name: 'access-control-allow-methods', exists: false }],
        description: 'the browser\'s advance permission check from another website: refused',
        text: 'Make the advance permission check a browser makes before sending, from the same other website',
        expected: 'The desk refuses and grants no permission.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/ledger?q=SB-INT-MQ-XO-{{rand}}-{{ts}}', expected_status: 200,
        expect_json: [{ path: 'data', max_length: 0 }, { path: 'error', exists: false }],
        description: 'the desk\'s record holds nothing with this run\'s tag',
        text: 'Search the MQ desk\'s record for this run\'s tag, this time as an ordinary caller',
        expected: 'The desk answers, and nothing is found: the refused message was neither sent nor recorded.' },
    ],
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'portal', 'negative', 'security'],
    dataProfile: { profile: 'adversarial', data: 'Requests that name an untrusted website as their origin, one of them carrying a small tagged message.', source: 'generated at run time' },
    expected: 'All three requests from the other website are refused; the message is neither sent nor recorded.',
    commonFailureCauses: 'The MQ desk is not running, or it was set up to trust every website.',
  },
  {
    key: 'SB-INT-MQ-DESK-SEND-AGAIN-UNKNOWN',
    name: 'The MQ desk says "not found" when asked to send again a message it never handled',
    objective: 'Confirm the MQ desk does not make up a message: asked to send again, or to copy, an entry that is not in its record, it answers that the entry was not found and offers no draft.',
    description: 'POST {{mqPortal}}/app/retry {id:<an id unique to this run>} and POST {{mqPortal}}/app/duplicate {id:<the same>} each answer 404 {"error":"row not found"}, as JSON, with no replay, row or draft field (desk-kernel.mjs handleEnterprise).',
    suiteKey: 'sb-new-int-mq', testType: 'integration', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'The MQ desk is running.',
    steps: [
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/retry', body: { id: 'SB-INT-MQ-NO-ENTRY-{{rand}}-{{ts}}' },
        expected_status: 404,
        expect_json: [{ path: 'error', equals: 'row not found' }, { path: 'replay', exists: false }, { path: 'row', exists: false }],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        description: 'retry an entry the desk never recorded: not found',
        text: 'Ask the MQ desk to send again an entry that is not in its record',
        expected: 'The desk answers that the entry was not found and sends nothing.',
        testData: 'An entry number made up for this run.' },
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/duplicate', body: { id: 'SB-INT-MQ-NO-ENTRY-{{rand}}-{{ts}}' },
        expected_status: 404,
        expect_json: [{ path: 'error', equals: 'row not found' }, { path: 'draft', exists: false }],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        description: 'duplicate an entry the desk never recorded: not found',
        text: 'Ask the MQ desk for a copy of the same entry as a draft',
        expected: 'The desk answers that the entry was not found and offers no draft.',
        testData: 'The same made-up entry number.' },
    ],
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'mq', 'portal', 'negative', 'error-handling'],
    dataProfile: { profile: 'adversarial', data: 'An entry number that does not exist, unique to this run.', source: 'generated at run time' },
    expected: 'Both requests are answered "not found"; nothing is sent and no draft is offered.',
    commonFailureCauses: 'The MQ desk is not running.',
  },
];

export const SB_NEW_INT_MQ_CASES: CaseDef[] = tagSource(FILE, C);
