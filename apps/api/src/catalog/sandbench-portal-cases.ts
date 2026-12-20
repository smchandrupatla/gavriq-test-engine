/**
 * Catalog cases for the four standalone portals Sand Bench talks to as
 * external systems:
 *
 *   - gavriq-kafka-desk (Kafka portal — port 8095)
 *   - gavriq-mq-desk    (MQ portal    — port 8092)
 *   - gavriq-ftp-desk   (FTP portal   — port 18102 on staging)
 *   - gavriq-api-desk   (API portal   — port 8093)
 *
 * Each portal is deployed from its own repository with its own compose
 * project (deploy/portals/deploy.mjs). The portals point at Sand Bench via
 * SBE_STUB_BASE / SBE_APP_BASE (host.docker.internal); the staging environment
 * stores each portal URL in its config.vars so the catalog's templating
 * ({{kafkaPortal}}, {{mqPortal}}, {{ftpPortal}}, {{apiPortal}}) picks the right
 * host per environment.
 *
 * Every expectation below is the portal's actual answer, read from the portal
 * sources (apps/<portal>/server.mjs and apps/desks/desk-kernel.mjs in each
 * repository) and confirmed against the deployed containers:
 *   - a send answers 200 with the stored row (direction "send") and one result
 *     per wire; an empty send is not refused — the portal sends a placeholder
 *     message and records it;
 *   - GET /app/ledger?q=<text> searches the portal's whole record, so a case
 *     finds exactly its own row by its per-run tag instead of scanning the
 *     latest 80 rows of /app/log;
 *   - the FTP portal answers 400 for a path that leaves its folder and 404 for
 *     a missing file.
 *
 * Suites + type_keys surface as submenu items under Quality assurance.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

const FILE = 'apps/api/src/catalog/sandbench-portal-cases.ts';

export const SANDBENCH_PORTAL_SUITES: SuiteDef[] = [
  {
    key: 'sb-kafka-portal',
    name: 'Kafka portal integration',
    description:
      'The standalone Kafka portal (gavriq-kafka-desk) answers its own health, reaches Sand Bench\'s testhub, and sends and receives messages through it.',
    typeKey: 'kafkaPortalIntegration',
    category: 'qa',
  },
  {
    key: 'sb-mq-portal',
    name: 'MQ portal integration',
    description:
      'The standalone MQ portal (gavriq-mq-desk) answers its own health, reaches its queue manager, and puts messages on the queue.',
    typeKey: 'mqPortalIntegration',
    category: 'qa',
  },
  {
    key: 'sb-ftp-portal',
    name: 'FTP portal integration',
    description:
      'The standalone FTP portal (gavriq-ftp-desk) answers its own health and lists the files that landed on the shared FTP volume.',
    typeKey: 'ftpPortalIntegration',
    category: 'qa',
  },
  {
    key: 'sb-api-portal',
    name: 'API portal integration',
    description:
      'The standalone API portal (gavriq-api-desk) answers its own health, reaches Sand Bench\'s API, and records inbound deliveries in its own ledger.',
    typeKey: 'apiPortalIntegration',
    category: 'qa',
  },
];

const C: CaseDef[] = [];

const READ_ONLY = { profile: 'none (read-only)', data: 'A single read; nothing is created.', source: 'n/a' };
const HTML = [{ name: 'content-type', contains: 'text/html' }];
const NOT_FOUND = [{ path: 'error', equals: 'not found' }];

/** One row, and only one, in a portal's record carries this per-run tag. */
function ledgerHasOne(portal: string, tag: string, row: Record<string, unknown>, what: string) {
  return {
    action: 'request', method: 'GET', url: `${portal}/app/ledger?q=${tag}`, expected_status: 200,
    expect_json: [{ path: 'data', min_length: 1, max_length: 1 }, ...Object.entries(row).map(([path, equals]) => ({ path: `data.0.${path}`, equals }))],
    poll: { timeout_ms: 5000, interval_ms: 500 },
    description: `portal /app/ledger?q=<tag> holds exactly one row: ${what}`,
    text: 'Search the portal\'s record for this run\'s tag',
    expected: `Exactly one entry is found: ${what}.`,
  };
}

/* ------------------------------------------------------------------------- */
/* Kafka portal                                                              */
/* ------------------------------------------------------------------------- */

const kafkaSend = (tag: string, description: string) => ({
  action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/send',
  body: { target: 'testhub', topic: 'sandbench.out', payload: { echo: tag } },
  expected_status: 200,
  expect_json: [
    { path: 'direction', equals: 'send' },
    { path: 'topic', equals: 'sandbench.out' },
    { path: 'payload.echo', equals: tag },
    { path: 'results.0.via', equals: 'testhub' },
    { path: 'results.0.ok', equals: true },
    { path: 'results.0.status', equals: 200 },
  ],
  description,
  text: 'Ask the Kafka portal to send one message carrying a tag unique to this run',
  expected: 'The portal sends it over the test hub and reports that the test hub accepted it.',
});

