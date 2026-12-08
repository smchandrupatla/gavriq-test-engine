/**
 * End-to-end journey cases for Sand Bench (KAN-2578, E2E live proving, cycle 1, 2026-12-07).
 *
 * The headline journey, walked live against the Render stack on 2026-12-07 and written down here so it is
 * re-run, not remembered:
 *
 *   upload a new scheme  ->  turn it into a message definition  ->  send one message through a saved
 *   connection to a desk  ->  find that very message on the desk's own record  ->  clean up.
 *
 * One case for the shared first leg (E2E-JOURNEY-UPLOAD-SCHEME) and one per desk (API, Kafka, MQ, FTP). Every
 * case makes its own data (a scheme whose name is unique to the run, a message definition made from it, a
 * connection) and removes it afterwards. Desk records are append-only histories with no delete operation; the
 * message is found there by a reference unique to the run.
 *
 * What is real, what is simulated (observed live on Render, 2026-12-07, Sand Bench build 0.0.0-dev):
 *   api    Real. The run is acknowledged by the API desk and the desk's ledger holds the message.
 *   kafka  No broker. The run is reported "simulated, not delivered"; the Kafka desk nevertheless records the
 *          copy the application hands it, so its ledger holds the message. With a broker the run says acknowledged.
 *   mq     No queue manager. The run is simulated and the MQ desk has no endpoint for that copy, so its ledger
 *          stays empty; an explicit send answers "mq real transport is not configured". Tagged needs-broker.
 *   ftp    No file-transfer server. The run is simulated and nothing lands on the FTP desk. Tagged needs-broker.
 * A desk without a broker answering "not ready" is a recorded limitation (RENDER.md), not a defect.
 *
 * Findings from the walk that these cases deliberately do not hide are in
 * docs/operations/e2e-tester/FINDINGS.md of the Sand Bench repository.
 *
 * Why a message definition is created by hand in the second step: an uploaded scheme is stored but is not by
 * itself a message type a run can use (a run on its code answers "Message type not found"; KAN improvement
 * IMP-BUC137). The definition below carries the same fields AND the same limits (pattern, allowed values,
 * length) as the scheme; dropping the limits makes the generator send values the scheme forbids.
 *
 * Anything that needs code (timing, many runs in a loop, a browser) is described in the scenario catalogue of
 * the Sand Bench repository (docs/operations/e2e-tester/SCENARIO-CATALOGUE.md) for a later cycle.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

const FILE = 'apps/api/src/catalog/sandbench-e2e-journey-cases.ts';

export const SANDBENCH_E2E_JOURNEY_SUITES: SuiteDef[] = [
  {
    key: 'sb-e2e-journey',
    name: 'Sand Bench end-to-end journey: scheme to desk',
    description:
      'Upload a new scheme, turn it into a message definition, send one message through a saved connection to each desk (API, Kafka, MQ, FTP) and find it on the desk\'s own record. The cases for desks without a real broker are tagged needs-broker.',
    typeKey: 'usecase',
    category: 'qa',
  },
];

const BEARER = { authorization: 'Bearer {{token}}' };
const ADMIN_BEARER = { authorization: 'Bearer {{adminToken}}' };

const ADMIN_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{admin_username}}', password: '{{admin_password}}' },
  expected_status: 200,
  expect_json: [{ path: 'token', exists: true }],
  save: { adminToken: 'token' },
  description: 'administrator login',
  text: 'Sign in as the administrator',
  expected: 'The sign-in is accepted.',
} as const;

/** The scheme every journey case uploads: six fields, four of them with limits (pattern, allowed values, length). */
const ROOT = 'E2eJourney{{rand}}{{ts}}';
const SCHEME_FILE = 'E2E-JOURNEY-{{rand}}-{{ts}}-payment-order.xsd';
const SCHEME_NAME = 'E2E-JOURNEY {{rand}}-{{ts}} payment order';
const SCHEME_XSD =
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">' +
  `<xs:element name="${ROOT}"><xs:complexType><xs:sequence>` +
  '<xs:element name="OrderId"><xs:simpleType><xs:restriction base="xs:string"><xs:pattern value="PO-[0-9]{8}"/></xs:restriction></xs:simpleType></xs:element>' +
  '<xs:element name="CreatedOn" type="xs:date"/>' +
  '<xs:element name="Priority"><xs:simpleType><xs:restriction base="xs:string"><xs:enumeration value="NORM"/><xs:enumeration value="HIGH"/><xs:enumeration value="URGP"/></xs:restriction></xs:simpleType></xs:element>' +
  '<xs:element name="Amount" type="xs:decimal"/>' +
  '<xs:element name="Currency"><xs:simpleType><xs:restriction base="xs:string"><xs:pattern value="[A-Z]{3}"/></xs:restriction></xs:simpleType></xs:element>' +
  '<xs:element name="DebtorName"><xs:simpleType><xs:restriction base="xs:string"><xs:maxLength value="70"/></xs:restriction></xs:simpleType></xs:element>' +
  '</xs:sequence></xs:complexType></xs:element></xs:schema>';

