/**
 * SFS (gavriq-sfs-enterprise) channel intake and event framework cases.
 *
 * Executable now (verified 2026-12-26, see sfs-kit.ts):
 *   - the intake channel table (GET /v1/intake/channels) and its connector states;
 *   - a payment produced to the Kafka inbound topic sfs.payments.inbound through the broker's
 *     REST proxy ({{kafkaRest}}, Redpanda pandaproxy v2) is screened and listed on channel kafka.
 *     These skip (precondition) where the connector is not configured: the local Docker deploy has
 *     no broker, the Sand Bench integration environment (infra/integration/sandbench) has one.
 *
 * Specified, not executable (CaseDef.specifiedOnly): the event framework of epic EP-42 EVT
 * (stories ST-EVT-01 to ST-EVT-21, the SFS repo docs/backlog, backlog source
 * docs/backlog/tools/src/s10_eventing.txt). The routes in these steps are the planned operations
 * that file names (GET /v1/events, /v1/event-subscriptions, /v1/event-dead-letters,
 * /v1/event-replays); none answers on SFS main yet. When a story lands, its author runs the case
 * against the built service, corrects any route or field, and removes specifiedOnly. MQ and FTP
 * end-to-end intake are specified too: the worker has no MQ or FTP runner, the queue manager's REST
 * API uses a self-signed certificate (TLS verification stays on), and the FTP server is reachable
 * only inside the integration network. The desks receive them (ST-EVT-21).
 */
import type { CaseDef } from './types.js';
import { NO_INTAKE_DELETE, bearer, cleanPayment, listInForce, problemOf, signIn, storyLinks, trace } from './sfs-kit.js';

const MSG = (tag: string) => `TE-SFS-${tag}-{{rand}}-{{ts}}`;
const NONE: CaseDef['dataProfile'] = { profile: 'none (read-only)', data: 'No data is sent; the case only reads.', source: 'n/a' };
const SPEC_DATA: CaseDef['dataProfile'] = { profile: 'synthetic-payment', data: 'One synthetic EUR payment between two made-up companies, with a message id unique to the run', source: 'generated per run' };
const SPEC_NOTE: NonNullable<CaseDef['atomicityNote']> = {
  reason: 'pending-cleanup',
  detail: 'Specified only: the event framework is not built; cleanup is written when the subscription and replay routes exist (ST-EVT-11).',
};

/** The channel table must show the connector configured; otherwise the case is skipped, not failed. */
function connectorConfigured(channel: 'kafka' | 'mq' | 'ftp') {
  return {
    action: 'request', method: 'GET', url: '{{api}}/v1/intake/channels', headers: bearer('maker'), expected_status: 200,
    expect_json: [{ path: 'items', some: { channel, enabled: true } }], precondition: true,
    description: `baseline: the ${channel} connector is configured`,
    text: `Check that the ${channel.toUpperCase()} connector is configured on this installation`,
    expected: `It is configured. If not (a local deploy has no ${channel.toUpperCase()}), the test is skipped.`,
  };
}

export const SFS_EVENTING_CASES: CaseDef[] = [];
const C = SFS_EVENTING_CASES;

/* ---------------------------------------------------------------- channel intake (executable) */

C.push({
  key: 'SFS-CHANNELS-TABLE-LISTS-ALL-FOUR',
  name: 'The channel table shows the API, Kafka, MQ and FTP channels',
  objective: 'Open the intake channel table and confirm it lists all four ways payments arrive, each with a state and counters, so an operator can see at a glance which channels work.',
  description: 'As the maker, GET {{api}}/v1/intake/channels answers 200 {items:[…]} with one entry per channel api, kafka, mq and ftp, each with enabled, state (connected | connecting | error | disabled) and the counters received, processed, rejected and failed (connectors.Registry Statuses). The API channel is always enabled and connected.',
  suiteKey: 'sfs-intake-channels', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'The SFS platform API runs in the development environment.',
  steps: [
    signIn('maker'),
    { action: 'request', method: 'GET', url: '{{api}}/v1/intake/channels', headers: bearer('maker'), expected_status: 200,
      expect_json: [
        { path: 'items', some: { channel: 'api', enabled: true, state: 'connected' } },
        { path: 'items', some: { channel: 'kafka' } }, { path: 'items', some: { channel: 'mq' } }, { path: 'items', some: { channel: 'ftp' } },
        { path: 'items.0.received', min: 0 }, { path: 'items.0.failed', min: 0 },
      ],
      description: 'channel table', text: 'Open the intake channel table', expected: 'All four channels are listed; the API channel is on and connected.' },
  ],
  atomicityNote: { reason: 'reads-baseline', detail: 'Reads the channel table only.' },
  tags: ['channels', ...trace(['ST-PTY-02', 'ST-EVT-21'], ['IFS-13', 'IFS-14'], ['intake.message.read'])],
  dataProfile: NONE,
  expected: 'Four channels with states and counters.',
  attachments: storyLinks(['ST-PTY-02']),
});