C.push(
  {
    key: 'SB-KAFKA-PORTAL-HEALTH',
    name: 'Kafka portal answers that it is healthy',
    objective: 'Confirm the Kafka portal is running and, when asked, says it is healthy, names itself correctly, says it works independently of Sand Bench, and gives no error message.',
    description: 'GET {{kafkaPortal}}/health must return 200, sent as JSON, with status "ok", service "kafkaportal" and decoupled true, never saying decoupled is false, and with no error or stack field in the reply — proof the portal container is up and claims to be independent of Sand Bench\'s own API.',
    suiteKey: 'sb-kafka-portal', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'gavriq-kafka-desk compose project up; port 8095 reachable from the worker.',
    steps: [
      { action: 'request', method: 'GET', url: '{{kafkaPortal}}/health', expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expect_json: [
          { path: 'status', equals: 'ok' },
          { path: 'service', equals: 'kafkaportal' },
          { path: 'decoupled', equals: true },
          { path: 'error', exists: false },
          { path: 'stack', exists: false },
        ],
        expected_body_contains: 'kafkaportal',
        expected_body_not_contains: '"decoupled":false',
        description: 'portal health answer: successful, in the expected data format, says it is healthy, names itself "kafkaportal", says it is independent of Sand Bench, and shows no error message',
        text: 'Ask the Kafka portal whether it is healthy.',
        expected: 'The portal answers successfully in the expected data format. It says it is healthy ("ok"), names itself "kafkaportal" in its answer, says it is independent of Sand Bench, never says it depends on Sand Bench, and the answer contains no error message.' },
    ],
    tags: ['integration', 'portal', 'kafka'],
    dataProfile: READ_ONLY,
    expected: 'The portal answers successfully in the expected data format, says it is healthy ("ok"), names itself "kafkaportal", says it is independent of Sand Bench (decoupled true) and gives no error message.',
  },
  {
    key: 'SB-KAFKA-PORTAL-READY',
    name: 'Kafka portal reports it is ready for traffic',
    objective: 'Confirm the Kafka portal says it is ready, which means its own state file and the wire it uses are in place.',
    description: 'GET {{kafkaPortal}}/ready returns 200 with ready true.',
    suiteKey: 'sb-kafka-portal', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'gavriq-kafka-desk portal container healthy.',
    steps: [
      { action: 'request', method: 'GET', url: '{{kafkaPortal}}/ready', expected_status: 200,
        expect_json: [{ path: 'ready', equals: true }], description: 'portal /ready' },
    ],
    tags: ['integration', 'portal', 'kafka'],
    dataProfile: READ_ONLY,
    expected: '200 {"ready":true}.',
  },
  {
    key: 'SB-KAFKA-PORTAL-SBE-TESTHUB-REACHABLE',
    name: 'Kafka portal can reach the Sand Bench testhub',
    objective: 'Confirm the Kafka portal and Sand Bench\'s testhub can talk — a prerequisite for every send and receive.',
    description: 'GET {{kafkaPortal}}/app/status returns 200 and reports testhub.ok true with status 200 against the testhub base it was configured with (host.docker.internal:18091 on staging), and names redpanda as its default wire (testhub is used only when a send selects it).',
    suiteKey: 'sb-kafka-portal', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Sand Bench testhub up on {{testhub}}; portal env SBE_STUB_BASE points at it.',
    steps: [
      { action: 'request', method: 'GET', url: '{{kafkaPortal}}/app/status', expected_status: 200,
        expect_json: [{ path: 'testhub.ok', equals: true }, { path: 'testhub.status', equals: 200 }, { path: 'defaultWire', equals: 'redpanda' }],
        description: 'portal /app/status' },
    ],
    tags: ['integration', 'portal', 'kafka', 'connectivity'],
    dataProfile: READ_ONLY,
    expected: '200 with testhub.ok true, testhub.status 200 and defaultWire "redpanda".',
  },
  {
    key: 'SB-KAFKA-PORTAL-TOPIC-DEFAULT',
    name: 'Kafka portal advertises its default topic',
    objective: 'Confirm the portal reports the default Kafka topic it writes to, so cases can trust what topic their sends end up on.',
    description: 'GET {{kafkaPortal}}/health returns topic "sandbench.out" — the topic the portal\'s compose file configures and Sand Bench delivers to.',
    suiteKey: 'sb-kafka-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Kafka portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{kafkaPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'topic', equals: 'sandbench.out' }], description: 'portal /health names its topic' },
    ],
    tags: ['integration', 'portal', 'kafka', 'contract'],
    dataProfile: READ_ONLY,
    expected: '200 with topic "sandbench.out".',
  },
  {
    key: 'SB-KAFKA-PORTAL-HEADERS-CATALOG',
    name: 'Kafka portal publishes its header catalogue',
    objective: 'Confirm the portal returns the catalogue of headers it knows about, so test authors can see what every send is required to carry.',
    description: 'GET {{kafkaPortal}}/app/headers returns 200 with a non-empty data array. The array lists the header "x-sandbench-origin", gives it the value "kafka" and marks it as required. The same entry carries all three facts together.',
    suiteKey: 'sb-kafka-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Kafka portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{kafkaPortal}}/app/headers', expected_status: 200,
        expected_body_contains: 'x-sandbench-origin',
        expected_body_not_contains: '"data":[]',
        expect_json: [
          { path: 'data', min_length: 1 },
          { path: 'data', some: { name: 'x-sandbench-origin' } },
          { path: 'data', some: { name: 'x-sandbench-origin', value: 'kafka' } },
          { path: 'data', some: { name: 'x-sandbench-origin', required: true } },
          { path: 'data', some: { name: 'x-sandbench-origin', value: 'kafka', required: true } },
        ],
        description: 'Ask the Kafka portal for its list of expected headers. Check that the request succeeds, that the reply mentions the origin header and that the list is not empty. Then check that the origin header is named in the list, that its value is "kafka", that it is marked as required, and that all three facts sit on the same entry.' },
    ],
    tags: ['integration', 'portal', 'kafka', 'catalog'],
    dataProfile: READ_ONLY,
    expected: 'The portal answers successfully with a non-empty header list. The list names the origin header (x-sandbench-origin), gives it the value "kafka" and marks it as required, all on the same entry.',
  },
  {
    key: 'SB-KAFKA-PORTAL-LOG-READABLE',
    name: 'Kafka portal activity log is readable',
    objective: 'Confirm the Kafka portal\'s recent-activity log can be opened even when nothing has happened yet: the portal answers successfully, in the expected data format, with an activity list (which may be empty) and no error message. Every send/receive case relies on this baseline.',
    description: 'GET {{kafkaPortal}}/app/log returns 200, sent as JSON, with a data array (may be empty) and no error or stack field in the reply.',
    suiteKey: 'sb-kafka-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Kafka portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{kafkaPortal}}/app/log', expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expect_json: [
          { path: 'data', exists: true },
          { path: 'data', min_length: 0 },
          { path: 'data', matches: '^\\[' },
          { path: 'error', exists: false },
          { path: 'stack', exists: false },
        ],
        expected_body_contains: '"data"',
        description: 'portal /app/log answers successfully in the expected data format, with an activity list (empty or not) and no error message',
        text: 'Open the Kafka portal\'s recent-activity log',
        expected: 'The portal answers successfully, in the expected data format, with an activity list (it may be empty) and no error message or internal error trace.' },
    ],
    tags: ['integration', 'portal', 'kafka', 'log'],
    dataProfile: READ_ONLY,
    expected: '200, sent as JSON, with a data array (empty or not) and no error or stack field.',
  },
  {
    key: 'SB-KAFKA-PORTAL-ROUND-TRIP',
    name: 'Kafka portal sends via testhub and the message comes back',
    objective: 'Confirm the testhub wire end to end: when the portal sends a message to the testhub, the testhub records it and the portal records the send once.',
    description: 'POST {{kafkaPortal}}/app/send {target:"testhub",topic:"sandbench.out",payload:{echo:<tag>}} answers 200 with the stored row (direction send) and results[0] {via:testhub, ok:true, status:200}. {{testhub}}/hub/inbox?channel=kafka then holds a kafka row with that payload on topic sandbench.out; {{kafkaPortal}}/app/ledger?q=<tag> holds exactly one send row. Reading a message back from the Kafka wire (/app/inbox) needs a Redpanda broker, which the Render desk does not have, so that read-back is proved only where a broker runs.',
    suiteKey: 'sb-kafka-portal', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Portal up and testhub.ok true; portal pointed at staging testhub.',
    steps: [
      kafkaSend('KAFKA-RT-{{rand}}-{{ts}}', 'portal /app/send via testhub'),
      { action: 'request', method: 'GET', url: '{{testhub}}/hub/inbox?channel=kafka', expected_status: 200,
        expect_json: [{ path: 'data', some: { channel: 'kafka', topic: 'sandbench.out', status: 200, 'payload.echo': 'KAFKA-RT-{{rand}}-{{ts}}' } }],
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'testhub inbox holds the message on topic sandbench.out',
        text: 'Look for that message in the test hub\'s inbox for the Kafka channel',
        expected: 'The test hub lists the message.' },
      ledgerHasOne('{{kafkaPortal}}', 'KAFKA-RT-{{rand}}-{{ts}}', { direction: 'send', topic: 'sandbench.out', 'payload.echo': 'KAFKA-RT-{{rand}}-{{ts}}' }, 'the send'),
    ],
    tags: ['integration', 'portal', 'kafka', 'round-trip'],
    dataProfile: { profile: 'synthetic', data: 'A disposable Kafka message tagged with a per-run value.', source: 'generated at run time' },
    expected: 'Send accepted by testhub; the message is in the testhub inbox and recorded once in the portal.',
  },
  {
    key: 'SB-KAFKA-PORTAL-MULTI-SEND-INDEPENDENT',
    name: 'Kafka portal records two sequential sends as independent entries',
    objective: 'Confirm two sends in a row both land in the portal\'s record, each keeping its own tag — proof that one send does not clobber or shadow the next.',
    description: 'POST {{kafkaPortal}}/app/send twice with two distinct tags ("KAFKA-SEQ-A-…" then "KAFKA-SEQ-B-…"), each answered 200; {{kafkaPortal}}/app/ledger?q=<tag> then holds exactly one send row for each tag.',
    suiteKey: 'sb-kafka-portal', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Kafka portal up and testhub reachable.',
    steps: [
      kafkaSend('KAFKA-SEQ-A-{{rand}}-{{ts}}', 'first send with tag A'),
      kafkaSend('KAFKA-SEQ-B-{{rand}}-{{ts}}', 'second send with tag B'),
      ledgerHasOne('{{kafkaPortal}}', 'KAFKA-SEQ-A-{{rand}}-{{ts}}', { direction: 'send', 'payload.echo': 'KAFKA-SEQ-A-{{rand}}-{{ts}}' }, 'the first send'),
      ledgerHasOne('{{kafkaPortal}}', 'KAFKA-SEQ-B-{{rand}}-{{ts}}', { direction: 'send', 'payload.echo': 'KAFKA-SEQ-B-{{rand}}-{{ts}}' }, 'the second send'),
    ],
    tags: ['integration', 'portal', 'kafka', 'round-trip', 'multi-message'],
    dataProfile: { profile: 'synthetic', data: 'Two disposable Kafka messages with distinct per-run tags.', source: 'generated at run time' },
    expected: 'Both sends accepted; the record holds exactly one entry for each tag.',
  },
  {
    key: 'SB-KAFKA-PORTAL-INVALID-SEND-REJECTED',
    name: 'Kafka portal handles an empty send without a server error',
    objective: 'Confirm the portal does not crash on an empty send: it sends its placeholder message instead and records that, so an operator sees what really went out.',
    description: 'POST {{kafkaPortal}}/app/send {target:"testhub"} with no payload answers 200: the portal substitutes the placeholder payload {MsgId:"KAFKA-APP"}, sends it on the default topic and returns the stored send row with results[0].ok true.',
    suiteKey: 'sb-kafka-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Kafka portal up; testhub reachable.',
    steps: [
      { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/send', body: { target: 'testhub' },
        expected_status: 200,
        expect_json: [{ path: 'direction', equals: 'send' }, { path: 'topic', equals: 'sandbench.out' }, { path: 'payload.MsgId', equals: 'KAFKA-APP' }, { path: 'results.0.ok', equals: true }],
        description: 'empty send: the placeholder message goes out on the default topic' },
    ],
    tags: ['integration', 'portal', 'kafka', 'error-handling'],
    dataProfile: { profile: 'adversarial', data: 'A send that names only the testhub wire; no topic, no payload.', source: 'inline' },
    expected: '200 with the placeholder payload recorded as a send.',
  },
  {
    key: 'SB-KAFKA-PORTAL-UI-SIGNATURE',
    name: 'Kafka portal landing page carries its own name',
    objective: 'Confirm a person browsing to the portal sees the Kafka desk, with the company name in its title, and not a bare directory, an error page or someone else\'s page.',
    description: 'GET {{kafkaPortal}}/ returns 200 HTML whose title is "Kafka Desk — GARVIQ Labs"; the page is read three times to check the start of the title, the end of the title, and that the reply is a web page and not a data reply, an error page or a bare directory listing.',
    suiteKey: 'sb-kafka-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Kafka portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{kafkaPortal}}/', expected_status: 200,
        expect_headers: HTML, expected_body_contains: '<title>Kafka Desk',
        description: 'Open the Kafka portal front page and check that its title starts with "Kafka Desk"',
        expected: 'The front page opens as a normal web page, and its title starts with "Kafka Desk".' },
      { action: 'request', method: 'GET', url: '{{kafkaPortal}}/', expected_status: 200,
        expect_headers: HTML, expected_body_contains: 'GARVIQ Labs</title>',
        description: 'Open the front page again and check that its title ends with the company name',
        expected: 'The page opens as a normal web page, and its title ends with "GARVIQ Labs", so the whole title reads "Kafka Desk — GARVIQ Labs".' },
      { action: 'request', method: 'GET', url: '{{kafkaPortal}}/', expected_status: 200,
        expect_headers: [...HTML, { name: 'content-type', not_contains: 'application/json' }],
        expected_body_not_contains: ['<title>Error', '<title>Index of'],
        description: 'Open the front page once more and check that it is a web page, not a data reply, not an error page and not a bare directory listing',
        expected: 'The page opens as a web page, it is not a data reply, and its title says neither "Error" nor "Index of".' },
    ],
    tags: ['integration', 'portal', 'kafka', 'ui-signature'],
    dataProfile: READ_ONLY,
    expected: 'The portal front page opens as a web page whose title starts with "Kafka Desk" and ends with "GARVIQ Labs", and it is not an error page or a bare directory listing.',
  },
  {
    key: 'SB-KAFKA-PORTAL-DECOUPLED-FROM-SBE',
    name: 'Kafka portal keeps answering when Sand Bench\'s API is irrelevant to it',
    objective: 'Confirm the portal is its own service: it reports itself as independent of Sand Bench and needs no sign-in of its own to answer.',
    description: 'GET {{kafkaPortal}}/health twice, with no sign-in details: both answers must be 200 and advertise decoupled true and basicAuth false, and neither may say decoupled false or basicAuth true — the portal answers without calling the Sand Bench API and without credentials.',
    suiteKey: 'sb-kafka-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{kafkaPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'decoupled', equals: true }, { path: 'basicAuth', equals: false }],
        expected_body_contains: 'basicAuth',
        expected_body_not_contains: '"decoupled":false',
        description: 'portal reports decoupled true',
        text: 'Ask the portal how it describes itself, without giving any sign-in details.',
        expected: 'The portal answers. It says it is independent of Sand Bench, it says it needs no sign-in, its answer names both of those settings, and it never says it depends on Sand Bench.' },
      { action: 'request', method: 'GET', url: '{{kafkaPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'decoupled', equals: true }, { path: 'basicAuth', equals: false }],
        expected_body_not_contains: '"basicAuth":true',
        description: 'portal gives the same answer when asked again',
        text: 'Ask the portal the same question a second time, still without any sign-in details.',
        expected: 'The portal answers again with the same story: independent of Sand Bench, no sign-in needed, and it never says a sign-in is required.' },
    ],
    tags: ['integration', 'portal', 'kafka', 'architecture'],
    dataProfile: READ_ONLY,
    expected: 'The portal answers both times, says it is independent of Sand Bench (decoupled true) and says it needs no sign-in (basicAuth false).',
  },
);

/* ------------------------------------------------------------------------- */
/* MQ portal                                                                 */
/* ------------------------------------------------------------------------- */