const SCHEME_FILES = { schemas: [{ fileName: SCHEME_FILE, content: SCHEME_XSD }] };
const TYPE_CODE = 'E2E-JRN-{{rand}}{{ts}}';

const field = (id: string, label: string, type: string, constraints?: Record<string, unknown>) => ({
  id, label, type, required: true, xpath: `/${ROOT}/${id}`, ...(constraints ? { constraints } : {}),
});

/** The same six fields as the scheme above, with the same limits. */
const TYPE_FIELDS = [
  field('OrderId', 'Order Id', 'text', { pattern: 'PO-[0-9]{8}' }),
  field('CreatedOn', 'Created On', 'date'),
  field('Priority', 'Priority', 'text', { enum: ['NORM', 'HIGH', 'URGP'] }),
  field('Amount', 'Amount', 'amount'),
  field('Currency', 'Currency', 'currency', { pattern: '[A-Z]{3}' }),
  field('DebtorName', 'Debtor Name', 'text', { maxLength: 70 }),
];

/** Steps 1-3: check the scheme, store it, and read it back from the register of stored schemes. */
const UPLOAD_STEPS = [
  { action: 'request', method: 'POST', url: '{{api}}/api/v1/catalog/iso/validate-markdown', headers: ADMIN_BEARER,
    body: SCHEME_FILES,
    expected_status: 200,
    expect_json: [{ path: 'data.ok', equals: true }, { path: 'data.format', equals: 'xsd' }, { path: 'data.fieldCount', equals: 6 }],
    description: 'validate the scheme file (well-formed, six fields found)',
    text: 'Ask the application to check the new scheme file before storing it',
    expected: 'The application says the file is well formed and finds its six fields.',
    testData: 'A small payment-order scheme whose name is unique to this run.' },
  { action: 'request', method: 'POST', url: '{{api}}/api/v1/catalog/iso/uploads', headers: ADMIN_BEARER,
    body: { ...SCHEME_FILES, confirm: true, name: SCHEME_NAME, via: 'import' },
    expected_status: 202,
    expect_json: [
      { path: 'status', equals: 'stored' },
      { path: 'accepted', equals: 1 },
      { path: 'fieldCount', equals: 6 },
      { path: 'schema_version', equals: 1 },
      { path: 'job_id', exists: true },
    ],
    save: { jrn_scheme_id: 'job_id' },
    description: 'confirm the upload: the scheme is stored',
    text: 'Store the new scheme',
    expected: 'The application accepts the scheme, stores it as version 1 and reports six fields.' },
  // The register is read before the single scheme is read: the single-scheme read does not load stored schemes after
  // a restart of the application (found 2026-12-07), the list does.
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/iso/uploads?code=' + ROOT, headers: ADMIN_BEARER,
    expected_status: 200,
    expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.status', equals: 'stored' }, { path: 'data.0.name', equals: SCHEME_NAME }],
    description: 'the scheme is listed in the register of stored schemes under the name it was given',
    text: 'Look for the scheme in the list of stored schemes',
    expected: 'The scheme is listed, stored, under the name this test gave it.' },
];

/** Step 4: the message definition a run can use, made from the scheme's fields and limits. */
const DEFINITION_STEP = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/message-types', headers: ADMIN_BEARER,
  body: { code: TYPE_CODE, name: 'E2E-JOURNEY {{rand}}-{{ts}} payment order definition', format: 'xml', fields: TYPE_FIELDS },
  expected_status: 200,
  expect_json: [{ path: 'code', equals: TYPE_CODE }, { path: 'fields', min_length: 6, max_length: 6 }],
  save: { jrn_type_code: 'code' },
  description: 'create a message definition from the scheme\'s fields and limits',
  text: 'Make a message definition from the scheme\'s six fields, keeping their limits',
  expected: 'The definition is created with six fields.',
  testData: 'Six fields: order number (PO- and eight digits), date, priority (three allowed values), amount, currency (three capital letters), debtor name (at most 70 characters).',
};