for (const ch of ['kafka', 'mq', 'ftp'] as const) {
  const name = ch.toUpperCase();
  C.push({
    key: `SFS-CHANNELS-${name}-CONNECTED`,
    name: `The ${name} intake connector is connected`,
    objective: `On an installation that receives payments over ${name}, confirm the ${name} connector reports itself connected and has not been failing.`,
    description: `Precondition: GET /v1/intake/channels lists ${ch} with enabled true (SFS_${ch === 'kafka' ? 'KAFKA_BROKERS' : ch === 'mq' ? 'MQ_REST_URL' : 'FTP_URL'} set); otherwise skipped. Then the ${ch} entry has state connected (polled for up to 60 seconds, the connectors connect in the background after start). The Sand Bench integration stack (infra/integration/sandbench/stack.mjs up) waits for exactly this before it reports ready.`,
    suiteKey: 'sfs-intake-channels', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    environment: 'gavriq-sfs-enterprise-integration',
    preconditions: `SFS runs with its ${name} connector configured (the Sand Bench integration environment).`,
    steps: [
      signIn('maker'), connectorConfigured(ch),
      { action: 'request', method: 'GET', url: '{{api}}/v1/intake/channels', headers: bearer('maker'), expected_status: 200,
        expect_json: [{ path: 'items', some: { channel: ch, enabled: true, state: 'connected' } }],
        poll: { timeout_ms: 60000, interval_ms: 3000 },
        description: `${ch} connected`, text: `Read the ${name} connector's state`, expected: `The ${name} connector is connected.` },
    ],
    timeoutSeconds: 120,
    atomicityNote: { reason: 'reads-baseline', detail: 'Reads the channel table only.' },
    tags: ['channels', ch, 'needs-broker', ...trace(['ST-PTY-02', ch === 'kafka' ? 'ST-EVT-20' : ch === 'mq' ? 'ST-EVT-19' : 'ST-EVT-16'], ['IFS-13', 'IFS-14'], ['intake.message.read'])],
    dataProfile: NONE,
    expected: `${name} connected.`,
  });
}

C.push({
  key: 'SFS-INTAKE-KAFKA-PAYMENT-SCREENED',
  name: 'A payment published on the Kafka inbound topic is screened',
  objective: 'Publish one payment on the bank\'s Kafka inbound topic and confirm the screening service picks it up, decides it and records it as received over Kafka.',
  description: 'Precondition: the kafka connector is configured and a list is in force. POST {{kafkaRest}}/topics/sfs.payments.inbound (Content-Type application/vnd.kafka.json.v2+json) {records:[{key:<messageId>, value:<canonical payment>}]} answers 200 {offsets:[{partition, offset}]}. Then GET {{api}}/v1/intake/messages?channel=kafka&q=<messageId> as the maker, polled for up to 30 seconds, lists it with channel kafka and decision CLEAR. Verified with Redpanda v24.2.12: the record was decided within 1 second. The topic is SFS_KAFKA_INBOUND_TOPIC (default sfs.payments.inbound).',
  suiteKey: 'sfs-intake-channels', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
  environment: 'gavriq-sfs-enterprise-integration',
  preconditions: 'SFS runs with its Kafka connector configured, a screening list is in force and the worker can reach the broker\'s REST proxy (the Sand Bench integration environment, 127.0.0.1:38082).',
  steps: [
    signIn('maker'), connectorConfigured('kafka'), listInForce(),
    { action: 'request', method: 'POST', url: '{{kafkaRest}}/topics/sfs.payments.inbound', headers: { 'content-type': 'application/vnd.kafka.json.v2+json' },
      body: { records: [{ key: MSG('KAFKA'), value: cleanPayment(MSG('KAFKA'), '75.00') }] }, expected_status: 200,
      expect_json: [{ path: 'offsets.0.offset', min: 0 }],
      description: 'produce to the inbound topic', text: 'Publish the payment on the bank\'s Kafka inbound topic', expected: 'The broker accepts the record.', testData: 'One synthetic EUR 75.00 payment with a message id unique to the run' },
    { action: 'request', method: 'GET', url: `{{api}}/v1/intake/messages?channel=kafka&q=${MSG('KAFKA')}`, headers: bearer('maker'), expected_status: 200,
      expect_json: [{ path: 'items', some: { message_id: MSG('KAFKA'), channel: 'kafka', decision: 'CLEAR' } }],
      poll: { timeout_ms: 30000, interval_ms: 1000 },
      description: 'find it on channel kafka', text: 'Look the payment up among the payments received over Kafka', expected: 'It is listed as received over Kafka and cleared.' },
  ],
  timeoutSeconds: 90,
  atomicityNote: NO_INTAKE_DELETE,
  tags: ['channels', 'kafka', 'needs-broker', 'intake', ...trace(['ST-PTY-02', 'ST-EVT-20'], ['IFS-13', 'IFS-14', 'TNI-10'], ['intake.message.submit', 'intake.message.read'])],
  dataProfile: { profile: 'synthetic-payment', data: 'One synthetic EUR 75.00 payment with a message id unique to the run', source: 'generated per run' },
  expected: 'Listed on channel kafka with decision CLEAR.',
  attachments: storyLinks(['ST-PTY-02']),
});