/** A send as the standalone MQ desk takes it: it has one wire, the queue manager's REST API. */
const mqSend = (tag: string, description: string) => ({
  action: 'request', method: 'POST', url: '{{mqPortal}}/app/send',
  body: { queue: 'DEV.QUEUE.1', payload: { echo: tag } },
  expected_status: 200,
  expect_json: [
    { path: 'direction', equals: 'send' },
    { path: 'channel', equals: 'mq' },
    { path: 'queue', equals: 'DEV.QUEUE.1' },
    { path: 'payload.echo', equals: tag },
    { path: 'result.via', equals: 'ibm-mq-rest' },
    { path: 'result.status', equals: 201 },
    { path: 'accepted', equals: true },
  ],
  description,
  text: 'Ask the message-queue portal to send one message carrying a tag unique to this run',
  expected: 'The portal puts it on the queue and reports that the queue manager accepted it.',
});

C.push(
  {
    key: 'SB-MQ-PORTAL-HEALTH',
    name: 'MQ portal answers that it is healthy',
    objective: 'Confirm the MQ portal is up, names itself correctly, and gives the same healthy answer when asked twice in a row.',
    description: 'GET {{mqPortal}}/health must return 200 with status "ok" and service "mqdesk" (the GAVRIQ MQ desk names itself "mqdesk"; it does not report a decoupled flag). A second identical GET must give the same answer.',
    suiteKey: 'sb-mq-portal', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'gavriq-mq-desk compose project up; port 8092 reachable from the worker.',
    steps: [
      { action: 'request', method: 'GET', url: '{{mqPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'status', equals: 'ok' }, { path: 'service', equals: 'mqdesk' }, { path: 'decoupled', exists: false }],
        expected_body_contains: 'mqdesk',
        expected_body_not_contains: 'decoupled',
        description: 'portal /health',
        text: 'Ask the MQ portal whether it is healthy',
        expected: 'The portal answers that it is working, says its status is "ok", names itself "mqdesk", and does not mention any detached-mode flag.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'status', equals: 'ok' }, { path: 'service', equals: 'mqdesk' }],
        description: 'portal /health asked a second time',
        text: 'Ask the MQ portal the same health question a second time',
        expected: 'The portal gives the same answer again: working, status "ok", and still names itself "mqdesk".' },
    ],
    tags: ['integration', 'portal', 'mq'],
    dataProfile: READ_ONLY,
    expected: '200 with status "ok" and service "mqdesk", no decoupled flag, and the same answer on a second ask.',
  },
  {
    key: 'SB-MQ-PORTAL-READY',
    name: 'MQ portal reports it is ready for traffic',
    objective: 'Confirm the MQ portal says plainly whether it is ready to send and receive: a clear yes when its queue manager is connected, or a clear no with a reason when it is not, and the same answer every time it is asked.',
    description: 'GET {{mqPortal}}/ready answers 200 {"ready":true} when the queue manager REST endpoint (SBE_MQ_REST) is configured and reachable, and 503 {"ready":false,"message":...} naming what is missing when it is not (a hosted desk without an MQ broker, e.g. on Render). Each answer is held to its own contract: it is sent as structured data, the yes never appears on the 503 and the no never appears on the 200, the 503 carries a non-empty reason and no "Internal Server Error" text, and a second read straight after gives the same answer.',
    suiteKey: 'sb-mq-portal', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'MQ portal container healthy.',
    steps: [
      { action: 'request', method: 'GET', url: '{{mqPortal}}/ready', expected_status: [200, 503],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expect_json: [{ path: 'ready', exists: true }],
        expected_body_not_contains: 'Internal Server Error',
        expect_by_status: {
          '200': { expect_json: [{ path: 'ready', equals: true }], expected_body_not_contains: '"ready":false' },
          '503': { expect_json: [{ path: 'ready', equals: false }, { path: 'message', exists: true }, { path: 'message', min_length: 1 }], expected_body_not_contains: '"ready":true' },
        },
        save: { firstReady: 'ready' },
        description: 'ask the MQ portal whether it is ready: the answer comes back as structured data and is either a clear yes, or a clear no that gives a reason, never a crash page, and the yes or no is kept for the next step' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/ready', expected_status: [200, 503],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expect_json: [{ path: 'ready', equals: '{{firstReady}}' }],
        expect_by_status: {
          '200': { expect_json: [{ path: 'ready', equals: true }], expected_body_not_contains: '"ready":false' },
          '503': { expect_json: [{ path: 'ready', equals: false }, { path: 'message', exists: true }, { path: 'message', min_length: 1 }], expected_body_not_contains: '"ready":true' },
        },
        description: 'ask the MQ portal again straight away: it gives the same yes or no as the first time, again as structured data, and a no still comes with a reason' },
    ],
    tags: ['integration', 'portal', 'mq'],
    dataProfile: READ_ONLY,
    expected: 'The portal answers in the expected data format with {"ready":true} (200), or with {"ready":false} (503) and a non-empty message saying what is missing when no queue manager REST endpoint is configured. The yes never appears on the 503 and the no never appears on the 200, no "Internal Server Error" text appears, and asking a second time gives the same yes or no.',
  },
  {
    key: 'SB-MQ-PORTAL-SBE-TESTHUB-REACHABLE',
    name: 'MQ portal can reach its queue manager',
    objective: 'Confirm the MQ portal can talk to IBM MQ, which every send and receive goes through. (The key keeps its old name so the run history stays attached.)',
    description: 'GET {{mqPortal}}/app/status returns 200 with configured true, queue DEV.QUEUE.1 and mqmgr.ok true with status 200.',
    suiteKey: 'sb-mq-portal', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'MQ portal and its queue manager up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/status', expected_status: 200,
        expect_json: [{ path: 'configured', equals: true }, { path: 'queue', equals: 'DEV.QUEUE.1' }, { path: 'mqmgr.ok', equals: true }, { path: 'mqmgr.status', equals: 200 }],
        description: 'portal /app/status' },
    ],
    tags: ['integration', 'portal', 'mq', 'connectivity', 'needs-broker'],
    dataProfile: READ_ONLY,
    expected: 'configured true, mqmgr.ok true and mqmgr.status 200 in /app/status.',
  },
  {
    key: 'SB-MQ-PORTAL-HEADERS-CATALOG',
    name: 'MQ desk does not publish a header catalogue route',
    objective: 'Pin the GAVRIQ MQ desk contract: the header catalogue route of the old Sand Bench MQ portal is gone, and asking for it is a clean "not found" answer, sent as structured data with no internal error details and no leftover catalogue content, not a crash.',
    description: 'GET {{mqPortal}}/app/headers returns 404 {"error":"not found"}, as structured data, with no internal error trace and no catalogue content in the reply.',
    suiteKey: 'sb-mq-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'MQ portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/headers', expected_status: 404,
        expect_json: [
          { path: 'error', equals: 'not found' },
          { path: 'stack', exists: false },
          { path: 'data', exists: false },
        ],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expected_body_contains: 'not found',
        expected_body_not_contains: '    at ',
        description: 'asking for the removed header catalogue page returns 404 with a "not found" message sent as structured data, no internal error trace and no catalogue content' },
    ],
    tags: ['integration', 'portal', 'mq', 'catalog'],
    dataProfile: READ_ONLY,
    expected: '404 {"error":"not found"} sent as structured data, with the words "not found" shown, no internal error trace and no catalogue content in the reply.',
  },
  {
    key: 'SB-MQ-PORTAL-LOG-READABLE',
    name: 'MQ portal activity log is readable',
    objective: 'Confirm the MQ portal\'s recent-activity log can be opened even when nothing has happened yet: the portal answers successfully, in the expected data format, with an activity list (which may be empty) and no error message.',
    description: 'GET {{mqPortal}}/app/log returns 200, sent as JSON, with a data array (may be empty) and no error field in the reply.',
    suiteKey: 'sb-mq-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'MQ portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/log', expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expect_json: [
          { path: 'data', exists: true },
          { path: 'data', min_length: 0 },
          { path: 'error', exists: false },
        ],
        expected_body_contains: '"data"',
        description: 'portal /app/log answers successfully in the expected data format, with an activity list (empty or not) and no error message',
        text: 'Open the MQ portal\'s recent-activity log',
        expected: 'The portal answers successfully, in the expected data format, with an activity list (it may be empty) and no error message.' },
    ],
    tags: ['integration', 'portal', 'mq', 'log'],
    dataProfile: READ_ONLY,
    expected: '200, sent as JSON, with a data array (empty or not) and no error field.',
  },
  {
    key: 'SB-MQ-PORTAL-SEND-ACCEPTED',
    name: 'MQ portal accepts a well-formed send',
    objective: 'Confirm a well-formed send is accepted by the queue manager and recorded once by the portal.',
    description: 'POST {{mqPortal}}/app/send {queue:"DEV.QUEUE.1",payload:{echo:<tag>}} answers 200 with the stored row (direction send), result {via:ibm-mq-rest, status:201} and accepted true. {{mqPortal}}/app/ledger?q=<tag> then holds exactly one send row.',
    suiteKey: 'sb-mq-portal', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'MQ portal and its queue manager up.',
    steps: [
      mqSend('MQ-RT-{{rand}}-{{ts}}', 'portal /app/send'),
      ledgerHasOne('{{mqPortal}}', 'MQ-RT-{{rand}}-{{ts}}', { direction: 'send', queue: 'DEV.QUEUE.1', 'payload.echo': 'MQ-RT-{{rand}}-{{ts}}' }, 'the send'),
    ],
    tags: ['integration', 'portal', 'mq', 'round-trip', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: 'A disposable MQ payload tagged with a per-run value.', source: 'generated at run time' },
    expected: 'Send accepted by the queue manager and recorded once in the portal.',
  },
  {
    key: 'SB-MQ-PORTAL-MULTI-SEND-INDEPENDENT',
    name: 'MQ portal records two sequential sends as independent entries',
    objective: 'Confirm two sends in a row both land in the portal\'s record, each keeping its own tag — proof that one send does not clobber or shadow the next.',
    description: 'POST {{mqPortal}}/app/send twice with two distinct per-run tags, each answered 200; {{mqPortal}}/app/ledger?q=<tag> then holds exactly one send row for each tag.',
    suiteKey: 'sb-mq-portal', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'MQ portal and its queue manager up.',
    steps: [
      mqSend('MQ-SEQ-A-{{rand}}-{{ts}}', 'first send with tag A'),
      mqSend('MQ-SEQ-B-{{rand}}-{{ts}}', 'second send with tag B'),
      ledgerHasOne('{{mqPortal}}', 'MQ-SEQ-A-{{rand}}-{{ts}}', { direction: 'send', 'payload.echo': 'MQ-SEQ-A-{{rand}}-{{ts}}' }, 'the first send'),
      ledgerHasOne('{{mqPortal}}', 'MQ-SEQ-B-{{rand}}-{{ts}}', { direction: 'send', 'payload.echo': 'MQ-SEQ-B-{{rand}}-{{ts}}' }, 'the second send'),
    ],
    tags: ['integration', 'portal', 'mq', 'round-trip', 'multi-message', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: 'Two disposable MQ payloads with distinct per-run tags.', source: 'generated at run time' },
    expected: 'Both sends accepted; the record holds exactly one entry for each tag.',
  },
  {
    key: 'SB-MQ-PORTAL-INVALID-SEND-REJECTED',
    name: 'MQ desk refuses an empty send with a clear 422',
    objective: 'Confirm the desk does not crash or send a made-up message on an empty send: it refuses it, says why in a tidy structured reply, and shows no internal error details and no stored message.',
    description: 'POST {{mqPortal}}/app/send with an empty object answers 422 {"error":"payload must be a JSON object"}, sent as structured data, with the reason shown in both the error field and the raw reply, and with no internal error trace and no stored-message data in the reply.',
    suiteKey: 'sb-mq-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'MQ portal up.',
    steps: [
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/send', body: {},
        expected_status: 422,
        expect_json: [
          { path: 'error', equals: 'payload must be a JSON object' },
          { path: 'error', contains: 'JSON object' },
          { path: 'stack', exists: false },
          { path: 'data', exists: false },
        ],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expected_body_contains: 'payload must be a JSON object',
        expected_body_not_contains: '    at ',
        description: 'empty send: refused with a clear message, sent as structured data, with no internal error trace and no stored message',
        text: 'Send an empty message to the MQ desk',
        expected: 'The desk refuses it as unprocessable (422) and says "payload must be a JSON object", both in the error field and in the raw reply, sent as structured data, with no internal error trace and no stored-message data.' },
    ],
    tags: ['integration', 'portal', 'mq', 'error-handling'],
    dataProfile: { profile: 'adversarial', data: 'An empty object.', source: 'inline' },
    expected: '422 {"error":"payload must be a JSON object"}, sent as structured data, with no internal error trace and no stored-message data in the reply.',
  },
  {
    key: 'SB-MQ-PORTAL-UI-SIGNATURE',
    name: 'MQ portal landing page carries its own name',
    objective: 'Confirm a person browsing to the portal sees the MQ desk by name, on a normal web page and not on an error page or a bare directory listing.',
    description: 'GET {{mqPortal}}/ returns 200 HTML whose title is "GARVIQ MQ Desk"; the page is read three times to check the start of the title, that the title is properly closed, and that the reply is a web page and not a data reply, an error page or a bare directory listing.',
    suiteKey: 'sb-mq-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'MQ portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{mqPortal}}/', expected_status: 200,
        expect_headers: HTML, expected_body_contains: '<title>GARVIQ MQ Desk',
        description: 'Open the MQ portal front page and check that its title starts with "GARVIQ MQ Desk"',
        expected: 'The front page opens as a normal web page, and its title starts with "GARVIQ MQ Desk".' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/', expected_status: 200,
        expect_headers: [...HTML, { name: 'content-type', not_contains: 'application/json' }],
        expected_body_contains: '</title>',
        description: 'Open the front page again and check that it is a web page, not a data reply, and that its title is properly closed',
        expected: 'The page opens as a web page, it is not a data reply, and its title is a complete title and not a cut-off one.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/', expected_status: 200,
        expect_headers: HTML, expected_body_not_contains: '<title>Error',
        description: 'Open the front page once more and check that it is not an error page',
        expected: 'The page opens as a normal web page, and its title does not say "Error".' },
    ],
    tags: ['integration', 'portal', 'mq', 'ui-signature'],
    dataProfile: READ_ONLY,
    expected: 'The portal front page opens as a web page whose title starts with "GARVIQ MQ Desk" and is properly closed, and it is not a data reply or an error page.',
  },
  {
    key: 'SB-MQ-PORTAL-DECOUPLED-FROM-SBE',
    name: 'MQ portal keeps answering independently of Sand Bench',
    objective: 'Confirm the message-queue portal still answers on its own, naming its queue manager and its queue, without relying on Sand Bench or the test hub for its answer.',
    description: 'GET {{mqPortal}}/app/status answers 200 on its own, sent as JSON, reporting a named queue manager (qmgr) and a named queue without depending on Sand Bench or the testhub (the desk reports no decoupled flag, so none appears in the reply).',
    suiteKey: 'sb-mq-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'MQ portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/status', expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expect_json: [
          { path: 'qmgr', exists: true },
          { path: 'qmgr', matches: '.+' },
          { path: 'queue', exists: true },
          { path: 'queue', matches: '.+' },
          { path: 'decoupled', exists: false },
        ],
        expected_body_contains: '"qmgr"',
        expected_body_not_contains: '"decoupled"',
        description: 'the portal answers its own status request as structured data, naming its queue manager and its queue (neither left empty) and showing no "decoupled" flag, so nothing in the answer depends on Sand Bench or the test hub' },
    ],
    tags: ['integration', 'portal', 'mq', 'architecture'],
    dataProfile: READ_ONLY,
    expected: '200 sent as structured data, with the queue manager (qmgr) and the queue both named and not empty, and no decoupled flag anywhere in the reply.',
  },
  {
    key: 'SB-MQ-PORTAL-UNKNOWN-ROUTE-404',
    name: 'MQ portal returns a clean 404 for unknown paths',
    objective: 'Confirm the portal clearly reports that an unknown page cannot be found, in a tidy structured message that says "not found" and nothing more, with no internal error details, so a wrong address does not crash the service.',
    description: 'GET {{mqPortal}}/does/not/exist returns 404 {"error":"not found"}, as structured data, with no internal error trace, no extra message and no stray data in the reply.',
    suiteKey: 'sb-mq-portal', testType: 'integration', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'MQ portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{mqPortal}}/does/not/exist', expected_status: 404,
        expect_json: [
          ...NOT_FOUND,
          { path: 'stack', exists: false },
          { path: 'message', exists: false },
          { path: 'data', exists: false },
        ],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expected_body_contains: 'not found',
        expected_body_not_contains: '    at ',
        description: 'unknown path returns 404 with a "not found" message sent as structured data; the reply holds only that message, with no internal error trace, no extra message and no stray data' },
    ],
    tags: ['integration', 'portal', 'mq', 'error-handling'],
    dataProfile: { profile: 'adversarial', data: 'A random unmapped path.', source: 'inline' },
    expected: '404 "not found" on unknown path, sent as structured data, with the words "not found" shown and nothing else in the reply: no internal error trace, no extra message and no stray data.',
  },
);