/** What the delivered message must look like: every limit of the scheme holds. */
const SCHEME_LIMITS_HOLD = [
  { path: 'data.0.request_payload.OrderId', matches: '^PO-[0-9]{8}$' },
  { path: 'data.0.request_payload.Priority', matches: '^(NORM|HIGH|URGP)$' },
  { path: 'data.0.request_payload.Currency', matches: '^[A-Z]{3}$' },
  { path: 'data.0.request_payload.DebtorName', max_length: 70 },
];

const saveConnection = (id: string, name: string, body: Record<string, unknown>, words: string) => ({
  action: 'request', method: 'PUT', url: `{{api}}/api/v1/external-systems/${id}`, headers: ADMIN_BEARER,
  body: { name, kind: 'desk', headers: {}, enabled: true, ...body },
  expected_status: 200,
  expect_json: [{ path: 'id', equals: id }, { path: 'enabled', equals: true }],
  save: { jrn_connection_id: 'id' },
  description: `save a case-owned connection to the ${words}`,
  text: `Save a connection to the ${words} for this test only`,
  expected: 'The connection is saved.',
  testData: 'A connection whose name is unique to this run.',
});

const runStep = (body: Record<string, unknown>, delivered: Record<string, unknown>[], words: string) => ({
  action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: ADMIN_BEARER,
  body: { messageTypeCode: TYPE_CODE, count: 1, ...body },
  expected_status: 202,
  expect_json: [
    { path: 'accepted', equals: true },
    { path: 'status', equals: 'completed' },
    { path: 'generated', equals: 1 },
    { path: 'delivery.failed', equals: 0 },
    { path: 'delivery.blocked', equals: 0 },
    ...delivered,
  ],
  save: { jrn_run_id: 'runId' },
  description: `start a one-message run towards the ${words}`,
  text: `Start a test run that sends one message to the ${words}`,
  expected: 'The run finishes with one message generated and no refused or failed delivery.',
  testData: 'One message built from the new definition, generated by the application.',
});

/** Read the run's delivery record, check the scheme's limits held, and keep the order number as the search key. */
const DELIVERY_STEP = (status: string, statusWords: string) => ({
  action: 'request', method: 'GET', url: '{{api}}/api/v1/runs/{{jrn_run_id}}/deliveries', headers: ADMIN_BEARER,
  expected_status: 200,
  expect_json: [
    { path: 'data', min_length: 1, max_length: 1 },
    { path: 'data.0.status', matches: status },
    ...SCHEME_LIMITS_HOLD,
  ],
  save: { jrn_order_id: 'data.0.request_payload.OrderId' },
  description: 'read the delivery record; the message obeys every limit of the scheme; keep the order number',
  text: 'Open the run\'s delivery record and note the order number of the message it sent',
  expected: `One delivery is listed (${statusWords}), and the message obeys the scheme: order number, priority, currency and name length are all within the limits.`,
});

/** Remove the uploaded scheme and check it is gone. */
const SCHEME_CLEANUP = [
  { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/catalog/designer-types/{{jrn_scheme_id}}', headers: ADMIN_BEARER, skip_if_missing: ['jrn_scheme_id'],
    expected_status: [200, 404], description: 'delete the case-owned stored scheme',
    text: 'Remove the scheme this test uploaded', expected: 'The scheme is removed or was already absent.' },
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/iso/uploads?code=' + ROOT, headers: ADMIN_BEARER, skip_if_missing: ['jrn_scheme_id'],
    expected_status: 200, expect_json: [{ path: 'data', max_length: 0 }],
    description: 'verify the scheme is no longer stored',
    text: 'Check that the scheme is no longer in the list of stored schemes', expected: 'The list holds no scheme of this test.' },
];

