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
 * The event framework of epic EP-50 EVT (stories ST-EVT-01 to ST-EVT-21, the SFS repo docs/backlog) is built:
 * its cases call the built routes (GET /v1/events, /v1/event-subscriptions, /v1/event-dead-letters) and the
 * desks' receiving routes (ST-EVT-21: the API desk's /app/sfs/deliveries and /app/sfs/evidence, the Kafka and MQ
 * desks' POST /app/sfs/receive, the FTP desk's /app/sfs/evidence), each verified on 26 Dec 2026 against SFS
 * main f11fee3 plus the EVT changes with the four desks receiving (EVT NOTES). MQ end-to-end intake runs through
 * the MQ desk's POST /app/sfs/send. Still specified: FTP end-to-end intake (no FTP server for SFS's FTP intake
 * in the trial) and tenant isolation (needs a second-tenant persona).
 */
import type { CaseDef } from './types.js';
import { NO_INTAKE_DELETE, bearer, cleanPayment, deskLogin, listInForce, problemOf, signIn, storyLinks, trace } from './sfs-kit.js';

const MSG = (tag: string) => `TE-SFS-${tag}-{{rand}}-{{ts}}`;
const NONE: CaseDef['dataProfile'] = { profile: 'none (read-only)', data: 'No data is sent; the case only reads.', source: 'n/a' };
const SPEC_DATA: CaseDef['dataProfile'] = { profile: 'synthetic-payment', data: 'One synthetic EUR payment between two made-up companies, with a message id unique to the run', source: 'generated per run' };
const SPEC_NOTE: NonNullable<CaseDef['atomicityNote']> = {
  reason: 'pending-cleanup',
  detail: 'Specified only: the case has not run yet; its cleanup is confirmed when it does.',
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

/* ---------------------------------------------------------------- MQ and FTP end to end */

C.push({
  key: 'SFS-INTAKE-MQ-PAYMENT-SCREENED',
  name: 'A payment put on the MQ inbound queue is screened and answered',
  objective: 'Put one payment on the bank\'s MQ inbound queue and confirm it is decided and recorded as received over MQ.',
  description: 'The MQ desk (gavriq-mq-desk) renders its canonical-json template with the run\'s message id and puts it on the SFS inbound queue ({{mq_inbound_queue}}, SFS_MQ_INBOUND_QUEUE) over the queue manager\'s messaging REST API: POST {{mqPortal}}/app/sfs/send {templateId, messageId, queue} answers 200 {sent:1}. Then GET /v1/intake/messages?channel=mq&q=<messageId>, polled for up to 30 seconds, lists it on channel mq with a decision. The template\'s creditor is a made-up listed entity, so the decision is BLOCK. Verified on 26 Dec 2026 against IBM MQ 9.2.4 (REST v2, TLS verified) and SFS main f11fee3 plus the EVT changes (EVT NOTES).',
  suiteKey: 'sfs-intake-channels', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  environment: 'gavriq-sfs-enterprise-integration',
  preconditions: 'SFS runs with its MQ connector connected, a screening list is in force and the MQ desk reaches the same queue manager.',
  steps: [
    signIn('maker'), connectorConfigured('mq'), listInForce(),
    { action: 'request', method: 'POST', url: '{{mqPortal}}/app/sfs/send', headers: deskLogin,
      body: { templateId: 'canonical-json', messageId: 'TEMQ{{rand}}{{ts}}', queue: '{{mq_inbound_queue}}' }, expected_status: 200,
      expect_json: [{ path: 'sent', equals: 1 }, { path: 'failed', equals: 0 }],
      description: 'put on the inbound queue', text: 'Put the payment on the bank\'s MQ inbound queue through the MQ desk', expected: 'The desk confirms the message is on the queue.', testData: 'The MQ desk\'s canonical JSON payment with a message id unique to the run' },
    { action: 'request', method: 'GET', url: '{{api}}/v1/intake/messages?channel=mq&q=TEMQ{{rand}}{{ts}}', headers: bearer('maker'), expected_status: 200,
      expect_json: [{ path: 'items', some: { message_id: 'TEMQ{{rand}}{{ts}}', channel: 'mq', decision: 'BLOCK' } }], poll: { timeout_ms: 30000, interval_ms: 1000 },
      description: 'find it on channel mq', text: 'Look the payment up among the payments received over MQ', expected: 'It is listed as received over MQ and decided (blocked: its creditor is listed).' },
  ],
  timeoutSeconds: 90,
  atomicityNote: NO_INTAKE_DELETE,
  tags: ['channels', 'mq', 'needs-broker', 'intake', ...trace(['ST-PTY-02', 'ST-EVT-19', 'ST-EVT-21'], ['IFS-13', 'IFS-14', 'TNI-04'], ['intake.message.submit', 'intake.message.read'])],
  dataProfile: { profile: 'synthetic-payment', data: 'The MQ desk\'s canonical JSON payment (fictional parties) with a message id unique to the run', source: 'gavriq-mq-desk template canonical-json' },
  expected: 'Listed on channel mq and decided.',
  attachments: storyLinks(['ST-EVT-19', 'ST-EVT-21']),
});

C.push({
  key: 'SFS-INTAKE-FTP-FILE-SCREENED',
  name: 'A payment file dropped on the FTP inbound folder is screened and answered',
  objective: 'Drop one payment file in the bank\'s FTP inbound folder and confirm it is decided, recorded as received over FTP, and a decision file is written back.',
  description: 'The FTP desk (gavriq-ftp-desk) uploads the file to SFS\'s FTP intake and waits for the decision file: POST {{ftpPortal}}/app/sfs/intake {name, content, waitForDecisionSeconds} (the desk\'s built route; SFS_INTAKE_FTP_URL on the desk). Then GET /v1/intake/messages?channel=ftp&q=<messageId> lists it decided. Not run yet: the EVT trial of 26 Dec 2026 had no FTP server for SFS\'s FTP intake (the connector was off), so the route is built but the case is unproven.',
  suiteKey: 'sfs-intake-channels', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  environment: 'gavriq-sfs-enterprise-integration',
  preconditions: 'SFS runs with its FTP connector connected and the FTP desk can upload to the SFS inbound folder.',
  steps: [
    signIn('maker'), connectorConfigured('ftp'), listInForce(),
    { action: 'request', method: 'POST', url: '{{ftpPortal}}/app/sfs/intake', body: { name: `${MSG('FTP')}.json`, content: JSON.stringify(cleanPayment(MSG('FTP'))), waitForDecisionSeconds: 30 }, expected_status: 200,
      description: 'upload to the inbound folder', text: 'Drop the payment file in the bank\'s FTP inbound folder through the FTP desk', expected: 'The desk confirms the file was uploaded and collects the decision file.', testData: 'One synthetic EUR payment file with a message id unique to the run' },
    { action: 'request', method: 'GET', url: `{{api}}/v1/intake/messages?channel=ftp&q=${MSG('FTP')}`, headers: bearer('maker'), expected_status: 200,
      expect_json: [{ path: 'items', some: { message_id: MSG('FTP'), channel: 'ftp', decision: 'CLEAR' } }], poll: { timeout_ms: 45000, interval_ms: 3000 },
      description: 'find it on channel ftp', text: 'Look the payment up among the payments received over FTP', expected: 'It is listed as received over FTP and cleared.' },
  ],
  specifiedOnly: { awaits: ['ST-EVT-21'], detail: 'The FTP desk route POST /app/sfs/intake is built; the case has not run because no FTP server for SFS\'s FTP intake was available in the EVT trial. Run it in the Sand Bench integration stack, then remove specifiedOnly.' },
  atomicityNote: NO_INTAKE_DELETE,
  tags: ['channels', 'ftp', 'needs-broker', 'specified-not-executable', ...trace(['ST-PTY-02', 'ST-EVT-21'], ['IFS-13', 'IFS-14'], ['intake.message.submit'])],
  dataProfile: SPEC_DATA,
  expected: 'Listed on channel ftp and a decision file written back.',
});

/* ---------------------------------------------------------------- event framework (built, EP-50 EVT) */

interface EvtSpec {
  key: string; name: string; objective: string; description: string; stories: string[]; reqs: string[]; actions: string[];
  severity: CaseDef['severity']; priority: CaseDef['priority']; steps: unknown[]; expected: string;
  testType?: string; awaitsDetail?: string; timeoutSeconds?: number; atomicity?: CaseDef['atomicityNote']; data?: CaseDef['dataProfile'];
}

const SUBMIT = (tag: string) => ({
  action: 'request', method: 'POST', url: '{{api}}/v1/intake/messages', headers: bearer('maker'), body: cleanPayment(MSG(tag)), expected_status: 200,
  expect_json: [{ path: 'decision', equals: 'CLEAR' }], save: { evt_txn: 'transaction_id' },
  description: 'an action that must emit an event', text: 'Send a payment (an action that must produce one event)', expected: 'The payment is screened and cleared.', testData: 'One synthetic EUR payment with a message id unique to the run',
});

/** The API desk's verified webhook deliveries for this run's payment (gavriq-api-desk /app/sfs/deliveries). */
const WEBHOOK_RECEIVED = (extra: unknown[] = []) => ({
  action: 'request', method: 'GET', url: '{{apiPortal}}/app/sfs/deliveries?subject=PaymentMessage/{{evt_txn}}', expected_status: 200,
  expect_json: [{ path: 'data', some: { signatureValid: true, timestampFresh: true, 'verdict.ok': true } }, ...extra], poll: { timeout_ms: 60000, interval_ms: 2000 },
  description: 'API desk verified the webhook', text: 'Ask the API desk whether the webhook for this payment arrived signed and well formed', expected: 'It arrived with a valid signature, a fresh timestamp and every event check passed.',
});

const FEED = (query: string, expect: unknown[], text: string, expected: string, who: 'maker' | 'checker' = 'maker') => ({
  action: 'request', method: 'GET', url: `{{api}}/v1/events?${query}`, headers: bearer(who), expected_status: 200, expect_json: expect,
  description: 'read the pull feed (ST-EVT-18)', text, expected,
});

const BUILT_ON = 'Built and verified on 26 Dec 2026 against SFS main f11fee3 plus the EVT changes, with the four desks receiving (EVT NOTES).';

const EVT: EvtSpec[] = [
  {
    key: 'SFS-EVT-ACTION-EMITS-ONE-EVENT',
    name: 'Every action produces exactly one event with the agreed envelope',
    objective: 'Send a payment and confirm exactly one event about it reaches the bank\'s webhook receiver, signed, in the CloudEvents form, with a sequence number and a fingerprint of its content, and no personal names.',
    description: `After POST /v1/intake/messages, the API desk (the bank's webhook receiver) holds one verified delivery whose subject is PaymentMessage/<transaction id> and which carries one event id; its checks cover the CloudEvents attribute names, specversion 1.0, tenant, actor kind, sequence, datahash over the exact bytes of data and no personal-data field. ${BUILT_ON}`,
    stories: ['ST-EVT-01', 'ST-EVT-02', 'ST-EVT-03', 'ST-EVT-12', 'ST-EVT-17'], reqs: ['IFS-28', 'API-02', 'FNA-02', 'API-16'], actions: ['intake.message.submit'],
    severity: 'critical', priority: 'p0',
    steps: [signIn('maker'), listInForce(), SUBMIT('EVT1'), { ...WEBHOOK_RECEIVED([{ path: 'data.0.eventIds', max_length: 1 }, { path: 'data.0.eventIds', min_length: 1 }]), expected_body_not_contains: 'Corvane' }],
    expected: 'One verified event with the full envelope and no names.',
  },
  {
    key: 'SFS-EVT-DENIED-ACTION-EMITS-NOTHING',
    name: 'A refused action produces no event',
    objective: 'Have the analyst try an action that is refused and confirm no event is produced for it: only actions that really happened become events.',
    description: `The analyst's POST /v1/lists/versions is refused 403; the maker then reads the bank's newest events through the API desk's feed client (POST {{apiPortal}}/app/sfs/feed/pull) and none names the refused version. ${BUILT_ON}`,
    stories: ['ST-EVT-03'], reqs: ['IFS-28', 'FNA-02'], actions: ['screening.list.load', 'event.feed.read'], severity: 'high', priority: 'p1',
    steps: [signIn('analyst'),
      { action: 'request', method: 'POST', url: '{{api}}/v1/lists/versions', headers: bearer('analyst'), body: { source: 'TE-SFS', version: 'te-evt-denied-{{rand}}', entries: [] }, expected_status: 403, expect_json: problemOf('forbidden'),
        description: 'refused action', text: 'As the analyst, try to load a screening list', expected: 'Refused — not allowed (403).' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/sfs/deliveries', expected_status: 200, expected_body_not_contains: 'te-evt-denied-{{rand}}',
        description: 'no event for the refusal', text: 'Look through the events the bank\'s webhook receiver got', expected: 'No event names the refused list.' }],
    expected: 'No event for the refused action.',
  },
  {
    key: 'SFS-EVT-SEQUENCE-GAP-FREE',
    name: 'Event sequence numbers have no gaps',
    objective: 'Send three payments and confirm the bank\'s webhook receiver sees every event in sequence with no gap and no conflict, so a receiver can tell if one went missing.',
    description: `The API desk's record is cleared (POST {{apiPortal}}/app/sfs/reset, so the case runs alone at the desk), then three POST /v1/intake/messages; each payment's event reaches the API desk verified, and the desk's evidence (GET {{apiPortal}}/app/sfs/evidence) reports webhook.ok true: no gap, conflict or failed check for the tenant since the reset. Concurrent writers and rollbacks are covered by the SFS integration test TestST_EVT_04_T2_GapFreeSequenceUnderConcurrencyAndRollback. ${BUILT_ON}`,
    stories: ['ST-EVT-04', 'ST-EVT-09'], reqs: ['IFS-28', 'NFR-11'], actions: ['intake.message.submit'], severity: 'high', priority: 'p1',
    steps: [signIn('maker'), listInForce(),
      { action: 'request', method: 'POST', url: '{{apiPortal}}/app/sfs/reset', body: {}, expected_status: 200,
        description: 'a fresh receiver record', text: 'Clear the API desk\'s record of SFS events, so its evidence covers this case only', expected: 'The desk starts a new record.' },
      SUBMIT('SEQ1'), SUBMIT('SEQ2'), SUBMIT('SEQ3'), WEBHOOK_RECEIVED(),
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/sfs/evidence', expected_status: 200, expect_json: [{ path: 'webhook.ok', equals: true }, { path: 'webhook.tenants', some: { tenant: 'northbridge-uk', failed: 0 } }],
        description: 'no gap at the receiver', text: 'Ask the API desk for its evidence on the bank\'s event stream', expected: 'No gap, no conflict, no failed check.' }],
    expected: 'A gap-free stream at the receiver.',
  },
  {
    key: 'SFS-EVT-KAFKA-DELIVERY',
    name: 'Events are delivered to the bank\'s own Kafka topic',
    objective: 'Send a payment and confirm its event arrives on the bank\'s own Kafka topic in the CloudEvents form, with a data fingerprint the receiver can check.',
    description: `With a Kafka subscription active, the payment's event is on topic t.northbridge-uk.intake (per-tenant topic, AD-19; the domain is the action id's first segment). The Kafka desk reads it through the Redpanda HTTP proxy: POST {{kafkaPortal}}/app/sfs/receive {topic, subject} answers the run's events, and the payment's event is valid with its datahash verified. The proxy drops record headers, so the sink runs in structured mode there (SFS_EVENTS_KAFKA_MODE=structured). ${BUILT_ON}`,
    stories: ['ST-EVT-14', 'ST-EVT-21'], reqs: ['IFS-28', 'TNI-10', 'OSI-12'], actions: ['intake.message.submit'], severity: 'critical', priority: 'p0',
    steps: [signIn('maker'), listInForce(), SUBMIT('EVTK'),
      { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/sfs/run', headers: deskLogin, body: { topic: 't.northbridge-uk.intake', from: 'earliest' }, expected_status: 200,
        description: 'a fresh Kafka desk run', text: 'Start a fresh receiving run on the bank\'s topic at the Kafka desk', expected: 'The desk starts reading the topic from its start.' },
      { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/sfs/receive', headers: deskLogin, body: { topic: 't.northbridge-uk.intake', subject: 'PaymentMessage/{{evt_txn}}', limit: 50 }, expected_status: 200,
        expect_json: [{ path: 'data', some: { 'summary.subject': 'PaymentMessage/{{evt_txn}}', valid: true, 'hash.ok': true } }], poll: { timeout_ms: 60000, interval_ms: 2000 },
        description: 'Kafka desk received it', text: 'Ask the Kafka desk what arrived on the bank\'s topic for this payment', expected: 'One valid event for the payment, its content fingerprint verified.' }],
    expected: 'A valid event on t.northbridge-uk.intake.',
  },
  {
    key: 'SFS-EVT-MQ-DELIVERY',
    name: 'Events are delivered to the bank\'s own MQ queue as persistent messages',
    objective: 'Send a payment and confirm its event is put on the bank\'s MQ events queue as a persistent message in the CloudEvents form.',
    description: `With an MQ subscription active, the payment's event is put persistent on the events queue (SFS_EVENTS_MQ_QUEUE; the MQ desk's SBE_MQ_QUEUE). The MQ desk gets the messages over the messaging REST API: POST {{mqPortal}}/app/sfs/receive {mode: get, subject} answers the run's events, and the payment's event is valid with its datahash verified and its transport persistence persistent. The get removes messages from the test queue. ${BUILT_ON}`,
    stories: ['ST-EVT-15', 'ST-EVT-21'], reqs: ['IFS-28', 'TNI-04', 'TNI-10'], actions: ['intake.message.submit'], severity: 'high', priority: 'p1',
    steps: [signIn('maker'), listInForce(), SUBMIT('EVTM'),
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/sfs/receive', headers: deskLogin, body: { mode: 'get', max: 200, subject: 'PaymentMessage/{{evt_txn}}', limit: 50 }, expected_status: 200,
        expect_json: [{ path: 'data', some: { 'summary.subject': 'PaymentMessage/{{evt_txn}}', valid: true, 'hash.ok': true, 'transport.persistence': 'persistent' } }], poll: { timeout_ms: 60000, interval_ms: 2000 },
        description: 'MQ desk received it', text: 'Ask the MQ desk what arrived for this payment', expected: 'One persistent, valid event for the payment.' }],
    expected: 'One persistent valid message.',
  },
  {
    key: 'SFS-EVT-CSV-SFTP-BATCH',
    name: 'Events are pooled into a CSV file with a manifest and pushed over SFTP',
    objective: 'Send a payment and confirm the bank\'s events are pooled into a CSV file for the time window, pushed to the bank\'s SFTP folder, with a manifest that counts them and fingerprints the file, and that every check of the file passes.',
    description: `One RFC 4180 file per tenant per subscription per window (EVENTING-DESIGN 6.3): uploaded as .part, renamed, then the manifest with counts by type, SHA-256 and the previous file's hash; pinned host key. The FTP desk reads the SFTP folder and checks each batch: GET {{ftpPortal}}/app/sfs/evidence lists a batch for northbridge-uk whose checks all pass. Fails on 26 Dec 2026: the manifest keys counts_by_type by action id while the desk counts the file's type column (the wire type); the choice is open (EVT NOTES). ${BUILT_ON}`,
    stories: ['ST-EVT-16', 'ST-EVT-21'], reqs: ['IFS-13', 'INT-02', 'DSC-15', 'IFS-28'], actions: ['intake.message.submit'], severity: 'high', priority: 'p1',
    steps: [signIn('maker'), listInForce(), SUBMIT('EVTC'),
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/sfs/evidence', expected_status: 200,
        expect_json: [{ path: 'batches', some: { tenant: 'northbridge-uk', ok: true } }], poll: { timeout_ms: 360000, interval_ms: 10000 },
        description: 'FTP desk verified the window', text: 'Ask the FTP desk for the bank\'s event files once the window closes', expected: 'A CSV file and its manifest arrived and every check passed.' }],
    expected: 'A CSV file and a matching manifest.',
    timeoutSeconds: 420,
  },
  {
    key: 'SFS-EVT-WEBHOOK-SIGNED-DELIVERY',
    name: 'Webhook events are signed and verified by the receiver',
    objective: 'Send a payment and confirm the bank\'s webhook receiver gets its event with a valid signature and a fresh timestamp, so it can trust where the event came from.',
    description: `Standard Webhooks headers webhook-id, webhook-timestamp, webhook-signature (v1a ed25519 by default, v1 HMAC-SHA256, both during a key rotation); sent through the API management egress client to the operator-registered endpoint (SFS_EVENTS_WEBHOOK_URL, API-18). The API desk verifies each signature with the keys it was given and reports signatureValid and timestampFresh. ${BUILT_ON}`,
    stories: ['ST-EVT-17', 'ST-EVT-21'], reqs: ['API-16', 'API-18', 'IFS-28'], actions: ['intake.message.submit'], severity: 'critical', priority: 'p0',
    steps: [signIn('maker'), listInForce(), SUBMIT('EVTW'), WEBHOOK_RECEIVED()],
    expected: 'Signature valid, timestamp fresh.',
  },
  {
    key: 'SFS-EVT-FEED-PAGE-CAPPED',
    name: 'The event feed returns at most 100 events a page with a next cursor',
    objective: 'Ask the event feed for five hundred events at once and confirm it returns no more than a hundred with a cursor for the next page, so no client can pull an unbounded amount in one call.',
    description: `GET /v1/events?limit=500 answers 200 {data, next_cursor, has_more} with at most 100 events in the CloudEvents wire form and a signed, caller-bound next_cursor (AD-17, API-06). ${BUILT_ON}`,
    stories: ['ST-EVT-18'], reqs: ['API-06', 'API-01'], actions: ['event.feed.read'], severity: 'medium', priority: 'p2',
    steps: [signIn('maker'), FEED('limit=500', [{ path: 'data', max_length: 100 }, { path: 'next_cursor', exists: true }, { path: 'data.0.specversion', equals: '1.0' }], 'Ask the event feed for 500 events at once', 'At most 100 events come back, with a cursor for the next page.')],
    expected: 'At most 100 items and a next cursor.',
  },
  {
    key: 'SFS-EVT-FEED-CURSOR-BOUND-TO-CALLER',
    name: 'An event feed cursor cannot be used by someone else',
    objective: 'Take the feed\'s next-page cursor issued to the administrator and present it as the checker, another tenant administrator, and confirm it is refused, so a cursor cannot be passed around to read a bank\'s events.',
    description: `The maker GET /v1/events?limit=1 saves next_cursor; the checker (who may read the feed) GET /v1/events?cursor=<that> is refused 400 validation-failed (the cursor's MAC binds tenant and caller, ST-EVT-18 AC-2). ${BUILT_ON}`,
    stories: ['ST-EVT-18'], reqs: ['API-06', 'API-01'], actions: ['event.feed.read'], severity: 'high', priority: 'p1',
    steps: [signIn('maker'), { ...FEED('limit=1', [{ path: 'next_cursor', exists: true }], 'Read one event as the administrator', 'One event and a cursor for the next page.'), save: { evt_cursor: 'next_cursor' } },
      signIn('checker'),
      { action: 'request', method: 'GET', url: '{{api}}/v1/events?cursor={{evt_cursor}}', headers: bearer('checker'), expected_status: 400, expect_json: problemOf('validation-failed'),
        description: 'cursor from another caller', text: 'Present the administrator\'s cursor as the checker', expected: 'Refused: the cursor belongs to someone else.' }],
    expected: 'Refused.',
  },
  {
    key: 'SFS-EVT-REPLAY-ONE-SUBSCRIPTION',
    name: 'A replay re-sends a range of events to one subscription only',
    objective: 'Create a subscription of the case\'s own, ask for a replay of the bank\'s events to it, and confirm the replay is accepted and the subscription\'s status shows its delivery position.',
    description: `POST /v1/event-subscriptions {id, sink, types} (Idempotency-Key) answers 201; POST /v1/event-subscriptions/{id}/replay {from_sequence: 1} answers 202 {subscription_id, from_sequence}; GET /v1/event-subscriptions/{id}/status answers state, checkpoint, head, lag, open dead letters, last error and the lag alert. The sink is the installation's webhook sink ({{evt_webhook_sink}}), so the receiver sees the replayed events as redeliveries with their original ids. ${BUILT_ON}`,
    stories: ['ST-EVT-08', 'ST-EVT-11'], reqs: ['IFS-28', 'NFR-13', 'API-01'], actions: ['event.subscription.create', 'event.replay.start', 'event.subscription.read'], severity: 'high', priority: 'p1',
    steps: [signIn('maker'),
      { action: 'request', method: 'POST', url: '{{api}}/v1/event-subscriptions', headers: { ...bearer('maker'), 'idempotency-key': 'te-sub-{{rand}}' }, body: { id: 'te-rpl-{{rand}}', sink: '{{evt_webhook_sink}}', types: ['intake.*'] }, expected_status: 201,
        expect_json: [{ path: 'tenant_id', equals: 'northbridge-uk' }, { path: 'active', equals: true }], save: { evt_sub: 'id' },
        description: 'create a subscription', text: 'Create a subscription of the case\'s own for payment events', expected: 'The subscription is created for the bank.' },
      { action: 'request', method: 'POST', url: '{{api}}/v1/event-subscriptions/{{evt_sub}}/replay', headers: { ...bearer('maker'), 'idempotency-key': 'te-replay-{{rand}}' }, body: { from_sequence: 1 }, expected_status: 202,
        expect_json: [{ path: 'subscription_id', equals: '{{evt_sub}}' }, { path: 'from_sequence', equals: 1 }],
        description: 'start a replay', text: 'Ask for the bank\'s events to be re-sent to that subscription from the first', expected: 'The replay is accepted.' },
      { action: 'request', method: 'GET', url: '{{api}}/v1/event-subscriptions/{{evt_sub}}/status', headers: bearer('maker'), expected_status: 200,
        expect_json: [{ path: 'subscription.id', equals: '{{evt_sub}}' }, { path: 'head', min: 1 }, { path: 'lag_alert', exists: true }],
        description: 'subscription status', text: 'Read the subscription\'s status', expected: 'It shows its position, lag and alert state.' }],
    expected: 'Replay accepted for that subscription only.',
    atomicity: { reason: 'pending-cleanup', detail: 'SFS has no route yet to pause or retire a subscription (ST-EVT-11 open item), so the case leaves one subscription named te-rpl-<run> behind; it only re-sends events the receiver already holds.' },
    data: NONE,
  },
  {
    key: 'SFS-EVT-DEAD-LETTER-AND-REDRIVE',
    name: 'The dead-letter store lists undeliverable events without their content',
    objective: 'Open the bank\'s dead-letter store and confirm it lists undeliverable events by id and reason without their content.',
    description: `GET /v1/event-dead-letters answers 200 {items} for the bank only, each with event id, subscription, sequence and reason code and never the event's data (ST-EVT-07 AC-4). Making one delivery fail and redriving it (POST /v1/event-dead-letters/{id}/redrive) is covered by TestST_EVT_11_ReplayDeadLettersRedriveAndSinkHealth; a desk answer plan for the webhook receiver can drive it here next. ${BUILT_ON}`,
    stories: ['ST-EVT-07', 'ST-EVT-11'], reqs: ['IFS-28', 'NFR-15', 'DSC-15'], actions: ['event.dead_letter.search'], severity: 'high', priority: 'p1',
    steps: [signIn('maker'),
      { action: 'request', method: 'GET', url: '{{api}}/v1/event-dead-letters?limit=100', headers: bearer('maker'), expected_status: 200, expect_json: [{ path: 'items', exists: true }], expected_body_not_contains: 'Corvane',
        description: 'list dead letters', text: 'Open the bank\'s dead-letter store', expected: 'It lists undeliverable events by id and reason, without their content.' }],
    expected: 'Dead letters without content.',
    data: NONE,
  },
  {
    key: 'SFS-EVT-TENANT-ISOLATION',
    name: 'One bank never receives another bank\'s events',
    objective: 'Confirm a bank\'s event feed and subscriptions only ever carry that bank\'s own events, even when another bank is busy at the same time.',
    description: 'ST-EVT-06 test subscription_cannot_read_other_tenant, ST-EVT-04 outbox_rls_forced: every item of GET /v1/events for northbridge-uk carries tenantid northbridge-uk; with a second tenant configured (SFS_TENANTS) none of its events appears. The feed is built; the case still needs a second tenant persona in the dev roster to bite.',
    stories: ['ST-EVT-06', 'ST-EVT-04'], reqs: ['TNI-10', 'TNI-04', 'TEN-02'], actions: ['event.feed.read'], severity: 'critical', priority: 'p0',
    steps: [signIn('maker'), FEED('limit=100', [{ path: 'data', some: { tenantid: 'northbridge-uk' } }], 'Read the bank\'s event feed', 'Every event belongs to this bank.')],
    expected: 'Only the bank\'s own events.',
    awaitsDetail: 'The dev roster has one tenant only; a second-tenant persona (and its events) is needed before the case can prove isolation rather than presence.',
    testType: 'security',
  },
];

for (const e of EVT) {
  const specified = Boolean(e.awaitsDetail);
  C.push({
    key: e.key, name: e.name, objective: e.objective, description: e.description,
    suiteKey: 'sfs-event-framework', testType: e.testType || 'event', method: 'http', severity: e.severity, priority: e.priority,
    environment: 'gavriq-sfs-enterprise-integration',
    preconditions: 'SFS runs with the event framework on (sfs-migrate up applied 0014), a subscription per channel under test, and the desks of ST-EVT-21 receiving.',
    steps: e.steps,
    ...(specified ? { specifiedOnly: { awaits: e.stories, detail: e.awaitsDetail! } } : {}),
    ...(e.timeoutSeconds ? { timeoutSeconds: e.timeoutSeconds } : { timeoutSeconds: 120 }),
    atomicityNote: e.atomicity || (specified ? SPEC_NOTE : NO_INTAKE_DELETE),
    tags: ['eventing', ...(specified ? ['specified-not-executable'] : []), ...trace(e.stories, e.reqs, e.actions)],
    dataProfile: e.data || SPEC_DATA,
    expected: e.expected,
    attachments: storyLinks(e.stories),
  });
}