/* ------------------------------------------------------------------------- */
/* FTP portal                                                                */
/* ------------------------------------------------------------------------- */

C.push(
  {
    key: 'SB-FTP-PORTAL-HEALTH',
    name: 'FTP portal answers that it is healthy',
    objective: 'Confirm the FTP portal is running and names itself.',
    description: 'GET {{ftpPortal}}/health returns 200 with status "ok", service "ftpdesk" and reports the FTP root it reads from.',
    suiteKey: 'sb-ftp-portal', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'gavriq-ftp-desk compose project up; port 18102 reachable from the worker.',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'status', equals: 'ok' }, { path: 'service', equals: 'ftpdesk' }, { path: 'root', exists: true }],
        description: 'portal /health' },
    ],
    tags: ['integration', 'portal', 'ftp'],
    dataProfile: READ_ONLY,
    expected: '200 with service "ftpdesk".',
  },
  {
    key: 'SB-FTP-PORTAL-READY',
    name: 'FTP portal reports it is ready',
    objective: 'Confirm the FTP portal says it is ready for its reads: it must answer successfully, in the expected data format, with an explicit "ready" answer of yes and never an answer of no.',
    description: 'GET {{ftpPortal}}/ready returns 200 {"ready":true}, sent as JSON, and the reply never says "ready":false.',
    suiteKey: 'sb-ftp-portal', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'FTP portal container healthy.',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/ready', expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expect_json: [{ path: 'ready', equals: true }],
        expected_body_contains: '"ready":true',
        expected_body_not_contains: '"ready":false',
        description: 'portal /ready answers successfully in the expected data format, says it is ready, and does not say it is not ready' },
    ],
    tags: ['integration', 'portal', 'ftp'],
    dataProfile: READ_ONLY,
    expected: 'The portal answers successfully (200) in the expected data format with {"ready":true}, and the reply does not say {"ready":false}.',
  },
  {
    key: 'SB-FTP-PORTAL-FILES-LIST',
    name: 'FTP portal lists the files on the shared volume',
    objective: 'Confirm the FTP portal returns a file listing — empty or not — rather than erroring on the shared FTP volume read.',
    description: 'GET {{ftpPortal}}/app/files returns 200 with a data array (possibly empty) representing files under the configured root.',
    suiteKey: 'sb-ftp-portal', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'FTP portal up; FTP data volume mounted read-only (may be empty on staging).',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/files', expected_status: 200,
        expect_json: [{ path: 'data', exists: true }], description: 'portal /app/files' },
    ],
    tags: ['integration', 'portal', 'ftp', 'files'],
    dataProfile: { profile: 'none (read-only)', data: 'A single GET; volume is mounted read-only.', source: 'n/a' },
    expected: '200 with a data array.',
  },
  {
    key: 'SB-FTP-PORTAL-FILES-PREFIX-FILTER-ACCEPTED',
    name: 'FTP portal accepts a prefix filter without error',
    objective: 'Confirm the file listing can be narrowed to names that start with a given text, and that a text no file starts with gives an empty list rather than everything, without any error message.',
    description: 'GET {{ftpPortal}}/app/files?prefix=none/nowhere/ returns 200 in the portal\'s usual data format with an empty data array (no first entry): no file name starts with that prefix, and the reply carries no error field or error text.',
    suiteKey: 'sb-ftp-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'FTP portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/files?prefix=none/nowhere/', expected_status: 200,
        expect_json: [
          { path: 'data', exists: true },
          { path: 'data', max_length: 0 },
          { path: 'data.0', exists: false },
          { path: 'error', exists: false },
        ],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expected_body_contains: '"data"',
        expected_body_not_contains: '"error"',
        description: 'Ask the file desk for files whose names start with a text nothing matches. It must answer successfully in its usual data format with a list that is present and empty (not even a first entry), and the reply must not contain any error message.' },
    ],
    tags: ['integration', 'portal', 'ftp', 'filter'],
    dataProfile: { profile: 'none (read-only)', data: 'A prefix query string on a GET.', source: 'inline' },
    expected: 'The portal answers successfully (200) in its usual data format with a list that is present and empty, with no first entry, and the reply contains no error field or error text.',
  },
  {
    key: 'SB-FTP-PORTAL-LOG-READABLE',
    name: 'FTP portal recent-arrivals log is readable',
    objective: 'Confirm the recent-arrivals view returns cleanly even with no deliveries yet.',
    description: 'GET {{ftpPortal}}/app/log returns 200 with a data array.',
    suiteKey: 'sb-ftp-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'FTP portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/log', expected_status: 200,
        expect_json: [{ path: 'data', exists: true }], description: 'portal /app/log' },
    ],
    tags: ['integration', 'portal', 'ftp', 'log'],
    dataProfile: READ_ONLY,
    expected: '200 with a data array.',
  },
  {
    key: 'SB-FTP-PORTAL-LEDGER-SEARCH',
    name: 'FTP portal ledger search answers cleanly with no match',
    objective: 'Confirm searching the delivered files for a text that occurs nowhere gives an empty result and repeats what was searched for. Also confirm that asking the same question again gives the same empty answer.',
    description: 'GET {{ftpPortal}}/app/ledger?q=NO-SUCH-NEEDLE-<per-run> returns 200 with query equal to the search text, an empty data array and no error text in the body. The same search sent a second time gives the same answer.',
    suiteKey: 'sb-ftp-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'FTP portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/ledger?q=NO-SUCH-NEEDLE-{{rand}}-{{ts}}', expected_status: 200,
        expected_body_contains: 'NO-SUCH-NEEDLE-{{rand}}-{{ts}}',
        expected_body_not_contains: 'Internal Server Error',
        expect_json: [{ path: 'query', equals: 'NO-SUCH-NEEDLE-{{rand}}-{{ts}}' }, { path: 'data', exists: true }, { path: 'data', max_length: 0 }],
        description: 'Search the delivered files for a text nothing contains. The search succeeds, the answer repeats the searched text back, the list of results is present but empty, and the answer shows no error text.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/ledger?q=NO-SUCH-NEEDLE-{{rand}}-{{ts}}', expected_status: 200,
        expected_body_contains: '"data"',
        expect_json: [{ path: 'query', equals: 'NO-SUCH-NEEDLE-{{rand}}-{{ts}}' }, { path: 'data', max_length: 0 }],
        description: 'Search for the same text a second time. The search succeeds again, the answer still repeats the searched text back, and the list of results is still empty, so searching changed nothing.' },
    ],
    tags: ['integration', 'portal', 'ftp', 'search'],
    dataProfile: { profile: 'synthetic', data: 'A search text unique to this run, which no file can contain.', source: 'generated at run time' },
    expected: '200 with no matches, the query echoed and no error text in the answer; the same search a second time gives the same empty result.',
  },
  {
    key: 'SB-FTP-PORTAL-FILE-OUT-OF-ROOT-REFUSED',
    name: 'FTP portal refuses a path that escapes the FTP root',
    objective: 'Confirm the portal refuses a file name that tries to climb out of its own folder — the first guard against reading files it must not show.',
    description: 'GET {{ftpPortal}}/app/file?name=../etc/passwd returns 400 {"error":"invalid file name"}; the download route answers the same way.',
    suiteKey: 'sb-ftp-portal', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'FTP portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/file?name=../etc/passwd',
        expected_status: 400, expect_json: [{ path: 'error', equals: 'invalid file name' }],
        expected_body_not_contains: 'root:', description: 'view route refuses the escape' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/download?name=../../etc/passwd',
        expected_status: 400, expect_json: [{ path: 'error', equals: 'invalid file name' }],
        expected_body_not_contains: 'root:', description: 'download route refuses the escape' },
    ],
    tags: ['integration', 'portal', 'ftp', 'security'],
    dataProfile: { profile: 'adversarial', data: 'File names with parent-directory components.', source: 'inline' },
    expected: '400 "invalid file name" on both routes; no file content returned.',
  },
  {
    key: 'SB-FTP-PORTAL-FILE-NOT-FOUND-CLEAN-404',
    name: 'FTP portal returns a clean 404 for a missing file name',
    objective: 'Confirm the portal clearly reports when a requested file does not exist, so the operator can distinguish a missing file from a successful download. The answer must be the short "file not found" message in the portal\'s usual data format, not a web page or an error dump.',
    description: 'GET {{ftpPortal}}/app/file?name=no-such-file-<per-run>.txt returns 404 {"error":"file not found"}, in the portal\'s usual data format, with no web page and no extra error details.',
    suiteKey: 'sb-ftp-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'FTP portal up; FTP root mounted.',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/file?name=no-such-file-{{rand}}-{{ts}}.txt',
        expected_status: 404,
        expect_json: [
          { path: 'error', equals: 'file not found' },
          { path: 'stack', exists: false },
        ],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expected_body_contains: 'file not found',
        expected_body_not_contains: '<html',
        description: 'Ask for a file name that cannot exist. The portal must answer "not found" with the short message "file not found" in its usual data format, must not return a web page, and must not add any error details.' },
    ],
    tags: ['integration', 'portal', 'ftp', 'files', 'error-handling'],
    dataProfile: { profile: 'synthetic', data: 'A file name unique to this run, which cannot exist on the FTP volume.', source: 'generated at run time' },
    expected: '404 "file not found". The answer is the short message in the portal\'s usual data format, it is not a web page, and it carries no extra error details.',
  },
  {
    key: 'SB-FTP-PORTAL-UI-SIGNATURE',
    name: 'FTP portal landing page carries its own name',
    objective: 'Confirm that a person who opens the FTP portal\'s front page sees a page that names itself as the FTP application, with the company name in its title, and that it is a real web page rather than an error.',
    description: 'GET {{ftpPortal}}/ returns 200 HTML whose title is "FTP Application — GARVIQ Labs"; the page is read three times to check the start of the title, the end of the title, and that the reply is a web page and not a data reply or an error page.',
    suiteKey: 'sb-ftp-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'FTP portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/', expected_status: 200,
        expect_headers: HTML, expected_body_contains: '<title>FTP Application',
        description: 'Open the FTP portal front page and check that its title starts with "FTP Application"',
        expected: 'The front page opens as a normal web page, and its title starts with "FTP Application".' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/', expected_status: 200,
        expect_headers: HTML, expected_body_contains: 'GARVIQ Labs</title>',
        description: 'Open the front page again and check that its title ends with the company name',
        expected: 'The page opens as a normal web page, and its title ends with "GARVIQ Labs", so the whole title reads "FTP Application — GARVIQ Labs".' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/', expected_status: 200,
        expect_headers: [...HTML, { name: 'content-type', not_contains: 'application/json' }],
        expected_body_not_contains: '<title>Error',
        description: 'Open the front page once more and check that it is a web page, not a data reply and not an error page',
        expected: 'The page opens as a web page, it is not a data reply, and its title does not say "Error".' },
    ],
    tags: ['integration', 'portal', 'ftp', 'ui-signature'],
    dataProfile: READ_ONLY,
    expected: 'The portal front page opens as a web page whose title starts with "FTP Application" and ends with "GARVIQ Labs", and it is not an error page.',
  },
  {
    key: 'SB-FTP-PORTAL-UNKNOWN-ROUTE-404',
    name: 'FTP portal returns a clean 404 for unknown paths',
    objective: 'Confirm the portal clearly reports that an unknown page cannot be found, rather than crashing. The answer must be the short "not found" message in the portal\'s usual data format, not a broken page or an error dump.',
    description: 'GET {{ftpPortal}}/does/not/exist returns 404 {"error":"not found"} in the portal\'s usual data format, with nothing more than that short message: no error trace, no extra data and no web page.',
    suiteKey: 'sb-ftp-portal', testType: 'integration', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'FTP portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/does/not/exist', expected_status: 404,
        expect_json: [
          { path: 'error', equals: 'not found' },
          { path: 'error', max_length: 9 },
          { path: 'stack', exists: false },
          { path: 'data', exists: false },
        ],
        expect_headers: [
          { name: 'content-type', contains: 'application/json' },
          { name: 'content-type', not_contains: 'html' },
        ],
        expected_body_contains: 'not found',
        expected_body_not_contains: '<html',
        description: 'Ask for a page that does not exist. The portal must answer "page not found", with the message "not found" in its usual data format. The message must be just those two words, with no error details and no extra data, and the portal must not return a web page.' },
    ],
    tags: ['integration', 'portal', 'ftp', 'error-handling'],
    dataProfile: { profile: 'adversarial', data: 'A random unmapped path.', source: 'inline' },
    expected: '404 "not found" on unknown path. The answer is the short "not found" message in the portal\'s usual data format, with no error details or extra data, and it is not a web page.',
  },
  {
    key: 'SB-FTP-PORTAL-ROOT-ADVERTISED',
    name: 'FTP portal advertises the FTP root it reads from',
    objective: 'Confirm the portal tells operators which folder it is reading from, so a wrong mount is obvious — here the folder Sand Bench shares with it. The check also makes sure the folder named is the "sandbench" folder itself: not the whole shared volume, and not a folder placed inside itself.',
    description: 'GET {{ftpPortal}}/health returns root "/ftp/sandbench": the "sandbench" folder of the volume the staging Sand Bench stack shares with the portal (sbe-shared-ftp mounted at /ftp).',
    suiteKey: 'sb-ftp-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'FTP portal deployed with deploy/portals/deploy.mjs (shared volume mounted at /ftp).',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/health', expected_status: 200,
        expect_json: [
          { path: 'root', exists: true },
          { path: 'root', equals: '/ftp/sandbench' },
          { path: 'root', matches: '^/ftp/' },
          { path: 'root', contains: 'sandbench' },
          { path: 'root', matches: '^(?!/ftp/?$)' },
        ],
        expected_body_contains: '/ftp/sandbench',
        expected_body_not_contains: '/ftp/sandbench/sandbench',
        description: 'Ask the portal how it is doing and check the folder it says it reads from: it must answer successfully, name that folder, and name exactly the "sandbench" folder of the shared volume' },
    ],
    tags: ['integration', 'portal', 'ftp', 'contract'],
    dataProfile: READ_ONLY,
    expected: 'The portal answers successfully and names its reading folder as "/ftp/sandbench": the answer has a folder entry, the folder sits inside the shared volume at /ftp, it is the "sandbench" folder, it is not the whole shared volume, and the folder name is not repeated inside itself.',
  },
);