/** Cleanup shared by the four desk cases: run, connection, definition, scheme, each removed and the scheme checked to be gone. */
function journeyCleanup(withConnection = true) {
  return [
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/runs/{{jrn_run_id}}', headers: ADMIN_BEARER, skip_if_missing: ['jrn_run_id'],
      expected_status: [200, 404], description: 'remove the run created by this case',
      text: 'Remove this test\'s run', expected: 'The run is removed or was already absent.' },
    ...(withConnection ? [{ action: 'request', method: 'DELETE', url: '{{api}}/api/v1/external-systems/{{jrn_connection_id}}', headers: ADMIN_BEARER, skip_if_missing: ['jrn_connection_id'],
      expected_status: [200, 404], description: 'delete the case-owned connection',
      text: 'Remove the connection this test saved', expected: 'The connection is removed or was already absent.' }] : []),
    { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/message-types/{{jrn_type_code}}', headers: ADMIN_BEARER, skip_if_missing: ['jrn_type_code'],
      expected_status: [200, 404], description: 'delete the case-owned message definition',
      text: 'Remove the message definition this test made', expected: 'The definition is removed or was already absent.' },
    ...SCHEME_CLEANUP,
  ];
}

const DESK_RECORDS_STAY: NonNullable<CaseDef['atomicityNote']> = {
  reason: 'no-cleanup-endpoint',
  detail: 'Everything the case creates in Sand Bench (scheme, definition, connection, run) is deleted and checked to be gone. The desk\'s own record of the message stays: a desk keeps an append-only history with no delete operation, and the message is found there by an order number unique to this run.',
};

const COMMON_TAGS = ['e2e', 'journey', 'functional', 'scheme-upload'];
const DATA_PROFILE = {
  profile: 'synthetic',
  data: 'A six-field payment-order scheme whose name is unique to the run, and one disposable message generated from it.',
  source: 'written into the case; the message is generated at run time',
};

/* ------------------------------------------------------------------------- */

const UPLOAD_CASE: CaseDef = {
  key: 'E2E-JOURNEY-UPLOAD-SCHEME',
  name: 'A new scheme file is checked, stored and listed, and can be removed again',
  objective: 'Confirm a person can load a new scheme file into Sand Bench: the application checks it is well formed, stores it as the first version, lists it under the name it was given, keeps the original file, and lets it be removed again. This is the first step of every journey from scheme to desk.',
  description: 'POST /api/v1/catalog/iso/validate-markdown {schemas:[{fileName,content}]} answers 200 data.ok true, format xsd, fieldCount 6. POST /api/v1/catalog/iso/uploads {schemas, confirm:true, name, via:"import"} answers 202 status stored, accepted 1, fieldCount 6, schema_version 1, job_id. GET /api/v1/catalog/iso/uploads?code=<root> lists it; GET /api/v1/catalog/iso/uploads/{job_id} returns the stored scheme with six fields (OrderId pattern PO-[0-9]{8}, Priority enumeration, Currency pattern, DebtorName maxLength 70) and one file of kind xsd; GET …/files/xsd returns the original text. Cleanup DELETE /api/v1/catalog/designer-types/{job_id}. Observed live 2026-12-07 on Render. Known deviation recorded in the findings register: the single-scheme read (GET …/uploads/{id} and …/files/{kind}) answers 404 after an application restart until the list has been read, which is why the list is read first; and the stored scheme\'s code is taken from the file\'s root element, not from the name given.',
  suiteKey: 'sb-e2e-journey', testType: 'acceptance', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'Sand Bench is running and the administrator can sign in. No other scheme uses the root name this test makes up.',
  steps: [
    ADMIN_LOGIN,
    ...UPLOAD_STEPS,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/iso/uploads/{{jrn_scheme_id}}', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [
        { path: 'status', equals: 'stored' },
        { path: 'fields', min_length: 6, max_length: 6 },
        { path: 'fields', some: { id: 'OrderId', pattern: 'PO-[0-9]{8}', required: true } },
        { path: 'fields', some: { id: 'Priority', required: true } },
        { path: 'files.0.kind', equals: 'xsd' },
      ],
      description: 'read the stored scheme: six fields with their limits, and the original file',
      text: 'Open the stored scheme',
      expected: 'It shows six fields, with their limits (the order number pattern), and the original file is kept.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/iso/uploads/{{jrn_scheme_id}}/files/xsd', headers: ADMIN_BEARER,
      expected_status: 200, expected_body_contains: ROOT,
      description: 'download the kept original file',
      text: 'Download the original scheme file the application kept',
      expected: 'The file is returned and carries the root name this test made up.' },
  ],
  cleanupSteps: SCHEME_CLEANUP,
  atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'The scheme is removed through its own delete and checked to be gone; the audit trail of the upload and the removal stays, as it must.' },
  tags: [...COMMON_TAGS, 'upload'],
  dataProfile: DATA_PROFILE,
  expected: 'Scheme validated, stored as version 1 with six fields, listed under its name, readable with its limits, original file downloadable; removed afterwards.',
  commonFailureCauses: 'Another scheme already uses the root name (a duplicate is refused), or the stored scheme was lost when the application restarted.',
  flakinessNotes: 'On a free hosted service the first call after a quiet period can take a minute or more while the service wakes up.',
  knownWorkarounds: 'Run the case again once the application answers quickly.',
};