/* ---------------------------------------------------------------- MQ and FTP end to end (specified) */

C.push({
  key: 'SFS-INTAKE-MQ-PAYMENT-SCREENED',
  name: 'A payment put on the MQ inbound queue is screened and answered',
  objective: 'Put one payment on the bank\'s MQ inbound queue and confirm it is decided, recorded as received over MQ, and the decision is put on the decisions queue.',
  description: 'Planned: put the canonical payment on QM1 queue SFS.SCREENING.IN through the MQ desk (gavriq-mq-desk), then GET /v1/intake/messages?channel=mq&q=<messageId> lists it decided, and the desk browses SFS.SCREENING.DECISIONS for a decision event with the same message_id. Not executable from the worker today: the queue manager\'s messaging REST API uses a self-signed certificate and the engine keeps TLS verification on; the desk route that puts on QM1 is part of ST-EVT-21.',
  suiteKey: 'sfs-intake-channels', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  environment: 'gavriq-sfs-enterprise-integration',
  preconditions: 'SFS runs with its MQ connector connected and the MQ desk can put on the SFS inbound queue (ST-EVT-21).',
  steps: [
    signIn('maker'), connectorConfigured('mq'), listInForce(),
    { action: 'request', method: 'POST', url: '{{mqPortal}}/api/queues/SFS.SCREENING.IN/messages', body: cleanPayment(MSG('MQ')), expected_status: [200, 201],
      description: 'put on the inbound queue (planned desk route)', text: 'Put the payment on the bank\'s MQ inbound queue through the MQ desk', expected: 'The desk confirms the message is on the queue.', testData: 'One synthetic EUR payment with a message id unique to the run' },
    { action: 'request', method: 'GET', url: `{{api}}/v1/intake/messages?channel=mq&q=${MSG('MQ')}`, headers: bearer('maker'), expected_status: 200,
      expect_json: [{ path: 'items', some: { message_id: MSG('MQ'), channel: 'mq', decision: 'CLEAR' } }], poll: { timeout_ms: 30000, interval_ms: 1000 },
      description: 'find it on channel mq', text: 'Look the payment up among the payments received over MQ', expected: 'It is listed as received over MQ and cleared.' },
  ],
  specifiedOnly: { awaits: ['ST-EVT-21', 'ST-EVT-19'], detail: 'The MQ desk has no route yet that puts a message on the SFS inbound queue of QM1 for the worker; confirm the desk route and its answer when ST-EVT-21 lands.' },
  atomicityNote: NO_INTAKE_DELETE,
  tags: ['channels', 'mq', 'needs-broker', 'specified-not-executable', ...trace(['ST-PTY-02', 'ST-EVT-19', 'ST-EVT-21'], ['IFS-13', 'IFS-14', 'TNI-04'], ['intake.message.submit'])],
  dataProfile: SPEC_DATA,
  expected: 'Listed on channel mq and answered on the decisions queue.',
});