/* ------------------------------------------------------------------------- */
/* API portal                                                                */
/* ------------------------------------------------------------------------- */

const apiInbound = (path: string, body: Record<string, unknown>, description: string) => ({
  action: 'request', method: 'POST', url: `{{apiPortal}}${path}`, body,
  expected_status: 200,
  expect_json: [{ path: 'received', equals: true }, { path: 'path', equals: path }, { path: 'contentType', equals: 'application/json' }, { path: 'bytes', min: 1 }],
  description,
  text: 'Deliver one message to the API portal, carrying a tag unique to this run',
  expected: 'The portal answers that it received the message.',
});

C.push(
  {
    key: 'SB-API-PORTAL-HEALTH',
    name: 'API portal answers that it is healthy',
    objective: 'Confirm the standalone API portal is up, names itself and keeps its record in its own database.',
    description: 'GET {{apiPortal}}/health returns 200 with status "ok", service "apiportal", decoupled true and mode "postgres" when the desk has its own database or "memory" when it runs without one (e.g. the free Render desk).',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'gavriq-api-desk compose project up; port 8093 reachable; its Postgres healthy.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'status', equals: 'ok' }, { path: 'service', equals: 'apiportal' }, { path: 'mode', matches: '^(postgres|memory)$' }],
        description: 'portal /health' },
    ],
    tags: ['integration', 'portal', 'api'],
    dataProfile: READ_ONLY,
    expected: '200 with service "apiportal" and mode "postgres" or "memory".',
  },
  {
    key: 'SB-API-PORTAL-READY',
    name: 'API portal reports it is ready',
    objective: 'Confirm the API portal says it is ready to take requests because its ledger can be reached, and that it keeps saying so when asked a second time.',
    description: 'GET {{apiPortal}}/ready returns 200 as JSON with ready true (never ready false) and mode "postgres" (a query ran against its database) or "memory" (no database configured); a second GET returns the same ready true answer.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API portal container healthy; its database healthy.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/ready', expected_status: 200,
        expect_json: [{ path: 'ready', equals: true }, { path: 'mode', matches: '^(postgres|memory),
  {
    key: 'SB-API-PORTAL-SBE-APP-REACHABLE',
    name: 'API portal can reach the Sand Bench application',
    objective: 'Confirm the API portal can call back into Sand Bench, and keeps being able to when asked a second time. Every later round-trip test depends on this link working.',
    description: 'GET {{apiPortal}}/app/status returns 200 in the portal\'s JSON data format (not a web page), names its application link, and reports app.ok true with status 200 against the Sand Bench API base it was configured with. The same question is asked a second time and must give the same healthy answer.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Sand Bench API up on {{api}}; portal env SBE_APP_BASE points at it.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/status', expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expect_json: [{ path: 'app.ok', equals: true }, { path: 'app.status', equals: 200 }],
        expected_body_contains: '"app"',
        expected_body_not_contains: ['<!DOCTYPE', '<html'],
        description: 'Ask the API portal how its link to the Sand Bench application is. It must answer successfully in its usual data format (not a web page), include its application link, say the link is working (true) and say Sand Bench answered with success (200).',
        expected: 'The portal answers successfully with data (not a web page); the application link is reported as working and Sand Bench\'s own answer is reported as success.' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/status', expected_status: 200,
        expect_json: [{ path: 'app.ok', equals: true }, { path: 'app.status', equals: 200 }],
        description: 'Ask the portal a second time. It must still answer successfully, still say the link to Sand Bench is working (true) and still report that Sand Bench answered with success (200).',
        expected: 'The second answer is also successful and says the same thing: the link to Sand Bench is working and Sand Bench answered with success.' },
    ],
    tags: ['integration', 'portal', 'api', 'connectivity'],
    dataProfile: READ_ONLY,
    expected: 'Both times the portal answers successfully with data (not a web page), says its link to Sand Bench is working (true) and that Sand Bench answered with success (200).',
  },
  {
    key: 'SB-API-PORTAL-HEADERS-CATALOG',
    name: 'API portal publishes its header catalogue',
    objective: 'Confirm the portal returns the headers every inbound call is expected to carry.',
    description: 'GET {{apiPortal}}/app/headers returns 200 with a non-empty data array. The array lists the header "x-sandbench-origin", gives it the value "api" and marks it as required. The same entry carries all three facts together.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/headers', expected_status: 200,
        expected_body_contains: 'x-sandbench-origin',
        expected_body_not_contains: '"data":[]',
        expect_json: [
          { path: 'data', min_length: 1 },
          { path: 'data', some: { name: 'x-sandbench-origin' } },
          { path: 'data', some: { name: 'x-sandbench-origin', value: 'api' } },
          { path: 'data', some: { name: 'x-sandbench-origin', required: true } },
          { path: 'data', some: { name: 'x-sandbench-origin', value: 'api', required: true } },
        ],
        description: 'Ask the API portal for its list of expected headers. Check that the request succeeds and the list is not empty. Then check that the origin header is named in the list, that its value is "api", and that it is marked as required.' },
    ],
    tags: ['integration', 'portal', 'api', 'catalog'],
    dataProfile: READ_ONLY,
    expected: 'The portal answers successfully with a non-empty header list. The list names the origin header (x-sandbench-origin), gives it the value "api" and marks it as required, all on the same entry.',
  },
  {
    key: 'SB-API-PORTAL-INBOUND-RECORD',
    name: 'API portal records an inbound call in its ledger',
    objective: 'Confirm the portal\'s inbound endpoint records what it receives — the core of the "downstream API" simulation.',
    description: 'POST {{apiPortal}}/inbound/pacs.008 with a tagged JSON body answers 200 {received:true, path:"/inbound/pacs.008", contentType:"application/json"}. {{apiPortal}}/app/ledger?q=<tag> then holds exactly one row: direction receive, that path, payload.tag = the tag.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API portal up; its ledger reachable.',
    steps: [
      apiInbound('/inbound/pacs.008', { tag: 'API-RT-{{rand}}-{{ts}}', payload: { msg: 'api-portal-inbound' } }, 'portal /inbound/pacs.008'),
      ledgerHasOne('{{apiPortal}}', 'API-RT-{{rand}}-{{ts}}', { direction: 'receive', path: '/inbound/pacs.008', 'payload.tag': 'API-RT-{{rand}}-{{ts}}' }, 'the received message'),
    ],
    tags: ['integration', 'portal', 'api', 'inbound', 'round-trip'],
    dataProfile: { profile: 'synthetic', data: 'A disposable inbound body tagged with a per-run value.', source: 'generated at run time' },
    expected: 'Inbound accepted; the record holds exactly one entry with the tag.',
  },
  {
    key: 'SB-API-PORTAL-HOOK-RECORDS',
    name: 'API portal /hook records a posted payload',
    objective: 'Confirm the portal\'s general-purpose receiving address accepts a message and records it, the way Sand Bench\'s own copies arrive.',
    description: 'POST {{apiPortal}}/hook with a tagged body answers 202 {accepted:true} with the saved row (direction receive, path "/hook"). {{apiPortal}}/app/ledger?q=<tag> then holds exactly one row with that payload.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API portal up.',
    steps: [
      { action: 'request', method: 'POST', url: '{{apiPortal}}/hook',
        body: { kind: 'api-portal-hook', hooktag: 'HOOK-{{rand}}-{{ts}}' },
        expected_status: 202,
        expect_json: [{ path: 'accepted', equals: true }, { path: 'saved.direction', equals: 'receive' }, { path: 'saved.path', equals: '/hook' }, { path: 'saved.payload.hooktag', equals: 'HOOK-{{rand}}-{{ts}}' }],
        description: 'portal /hook' },
      ledgerHasOne('{{apiPortal}}', 'HOOK-{{rand}}-{{ts}}', { direction: 'receive', path: '/hook', 'payload.hooktag': 'HOOK-{{rand}}-{{ts}}' }, 'the hooked message'),
    ],
    tags: ['integration', 'portal', 'api', 'hook'],
    dataProfile: { profile: 'synthetic', data: 'A tagged payload for the hook sink.', source: 'generated at run time' },
    expected: 'Hook accepted (202); the record holds exactly one entry with the tag.',
  },
  {
    key: 'SB-API-PORTAL-EXPORT-JSON',
    name: 'API portal exports its ledger as JSON',
    objective: 'Confirm the portal can hand over its ledger as a JSON download, which operators use to audit a run. The download must arrive as a file to save, called "apidesk-ledger.json", and not as a web page to read on screen.',
    description: 'GET {{apiPortal}}/app/export returns 200 (success) with content type application/json, is marked as an attachment (a file to save) with the download file name "apidesk-ledger.json", and the reply is not an ordinary web page.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/export', expected_status: 200,
        expect_headers: [
          { name: 'content-type', contains: 'application/json' },
          { name: 'content-disposition', contains: 'attachment; filename=apidesk-ledger.json' },
          { name: 'content-disposition', contains: 'attachment' },
          { name: 'content-disposition', contains: 'filename=apidesk-ledger.json' },
        ],
        expected_body_not_contains: ['<!DOCTYPE', '<html'],
        description: 'Download the ledger export from the portal (/app/export) and check the reply is a JSON file to save, named apidesk-ledger.json, and not a web page' },
    ],
    tags: ['integration', 'portal', 'api', 'export'],
    dataProfile: READ_ONLY,
    expected: '200 JSON offered as the download "apidesk-ledger.json": the reply says it is JSON, is marked as a file to save with that name, and the content is not a web page.',
  },
  {
    key: 'SB-API-PORTAL-EXPORT-REFLECTS-INBOUND',
    name: 'API portal export contains an inbound record posted moments earlier',
    objective: 'Confirm the ledger export is a true record of what the portal received — an inbound call with a unique tag is visible in the export seconds later.',
    description: 'POST {{apiPortal}}/inbound/pacs.008 with a per-run tag answers 200 received:true. GET {{apiPortal}}/app/export then returns 200 JSON, offered as the download "apidesk-ledger.json" and not as a web page, whose text contains that tag. A second read of the export shows the message text that was sent and does not contain a tag that was never sent.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API portal up; its ledger reachable; export endpoint enabled.',
    steps: [
      apiInbound('/inbound/pacs.008', { tag: 'API-EXP-{{rand}}-{{ts}}', payload: { msg: 'api-portal-export-reflects' } }, 'inbound call tagged for later lookup'),
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/export', expected_status: 200,
        expect_headers: [
          { name: 'content-type', contains: 'application/json' },
          { name: 'content-disposition', contains: 'attachment' },
          { name: 'content-disposition', contains: 'apidesk-ledger.json' },
        ],
        expected_body_contains: 'API-EXP-{{rand}}-{{ts}}',
        expected_body_not_contains: '<!DOCTYPE',
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'export is a JSON file to save, named apidesk-ledger.json, not a web page, and contains the tag',
        text: 'Download the ledger export from the portal a moment after the message was delivered',
        expected: 'The export arrives as a data file to save, called "apidesk-ledger.json", it is not a web page, and it contains the unique tag from this run.' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/export', expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expected_body_contains: 'api-portal-export-reflects',
        expected_body_not_contains: 'API-EXP-{{rand}}-{{ts}}-never-sent',
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'export JSON carries the message text that was sent and not a tag that was never sent',
        text: 'Read the ledger export again and look for the message text that was delivered',
        expected: 'The export still arrives as a data file, shows the message text that was delivered, and does not show a tag that was never sent.' },
    ],
    tags: ['integration', 'portal', 'api', 'export', 'round-trip'],
    dataProfile: { profile: 'synthetic', data: 'A disposable inbound body tagged with a per-run value.', source: 'generated at run time' },
    expected: 'Inbound accepted; the ledger export is a downloadable data file, not a web page, that carries the tag and the message text that were sent, and nothing that was never sent.',
  },
  {
    key: 'SB-API-PORTAL-UI-SIGNATURE',
    name: 'API portal landing page carries its own name',
    objective: 'Confirm that a person who opens the API portal\'s front page sees a page that names itself as the API desk, with the company name in its title, and that it is a real web page rather than an error.',
    description: 'GET {{apiPortal}}/ returns 200 HTML whose title is "API Desk — GARVIQ Labs"; the page is read three times to check the start of the title, the end of the title, and that the reply is a web page and not a data reply or an error page.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/', expected_status: 200,
        expect_headers: HTML, expected_body_contains: '<title>API Desk',
        description: 'Open the API portal front page and check that its title starts with "API Desk"',
        expected: 'The front page opens as a normal web page, and its title starts with "API Desk".' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/', expected_status: 200,
        expect_headers: HTML, expected_body_contains: 'GARVIQ Labs</title>',
        description: 'Open the front page again and check that its title ends with the company name',
        expected: 'The page opens as a normal web page, and its title ends with "GARVIQ Labs", so the whole title reads "API Desk — GARVIQ Labs".' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/', expected_status: 200,
        expect_headers: [...HTML, { name: 'content-type', not_contains: 'application/json' }],
        expected_body_not_contains: '<title>Error',
        description: 'Open the front page once more and check that it is a web page, not a data reply and not an error page',
        expected: 'The page opens as a web page, it is not a data reply, and its title does not say "Error".' },
    ],
    tags: ['integration', 'portal', 'api', 'ui-signature'],
    dataProfile: READ_ONLY,
    expected: 'The portal front page opens as a web page whose title starts with "API Desk" and ends with "GARVIQ Labs", and it is not an error page.',
  },
  {
    key: 'SB-API-PORTAL-DECOUPLED-FROM-SBE',
    name: 'API portal keeps answering independently of Sand Bench',
    objective: 'Confirm the API portal is its own service and says so every time it is asked how it is, not only the first time.',
    description: 'GET {{apiPortal}}/health reports decoupled true; the health answer is produced without calling the Sand Bench API. The portal is asked three times in a row, and every answer must say it is decoupled.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'decoupled', equals: true }], expected_body_contains: 'decoupled',
        description: 'ask the portal how it is: the answer comes back and says the portal is decoupled (true)' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'decoupled', equals: true }], expected_body_contains: 'decoupled',
        description: 'ask a second time: the portal still answers and still says it is decoupled (true)' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'decoupled', equals: true }], expected_body_contains: 'decoupled',
        description: 'ask a third time: the portal keeps answering and the answer has not changed (decoupled true)' },
    ],
    tags: ['integration', 'portal', 'api', 'architecture'],
    dataProfile: READ_ONLY,
    expected: 'The portal answers all three times, and every answer mentions decoupled and says it is true.',
  },
  {
    key: 'SB-API-PORTAL-UNKNOWN-ROUTE-404',
    name: 'API portal returns a clean 404 for unknown paths',
    objective: 'Confirm the portal clearly reports that an unknown page cannot be found, so a wrong address does not crash the service. The answer must be the short "not found" message in the portal\'s usual data format, not a broken page or an error dump.',
    description: 'GET {{apiPortal}}/does/not/exist returns 404 {"error":"not found"}.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'API portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/does/not/exist', expected_status: 404,
        expect_json: [{ path: 'error', equals: 'not found' }],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expected_body_contains: 'not found',
        expected_body_not_contains: '<html',
        description: 'Ask for a page that does not exist. The portal must answer "page not found", with the message "not found" in its usual data format, and must not return a web page.' },
    ],
    tags: ['integration', 'portal', 'api', 'error-handling'],
    dataProfile: { profile: 'adversarial', data: 'A random unmapped path.', source: 'inline' },
    expected: '404 "not found" on unknown path. The answer is the short "not found" message in the portal\'s usual data format, and it is not a web page.',
  },
);