/* ------------------------------------------------------------------------- */

const API_CASE: CaseDef = {
  key: 'E2E-JOURNEY-API-DESK',
  name: 'A message made from a newly uploaded scheme reaches the API desk and is found on its record',
  objective: 'Confirm the whole journey for the API desk: upload a new scheme, make a message definition from it, send one message through a saved connection, and find that very message on the API desk\'s own record of received messages, obeying every limit of the scheme.',
  description: 'After the upload steps of E2E-JOURNEY-UPLOAD-SCHEME: POST /api/v1/message-types (six fields with constraints); GET /api/v1/channel-targets (data.1 is the api entry, portal = the API desk as the application reaches it); PUT /api/v1/external-systems/{id} {channel api, endpoint <portal>/inbound/e2e-journey-<rand>-<ts>}; POST /api/v1/runs {messageTypeCode, count 1, connectionId} answers 202 delivery.sent 1, results[0] acknowledged with the desk\'s answer received:true and the same path; GET /api/v1/runs/{id}/deliveries holds one acknowledged delivery whose payload obeys the scheme (OrderId PO-########, Priority NORM|HIGH|URGP, Currency three capitals, DebtorName <= 70); {{apiPortal}}/app/ledger?q=<path> holds exactly one row, direction receive, with payload.OrderId equal to the delivery\'s. Observed live on Render 2026-12-07: run 0.4 s, desk row present. The desk\'s ledger is readable without any credential (recorded as a finding).',
  suiteKey: 'sb-e2e-journey', testType: 'acceptance', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'Sand Bench and the API desk are running and the administrator can sign in. The application can reach the API desk at the address it reports.',
  steps: [
    ADMIN_LOGIN,
    ...UPLOAD_STEPS,
    DEFINITION_STEP,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/channel-targets', headers: ADMIN_BEARER,
      expected_status: 200,
      expect_json: [{ path: 'data.1.channel', equals: 'api' }, { path: 'data.1.portal', matches: '^https?://' }],
      save: { jrn_portal_address: 'data.1.portal' },
      description: 'read the address at which the application reaches the API desk',
      text: 'Ask the application where it reaches the API desk',
      expected: 'The application names the API desk\'s address.' },
    saveConnection('ext_e2e_jrn_api_{{rand}}{{ts}}', 'E2E-JOURNEY api {{rand}}-{{ts}}',
      { channel: 'api', family: 'api', endpoint: '{{jrn_portal_address}}/inbound/e2e-journey-{{rand}}-{{ts}}' }, 'API desk'),
    runStep({ connectionId: 'ext_e2e_jrn_api_{{rand}}{{ts}}', seed: 'E2E-JOURNEY-API-{{rand}}-{{ts}}' }, [
      { path: 'delivery.sent', equals: 1 },
      { path: 'delivery.results.0.channel', equals: 'api' },
      { path: 'delivery.results.0.status', equals: 'acknowledged' },
      { path: 'delivery.results.0.responseBody.received', equals: true },
      { path: 'delivery.results.0.responseBody.path', equals: '/inbound/e2e-journey-{{rand}}-{{ts}}' },
    ], 'API desk'),
    DELIVERY_STEP('^acknowledged$', 'acknowledged by the desk'),
    { action: 'request', method: 'GET', url: '{{apiPortal}}/app/ledger?q=e2e-journey-{{rand}}-{{ts}}', expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 1, max_length: 1 },
        { path: 'data.0.direction', equals: 'receive' },
        { path: 'data.0.path', equals: '/inbound/e2e-journey-{{rand}}-{{ts}}' },
        { path: 'data.0.payload.OrderId', equals: '{{jrn_order_id}}' },
      ],
      poll: { timeout_ms: 5000, interval_ms: 500 },
      description: 'the API desk\'s ledger holds exactly that message',
      text: 'Search the API desk\'s record of received messages for this run\'s address ending',
      expected: 'Exactly one message is listed, and it carries the order number the run sent.' },
  ],
  cleanupSteps: journeyCleanup(),
  atomicityNote: DESK_RECORDS_STAY,
  tags: [...COMMON_TAGS, 'api', 'desk-api'],
  dataProfile: DATA_PROFILE,
  expected: 'Scheme stored; definition made; run acknowledged by the API desk; the desk holds exactly that message within the scheme\'s limits; everything removed from Sand Bench.',
  commonFailureCauses: 'The API desk is asleep (free hosted service), or the application cannot reach it at the address it reports.',
  flakinessNotes: 'The first call to a sleeping desk can take a minute; the run waits only a few seconds for the desk.',
  knownWorkarounds: 'Open the desk\'s health page once, wait for it to answer, and run the case again.',
};