C.push({
  key: 'SFS-INTAKE-FTP-FILE-SCREENED',
  name: 'A payment file dropped on the FTP inbound folder is screened and answered',
  objective: 'Drop one payment file in the bank\'s FTP inbound folder and confirm it is decided, recorded as received over FTP, and a decision file is written back.',
  description: 'Planned: the FTP desk (gavriq-ftp-desk) uploads <messageId>.json to /sfs/inbound; within one poll (SFS_FTP_POLL_SECONDS, 3 in the integration stack) GET /v1/intake/messages?channel=ftp&q=<messageId> lists it decided, the file moves to /sfs/processed and <file>.decision.json appears in /sfs/outbound, which the desk ledger shows. Not executable from the worker today: the FTP server is only reachable inside the integration network and the desk route to upload there is part of ST-EVT-21.',
  suiteKey: 'sfs-intake-channels', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  environment: 'gavriq-sfs-enterprise-integration',
  preconditions: 'SFS runs with its FTP connector connected and the FTP desk can upload to the SFS inbound folder (ST-EVT-21).',
  steps: [
    signIn('maker'), connectorConfigured('ftp'), listInForce(),
    { action: 'request', method: 'POST', url: '{{ftpPortal}}/api/uploads', body: { path: `/sfs/inbound/${MSG('FTP')}.json`, content: cleanPayment(MSG('FTP')) }, expected_status: [200, 201],
      description: 'upload to the inbound folder (planned desk route)', text: 'Drop the payment file in the bank\'s FTP inbound folder through the FTP desk', expected: 'The desk confirms the file was uploaded.', testData: 'One synthetic EUR payment file with a message id unique to the run' },
    { action: 'request', method: 'GET', url: `{{api}}/v1/intake/messages?channel=ftp&q=${MSG('FTP')}`, headers: bearer('maker'), expected_status: 200,
      expect_json: [{ path: 'items', some: { message_id: MSG('FTP'), channel: 'ftp', decision: 'CLEAR' } }], poll: { timeout_ms: 45000, interval_ms: 3000 },
      description: 'find it on channel ftp', text: 'Look the payment up among the payments received over FTP', expected: 'It is listed as received over FTP and cleared.' },
  ],
  specifiedOnly: { awaits: ['ST-EVT-21'], detail: 'The FTP desk has no route yet that uploads into the SFS inbound folder for the worker; confirm the desk route and its answer when ST-EVT-21 lands.' },
  atomicityNote: NO_INTAKE_DELETE,
  tags: ['channels', 'ftp', 'needs-broker', 'specified-not-executable', ...trace(['ST-PTY-02', 'ST-EVT-21'], ['IFS-13', 'IFS-14'], ['intake.message.submit'])],
  dataProfile: SPEC_DATA,
  expected: 'Listed on channel ftp and a decision file written back.',
});

/* ---------------------------------------------------------------- event framework (specified) */

interface EvtSpec {
  key: string; name: string; objective: string; description: string; stories: string[]; reqs: string[]; actions: string[];
  severity: CaseDef['severity']; priority: CaseDef['priority']; steps: unknown[]; expected: string; awaitsDetail: string;
  testType?: string;
}

const SUBMIT = (tag: string) => ({
  action: 'request', method: 'POST', url: '{{api}}/v1/intake/messages', headers: bearer('maker'), body: cleanPayment(MSG(tag)), expected_status: 200,
  expect_json: [{ path: 'decision', equals: 'CLEAR' }], save: { evt_txn: 'transaction_id' },
  description: 'an action that must emit an event', text: 'Send a payment (an action that must produce one event)', expected: 'The payment is screened and cleared.', testData: 'One synthetic EUR payment with a message id unique to the run',
});

const FEED = (query: string, expect: unknown[], text: string, expected: string, poll = true) => ({
  action: 'request', method: 'GET', url: `{{api}}/v1/events?${query}`, headers: bearer('maker'), expected_status: 200, expect_json: expect,
  ...(poll ? { poll: { timeout_ms: 30000, interval_ms: 1000 } } : {}),
  description: 'read the pull feed (planned ST-EVT-18)', text, expected,
});