/* ------------------------------------------------------------------------- */
/* API portal — ISO consumer coverage                                        */
/* ------------------------------------------------------------------------- */

const ISO_TYPES: { code: string; title: string }[] = [
  { code: 'pacs.008.001.14', title: 'Customer Credit Transfer (v14)' },
  { code: 'pacs.008.001.08', title: 'FI to FI Customer Credit Transfer (v8)' },
  { code: 'pain.001.001.09', title: 'Customer Credit Transfer Initiation' },
  { code: 'pain.002.001.10', title: 'Customer Payment Status Report' },
  { code: 'camt.053.001.08', title: 'Bank to Customer Statement' },
];

for (const t of ISO_TYPES) {
  const safeKey = 'SB-API-PORTAL-INBOUND-' + t.code.replace(/\./g, '-').toUpperCase();
  const tag = `API-ISO-${t.code.toUpperCase().replace(/\./g, '-')}-{{rand}}-{{ts}}`;
  C.push({
    key: safeKey,
    name: `API portal consumes a ${t.code} inbound call`,
    objective: `Confirm the standalone API portal records a ${t.title} (${t.code}) message when it arrives at the address for that kind of message.`,
    description: `POST {{apiPortal}}/inbound/${t.code} with a per-run tag answers 200 {received:true, path:"/inbound/${t.code}"}; {{apiPortal}}/app/ledger?q=<tag> then holds exactly one row: direction receive, that path, payload.messageTypeCode ${t.code}.`,
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API portal up; ledger reachable.',
    steps: [
      apiInbound(`/inbound/${t.code}`, { tag, messageTypeCode: t.code, payload: { msg: `api-portal-${t.code}` } }, `portal /inbound/${t.code}`),
      ledgerHasOne('{{apiPortal}}', tag, { direction: 'receive', path: `/inbound/${t.code}`, 'payload.tag': tag, 'payload.messageTypeCode': t.code }, `the received ${t.code} message`),
    ],
    tags: ['integration', 'portal', 'api', 'iso', t.code],
    dataProfile: { profile: 'synthetic', data: `A disposable inbound body tagged with the ${t.code} code.`, source: 'generated at run time' },
    expected: `Inbound accepted; the record holds exactly one entry with the tag for ${t.code}.`,
  });
}