/* ------------------------------------------------------------------------- */

const KAFKA_CASE: CaseDef = {
  key: 'E2E-JOURNEY-KAFKA-DESK',
  name: 'A message made from a newly uploaded scheme is sent towards the Kafka desk and is found on its record',
  objective: 'Confirm the journey for the Kafka desk: upload a new scheme, make a message definition from it, send one message through a saved Kafka connection, and find that message on the Kafka desk\'s own record. Where no broker exists the run must say plainly that the message was only simulated.',
  description: 'After the upload and definition steps: PUT /api/v1/external-systems/{id} {channel kafka, family kafka, topic sandbench.out}; POST /api/v1/runs {messageTypeCode, count 1, connectionId} answers 202 with delivery.failed 0 and results[0] simulated (no broker; detail "simulated, not delivered: sandbench.out") or acknowledged (broker); GET …/deliveries obeys the scheme\'s limits; {{kafkaPortal}}/app/ledger?q=<OrderId> holds the message. On Render (2026-12-07) the Kafka desk\'s /ready is 200 but its status says the broker (redpanda:8082) and the test hub are unreachable; the desk still records the copy the application hands it (run copies go to the desk\'s /hook), so the ledger row exists although the run says simulated. That the desk shows as received a message the run called "simulated, not delivered" is recorded as a finding. The explicit send (POST …/external-systems/{id}/send) answers ok false "kafka real transport is not configured" there.',
  suiteKey: 'sb-e2e-journey', testType: 'acceptance', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'Sand Bench and the Kafka desk are running and the administrator can sign in. A broker is optional: without one the run is reported as simulated.',
  steps: [
    ADMIN_LOGIN,
    ...UPLOAD_STEPS,
    DEFINITION_STEP,
    saveConnection('ext_e2e_jrn_kafka_{{rand}}{{ts}}', 'E2E-JOURNEY kafka {{rand}}-{{ts}}',
      { channel: 'kafka', family: 'kafka', endpoint: '', queue: '', topic: 'sandbench.out' }, 'Kafka desk'),
    runStep({ connectionId: 'ext_e2e_jrn_kafka_{{rand}}{{ts}}', seed: 'E2E-JOURNEY-KAFKA-{{rand}}-{{ts}}' }, [
      { path: 'delivery.results.0.channel', equals: 'kafka' },
      { path: 'delivery.results.0.status', matches: '^(simulated|acknowledged)$' },
    ], 'Kafka desk'),
    DELIVERY_STEP('^(simulated|acknowledged)$', 'simulated where no broker exists, acknowledged where one does'),
    { action: 'request', method: 'GET', url: '{{kafkaPortal}}/app/ledger?q={{jrn_order_id}}', expected_status: 200,
      expect_json: [
        { path: 'data', min_length: 1 },
        { path: 'data', some: { 'payload.OrderId': '{{jrn_order_id}}' } },
      ],
      poll: { timeout_ms: 10000, interval_ms: 1000 },
      description: 'the Kafka desk\'s ledger holds the message (found by its order number)',
      text: 'Search the Kafka desk\'s record for this message\'s order number',
      expected: 'The message is found on the Kafka desk\'s record.' },
  ],
  cleanupSteps: journeyCleanup(),
  atomicityNote: DESK_RECORDS_STAY,
  tags: [...COMMON_TAGS, 'kafka', 'desk-kafka'],
  dataProfile: DATA_PROFILE,
  expected: 'Scheme stored; definition made; run reported simulated or acknowledged, never failed; the Kafka desk\'s record holds the message within the scheme\'s limits; everything removed from Sand Bench.',
  commonFailureCauses: 'The Kafka desk is asleep, or the copy the application hands the desk was skipped because the desk answered too slowly a moment earlier (the application then pauses copies for 30 seconds).',
  flakinessNotes: 'The copy to the desk is best effort: a slow desk can make the application skip it, and the case then fails at the last step although the run itself was fine.',
  knownWorkarounds: 'Wait half a minute and run the case again.',
};