const EVT: EvtSpec[] = [
  {
    key: 'SFS-EVT-ACTION-EMITS-ONE-EVENT',
    name: 'Every action produces exactly one event with the agreed envelope',
    objective: 'Send a payment and confirm exactly one event about it appears in the bank\'s event feed, carrying who acted, when, a sequence number and a fingerprint of its content, and no personal names.',
    description: 'Planned (ST-EVT-01, -02, -03, -12, -18): after POST /v1/intake/messages, GET /v1/events?type=intake.message.submit holds one event with type intake.message.submit, specversion 1.0, source sfs/intake, tenant_id northbridge-uk, actor {id, kind person}, correlation_id, sequence ≥ 1, schema_version, data_hash (64 hex) and data with ids and status only; the company names never appear (services/events/doc.go Event).',
    stories: ['ST-EVT-01', 'ST-EVT-02', 'ST-EVT-03', 'ST-EVT-12', 'ST-EVT-18'], reqs: ['IFS-28', 'API-02', 'FNA-02', 'API-16'], actions: ['intake.message.submit', 'event.feed.read'],
    severity: 'critical', priority: 'p0',
    steps: [signIn('maker'), listInForce(), SUBMIT('EVT1'),
      { ...FEED('type=intake.message.submit&limit=100', [
        { path: 'items', some: { type: 'intake.message.submit', specversion: '1.0', tenant_id: 'northbridge-uk', subject: 'PaymentMessage/{{evt_txn}}' } },
        { path: 'items.0.data_hash', matches: '^[0-9a-f]{64}$' }, { path: 'items.0.sequence', min: 1 }, { path: 'items.0.actor.kind', exists: true },
      ], 'Read the bank\'s event feed for payment events', 'One event for this payment, with the agreed envelope and a content fingerprint.'), expected_body_not_contains: 'Corvane' }],
    expected: 'One event with the full envelope and no names.',
    awaitsDetail: 'The emitter, the outbox and the pull feed are not built; confirm the subject format and the feed\'s field names when ST-EVT-18 lands.',
  },
  {
    key: 'SFS-EVT-DENIED-ACTION-EMITS-NOTHING',
    name: 'A refused action produces no event',
    objective: 'Have the analyst try an action that is refused and confirm no event is produced for it: only actions that really happened become events.',
    description: 'Planned (ST-EVT-03 test denied_action_emits_nothing): the analyst POST /v1/lists/versions is refused 403; GET /v1/events?type=screening.list.load as the maker holds no event naming that version.',
    stories: ['ST-EVT-03'], reqs: ['IFS-28', 'FNA-02'], actions: ['screening.list.load', 'event.feed.read'], severity: 'high', priority: 'p1',
    steps: [signIn('analyst'),
      { action: 'request', method: 'POST', url: '{{api}}/v1/lists/versions', headers: bearer('analyst'), body: { source: 'TE-SFS', version: 'te-evt-denied-{{rand}}', entries: [] }, expected_status: 403, expect_json: problemOf('forbidden'),
        description: 'refused action', text: 'As the analyst, try to load a screening list', expected: 'Refused — not allowed (403).' },
      signIn('maker'),
      { ...FEED('type=screening.list.load&limit=100', [{ path: 'items', exists: true }], 'Read the bank\'s event feed for list loads', 'No event names the refused list.', false), expected_body_not_contains: 'te-evt-denied-{{rand}}' }],
    expected: 'No event for the refused action.',
    awaitsDetail: 'The emitter and the pull feed are not built.',
  },
  {
    key: 'SFS-EVT-SEQUENCE-GAP-FREE',
    name: 'Event sequence numbers have no gaps',
    objective: 'Send three payments and confirm their events carry consecutive sequence numbers for the bank, so a receiver can tell if one went missing.',
    description: 'Planned (ST-EVT-04, ST-EVT-09): three POST /v1/intake/messages; GET /v1/events?type=intake.message.submit shows three events whose sequence values are consecutive integers for tenant northbridge-uk. Concurrent writers and rollbacks are covered by the SFS integration test sequence_gap_free_under_concurrency.',
    stories: ['ST-EVT-04', 'ST-EVT-09'], reqs: ['IFS-28', 'NFR-11'], actions: ['intake.message.submit', 'event.feed.read'], severity: 'high', priority: 'p1',
    steps: [signIn('maker'), listInForce(), SUBMIT('SEQ1'), SUBMIT('SEQ2'), SUBMIT('SEQ3'),
      FEED('type=intake.message.submit&limit=3', [{ path: 'items', min_length: 3 }], 'Read the last three payment events', 'Their sequence numbers follow each other with no gap.')],
    expected: 'Three consecutive sequence numbers.',
    awaitsDetail: 'The outbox sequence and the feed are not built; add the consecutive-number assertion in the engine\'s terms when the feed\'s ordering is known.',
  },
  {
    key: 'SFS-EVT-KAFKA-DELIVERY',
    name: 'Events are delivered to the bank\'s own Kafka topic',
    objective: 'Send a payment and confirm its event arrives on the bank\'s own Kafka topic, keyed by its subject and carrying the standard event headers, and nowhere else.',
    description: 'Planned (ST-EVT-14, AD-19): with a Kafka subscription active, the event for the payment is on topic t.northbridge-uk.intake (per-tenant prefix), key = subject, headers ce_id, ce_type, ce_source, ce_specversion, ce_tenantid; read back through the Kafka desk (gavriq-kafka-desk) receiver of ST-EVT-21.',
    stories: ['ST-EVT-14', 'ST-EVT-21'], reqs: ['IFS-28', 'TNI-10', 'OSI-12'], actions: ['intake.message.submit'], severity: 'critical', priority: 'p0',
    steps: [signIn('maker'), listInForce(), SUBMIT('EVTK'),
      { action: 'request', method: 'GET', url: '{{kafkaPortal}}/api/received?topic=t.northbridge-uk.intake&subject=PaymentMessage/{{evt_txn}}', expected_status: 200,
        expect_json: [{ path: 'items', some: { headers: { ce_type: 'intake.message.submit' } } }], poll: { timeout_ms: 30000, interval_ms: 1000 },
        description: 'Kafka desk received it (planned)', text: 'Ask the Kafka desk what arrived on the bank\'s topic for this payment', expected: 'One record, keyed by the payment, with the standard event headers.' }],
    expected: 'One record on t.northbridge-uk.intake with CloudEvents headers.',
    awaitsDetail: 'The Kafka sink exists in services/events/sinks/kafka but no subscription API or desk receiver route exists yet; confirm the desk route when ST-EVT-21 lands.',
  },
  {
    key: 'SFS-EVT-MQ-DELIVERY',
    name: 'Events are delivered to the bank\'s own MQ queue as persistent messages',
    objective: 'Send a payment and confirm its event is put on the bank\'s own MQ queue as a persistent message with the standard event properties.',
    description: 'Planned (ST-EVT-15): with an MQ subscription active, the event is put persistent on the tenant\'s queue (for example SFS.EVENTS.NORTHBRIDGE-UK) with ce_ properties, correlation id = correlation_id and message id derived from the event id; read back through the MQ desk receiver (ST-EVT-21).',
    stories: ['ST-EVT-15', 'ST-EVT-21'], reqs: ['IFS-28', 'TNI-04', 'TNI-10'], actions: ['intake.message.submit'], severity: 'high', priority: 'p1',
    steps: [signIn('maker'), listInForce(), SUBMIT('EVTM'),
      { action: 'request', method: 'GET', url: '{{mqPortal}}/api/received?subject=PaymentMessage/{{evt_txn}}', expected_status: 200,
        expect_json: [{ path: 'items', some: { persistent: true, properties: { ce_type: 'intake.message.submit' } } }], poll: { timeout_ms: 30000, interval_ms: 1000 },
        description: 'MQ desk received it (planned)', text: 'Ask the MQ desk what arrived for this payment', expected: 'One persistent message with the standard event properties.' }],
    expected: 'One persistent message with ce_ properties.',
    awaitsDetail: 'The MQ sink exists in services/events/sinks/mq but the queue naming, the subscription API and the desk receiver route are not fixed yet.',
  },
  {
    key: 'SFS-EVT-CSV-SFTP-BATCH',
    name: 'Events are pooled into a CSV file with a manifest and pushed over SFTP',
    objective: 'Send payments and confirm their events are pooled into one CSV file for the time window, pushed to the bank\'s SFTP folder, with a manifest that counts them and fingerprints the file.',
    description: 'Planned (ST-EVT-16): one RFC 4180 file per tenant per subscription per window (5 minutes or 10,000 events), UTF-8, CRLF, header row; uploaded as .part, renamed, then manifest JSON with counts per event type and SHA-256 of the file; pinned host key. The FTP desk ledger (gavriq-ftp-desk, arrivals log) shows the file and the manifest, and the manifest hash matches the file.',
    stories: ['ST-EVT-16', 'ST-EVT-21'], reqs: ['IFS-13', 'INT-02', 'DSC-15', 'IFS-28'], actions: ['intake.message.submit'], severity: 'high', priority: 'p1',
    steps: [signIn('maker'), listInForce(), SUBMIT('EVTC'),
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/api/ledger?q=northbridge-uk', expected_status: 200,
        expect_json: [{ path: 'items', some: { kind: 'manifest' } }, { path: 'items', some: { kind: 'csv' } }], poll: { timeout_ms: 360000, interval_ms: 10000 },
        description: 'FTP desk received the window (planned)', text: 'Ask the FTP desk for the bank\'s event files once the window closes', expected: 'A CSV file and its manifest arrived, the manifest last.' }],
    expected: 'A CSV file and a matching manifest.',
    awaitsDetail: 'The CSV batch sink is being built (services/events/sinks/csvbatch); the window, file naming and desk ledger fields must be confirmed when ST-EVT-16 and ST-EVT-21 land.',
  },
  {
    key: 'SFS-EVT-WEBHOOK-SIGNED-DELIVERY',
    name: 'Webhook events are signed and verified by the receiver',
    objective: 'Send a payment and confirm the bank\'s webhook receiver gets its event with a valid signature and a fresh timestamp, so it can trust where the event came from.',
    description: 'Planned (ST-EVT-17): Standard Webhooks headers webhook-id, webhook-timestamp, webhook-signature (v1a ed25519 by default, v1 HMAC-SHA256 per subscription, two keys during rotation); delivered through the egress proxy only (API-18). The API desk (gavriq-api-desk) verifier reports signature valid and timestamp within 5 minutes.',
    stories: ['ST-EVT-17', 'ST-EVT-21'], reqs: ['API-16', 'API-18', 'IFS-28'], actions: ['intake.message.submit'], severity: 'critical', priority: 'p0',
    steps: [signIn('maker'), listInForce(), SUBMIT('EVTW'),
      { action: 'request', method: 'GET', url: '{{apiPortal}}/api/webhooks/received?subject=PaymentMessage/{{evt_txn}}', expected_status: 200,
        expect_json: [{ path: 'items', some: { signature_valid: true, timestamp_fresh: true } }], poll: { timeout_ms: 30000, interval_ms: 1000 },
        description: 'API desk verified it (planned)', text: 'Ask the API desk whether the webhook for this payment arrived signed', expected: 'It arrived with a valid signature and a fresh timestamp.' }],
    expected: 'Signature valid, timestamp fresh.',
    awaitsDetail: 'The signed webhook sink and the desk verifier are not built; confirm the desk route and verdict fields when ST-EVT-17 and ST-EVT-21 land.',
  },
  {
    key: 'SFS-EVT-FEED-PAGE-CAPPED',
    name: 'The event feed returns at most 100 events a page with a next cursor',
    objective: 'Ask the event feed for five hundred events at once and confirm it returns no more than a hundred with a cursor for the next page, so no client can pull an unbounded amount in one call.',
    description: 'Planned (ST-EVT-18 test feed_page_capped_at_100): GET /v1/events?limit=500 answers 200 with at most 100 items and a next_cursor (signed, caller-bound, AD-17).',
    stories: ['ST-EVT-18'], reqs: ['API-06', 'API-01'], actions: ['event.feed.read'], severity: 'medium', priority: 'p2',
    steps: [signIn('maker'), FEED('limit=500', [{ path: 'items', max_length: 100 }], 'Ask the event feed for 500 events at once', 'At most 100 events come back, with a cursor for the next page.', false)],
    expected: 'At most 100 items and a next cursor.',
    awaitsDetail: 'The pull feed is not built.',
  },
  {
    key: 'SFS-EVT-FEED-CURSOR-BOUND-TO-CALLER',
    name: 'An event feed cursor cannot be used by someone else',
    objective: 'Take the feed\'s next-page cursor issued to the administrator and present it as the auditor, and confirm it is refused, so a cursor cannot be passed around to read a bank\'s events.',
    description: 'Planned (ST-EVT-18 test feed_cursor_caller_bound): the maker GET /v1/events?limit=1 saves next_cursor; the auditor GET /v1/events?cursor=<that> is refused (the exact status and problem type are fixed with the story).',
    stories: ['ST-EVT-18'], reqs: ['API-06', 'API-01'], actions: ['event.feed.read'], severity: 'high', priority: 'p1',
    steps: [signIn('maker'), { ...FEED('limit=1', [{ path: 'next_cursor', exists: true }], 'Read one event as the administrator', 'One event and a cursor for the next page.', false), save: { evt_cursor: 'next_cursor' } },
      signIn('auditor'),
      { action: 'request', method: 'GET', url: '{{api}}/v1/events?cursor={{evt_cursor}}', headers: bearer('auditor'), expected_status: [400, 403, 422],
        description: 'cursor from another caller', text: 'Present the administrator\'s cursor as the auditor', expected: 'Refused: the cursor belongs to someone else.' }],
    expected: 'Refused.',
    awaitsDetail: 'The pull feed is not built; fix the refusal status when ST-EVT-18 lands.',
  },
  {
    key: 'SFS-EVT-REPLAY-ONE-SUBSCRIPTION',
    name: 'A replay re-sends a range of events to one subscription only',
    objective: 'Ask for a replay of a range of the bank\'s events to one subscription and confirm only that range is re-sent, only to that subscription, marked as a replay.',
    description: 'Planned (ST-EVT-08, ST-EVT-11): POST /v1/event-replays {subscription_id, from_sequence, to_sequence} answers 202; the subscription\'s status then shows the replay and the receiver gets the range with replayid set; a from_sequence older than the oldest kept is refused (replay_beyond_horizon_refused). Needs a subscription the case creates and removes.',
    stories: ['ST-EVT-08', 'ST-EVT-11'], reqs: ['IFS-28', 'NFR-13', 'API-01'], actions: ['event.replay.start', 'event.subscription.read'], severity: 'high', priority: 'p1',
    steps: [signIn('maker'),
      { action: 'request', method: 'POST', url: '{{api}}/v1/event-subscriptions', headers: { ...bearer('maker'), 'idempotency-key': 'te-sub-{{rand}}' }, body: { channel: 'api', mode: 'pull', types: ['intake.*'] }, expected_status: 201, save: { evt_sub: 'id' },
        description: 'create a subscription (planned)', text: 'Create a subscription of the case\'s own for payment events', expected: 'The subscription is created.' },
      { action: 'request', method: 'POST', url: '{{api}}/v1/event-replays', headers: { ...bearer('maker'), 'idempotency-key': 'te-replay-{{rand}}' }, body: { subscription_id: '{{evt_sub}}', from_sequence: 1, to_sequence: 1 }, expected_status: 202,
        description: 'start a replay (planned)', text: 'Ask for the first event to be re-sent to that subscription', expected: 'The replay is accepted.' },
      { action: 'request', method: 'GET', url: '{{api}}/v1/event-subscriptions/{{evt_sub}}/status', headers: bearer('maker'), expected_status: 200, expect_json: [{ path: 'state', exists: true }],
        description: 'subscription status (planned)', text: 'Read the subscription\'s status', expected: 'It shows the replay and its progress.' }],
    expected: 'Only the range, only to that subscription.',
    awaitsDetail: 'The subscription and replay APIs are not built; add cleanup (pause or retire the subscription) and confirm the fields when ST-EVT-11 lands.',
  },
  {
    key: 'SFS-EVT-DEAD-LETTER-AND-REDRIVE',
    name: 'An undeliverable event goes to the dead-letter store and can be redriven in order',
    objective: 'Make an event undeliverable and confirm it lands in the dead-letter store without its content, and that redriving delivers it again in its original order.',
    description: 'Planned (ST-EVT-07, ST-EVT-11): a subscription whose destination refuses non-retryably dead-letters the event; GET /v1/event-dead-letters lists it with event id, subscription, error code and no data (dead_letter_detail_has_no_payload); POST /v1/event-dead-letters/{id}/redrive answers 202 and the event is delivered in sequence order; discard needs a second person.',
    stories: ['ST-EVT-07', 'ST-EVT-11'], reqs: ['IFS-28', 'NFR-15', 'DSC-15'], actions: ['event.dead_letter.search', 'event.dead_letter.redrive'], severity: 'high', priority: 'p1',
    steps: [signIn('maker'),
      { action: 'request', method: 'GET', url: '{{api}}/v1/event-dead-letters', headers: bearer('maker'), expected_status: 200, expect_json: [{ path: 'items', exists: true }], expected_body_not_contains: 'Corvane',
        description: 'list dead letters (planned)', text: 'Open the bank\'s dead-letter store', expected: 'It lists undeliverable events by id and reason, without their content.' }],
    expected: 'Dead letters without content; redrive in order.',
    awaitsDetail: 'The dead-letter store and its API are not built; the case needs a way to make one delivery fail (a destination of its own that refuses) before it can run.',
  },
  {
    key: 'SFS-EVT-TENANT-ISOLATION',
    name: 'One bank never receives another bank\'s events',
    objective: 'Confirm a bank\'s event feed and subscriptions only ever carry that bank\'s own events, even when another bank is busy at the same time.',
    description: 'Planned (ST-EVT-06 test subscription_cannot_read_other_tenant, ST-EVT-04 outbox_rls_forced): every item of GET /v1/events for northbridge-uk carries tenant_id northbridge-uk; with a second tenant configured (SFS_TENANTS) none of its events appears. Needs a second tenant persona in the dev roster, which SFS does not have yet.',
    stories: ['ST-EVT-06', 'ST-EVT-04'], reqs: ['TNI-10', 'TNI-04', 'TEN-02'], actions: ['event.feed.read'], severity: 'critical', priority: 'p0',
    steps: [signIn('maker'), FEED('limit=100', [{ path: 'items', exists: true }], 'Read the bank\'s event feed', 'Every event belongs to this bank.', false)],
    expected: 'Only the bank\'s own events.',
    awaitsDetail: 'The feed is not built and the development roster has one tenant only; a second-tenant persona is needed to make this case bite.',
    testType: 'security',
  },
];

for (const e of EVT) {
  C.push({
    key: e.key, name: e.name, objective: e.objective, description: e.description,
    suiteKey: 'sfs-event-framework', testType: e.testType || 'event', method: 'http', severity: e.severity, priority: e.priority,
    environment: 'gavriq-sfs-enterprise-integration',
    preconditions: 'SFS runs with the event framework of epic EP-42 built and a subscription for the channel under test (specified only: not built yet).',
    steps: e.steps,
    specifiedOnly: { awaits: e.stories, detail: e.awaitsDetail },
    atomicityNote: SPEC_NOTE,
    tags: ['eventing', 'specified-not-executable', ...trace(e.stories, e.reqs, e.actions)],
    dataProfile: SPEC_DATA,
    expected: e.expected,
    attachments: storyLinks(e.stories),
  });
}