// The portal send histories and API receive ledger expose no per-entry delete
// operation. /app/clear only clears received inbox entries; it cannot undo a
// send and must never be used to wipe unrelated records. Record the supported
// lifecycle limitation explicitly instead of pretending these cases clean up.
for (const c of C) {
  const writesLedger = (c.steps || []).some((step: any) => step.method === 'POST' &&
    /^\{\{(?:kafkaPortal|mqPortal|apiPortal)\}\}\/(?:app\/send|hook|inbound(?:\/|$))/.test(String(step.url)));
  if (writesLedger) c.atomicityNote = {
    reason: 'no-cleanup-endpoint',
    detail: 'The standalone portal exposes no delete operation for its send history or API receive ledger, and the test hub none for its inbox. Per-run correlation values isolate verification, but these append-only history rows remain; this case does not claim complete baseline restoration.',
  };
}

export const SANDBENCH_PORTAL_CASES: CaseDef[] = tagSource(FILE, C);
 }],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expected_body_contains: '"ready"',
        expected_body_not_contains: '"ready":false',
        description: 'portal /ready: answers successfully as structured data, says it is ready, names how it keeps its record (database or memory) and never says it is not ready' },
  {
    key: 'SB-API-PORTAL-SBE-APP-REACHABLE',
    name: 'API portal can reach the Sand Bench application',
    objective: 'Confirm the API portal can call back into Sand Bench — a prerequisite for every downstream round-trip test.',
    description: 'GET {{apiPortal}}/app/status returns 200 and reports app.ok true with status 200 against the Sand Bench API base it was configured with.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Sand Bench API up on {{api}}; portal env SBE_APP_BASE points at it.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/status', expected_status: 200,
        expect_json: [{ path: 'app.ok', equals: true }, { path: 'app.status', equals: 200 }], description: 'portal /app/status' },
    ],
    tags: ['integration', 'portal', 'api', 'connectivity'],
    dataProfile: READ_ONLY,
    expected: 'app.ok true and app.status 200 in /app/status.',
  },
  {
    key: 'SB-API-PORTAL-HEADERS-CATALOG',
    name: 'API portal publishes its header catalogue',
    objective: 'Confirm the portal returns the headers every inbound call is expected to carry.',
    description: 'GET {{apiPortal}}/app/headers returns 200 with a non-empty data array. The array lists the header "x-sandbench-origin", gives it the value "api" and marks it as required. The same entry carries all three facts together.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/headers', expected_status: 200,
        expected_body_contains: 'x-sandbench-origin',
        expected_body_not_contains: '"data":[]',
        expect_json: [
          { path: 'data', min_length: 1 },
          { path: 'data', some: { name: 'x-sandbench-origin' } },
          { path: 'data', some: { name: 'x-sandbench-origin', value: 'api' } },
          { path: 'data', some: { name: 'x-sandbench-origin', required: true } },
          { path: 'data', some: { name: 'x-sandbench-origin', value: 'api', required: true } },
        ],
        description: 'Ask the API portal for its list of expected headers. Check that the request succeeds and the list is not empty. Then check that the origin header is named in the list, that its value is "api", and that it is marked as required.' },
    ],
    tags: ['integration', 'portal', 'api', 'catalog'],
    dataProfile: READ_ONLY,
    expected: 'The portal answers successfully with a non-empty header list. The list names the origin header (x-sandbench-origin), gives it the value "api" and marks it as required, all on the same entry.',
  },
  {
    key: 'SB-API-PORTAL-INBOUND-RECORD',
    name: 'API portal records an inbound call in its ledger',
    objective: 'Confirm the portal\'s inbound endpoint records what it receives — the core of the "downstream API" simulation.',
    description: 'POST {{apiPortal}}/inbound/pacs.008 with a tagged JSON body answers 200 {received:true, path:"/inbound/pacs.008", contentType:"application/json"}. {{apiPortal}}/app/ledger?q=<tag> then holds exactly one row: direction receive, that path, payload.tag = the tag.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API portal up; its ledger reachable.',
    steps: [
      apiInbound('/inbound/pacs.008', { tag: 'API-RT-{{rand}}-{{ts}}', payload: { msg: 'api-portal-inbound' } }, 'portal /inbound/pacs.008'),
      ledgerHasOne('{{apiPortal}}', 'API-RT-{{rand}}-{{ts}}', { direction: 'receive', path: '/inbound/pacs.008', 'payload.tag': 'API-RT-{{rand}}-{{ts}}' }, 'the received message'),
    ],
    tags: ['integration', 'portal', 'api', 'inbound', 'round-trip'],
    dataProfile: { profile: 'synthetic', data: 'A disposable inbound body tagged with a per-run value.', source: 'generated at run time' },
    expected: 'Inbound accepted; the record holds exactly one entry with the tag.',
  },
  {
    key: 'SB-API-PORTAL-HOOK-RECORDS',
    name: 'API portal /hook records a posted payload',
    objective: 'Confirm the portal\'s general-purpose receiving address accepts a message and records it, the way Sand Bench\'s own copies arrive.',
    description: 'POST {{apiPortal}}/hook with a tagged body answers 202 {accepted:true} with the saved row (direction receive, path "/hook"). {{apiPortal}}/app/ledger?q=<tag> then holds exactly one row with that payload.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API portal up.',
    steps: [
      { action: 'request', method: 'POST', url: '{{apiPortal}}/hook',
        body: { kind: 'api-portal-hook', hooktag: 'HOOK-{{rand}}-{{ts}}' },
        expected_status: 202,
        expect_json: [{ path: 'accepted', equals: true }, { path: 'saved.direction', equals: 'receive' }, { path: 'saved.path', equals: '/hook' }, { path: 'saved.payload.hooktag', equals: 'HOOK-{{rand}}-{{ts}}' }],
        description: 'portal /hook' },
      ledgerHasOne('{{apiPortal}}', 'HOOK-{{rand}}-{{ts}}', { direction: 'receive', path: '/hook', 'payload.hooktag': 'HOOK-{{rand}}-{{ts}}' }, 'the hooked message'),
    ],
    tags: ['integration', 'portal', 'api', 'hook'],
    dataProfile: { profile: 'synthetic', data: 'A tagged payload for the hook sink.', source: 'generated at run time' },
    expected: 'Hook accepted (202); the record holds exactly one entry with the tag.',
  },
  {
    key: 'SB-API-PORTAL-EXPORT-JSON',
    name: 'API portal exports its ledger as JSON',
    objective: 'Confirm the portal can hand over its ledger as a JSON download, which operators use to audit a run. The download must arrive as a file to save, called "apidesk-ledger.json", and not as a web page to read on screen.',
    description: 'GET {{apiPortal}}/app/export returns 200 (success) with content type application/json, is marked as an attachment (a file to save) with the download file name "apidesk-ledger.json", and the reply is not an ordinary web page.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/export', expected_status: 200,
        expect_headers: [
          { name: 'content-type', contains: 'application/json' },
          { name: 'content-disposition', contains: 'attachment; filename=apidesk-ledger.json' },
          { name: 'content-disposition', contains: 'attachment' },
          { name: 'content-disposition', contains: 'filename=apidesk-ledger.json' },
        ],
        expected_body_not_contains: ['<!DOCTYPE', '<html'],
        description: 'Download the ledger export from the portal (/app/export) and check the reply is a JSON file to save, named apidesk-ledger.json, and not a web page' },
    ],
    tags: ['integration', 'portal', 'api', 'export'],
    dataProfile: READ_ONLY,
    expected: '200 JSON offered as the download "apidesk-ledger.json": the reply says it is JSON, is marked as a file to save with that name, and the content is not a web page.',
  },
  {
    key: 'SB-API-PORTAL-EXPORT-REFLECTS-INBOUND',
    name: 'API portal export contains an inbound record posted moments earlier',
    objective: 'Confirm the ledger export is a true record of what the portal received — an inbound call with a unique tag is visible in the export seconds later.',
    description: 'POST {{apiPortal}}/inbound/pacs.008 with a per-run tag answers 200 received:true. GET {{apiPortal}}/app/export then returns 200 JSON, offered as the download "apidesk-ledger.json" and not as a web page, whose text contains that tag. A second read of the export shows the message text that was sent and does not contain a tag that was never sent.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API portal up; its ledger reachable; export endpoint enabled.',
    steps: [
      apiInbound('/inbound/pacs.008', { tag: 'API-EXP-{{rand}}-{{ts}}', payload: { msg: 'api-portal-export-reflects' } }, 'inbound call tagged for later lookup'),
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/export', expected_status: 200,
        expect_headers: [
          { name: 'content-type', contains: 'application/json' },
          { name: 'content-disposition', contains: 'attachment' },
          { name: 'content-disposition', contains: 'apidesk-ledger.json' },
        ],
        expected_body_contains: 'API-EXP-{{rand}}-{{ts}}',
        expected_body_not_contains: '<!DOCTYPE',
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'export is a JSON file to save, named apidesk-ledger.json, not a web page, and contains the tag',
        text: 'Download the ledger export from the portal a moment after the message was delivered',
        expected: 'The export arrives as a data file to save, called "apidesk-ledger.json", it is not a web page, and it contains the unique tag from this run.' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/export', expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expected_body_contains: 'api-portal-export-reflects',
        expected_body_not_contains: 'API-EXP-{{rand}}-{{ts}}-never-sent',
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'export JSON carries the message text that was sent and not a tag that was never sent',
        text: 'Read the ledger export again and look for the message text that was delivered',
        expected: 'The export still arrives as a data file, shows the message text that was delivered, and does not show a tag that was never sent.' },
    ],
    tags: ['integration', 'portal', 'api', 'export', 'round-trip'],
    dataProfile: { profile: 'synthetic', data: 'A disposable inbound body tagged with a per-run value.', source: 'generated at run time' },
    expected: 'Inbound accepted; the ledger export is a downloadable data file, not a web page, that carries the tag and the message text that were sent, and nothing that was never sent.',
  },
  {
    key: 'SB-API-PORTAL-UI-SIGNATURE',
    name: 'API portal landing page carries its own name',
    objective: 'Confirm the portal\'s page shows it is the API desk.',
    description: 'GET {{apiPortal}}/ returns 200 HTML whose title is "API Desk — GARVIQ Labs".',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/', expected_status: 200,
        expect_headers: HTML, expected_body_contains: '<title>API Desk', description: 'portal landing page' },
    ],
    tags: ['integration', 'portal', 'api', 'ui-signature'],
    dataProfile: READ_ONLY,
    expected: '200 HTML titled "API Desk".',
  },
  {
    key: 'SB-API-PORTAL-DECOUPLED-FROM-SBE',
    name: 'API portal keeps answering independently of Sand Bench',
    objective: 'Confirm the API portal is its own service and says so every time it is asked how it is, not only the first time.',
    description: 'GET {{apiPortal}}/health reports decoupled true; the health answer is produced without calling the Sand Bench API. The portal is asked three times in a row, and every answer must say it is decoupled.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'decoupled', equals: true }], expected_body_contains: 'decoupled',
        description: 'ask the portal how it is: the answer comes back and says the portal is decoupled (true)' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'decoupled', equals: true }], expected_body_contains: 'decoupled',
        description: 'ask a second time: the portal still answers and still says it is decoupled (true)' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'decoupled', equals: true }], expected_body_contains: 'decoupled',
        description: 'ask a third time: the portal keeps answering and the answer has not changed (decoupled true)' },
    ],
    tags: ['integration', 'portal', 'api', 'architecture'],
    dataProfile: READ_ONLY,
    expected: 'The portal answers all three times, and every answer mentions decoupled and says it is true.',
  },
  {
    key: 'SB-API-PORTAL-UNKNOWN-ROUTE-404',
    name: 'API portal returns a clean 404 for unknown paths',
    objective: 'Confirm the portal clearly reports that an unknown page cannot be found, so a wrong address does not crash the service. The answer must be the short "not found" message in the portal\'s usual data format, not a broken page or an error dump.',
    description: 'GET {{apiPortal}}/does/not/exist returns 404 {"error":"not found"}.',
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'API portal up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/does/not/exist', expected_status: 404,
        expect_json: [{ path: 'error', equals: 'not found' }],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expected_body_contains: 'not found',
        expected_body_not_contains: '<html',
        description: 'Ask for a page that does not exist. The portal must answer "page not found", with the message "not found" in its usual data format, and must not return a web page.' },
    ],
    tags: ['integration', 'portal', 'api', 'error-handling'],
    dataProfile: { profile: 'adversarial', data: 'A random unmapped path.', source: 'inline' },
    expected: '404 "not found" on unknown path. The answer is the short "not found" message in the portal\'s usual data format, and it is not a web page.',
  },
);