/* ------------------------------------------------------------------------- */

const MQ_CASE: CaseDef = {
  key: 'E2E-JOURNEY-MQ-DESK',
  name: 'A message made from a newly uploaded scheme is put on the MQ desk\'s queue and is found on its record',
  objective: 'Confirm the journey for the MQ desk: upload a new scheme, make a message definition from it, send one message through a saved queue connection, and find that message on the MQ desk\'s own record. This needs a real queue manager; without one the case is expected to fail at the desk step, and that is the known limitation, not a product defect.',
  description: 'After the upload and definition steps: PUT /api/v1/external-systems/{id} {channel mq, family mq, queue DEV.QUEUE.1}; POST /api/v1/runs answers 202 with delivery.failed 0 and results[0] simulated (no queue manager) or acknowledged; POST /api/v1/external-systems/{id}/send {payload:{orderId, tag}} must answer ok true (with a queue manager); {{mqPortal}}/app/ledger?q=<tag> must hold the message. Observed on Render 2026-12-07: the run is simulated ("simulated, not delivered: DEV.QUEUE.1"); the MQ desk\'s /ready is 503 "SBE_MQ_REST is not configured"; the send answers HTTP 200 with ok false ("mq real transport is not configured; no simulated transport is used"); the desk has no /hook, so its ledger stays empty. Tagged needs-broker, like the neighbouring MQ round trips (KAN-2554, KAN-2561).',
  suiteKey: 'sb-e2e-journey', testType: 'acceptance', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'Sand Bench and the MQ desk are running with a real queue manager configured for the desk, and the administrator can sign in.',
  steps: [
    ADMIN_LOGIN,
    ...UPLOAD_STEPS,
    DEFINITION_STEP,
    saveConnection('ext_e2e_jrn_mq_{{rand}}{{ts}}', 'E2E-JOURNEY mq {{rand}}-{{ts}}',
      { channel: 'mq', family: 'mq', endpoint: '', queue: 'DEV.QUEUE.1', topic: '' }, 'MQ desk'),
    runStep({ connectionId: 'ext_e2e_jrn_mq_{{rand}}{{ts}}', seed: 'E2E-JOURNEY-MQ-{{rand}}-{{ts}}' }, [
      { path: 'delivery.results.0.channel', equals: 'mq' },
      { path: 'delivery.results.0.status', matches: '^(simulated|acknowledged)$' },
    ], 'MQ desk'),
    DELIVERY_STEP('^(simulated|acknowledged)$', 'simulated where no queue manager exists, acknowledged where one does'),
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/ext_e2e_jrn_mq_{{rand}}{{ts}}/send', headers: ADMIN_BEARER,
      body: { payload: { tag: 'E2E-JOURNEY-MQ-{{rand}}-{{ts}}', orderId: '{{jrn_order_id}}' } },
      expected_status: 200,
      expect_json: [{ path: 'ok', equals: true }, { path: 'results', some: { target: 'mq-desk', ok: true } }],
      poll: { timeout_ms: 30000, interval_ms: 3000 },
      description: 'send the message to the MQ desk: the desk puts it on the queue',
      text: 'Ask the application to send the message to the MQ desk',
      expected: 'The application reports that the MQ desk accepted the message and put it on the queue.' },
    { action: 'request', method: 'GET', url: '{{mqPortal}}/app/ledger?q=E2E-JOURNEY-MQ-{{rand}}-{{ts}}', expected_status: 200,
      expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', some: { direction: 'send', 'payload.orderId': '{{jrn_order_id}}' } }],
      poll: { timeout_ms: 10000, interval_ms: 1000 },
      description: 'the MQ desk\'s ledger holds the message',
      text: 'Search the MQ desk\'s record for this run\'s tag',
      expected: 'The message is found on the MQ desk\'s record, recorded as sent to the queue.' },
  ],
  cleanupSteps: journeyCleanup(),
  atomicityNote: DESK_RECORDS_STAY,
  tags: [...COMMON_TAGS, 'mq', 'desk-mq', 'needs-broker'],
  dataProfile: DATA_PROFILE,
  expected: 'With a queue manager: scheme stored, definition made, run acknowledged, send accepted, the MQ desk\'s record holds the message; everything removed from Sand Bench.',
  commonFailureCauses: 'No queue manager is configured for the MQ desk (the usual reason on the free hosted environment), or the desk is asleep.',
  flakinessNotes: 'The send waits a few seconds for the desk; a slow desk makes the application report the send as failed, so the step tries again for up to half a minute.',
  knownWorkarounds: 'Run it only where a queue manager exists; it is excluded from continuous runs by its needs-broker tag.',
};

/* ------------------------------------------------------------------------- */

const FTP_CASE: CaseDef = {
  key: 'E2E-JOURNEY-FTP-DESK',
  name: 'A message made from a newly uploaded scheme is delivered as a file to the FTP desk and is found on its record',
  objective: 'Confirm the journey for the FTP desk: upload a new scheme, make a message definition from it, send one message on the file-transfer channel, and find the file on the FTP desk\'s own record. This needs a real file-transfer server; without one the run is only simulated, nothing lands on the desk, and the case is expected to fail at the last step (the known limitation).',
  description: 'After the upload and definition steps: POST /api/v1/runs {messageTypeCode, count 1, channel ftp} answers 202 with delivery.failed 0 and results[0] simulated ("simulated, not delivered: /outbound/sandbench.dat") or acknowledged (a file-transfer server, SBE_FTP_URL); GET …/deliveries obeys the scheme\'s limits; {{ftpPortal}}/app/ledger?q=<OrderId> must hold the file (name and content) and /app/files lists it. Observed on Render 2026-12-07: simulated; the FTP desk\'s ledger, log and file list are empty; the desk has no /app/status (404). A connection of channel "file" (family ftp) has no desk to copy to, so the run uses the channel directly, as the neighbouring FTP round trip does. Tagged needs-broker.',
  suiteKey: 'sb-e2e-journey', testType: 'acceptance', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'Sand Bench and the FTP desk are running with a real file-transfer server configured, and the administrator can sign in.',
  steps: [
    ADMIN_LOGIN,
    ...UPLOAD_STEPS,
    DEFINITION_STEP,
    runStep({ channel: 'ftp', seed: 'E2E-JOURNEY-FTP-{{rand}}-{{ts}}' }, [
      { path: 'delivery.results.0.channel', equals: 'ftp' },
      { path: 'delivery.results.0.status', matches: '^(simulated|acknowledged)$' },
    ], 'FTP desk'),
    DELIVERY_STEP('^(simulated|acknowledged)$', 'simulated where no file-transfer server exists, acknowledged where one does'),
    { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/ledger?q={{jrn_order_id}}', expected_status: 200,
      expect_json: [{ path: 'data', min_length: 1 }],
      poll: { timeout_ms: 10000, interval_ms: 1000 },
      description: 'the FTP desk\'s ledger holds the file (found by the order number in its content)',
      text: 'Search the FTP desk\'s record of received files for this message\'s order number',
      expected: 'The file carrying the message is found on the FTP desk\'s record.' },
  ],
  cleanupSteps: journeyCleanup(false),
  atomicityNote: DESK_RECORDS_STAY,
  tags: [...COMMON_TAGS, 'ftp', 'desk-ftp', 'needs-broker'],
  dataProfile: DATA_PROFILE,
  expected: 'With a file-transfer server: scheme stored, definition made, run acknowledged, the FTP desk holds the file; everything removed from Sand Bench.',
  commonFailureCauses: 'No file-transfer server is configured (the usual reason on the free hosted environment): the run is simulated and nothing reaches the desk.',
  flakinessNotes: 'A file takes a moment to appear on the desk after the run; the last step waits up to ten seconds.',
  knownWorkarounds: 'Run it only where a file-transfer server exists; it is excluded from continuous runs by its needs-broker tag.',
};

export const SANDBENCH_E2E_JOURNEY_CASES: CaseDef[] = tagSource(FILE, [UPLOAD_CASE, API_CASE, KAFKA_CASE, MQ_CASE, FTP_CASE]);