/* ------------------------------------------------------------------------- */
/* API portal — ISO consumer coverage                                        */
/* ------------------------------------------------------------------------- */

const ISO_TYPES: { code: string; title: string }[] = [
  { code: 'pacs.008.001.14', title: 'Customer Credit Transfer (v14)' },
  { code: 'pacs.008.001.08', title: 'FI to FI Customer Credit Transfer (v8)' },
  { code: 'pain.001.001.09', title: 'Customer Credit Transfer Initiation' },
  { code: 'pain.002.001.10', title: 'Customer Payment Status Report' },
  { code: 'camt.053.001.08', title: 'Bank to Customer Statement' },
];

for (const t of ISO_TYPES) {
  const safeKey = 'SB-API-PORTAL-INBOUND-' + t.code.replace(/\./g, '-').toUpperCase();
  const tag = `API-ISO-${t.code.toUpperCase().replace(/\./g, '-')}-{{rand}}-{{ts}}`;
  C.push({
    key: safeKey,
    name: `API portal consumes a ${t.code} inbound call`,
    objective: `Confirm the standalone API portal records a ${t.title} (${t.code}) message when it arrives at the address for that kind of message.`,
    description: `POST {{apiPortal}}/inbound/${t.code} with a per-run tag answers 200 {received:true, path:"/inbound/${t.code}"}; {{apiPortal}}/app/ledger?q=<tag> then holds exactly one row: direction receive, that path, payload.messageTypeCode ${t.code}.`,
    suiteKey: 'sb-api-portal', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API portal up; ledger reachable.',
    steps: [
      apiInbound(`/inbound/${t.code}`, { tag, messageTypeCode: t.code, payload: { msg: `api-portal-${t.code}` } }, `portal /inbound/${t.code}`),
      ledgerHasOne('{{apiPortal}}', tag, { direction: 'receive', path: `/inbound/${t.code}`, 'payload.tag': tag, 'payload.messageTypeCode': t.code }, `the received ${t.code} message`),
    ],
    tags: ['integration', 'portal', 'api', 'iso', t.code],
    dataProfile: { profile: 'synthetic', data: `A disposable inbound body tagged with the ${t.code} code.`, source: 'generated at run time' },
    expected: `Inbound accepted; the record holds exactly one entry with the tag for ${t.code}.`,
  });
}

// The portal send histories and API receive ledger expose no per-entry delete
// operation. /app/clear only clears received inbox entries; it cannot undo a
// send and must never be used to wipe unrelated records. Record the supported
// lifecycle limitation explicitly instead of pretending these cases clean up.
for (const c of C) {
  const writesLedger = (c.steps || []).some((step: any) => step.method === 'POST' &&
    /^\{\{(?:kafkaPortal|mqPortal|apiPortal)\}\}\/(?:app\/send|hook|inbound(?:\/|$))/.test(String(step.url)));
  if (writesLedger) c.atomicityNote = {
    reason: 'no-cleanup-endpoint',
    detail: 'The standalone portal exposes no delete operation for its send history or API receive ledger, and the test hub none for its inbox. Per-run correlation values isolate verification, but these append-only history rows remain; this case does not claim complete baseline restoration.',
  };
}

export const SANDBENCH_PORTAL_CASES: CaseDef[] = tagSource(FILE, C);
