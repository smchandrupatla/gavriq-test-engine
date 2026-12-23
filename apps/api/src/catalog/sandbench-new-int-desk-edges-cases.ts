/**
 * Integration checks at the edges of the four desks (FTP, Kafka, MQ and API) and of Sand Bench's own sending to them:
 * very large and empty messages, names and addresses with spaces, accents and symbols, a missing or blank target in the
 * request, and what each desk says about its own health and readiness.
 *
 * What the other integration files already cover, and is not repeated here: sandbench-portal-cases.ts (SB-*-PORTAL-*),
 * sandbench-new-int-ftp-cases.ts, sandbench-new-int-kafka-cases.ts, sandbench-new-int-mq-cases.ts and
 * sandbench-new-int-apidesk-cases.ts (plain sends and reads, refusals of "../" names, unknown wires and fixtures, the
 * empty Kafka send, the empty MQ send, MQ broken bodies and other-site requests, API desk keys and repeats).
 *
 * Every fact below was read from the source of the build under test (the local stack was down; nothing was run):
 *
 *   FTP desk, D:\smchandrupatla\gavriq-ftp-desk
 *     apps/ftpdesk/server.mjs  safePath() refuses only a name that leaves the folder (400 "invalid file name"); any other
 *                              name that is not there answers 404 "file not found". /app/file reads at most MAX_VIEW_BYTES
 *                              and answers {name, bytes, truncated, content}; /app/download sends the whole file as
 *                              application/octet-stream with "attachment". /app/ledger answers {data, query} with the
 *                              search text trimmed. /app/files?prefix= narrows by the start of the name.
 *     apps/ftpdesk/ledger.mjs  MAX_VIEW_BYTES = 256 KiB (262144 bytes); the search reads only the first 256 KiB of each
 *                              file (readHead), matchedIn "content", snippet around the text.
 *   Sand Bench, D:\smchandrupatla\sbe-local-stack apps/api/src/modules
 *     registerExternalSystems.ts  POST /api/v1/external-systems/:id/send uses body.payload when it is an object (an empty
 *                              object included), otherwise the sample message.
 *     delivery.ts              FtpAdapter uploads JSON.stringify(message) as one file; uniqueFtpPath() names it
 *                              sandbench-<unique>.dat inside a saved folder ending in "/".
 *     externalSystems.ts       sendDummyToSystem() answers {ok, family, system, deskConfigured, results:[{target, ok,
 *                              status, message}]}.
 *   Kafka desk, D:\smchandrupatla\gavriq-kafka-desk
 *     apps/kafkaportal/server.mjs  /app/send keeps body.topic exactly as given and passes it to the test hub; the test
 *                              hub's answer is kept in results[0].body. /app/send-repeat clamps count to 1..50 and delayMs
 *                              to 0..5000 and numbers each copy <message id>-R<n>. /hook records {direction "receive",
 *                              kind body.kind || "event", payload body.payload || body} and answers 202 {accepted, saved}.
 *                              /app/payload/validate answers parseJsonSafe(body.text ?? JSON.stringify(body.payload ?? {})).
 *                              /app/ledger?q= is a case-sensitive search of the whole row, answering {data, query}.
 *     apps/kafkaportal/payload.mjs  parseJsonSafe(text): {ok:true, value} or {ok:false, error}; empty text counts as "{}".
 *     apps/desks/desk-kernel.mjs  POST /app/clear {q} removes received rows that contain q (never sends), answering
 *                              {cleared:true, removedMessages, removedRows}.
 *   Test hub, sbe-local-stack apps/testhub/server.mjs  /hub/send keeps the topic, answers {captured, inboxSize, event};
 *                              a body of up to 1 MiB is accepted (MAX_BODY_BYTES).
 *   MQ desk, D:\smchandrupatla\gavriq-mq-desk
 *     apps/mqdesk/server.mjs   /app/send and /app/receive trim the queue name and answer 422 "queue is required" when
 *                              nothing is left, before the queue manager is asked. /ready asks the queue manager and
 *                              answers {ready, qmgr, status}; /app/status {configured, qmgr, queue, mqmgr}; the desk's
 *                              aliases name the configured queue "Configured MQ queue"; /app/openapi.json describes the
 *                              desk ("GARVIQ MQ Desk") and its seven addresses. compose.yaml: queue manager QM1, queue
 *                              DEV.QUEUE.1, port 8092 inside the container.
 *     apps/desks/desk-kernel.mjs  /app/ledger filters with a case-insensitive search.
 *   API desk, D:\smchandrupatla\gavriq-api-desk
 *     apps/apidesk/server.mjs  POST /inbound<anything> accepts any content type, keeps a body that is not JSON (or is
 *                              broken JSON) as {raw}, and answers {received, path, contentType,
 *                              bytes, at}; the path is the address exactly as it arrived, spaces still coded as %20.
 *                              /health, /ready and /app/status each name the storage mode ("postgres" with DATABASE_URL,
 *                              set in compose.yaml). The ledger search (kernel filterLedger) ignores upper and lower case.
 *
 * Keys: this file was assigned the prefix SB-INT-EDGE-. The authoring brief and its validator expect SB-NEW-INT-DESK-EDGES-
 * for a file of this name; renaming every key is mechanical if the central registration prefers that prefix.
 *
 * The desks keep their records with no delete operation (except the Kafka desk's /app/clear for received rows, which
 * the empty-hook case uses), and files on the file-transfer server stay there. Every case finds only its own rows by a
 * tag, folder or address unique to the run.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

export const SB_NEW_INT_EDGES_SUITE: SuiteDef = {
  key: 'sb-new-int-desk-edges',
  name: 'Desks at the edges: large, empty and oddly named messages',
  description:
    'The four desks and Sand Bench handle very large and empty messages, names with spaces and accents, a missing target, and report their own health and readiness consistently.',
  typeKey: 'integration',
  category: 'qa',
};

const SUITE = SB_NEW_INT_EDGES_SUITE.key;
const OWNER = 'Sand Bench team';

const ADMIN_BEARER = { authorization: 'Bearer {{adminToken}}' };

const ADMIN_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{admin_username}}', password: '{{admin_password}}' },
  expected_status: 200,
  expect_json: [{ path: 'token', exists: true }],
  save: { adminToken: 'token' },
  description: 'administrator login',
  text: 'Sign in as the administrator, because only an administrator may save a connection or send through one',
  expected: 'The sign-in is accepted.',
} as const;

const READ_ONLY = { profile: 'none (read-only)', data: 'Reads only; nothing is created.', source: 'n/a' };
const SYNTHETIC = (data: string) => ({ profile: 'synthetic', data, source: 'generated at run time' });

const FILES_STAY: NonNullable<CaseDef['atomicityNote']> = {
  reason: 'no-cleanup-endpoint',
  detail: 'The connection the case saves in Sand Bench is deleted afterwards and checked to be gone. The delivered file stays on the file-transfer server: neither the application nor the desk can delete a file, and the case finds its own file by a folder unique to the run.',
};

const KAFKA_HISTORY_STAYS: NonNullable<CaseDef['atomicityNote']> = {
  reason: 'no-cleanup-endpoint',
  detail: 'The Kafka desk keeps its send history and the test hub its inbox with no delete operation. The rows this case adds stay; the case finds only its own rows by a tag unique to the run.',
};

const MQ_HISTORY_STAYS: NonNullable<CaseDef['atomicityNote']> = {
  reason: 'no-cleanup-endpoint',
  detail: 'The message is taken off the queue again. The MQ desk\'s record of sends and receives has no delete operation, so those entries stay; each is found by a tag unique to the run.',
};

const API_HISTORY_STAYS: NonNullable<CaseDef['atomicityNote']> = {
  reason: 'no-cleanup-endpoint',
  detail: 'The API desk keeps what it receives with no delete operation. The entry this case adds stays; the case finds only its own entry by an address unique to the run.',
};

const NEEDS_FTP_SERVER = 'The file-transfer server is not running, the application cannot reach it, or the FTP desk reads a different folder from the one the server writes to.';
const SLOW_FTP_SERVER = 'On a very busy machine the desk or the file-transfer server can answer later than the application waits; the send step then tries again for up to 12 seconds.';
const RUN_AGAIN = 'Run the case again when the machine is less busy; if it still fails, check that the file-transfer server and the FTP desk are running.';

/* ------------------------------------------------------------------------- */
/* Shared FTP steps                                                          */
/* ------------------------------------------------------------------------- */

/** Save a case-owned connection of the ftp family whose saved folder is the upload target. */
const saveFtpConnection = (id: string, name: string, endpoint: string) => ({
  action: 'request', method: 'PUT', url: `{{api}}/api/v1/external-systems/${id}`, headers: ADMIN_BEARER,
  body: { name, kind: 'file', channel: 'file', family: 'ftp', endpoint, headers: {}, enabled: true },
  expected_status: 200,
  expect_json: [
    { path: 'id', equals: id },
    { path: 'channel', equals: 'file' },
    { path: 'family', equals: 'ftp' },
    { path: 'endpoint', equals: endpoint },
  ],
  save: { ftp_connection_id: 'id' },
  description: `save a case-owned FTP connection whose saved folder is ${endpoint}`,
  text: 'Save a file-transfer connection for this test only, with a folder made up for this run as the place files go',
  expected: 'The connection is saved as a file-transfer connection with that folder.',
  testData: 'A connection whose name, identity and folder are unique to this run.',
});

/** "Send a message" through a case-owned FTP connection: one real upload, acknowledged, with the path of the file. */
const ftpSend = (id: string, body: Record<string, unknown>, landing: string, words: { text: string; expected: string; testData: string }) => ({
  action: 'request', method: 'POST', url: `{{api}}/api/v1/external-systems/${id}/send`, headers: ADMIN_BEARER,
  body,
  expected_status: 200,
  expect_json: [
    { path: 'ok', equals: true },
    { path: 'family', equals: 'ftp' },
    { path: 'system', equals: id },
    { path: 'results', min_length: 1, max_length: 1 },
    { path: 'results.0.target', equals: 'ftp-desk' },
    { path: 'results.0.status', equals: 'acknowledged' },
    { path: 'results.0.message', matches: landing },
  ],
  // The application waits 1.5 seconds for the desk's health and 10 seconds for the server; a person presses Send again.
  poll: { timeout_ms: 12000, interval_ms: 3000 },
  description: `send through the connection: a real upload, acknowledged, landing at ${landing}`,
  ...words,
});

const FTP_CONNECTION_CLEANUP = [
  { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/external-systems/{{ftp_connection_id}}', headers: ADMIN_BEARER,
    skip_if_missing: ['ftp_connection_id', 'adminToken'], expected_status: 200,
    description: 'delete the case-owned connection',
    text: 'Remove the connection this test saved', expected: 'The connection is removed.' },
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems', headers: ADMIN_BEARER,
    skip_if_missing: ['ftp_connection_id', 'adminToken'], expected_status: 200,
    expect_json: [{ path: 'data', exists: true }],
    expected_body_not_contains: '{{ftp_connection_id}}',
    description: 'verify the connection is no longer listed',
    text: 'Check that the connection is no longer listed', expected: 'The list of connections does not contain it.' },
];

/** 263,000 filler characters: the file is larger than the 256 KiB (262,144 bytes) the FTP desk shows and searches. */
const FTP_BIG_FILLER = 'x'.repeat(263000);

/* ------------------------------------------------------------------------- */
/* Shared Kafka and MQ steps                                                 */
/* ------------------------------------------------------------------------- */

/**
 * The Kafka desk's record holds a "send" row carrying this run's tag with the given fields. Not counted exactly and not
 * read by position: a "receive" from the test hub made by another check at the same moment copies the hub's inbox into
 * a receive row, which can carry the same tag (server.mjs /app/receive). The exact number sent is checked on the send
 * answer itself, which is the row the desk recorded.
 */
function kafkaRecordHas(tag: string, sendRow: Record<string, unknown>, words: { text: string; expected: string }) {
  return {
    action: 'request', method: 'GET', url: `{{kafkaPortal}}/app/ledger?q=${tag}`, expected_status: 200,
    expect_json: [{ path: 'query', equals: tag }, { path: 'data', min_length: 1 }, { path: 'data', some: { direction: 'send', ...sendRow } }],
    poll: { timeout_ms: 5000, interval_ms: 500 },
    description: 'the Kafka desk\'s record holds the sent message carrying this run\'s tag',
    text: words.text,
    expected: words.expected,
  };
}

/** 100,000 filler characters: well above an everyday message, well below the test hub's 1 MiB limit. */
const KAFKA_BIG_FILLER = 'y'.repeat(100000);

/** The queue the MQ desk checks use; Sand Bench itself sends to DEV.QUEUE.1, so these checks keep off it. */
const MQ_QUEUE = 'DEV.QUEUE.2';

/* ------------------------------------------------------------------------- */
/* Shared API desk wording                                                   */
/* ------------------------------------------------------------------------- */

/** Text with accents, a currency sign, an ampersand, a dash and angle brackets: 47 characters, 54 bytes. */
const API_ACCENTED_TEXT = 'Zahlung f\u00fcr M\u00fcller & S\u00f8n: 12,50 \u20ac \u2013 Ref #1 <ok>';
/** A message cut off half way: the closing brace is missing. 35 bytes. */
const API_BROKEN_JSON = '{"amount": 12.5, "currency": "EUR",';
/** A recognisable start followed by 100,000 filler characters: 100,029 bytes. */
const API_LARGE_TEXT = `SB-INT-EDGE large text start|${'z'.repeat(100000)}`;

const C: CaseDef[] = [
  /* ----------------------------------------------------------------------- */
  /* FTP desk and file transfer                                              */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-INT-EDGE-FTP-SPACED-NAME-IS-ORDINARY',
    name: 'The FTP desk treats a file name with spaces and symbols as an ordinary name, not a forbidden one',
    objective: 'Confirm that asking the FTP desk for a file whose name has spaces, a hash sign and an ampersand is handled like any other missing file: the desk says the file is not there, offers nothing to download, and reads the whole name without cutting it at a symbol.',
    description: 'All addresses carry the name "TE edge missing <per run> #1 & co.dat" in its web-safe coded form (%20 %23 %26). GET {{ftpPortal}}/app/file?name=… answers 404 {"error":"file not found"} (not 400 "invalid file name": safePath accepts any name inside the folder); GET {{ftpPortal}}/app/download?name=… answers the same 404 as JSON with no content-disposition header; GET {{ftpPortal}}/app/files?prefix=TE%20edge%20missing%20<per run> lists nothing; GET {{ftpPortal}}/app/ledger?q=<the whole name> answers query equal to the whole decoded name, "#1 & co" included, and no rows. Source: gavriq-ftp-desk apps/ftpdesk/server.mjs, ledger.mjs.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The FTP desk is running.',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/file?name=TE%20edge%20missing%20{{rand}}{{ts}}%20%231%20%26%20co.dat',
        expected_status: 404,
        expect_json: [{ path: 'error', equals: 'file not found' }, { path: 'content', exists: false }],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        description: 'desk /app/file for a spaced, symbol-bearing name that is not there: "file not found", not "invalid file name"',
        text: 'Ask the FTP desk to open a file whose name has spaces, a hash sign and an ampersand in it, and which does not exist',
        expected: 'The desk says the file is not found; it does not call the name forbidden.',
        testData: 'A file name with spaces, a hash sign and an ampersand, unique to this run.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/download?name=TE%20edge%20missing%20{{rand}}{{ts}}%20%231%20%26%20co.dat',
        expected_status: 404,
        expect_json: [{ path: 'error', equals: 'file not found' }],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }, { name: 'content-disposition', exists: false }],
        description: 'desk /app/download for the same name: "file not found" and no download',
        text: 'Ask the FTP desk to download the same file',
        expected: 'The desk says the file is not found and sends no file to save.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/files?prefix=TE%20edge%20missing%20{{rand}}{{ts}}',
        expected_status: 200,
        expect_json: [{ path: 'data', exists: true }, { path: 'data', max_length: 0 }],
        description: 'desk /app/files narrowed to names starting with the spaced name lists nothing',
        text: 'Ask the FTP desk for every file whose name starts with "TE edge missing" and this run\'s code',
        expected: 'The list is empty.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/ledger?q=TE%20edge%20missing%20{{rand}}{{ts}}%20%231%20%26%20co.dat',
        expected_status: 200,
        expect_json: [{ path: 'query', equals: 'TE edge missing {{rand}}{{ts}} #1 & co.dat' }, { path: 'data', exists: true }, { path: 'data', max_length: 0 }],
        description: 'desk /app/ledger echoes the whole decoded name, spaces, "#1" and "& co" included, and finds nothing',
        text: 'Search the FTP desk for the whole name',
        expected: 'The desk shows it searched for the complete name, with its spaces and symbols, and found no file.' },
    ],
    timeoutSeconds: 30,
    owner: OWNER, component: 'FTP desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'negative', 'special-characters'],
    dataProfile: { profile: 'adversarial', data: 'A file name with spaces, a hash sign and an ampersand that no file carries.', source: 'generated at run time' },
    expected: 'Not found (never "forbidden"), no download, an empty list, and a search that shows the whole name.',
    commonFailureCauses: 'The FTP desk is not running, or its name check now refuses spaces or symbols.',
  },
  {
    key: 'SB-INT-EDGE-FTP-LARGE-FILE-VIEW-CUT-DOWNLOAD-WHOLE',
    name: 'A very large file sent over FTP downloads whole from the desk, whatever the desk shows on screen',
    objective: 'Confirm what happens to a message larger than a quarter of a megabyte: the application delivers it as one file, the desk lists its full size and shows at least the first quarter of a megabyte on screen (and says whether that view is cut short), and the download holds the whole file to the very end.',
    description: 'The case saves its own ftp connection (folder /outbound/te-edge-big-<per run>/) and sends {filler: start tag + 263,000 characters + end tag} through POST /api/v1/external-systems/{id}/send: acknowledged. The start and end tags sit inside the one long text, so the order in which the application writes the message\'s fields into the file cannot move the end tag to the front. {{ftpPortal}}/app/files?prefix=… lists one file of at least 263,000 bytes. {{ftpPortal}}/app/file?name=<that file> answers a truncated flag and content of at least 262,144 characters that holds the start tag. Whether the end tag is also in that on-screen view depends on the desk\'s own view limit: a run against the running desk showed the end tag in the view, so the case no longer requires the cut. {{ftpPortal}}/app/download?name=… holds the end tag. {{ftpPortal}}/app/ledger?q=<start tag> finds the one file (matchedIn content); ?q=<end tag> is only checked to answer with the same text, because how much of each file the search reads depends on the same desk limit. Cleanup deletes the connection. Sources: gavriq-ftp-desk apps/ftpdesk/server.mjs, ledger.mjs; sbe-local-stack apps/api/src/modules/delivery.ts (FtpAdapter, uniqueFtpPath), registerExternalSystems.ts.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application, its file-transfer server and the FTP desk (reading the folder the server writes to) are running, and the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      saveFtpConnection('ext_te_edge_ftp_big_{{rand}}{{ts}}', 'TE edge large file {{rand}}-{{ts}}', '/outbound/te-edge-big-{{rand}}-{{ts}}/'),
      ftpSend('ext_te_edge_ftp_big_{{rand}}{{ts}}',
        { payload: { filler: 'SB-INT-EDGE-FTP-BIG-{{rand}}-{{ts}}' + FTP_BIG_FILLER + 'SB-INT-EDGE-FTP-END-{{rand}}-{{ts}}' } },
        '^/outbound/te-edge-big-{{rand}}-{{ts}}/sandbench-[0-9]+-[a-z0-9]*\\.dat$', {
          text: 'Ask the application to send one very large message through that connection: a start tag, 263,000 filler letters, then an end tag',
          expected: 'The application reports the message as delivered and acknowledged, in one file inside the connection\'s folder.',
          testData: 'One message of about 263,000 characters with a start tag and an end tag unique to this run.' }),
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/files?prefix=outbound/te-edge-big-{{rand}}-{{ts}}/', expected_status: 200,
        expect_json: [
          { path: 'data', min_length: 1, max_length: 1 },
          { path: 'data.0.name', matches: '^outbound/te-edge-big-{{rand}}-{{ts}}/sandbench-[0-9]+-[a-z0-9]*\\.dat$' },
          { path: 'data.0.bytes', min: 263000 },
        ],
        save: { ftp_file_name: 'data.0.name' },
        poll: { timeout_ms: 8000, interval_ms: 1000 },
        description: 'desk /app/files lists exactly one file in the folder, at least 263,000 bytes long',
        text: 'Ask the FTP desk for the files in that folder and note the name of the file',
        expected: 'The desk lists exactly one file, and it is at least 263,000 bytes long.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/file?name={{ftp_file_name}}', expected_status: 200,
        expect_json: [
          { path: 'name', equals: '{{ftp_file_name}}' },
          { path: 'bytes', min: 263000 },
          { path: 'truncated', exists: true },
          { path: 'content', min_length: 262144 },
          { path: 'content', contains: 'SB-INT-EDGE-FTP-BIG-{{rand}}-{{ts}}' },
        ],
        description: 'desk /app/file shows the file\'s size, a cut-short flag, and at least the first 262,144 characters, start tag included',
        text: 'Open that file on the desk',
        expected: 'The desk shows the file\'s full size, says whether the view is cut short, and shows at least its first 262,144 characters (a quarter of a megabyte), with the start tag among them.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/download?name={{ftp_file_name}}', expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: 'application/octet-stream' }, { name: 'content-disposition', contains: 'attachment' }],
        expected_body_contains: 'SB-INT-EDGE-FTP-END-{{rand}}-{{ts}}',
        description: 'desk /app/download sends the whole file, end tag included',
        text: 'Download that file from the desk',
        expected: 'The desk sends the file as a download, and it holds the end tag: nothing was lost.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/ledger?q=SB-INT-EDGE-FTP-BIG-{{rand}}-{{ts}}', expected_status: 200,
        expect_json: [
          { path: 'query', equals: 'SB-INT-EDGE-FTP-BIG-{{rand}}-{{ts}}' },
          { path: 'data', min_length: 1, max_length: 1 },
          { path: 'data.0.matchedIn', equals: 'content' },
          { path: 'data.0.name', equals: '{{ftp_file_name}}' },
        ],
        description: 'desk search for the start tag finds the one file',
        text: 'Search the FTP desk for the start tag',
        expected: 'Exactly this file is found, matched by its content.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/ledger?q=SB-INT-EDGE-FTP-END-{{rand}}-{{ts}}', expected_status: 200,
        expect_json: [{ path: 'query', equals: 'SB-INT-EDGE-FTP-END-{{rand}}-{{ts}}' }, { path: 'data', exists: true }],
        description: 'desk search for the end tag answers with the same text and a list (whether the file is found depends on how much of each file the desk searches)',
        text: 'Search the FTP desk for the end tag',
        expected: 'The desk answers the search and shows it searched for exactly that end tag. Whether this file is found depends on how much of each file the desk reads, so the test does not require either result.' },
    ],
    cleanupSteps: FTP_CONNECTION_CLEANUP,
    atomicityNote: FILES_STAY,
    timeoutSeconds: 30,
    owner: OWNER, component: 'FTP desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'large-payload', 'round-trip', 'auth-required', 'needs-broker'],
    dataProfile: SYNTHETIC('One connection with a folder unique to this run and one message of about 263,000 characters with a start and an end tag.'),
    expected: 'Delivered as one file; the desk lists its full size and shows at least a quarter of a megabyte of it; the download is whole; the start tag is found by the search; the connection is removed.',
    commonFailureCauses: NEEDS_FTP_SERVER,
    flakinessNotes: SLOW_FTP_SERVER,
    knownWorkarounds: RUN_AGAIN,
  },
  {
    key: 'SB-INT-EDGE-FTP-EMPTY-MESSAGE-TWO-BYTE-FILE',
    name: 'An empty message sent over FTP arrives as a tiny file holding only an empty pair of braces',
    objective: 'Confirm that sending a message with nothing inside it (as opposed to sending no message at all) delivers exactly that: one file of two bytes holding an empty pair of curly braces, and not the application\'s sample message.',
    description: 'The case saves its own ftp connection (folder /outbound/te-edge-empty-<per run>/) and calls POST /api/v1/external-systems/{id}/send {payload:{}}: an empty object is still an object, so it is sent as it is (registerExternalSystems.ts) and uploaded as the text "{}" (delivery.ts FtpAdapter, JSON.stringify). {{ftpPortal}}/app/files?prefix=… lists one file of exactly 2 bytes; {{ftpPortal}}/app/file?name=<that file> answers bytes 2, truncated false, content "{}" without "dummy". Cleanup deletes the connection.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application, its file-transfer server and the FTP desk (reading the folder the server writes to) are running, and the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      saveFtpConnection('ext_te_edge_ftp_empty_{{rand}}{{ts}}', 'TE edge empty message {{rand}}-{{ts}}', '/outbound/te-edge-empty-{{rand}}-{{ts}}/'),
      ftpSend('ext_te_edge_ftp_empty_{{rand}}{{ts}}', { payload: {} },
        '^/outbound/te-edge-empty-{{rand}}-{{ts}}/sandbench-[0-9]+-[a-z0-9]*\\.dat$', {
          text: 'Ask the application to send an empty message (a message with no fields in it) through that connection',
          expected: 'The application reports the message as delivered and acknowledged, in a file inside the connection\'s folder.',
          testData: 'An empty message: no fields at all.' }),
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/files?prefix=outbound/te-edge-empty-{{rand}}-{{ts}}/', expected_status: 200,
        expect_json: [
          { path: 'data', min_length: 1, max_length: 1 },
          { path: 'data.0.name', matches: '^outbound/te-edge-empty-{{rand}}-{{ts}}/sandbench-[0-9]+-[a-z0-9]*\\.dat$' },
          { path: 'data.0.bytes', equals: 2 },
        ],
        save: { ftp_file_name: 'data.0.name' },
        poll: { timeout_ms: 8000, interval_ms: 1000 },
        description: 'desk /app/files lists exactly one file in the folder, 2 bytes long',
        text: 'Ask the FTP desk for the files in that folder and note the name of the file',
        expected: 'The desk lists exactly one file, two bytes long.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/file?name={{ftp_file_name}}', expected_status: 200,
        expect_json: [
          { path: 'bytes', equals: 2 },
          { path: 'truncated', equals: false },
          { path: 'content', equals: '{}' },
        ],
        expected_body_not_contains: 'dummy',
        description: 'desk /app/file shows the content "{}" and nothing of the sample message',
        text: 'Open that file on the desk',
        expected: 'The file holds only an empty pair of curly braces; there is no trace of the sample message.' },
    ],
    cleanupSteps: FTP_CONNECTION_CLEANUP,
    atomicityNote: FILES_STAY,
    timeoutSeconds: 30,
    owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'empty-payload', 'round-trip', 'auth-required', 'needs-broker'],
    dataProfile: SYNTHETIC('One connection with a folder unique to this run and an empty message.'),
    expected: 'One two-byte file holding "{}" in the connection\'s folder; the connection is removed.',
    commonFailureCauses: NEEDS_FTP_SERVER,
    flakinessNotes: SLOW_FTP_SERVER,
    knownWorkarounds: RUN_AGAIN,
  },

  /* ----------------------------------------------------------------------- */
  /* Kafka desk                                                              */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-INT-EDGE-KAFKA-TOPIC-SPACES-AND-ACCENTS-KEPT',
    name: 'A topic name with spaces, accents and symbols reaches the test hub through the Kafka desk unchanged',
    objective: 'Confirm that a topic name typed with spaces, accented letters, a slash and a hash sign is passed on exactly as written: the Kafka desk sends the message to the test hub under that very name and records it under that name, without trimming, shortening or replacing any character.',
    description: 'POST {{kafkaPortal}}/app/send {target:"testhub", topic:"TE edge topic <per run> für Müller / Zürich #1", headers:[x-te-run:<tag>], payload:{echo:<tag>}} answers 200 with topic and headers.x-sandbench-kafka-topic equal to that name, and results[0] (via testhub, ok true) whose body.event.topic is the same name (server.mjs dispatchSend keeps String(body.topic); testhub /hub/send keeps body.topic). {{testhub}}/hub/inbox?channel=kafka holds the message under that topic; {{kafkaPortal}}/app/ledger?q=<tag> holds a send row with that topic. Sources: gavriq-kafka-desk apps/kafkaportal/server.mjs, headers.mjs; sbe-local-stack apps/testhub/server.mjs.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The Kafka desk and the test hub are running, and the desk\'s test hub route points at that test hub.',
    steps: [
      { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/send',
        body: {
          target: 'testhub', topic: 'TE edge topic {{rand}}{{ts}} f\u00fcr M\u00fcller / Z\u00fcrich #1',
          headers: [{ name: 'x-te-run', value: 'SB-INT-EDGE-KTOP-{{rand}}-{{ts}}' }],
          payload: { echo: 'SB-INT-EDGE-KTOP-{{rand}}-{{ts}}' },
        },
        expected_status: 200,
        expect_json: [
          { path: 'direction', equals: 'send' },
          { path: 'topic', equals: 'TE edge topic {{rand}}{{ts}} f\u00fcr M\u00fcller / Z\u00fcrich #1' },
          { path: 'headers.x-sandbench-kafka-topic', equals: 'TE edge topic {{rand}}{{ts}} f\u00fcr M\u00fcller / Z\u00fcrich #1' },
          { path: 'results', min_length: 1, max_length: 1 },
          { path: 'results.0.via', equals: 'testhub' },
          { path: 'results.0.ok', equals: true },
          { path: 'results.0.body.event.topic', equals: 'TE edge topic {{rand}}{{ts}} f\u00fcr M\u00fcller / Z\u00fcrich #1' },
        ],
        description: 'send one message by the test hub route to a topic whose name has spaces, accents, a slash and a hash sign',
        text: 'Ask the Kafka desk to send one message to the topic "TE edge topic … für Müller / Zürich #1"',
        expected: 'The desk sends it once by the test hub, and both the desk and the test hub report the topic name exactly as typed.',
        testData: 'A topic name with spaces, accented letters, a slash and a hash sign, and a tag unique to this run.' },
      { action: 'request', method: 'GET', url: '{{testhub}}/hub/inbox?channel=kafka', expected_status: 200,
        expect_json: [{ path: 'data', some: { channel: 'kafka', topic: 'TE edge topic {{rand}}{{ts}} f\u00fcr M\u00fcller / Z\u00fcrich #1', 'payload.echo': 'SB-INT-EDGE-KTOP-{{rand}}-{{ts}}' } }],
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'the test hub inbox holds the message under the exact topic name',
        text: 'Look for the message in the test hub\'s inbox for Kafka',
        expected: 'The message is there, under the topic name exactly as typed.' },
      kafkaRecordHas('SB-INT-EDGE-KTOP-{{rand}}-{{ts}}', { topic: 'TE edge topic {{rand}}{{ts}} f\u00fcr M\u00fcller / Z\u00fcrich #1', 'payload.echo': 'SB-INT-EDGE-KTOP-{{rand}}-{{ts}}' }, {
        text: 'Search the Kafka desk\'s record for this run\'s tag',
        expected: 'The sent message is recorded under the topic name exactly as typed.',
      }),
    ],
    atomicityNote: KAFKA_HISTORY_STAYS,
    timeoutSeconds: 30,
    owner: OWNER, component: 'Kafka desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'kafka', 'special-characters', 'round-trip'],
    dataProfile: SYNTHETIC('One message on a topic whose name has spaces, accents, a slash and a hash sign, with a tag unique to this run.'),
    expected: 'The topic name arrives and is recorded exactly as typed.',
    commonFailureCauses: 'The test hub is not running, or the desk\'s test hub route points somewhere else.',
  },
  {
    key: 'SB-INT-EDGE-KAFKA-LARGE-MESSAGE-ARRIVES-WHOLE',
    name: 'A message of 100,000 characters sent through the Kafka desk arrives at the test hub whole',
    objective: 'Confirm that a much larger message than usual is not cut short on its way: the Kafka desk sends a message carrying 100,000 filler letters to the test hub, the test hub reports it received every one of them, and the desk records the send once.',
    description: 'POST {{kafkaPortal}}/app/send {target:"testhub", headers:[x-te-run:<tag>], payload:{echo:<tag>, filler:<100,000 characters>}} answers 200; results[0] is via testhub, ok true, and its body (the test hub\'s answer: captured true, event) holds event.payload.echo = tag and event.payload.filler of exactly 100,000 characters (server.mjs sendTesthub keeps the hub\'s answer; testhub /hub/send accepts up to 1 MiB and keeps the payload). The /app/send answer is the row the desk recorded, so its payload.filler is also exactly 100,000 characters. {{kafkaPortal}}/app/ledger?q=<tag> then holds a send row with payload.echo = tag (not counted exactly: a test hub receive by another check can copy the same message into a receive row). Sources: gavriq-kafka-desk apps/kafkaportal/server.mjs; sbe-local-stack apps/testhub/server.mjs (MAX_BODY_BYTES).',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The Kafka desk and the test hub are running, and the desk\'s test hub route points at that test hub.',
    steps: [
      { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/send',
        body: {
          target: 'testhub',
          headers: [{ name: 'x-te-run', value: 'SB-INT-EDGE-KBIG-{{rand}}-{{ts}}' }],
          payload: { echo: 'SB-INT-EDGE-KBIG-{{rand}}-{{ts}}', filler: KAFKA_BIG_FILLER },
        },
        expected_status: 200,
        expect_json: [
          { path: 'direction', equals: 'send' },
          { path: 'results', min_length: 1, max_length: 1 },
          { path: 'results.0.via', equals: 'testhub' },
          { path: 'results.0.ok', equals: true },
          { path: 'results.0.body.captured', equals: true },
          { path: 'results.0.body.event.payload.echo', equals: 'SB-INT-EDGE-KBIG-{{rand}}-{{ts}}' },
          { path: 'results.0.body.event.payload.filler', min_length: 100000, max_length: 100000 },
          { path: 'payload.filler', min_length: 100000, max_length: 100000 },
        ],
        description: 'send a message with 100,000 filler characters by the test hub route; the hub reports all of them received and the desk\'s own record of the send keeps all of them',
        text: 'Ask the Kafka desk to send one message with 100,000 filler letters to the test hub',
        expected: 'The desk sends it once; the test hub reports it captured the message with all 100,000 letters, and the desk\'s own record of the send holds all 100,000 too.',
        testData: 'One message of about 100,000 characters with a tag unique to this run.' },
      kafkaRecordHas('SB-INT-EDGE-KBIG-{{rand}}-{{ts}}', { 'payload.echo': 'SB-INT-EDGE-KBIG-{{rand}}-{{ts}}' }, {
        text: 'Search the Kafka desk\'s record for this run\'s tag',
        expected: 'The sent message is found in the desk\'s record by its tag.',
      }),
    ],
    atomicityNote: KAFKA_HISTORY_STAYS,
    timeoutSeconds: 30,
    owner: OWNER, component: 'Kafka desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'kafka', 'large-payload', 'round-trip'],
    dataProfile: SYNTHETIC('One message of about 100,000 characters with a tag unique to this run.'),
    expected: 'The large message reaches the test hub whole and is recorded once with its full length.',
    commonFailureCauses: 'The test hub is not running, or its size limit was lowered below 100,000 characters.',
  },
  {
    key: 'SB-INT-EDGE-KAFKA-PAYLOAD-CHECKER-BROKEN-EMPTY-GOOD',
    name: 'The Kafka desk\'s message checker tells a broken message from an empty one and a good one',
    objective: 'Check the Kafka desk\'s message checker on three typical inputs: a message cut off half way is reported as not valid with a reason, an empty box is treated as an empty message, and a good message with accents and a currency sign is read back exactly. Nothing is sent or stored.',
    description: 'POST {{kafkaPortal}}/app/payload/validate {text:\'{"amount": 12.5,\'} answers 200 {ok:false, error:<parser message>}; {text:""} answers {ok:true, value:{}} (parseJsonSafe treats empty text as "{}"); {text:\'{"note":"Zahlung für Müller € <ok>","amount":12.5}\'} answers ok true with value.note and value.amount equal to what was given. The route only works out an answer (payload.mjs parseJsonSafe). Source: gavriq-kafka-desk apps/kafkaportal/server.mjs, payload.mjs.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'The Kafka desk is running.',
    steps: [
      { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/payload/validate',
        body: { text: '{"amount": 12.5,' },
        expected_status: 200,
        expect_json: [{ path: 'ok', equals: false }, { path: 'error', exists: true }, { path: 'value', exists: false }],
        description: 'a message cut off half way is reported as not valid, with a reason',
        text: 'Ask the Kafka desk to check a message that stops half way through',
        expected: 'The desk says the message is not valid and gives the reason; it does not pretend to have read it.',
        testData: 'The text {"amount": 12.5, with no closing brace.' },
      { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/payload/validate',
        body: { text: '' },
        expected_status: 200,
        expect_json: [{ path: 'ok', equals: true }, { path: 'value', exists: true }, { path: 'error', exists: false }],
        expected_body_contains: '"value":{}',
        description: 'an empty box is read as an empty message',
        text: 'Ask the Kafka desk to check an empty box',
        expected: 'The desk treats it as a valid, empty message.',
        testData: 'Empty text.' },
      { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/payload/validate',
        body: { text: '{"note":"Zahlung f\u00fcr M\u00fcller \u20ac <ok>","amount":12.5}' },
        expected_status: 200,
        expect_json: [
          { path: 'ok', equals: true },
          { path: 'value.note', equals: 'Zahlung f\u00fcr M\u00fcller \u20ac <ok>' },
          { path: 'value.amount', equals: 12.5 },
          { path: 'error', exists: false },
        ],
        description: 'a good message with accents and a currency sign is read back exactly',
        text: 'Ask the Kafka desk to check a good message with accented letters, a euro sign and angle brackets',
        expected: 'The desk says the message is valid and shows its note and amount exactly as written.',
        testData: 'A message with a note "Zahlung für Müller € <ok>" and an amount of 12.5.' },
    ],
    timeoutSeconds: 30,
    owner: OWNER, component: 'Kafka desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'kafka', 'validation', 'empty-payload', 'special-characters'],
    dataProfile: { profile: 'adversarial', data: 'A message cut off half way, an empty box, and a good message with accents and a currency sign.', source: 'inline' },
    expected: 'Broken: not valid with a reason; empty: a valid empty message; good: valid and read back exactly.',
    commonFailureCauses: 'The Kafka desk is not running, or its message checker was changed.',
  },
  {
    key: 'SB-INT-EDGE-KAFKA-REPEAT-COUNT-BELOW-ONE-SENDS-ONE',
    name: 'Asking the Kafka desk to send a message a negative number of times sends it exactly once',
    objective: 'Try the Kafka desk\'s "send several times" feature with a number of copies below one and a negative pause, and confirm the desk neither refuses nor sends nothing: it sends exactly one copy, numbered 1, with no pause.',
    description: 'POST {{kafkaPortal}}/app/send-repeat {target:"testhub", count:-3, delayMs:-500, headers:[x-sandbench-message-id:<tag>], payload:{MsgId:<tag>}} answers 200 {count:1, delayMs:0, sent:1, failed:0, rows:[one]} (server.mjs: count clamped to 1..50, delayMs to 0..5000; each copy is numbered <message id>-R<n>). {{testhub}}/hub/inbox?channel=kafka then holds the copy with header x-sandbench-message-id and payload.MsgId <tag>-R1; {{kafkaPortal}}/app/ledger?q=<tag> holds a send row with payload.MsgId <tag>-R1 (the exact count of one is checked on the answer: count, sent and rows). Source: gavriq-kafka-desk apps/kafkaportal/server.mjs.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'The Kafka desk and the test hub are running, and the desk\'s test hub route points at that test hub.',
    steps: [
      { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/send-repeat',
        body: {
          target: 'testhub', count: -3, delayMs: -500,
          headers: [{ name: 'x-sandbench-message-id', value: 'SB-INT-EDGE-KREP-{{rand}}-{{ts}}' }],
          payload: { MsgId: 'SB-INT-EDGE-KREP-{{rand}}-{{ts}}' },
        },
        expected_status: 200,
        expect_json: [
          { path: 'count', equals: 1 },
          { path: 'delayMs', equals: 0 },
          { path: 'sent', equals: 1 },
          { path: 'failed', equals: 0 },
          { path: 'rows', min_length: 1, max_length: 1 },
        ],
        description: 'a repeat send asking for -3 copies with a -500 ms pause sends one copy with no pause',
        text: 'Ask the Kafka desk to send one message "minus three times", with a pause of minus half a second between copies',
        expected: 'The desk sends exactly one copy, with no pause, and reports one sent and none failed.',
        testData: 'A message with a reference unique to this run; number of copies -3; pause -500 milliseconds.' },
      { action: 'request', method: 'GET', url: '{{testhub}}/hub/inbox?channel=kafka', expected_status: 200,
        expect_json: [{ path: 'data', some: { channel: 'kafka', 'headers.x-sandbench-message-id': 'SB-INT-EDGE-KREP-{{rand}}-{{ts}}-R1', 'payload.MsgId': 'SB-INT-EDGE-KREP-{{rand}}-{{ts}}-R1' } }],
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'the test hub holds the one copy, numbered R1',
        text: 'Look for the copy in the test hub\'s inbox for Kafka',
        expected: 'The copy is there, its reference ending in R1.' },
      kafkaRecordHas('SB-INT-EDGE-KREP-{{rand}}-{{ts}}', { 'payload.MsgId': 'SB-INT-EDGE-KREP-{{rand}}-{{ts}}-R1' }, {
        text: 'Search the Kafka desk\'s record for this run\'s reference',
        expected: 'The one sent copy is recorded, its reference ending in R1.',
      }),
    ],
    atomicityNote: KAFKA_HISTORY_STAYS,
    timeoutSeconds: 30,
    owner: OWNER, component: 'Kafka desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'kafka', 'boundary', 'round-trip'],
    dataProfile: { profile: 'adversarial', data: 'A repeat send asking for a negative number of copies and a negative pause, with a reference unique to this run.', source: 'generated at run time' },
    expected: 'Exactly one copy, numbered R1, sent with no pause and recorded once.',
    commonFailureCauses: 'The test hub is not running, or the desk now refuses a count below one instead of sending one copy.',
  },
  {
    key: 'SB-INT-EDGE-KAFKA-EMPTY-HOOK-RECORDED-AND-CLEARED',
    name: 'An empty message posted to the Kafka desk\'s receiving address is recorded as an empty event and can be cleared',
    objective: 'Confirm the Kafka desk accepts a message with no content at all at its receiving address, records it as received, of the kind "event", with empty content and no labels, and that this received entry can then be removed again with the desk\'s own clear action.',
    description: 'POST {{kafkaPortal}}/hook with no body answers 202 {accepted:true, saved:{id, direction:"receive", kind:"event", payload:{}, headers:{}}} (server.mjs: readBody gives {}, kind body.kind || "event", payload body.payload || body). {{kafkaPortal}}/app/ledger?q=<saved id> holds exactly that row. Cleanup: POST {{kafkaPortal}}/app/clear {q:<saved id>} (desk-kernel.mjs clearReceived removes received rows containing the text, never sends) answers cleared true, and the record search then finds nothing. Sources: gavriq-kafka-desk apps/kafkaportal/server.mjs, apps/desks/desk-kernel.mjs.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The Kafka desk is running and nobody has paused its receiving.',
    steps: [
      { action: 'request', method: 'POST', url: '{{kafkaPortal}}/hook',
        expected_status: 202,
        expect_json: [
          { path: 'accepted', equals: true },
          { path: 'saved.id', exists: true },
          { path: 'saved.direction', equals: 'receive' },
          { path: 'saved.kind', equals: 'event' },
          { path: 'saved.payload', exists: true },
        ],
        expected_body_contains: '"payload":{}',
        save: { k_hook_id: 'saved.id' },
        description: 'post nothing to the desk\'s receiving address: accepted and recorded as an empty event',
        text: 'Post an empty message to the Kafka desk\'s receiving address',
        expected: 'The desk accepts it and records it as a received event with empty content.',
        testData: 'No content at all.' },
      { action: 'request', method: 'GET', url: '{{kafkaPortal}}/app/ledger?q={{k_hook_id}}', expected_status: 200,
        expect_json: [
          { path: 'query', equals: '{{k_hook_id}}' },
          { path: 'data', min_length: 1, max_length: 1 },
          { path: 'data.0.id', equals: '{{k_hook_id}}' },
          { path: 'data.0.direction', equals: 'receive' },
          { path: 'data.0.kind', equals: 'event' },
        ],
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'the desk\'s record holds exactly that received entry',
        text: 'Search the Kafka desk\'s record for the entry it just made',
        expected: 'Exactly one entry is found: the received empty event.' },
    ],
    cleanupSteps: [
      { action: 'request', method: 'POST', url: '{{kafkaPortal}}/app/clear', body: { q: '{{k_hook_id}}' },
        skip_if_missing: ['k_hook_id'], expected_status: 200,
        expect_json: [{ path: 'cleared', equals: true }],
        description: 'clear the received entry this case made',
        text: 'Remove the received entry this test made, with the desk\'s clear action', expected: 'The desk confirms the clear.' },
      { action: 'request', method: 'GET', url: '{{kafkaPortal}}/app/ledger?q={{k_hook_id}}',
        skip_if_missing: ['k_hook_id'], expected_status: 200,
        expect_json: [{ path: 'data', exists: true }, { path: 'data', max_length: 0 }],
        description: 'verify the entry is gone from the record',
        text: 'Search the record for that entry again', expected: 'Nothing is found.' },
    ],
    timeoutSeconds: 30,
    owner: OWNER, component: 'Kafka desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'kafka', 'empty-payload', 'hook'],
    dataProfile: { profile: 'adversarial', data: 'An empty message with no content and no labels.', source: 'inline' },
    expected: 'Accepted and recorded as an empty received event; removed again by the clear action.',
    commonFailureCauses: 'The Kafka desk is not running, or its receiving has been paused (a paused desk drops what it receives).',
  },

  /* ----------------------------------------------------------------------- */
  /* MQ desk                                                                 */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-INT-EDGE-MQ-BLANK-QUEUE-NAME-REFUSED',
    name: 'The MQ desk refuses to send to or read from a queue whose name is only spaces',
    objective: 'Try to put a message on, and take a message off, a queue whose name is nothing but spaces, and confirm the MQ desk refuses both with the plain reason that a queue name is needed, instead of quietly using its standard queue. Nothing is sent and nothing is recorded.',
    description: 'POST {{mqPortal}}/app/send {queue:"   ", payload:{echo:<tag>}} answers 422 {"error":"queue is required"}, and POST {{mqPortal}}/app/receive {queue:"   "} answers the same 422: the name is trimmed and found empty before the queue manager is asked (server.mjs: String(body.queue || config.queue).trim()). {{mqPortal}}/app/ledger?q=<tag> then holds nothing. The queue manager is never called, so this case does not need it. Source: gavriq-mq-desk apps/mqdesk/server.mjs.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The MQ desk is running.',
    steps: [
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/send',
        body: { queue: '   ', payload: { echo: 'SB-INT-EDGE-MQBLANK-{{rand}}-{{ts}}' } },
        expected_status: 422,
        expect_json: [{ path: 'error', equals: 'queue is required' }, { path: 'direction', exists: false }, { path: 'accepted', exists: false }],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        description: 'a send to a queue named only with spaces is refused: "queue is required"',
        text: 'Ask the MQ desk to put a message on a queue whose name is three spaces',
        expected: 'The desk refuses and says a queue name is required.',
        testData: 'A queue name of three spaces and a message with a tag unique to this run.' },
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/receive',
        body: { queue: '   ' },
        expected_status: 422,
        expect_json: [{ path: 'error', equals: 'queue is required' }, { path: 'direction', exists: false }, { path: 'received', exists: false }],
        description: 'a read from a queue named only with spaces is refused the same way',
        text: 'Ask the MQ desk to take a message off the same blank queue',
        expected: 'The desk refuses again with the same reason.',
        testData: 'A queue name of three spaces.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/ledger?q=SB-INT-EDGE-MQBLANK-{{rand}}-{{ts}}', expected_status: 200,
        expect_json: [{ path: 'data', exists: true }, { path: 'data', max_length: 0 }],
        description: 'the desk\'s record holds nothing with this run\'s tag',
        text: 'Search the MQ desk\'s record for this run\'s tag',
        expected: 'Nothing is found: the refused message was not recorded.' },
    ],
    timeoutSeconds: 30,
    owner: OWNER, component: 'MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'mq', 'negative', 'validation', 'missing-target'],
    dataProfile: { profile: 'adversarial', data: 'A queue name of three spaces and one small message with a tag unique to this run.', source: 'generated at run time' },
    expected: 'Both refused with "queue is required"; nothing recorded.',
    commonFailureCauses: 'The MQ desk is not running, or it now falls back to its standard queue when the name is blank.',
  },
  {
    key: 'SB-INT-EDGE-MQ-ACCENTS-AND-SYMBOLS-ROUND-TRIP',
    name: 'A message with accents, a euro sign and symbols comes off an MQ queue exactly as it went on',
    objective: 'Confirm that letters such as ü and ø, the euro sign, a dash, an ampersand and angle brackets survive a trip through the queue manager: the MQ desk puts the message on a queue, takes it off again, and the content that comes off is the same, character for character.',
    description: `POST {{mqPortal}}/app/send {queue:"${MQ_QUEUE}", payload:{echo:<tag>, note:"Zahlung für Müller & Søn – 12,50 € <ok>"}} answers 200 with accepted true and result.status 201 (the desk sends the JSON text as UTF-8 plain text to the queue manager's REST interface). POST {{mqPortal}}/app/receive {queue:"${MQ_QUEUE}"} is repeated until this run's message comes off or the queue is empty (another check may take it first; every receive is recorded either way). {{mqPortal}}/app/ledger?q=<tag> then holds a receive row whose payload.raw is exactly the JSON text that was sent. Source: gavriq-mq-desk apps/mqdesk/server.mjs (mqRequest, /app/send, /app/receive).`,
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: `The MQ desk and its queue manager are running. Queue ${MQ_QUEUE} exists and nothing other than these checks reads from it.`,
    steps: [
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/send',
        body: { queue: MQ_QUEUE, payload: { echo: 'SB-INT-EDGE-MQACC-{{rand}}-{{ts}}', note: 'Zahlung f\u00fcr M\u00fcller & S\u00f8n \u2013 12,50 \u20ac <ok>' } },
        expected_status: 200,
        expect_json: [
          { path: 'direction', equals: 'send' },
          { path: 'queue', equals: MQ_QUEUE },
          { path: 'payload.note', equals: 'Zahlung f\u00fcr M\u00fcller & S\u00f8n \u2013 12,50 \u20ac <ok>' },
          { path: 'result.status', equals: 201 },
          { path: 'accepted', equals: true },
        ],
        // The desk gives the queue manager five seconds; on a busy machine the first try can run out of time.
        poll: { timeout_ms: 10000, interval_ms: 2000 },
        description: `desk /app/send to ${MQ_QUEUE} with accents and symbols: accepted by the queue manager`,
        text: `Ask the MQ desk to put one message with accented letters, a euro sign and symbols on queue ${MQ_QUEUE}`,
        expected: 'The desk reports that the queue manager accepted the message.',
        testData: 'One small message with a tag unique to this run and the note "Zahlung für Müller & Søn – 12,50 € <ok>".' },
      { action: 'request', method: 'POST', url: '{{mqPortal}}/app/receive',
        body: { queue: MQ_QUEUE },
        expected_status: 200,
        expect_json: [
          { path: 'direction', equals: 'receive' },
          { path: 'queue', equals: MQ_QUEUE },
          { path: 'payload', matches: 'SB-INT-EDGE-MQACC-{{rand}}-{{ts}}|^\\{\\}$' },
        ],
        poll: { timeout_ms: 8000, interval_ms: 250 },
        description: `desk /app/receive on ${MQ_QUEUE}, repeated until this run's message comes out or the queue is empty`,
        text: `Ask the MQ desk to take messages off queue ${MQ_QUEUE}, one at a time, until this run's message comes out or nothing is left`,
        expected: 'The desk hands over this run\'s message, or reports the queue empty because another check already took it.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/ledger?q=SB-INT-EDGE-MQACC-{{rand}}-{{ts}}', expected_status: 200,
        expect_json: [
          { path: 'data', min_length: 2 },
          { path: 'data', some: { direction: 'send', queue: MQ_QUEUE, 'payload.echo': 'SB-INT-EDGE-MQACC-{{rand}}-{{ts}}' } },
          { path: 'data', some: { direction: 'receive', queue: MQ_QUEUE, 'result.status': 200, 'payload.raw': '{"echo":"SB-INT-EDGE-MQACC-{{rand}}-{{ts}}","note":"Zahlung f\u00fcr M\u00fcller & S\u00f8n \u2013 12,50 \u20ac <ok>"}' } },
        ],
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'desk /app/ledger?q=<tag> holds the send and a receive whose content is exactly the text that was sent',
        text: 'Search the MQ desk\'s record for this run\'s tag',
        expected: 'The record holds the send and a "received" entry whose content matches the message character for character, accents and symbols included.' },
    ],
    atomicityNote: MQ_HISTORY_STAYS,
    timeoutSeconds: 30,
    owner: OWNER, component: 'MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'mq', 'special-characters', 'round-trip', 'needs-broker'],
    dataProfile: SYNTHETIC('One small message with a tag unique to this run and a note with accented letters, a euro sign, a dash, an ampersand and angle brackets.'),
    expected: 'The message comes off the queue with exactly the characters it went on with.',
    commonFailureCauses: `The queue manager is not running or not reachable from the desk, queue ${MQ_QUEUE} does not exist, or the queue manager converts the text to another character set.`,
    flakinessNotes: 'On an overloaded machine the queue manager can answer later than the desk\'s five-second budget; the put is then tried again for up to 10 seconds.',
    knownWorkarounds: 'Run the case again when the machine is less busy.',
  },
  {
    key: 'SB-INT-EDGE-MQ-DESK-NAMES-QUEUE-MANAGER-CONSISTENTLY',
    name: 'The MQ desk\'s readiness, status, queue names and self-description all name the same queue manager and queue',
    objective: 'Confirm the MQ desk tells one consistent story about itself: its readiness answer and its status page both name the same queue manager and say it answers, its list of queue names labels the standard queue, and its published description lists the addresses a person can use, including readiness.',
    description: 'GET {{mqPortal}}/ready answers 200 {ready:true, qmgr:"QM1", status:200}; GET {{mqPortal}}/app/status answers configured true, qmgr "QM1", queue "DEV.QUEUE.1", mqmgr.ok true; GET {{mqPortal}}/app/aliases answers data {"DEV.QUEUE.1":"Configured MQ queue"} (createDeskState aliases from the configured queue); GET {{mqPortal}}/app/openapi.json answers info.title "GARVIQ MQ Desk", servers[0].url ending in port 8092 and paths /ready ("IBM MQ broker readiness"), /app/send and /app/receive. Sources: gavriq-mq-desk apps/mqdesk/server.mjs, apps/desks/desk-kernel.mjs, compose.yaml (SBE_MQ_QMGR QM1, SBE_MQ_QUEUE DEV.QUEUE.1, PORT 8092).',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The MQ desk and its queue manager are running, with the queue manager and queue of the local layout (QM1 and DEV.QUEUE.1).',
    steps: [
      { action: 'request', method: 'GET', url: '{{mqPortal}}/ready', expected_status: 200,
        expect_json: [{ path: 'ready', equals: true }, { path: 'qmgr', equals: 'QM1' }, { path: 'status', equals: 200 }],
        description: 'desk /ready: ready, naming queue manager QM1, which answered',
        text: 'Ask the MQ desk whether it is ready',
        expected: 'The desk says it is ready, names the queue manager QM1, and shows that the queue manager answered.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/status', expected_status: 200,
        expect_json: [{ path: 'configured', equals: true }, { path: 'qmgr', equals: 'QM1' }, { path: 'queue', equals: 'DEV.QUEUE.1' }, { path: 'mqmgr.ok', equals: true }],
        description: 'desk /app/status names the same queue manager and the standard queue',
        text: 'Open the MQ desk\'s status page',
        expected: 'The status page names the same queue manager QM1, the standard queue DEV.QUEUE.1, and says the queue manager answers.' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/aliases', expected_status: 200,
        expect_json: [{ path: 'data', exists: true }],
        expected_body_contains: '"DEV.QUEUE.1":"Configured MQ queue"',
        description: 'desk /app/aliases labels DEV.QUEUE.1 as the configured queue',
        text: 'Open the MQ desk\'s list of queue names',
        expected: 'The standard queue DEV.QUEUE.1 is labelled "Configured MQ queue".' },
      { action: 'request', method: 'GET', url: '{{mqPortal}}/app/openapi.json', expected_status: 200,
        expect_json: [
          { path: 'info.title', equals: 'GARVIQ MQ Desk' },
          { path: 'servers.0.url', matches: ':8092$' },
          { path: 'paths./ready.get.summary', equals: 'IBM MQ broker readiness' },
          { path: 'paths./app/send.post.summary', equals: 'Send a message to an IBM MQ queue' },
          { path: 'paths./app/receive.post.summary', equals: 'Receive a message from an IBM MQ queue' },
        ],
        description: 'desk /app/openapi.json describes the desk and lists readiness, send and receive',
        text: 'Open the MQ desk\'s published description of itself',
        expected: 'The description is titled "GARVIQ MQ Desk" and lists the readiness, send and receive addresses with plain summaries.' },
    ],
    timeoutSeconds: 30,
    owner: OWNER, component: 'MQ desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'mq', 'health', 'readiness', 'needs-broker'],
    dataProfile: READ_ONLY,
    expected: 'Ready and status both name QM1 and say it answers; DEV.QUEUE.1 is labelled the configured queue; the description lists readiness, send and receive.',
    commonFailureCauses: 'The queue manager is not running or not reachable from the desk (readiness then says not ready), or the desk was started with another queue manager or queue.',
  },

  /* ----------------------------------------------------------------------- */
  /* API desk                                                                */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-INT-EDGE-API-PLAIN-TEXT-WITH-ACCENTS-KEPT',
    name: 'Plain text with accents and symbols sent to the API desk is kept exactly and counted in bytes, not letters',
    objective: 'Confirm the API desk accepts a message that is plain text rather than a structured message: it reports the kind of content it got and its true size in bytes (accented letters and the euro sign take more than one byte each), and keeps the text exactly as it arrived.',
    description: `POST {{apiPortal}}/inbound/sb-int-edge-text-<per run> with content-type "text/plain; charset=utf-8" and the raw text "${API_ACCENTED_TEXT}" (47 characters, 54 bytes) answers 200 {received:true, path, contentType:"text/plain; charset=utf-8", bytes:54}. {{apiPortal}}/app/ledger?q=<that address> holds one receive row with that path, headers.content-type the same, and payload.raw exactly the text (server.mjs: content that is not JSON is kept as {raw}; bytes is Buffer.byteLength). Source: gavriq-api-desk apps/apidesk/server.mjs.`,
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The API desk is running.',
    steps: [
      { action: 'request', method: 'POST', url: '{{apiPortal}}/inbound/sb-int-edge-text-{{rand}}{{ts}}',
        headers: { 'content-type': 'text/plain; charset=utf-8' },
        body_raw: API_ACCENTED_TEXT,
        expected_status: 200,
        expect_json: [
          { path: 'received', equals: true },
          { path: 'path', equals: '/inbound/sb-int-edge-text-{{rand}}{{ts}}' },
          { path: 'contentType', equals: 'text/plain; charset=utf-8' },
          { path: 'bytes', equals: 54 },
        ],
        description: 'plain text with accents is received; the desk reports its type and 54 bytes',
        text: 'Send the API desk a plain-text message with accented letters, a euro sign and symbols, at an address made up for this run',
        expected: 'The desk confirms it received plain text of 54 bytes (47 letters and signs, some taking more than one byte).',
        testData: `The text "${API_ACCENTED_TEXT}".` },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/ledger?q=sb-int-edge-text-{{rand}}{{ts}}', expected_status: 200,
        expect_json: [
          { path: 'data', min_length: 1, max_length: 1 },
          { path: 'data.0.direction', equals: 'receive' },
          { path: 'data.0.path', equals: '/inbound/sb-int-edge-text-{{rand}}{{ts}}' },
          { path: 'data.0.headers.content-type', equals: 'text/plain; charset=utf-8' },
          { path: 'data.0.payload.raw', equals: API_ACCENTED_TEXT },
        ],
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'the desk\'s record holds the text exactly as sent',
        text: 'Search the API desk\'s record for this run\'s address',
        expected: 'Exactly one received entry is found, marked as plain text, holding the text character for character.' },
    ],
    atomicityNote: API_HISTORY_STAYS,
    timeoutSeconds: 30,
    owner: OWNER, component: 'API desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'api', 'special-characters', 'inbound'],
    dataProfile: { profile: 'synthetic', data: 'One short plain-text message with accented letters, a euro sign and symbols, at an address unique to this run.', source: 'inline' },
    expected: 'Received as plain text of 54 bytes and kept exactly.',
    commonFailureCauses: 'The API desk is not running, or it now turns plain text into another form.',
  },
  {
    key: 'SB-INT-EDGE-API-BROKEN-JSON-KEPT-AS-RECEIVED',
    name: 'A message cut off half way is still received by the API desk and kept exactly as it arrived',
    objective: 'Confirm the API desk behaves like a patient receiving service when a sender\'s message is cut off half way: it does not refuse or fail, it confirms receipt, and it keeps the incomplete text exactly as it arrived so a person can see what the sender really sent.',
    description: `POST {{apiPortal}}/inbound/sb-int-edge-broken-<per run> with content-type application/json and the raw text ${API_BROKEN_JSON} (no closing brace, 35 bytes) answers 200 {received:true, contentType:"application/json", bytes:35}; the failed JSON read is caught and the body kept as {raw} (server.mjs). {{apiPortal}}/app/ledger?q=<that address> holds one receive row whose payload.raw is exactly that text and which has no payload.amount. Source: gavriq-api-desk apps/apidesk/server.mjs.`,
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The API desk is running.',
    steps: [
      { action: 'request', method: 'POST', url: '{{apiPortal}}/inbound/sb-int-edge-broken-{{rand}}{{ts}}',
        body_raw: API_BROKEN_JSON,
        expected_status: 200,
        expect_json: [
          { path: 'received', equals: true },
          { path: 'path', equals: '/inbound/sb-int-edge-broken-{{rand}}{{ts}}' },
          { path: 'contentType', contains: 'application/json' },
          { path: 'bytes', equals: 35 },
        ],
        description: 'a structured message without its closing brace is received, 35 bytes',
        text: 'Send the API desk a structured message that stops half way, without its closing brace, at an address made up for this run',
        expected: 'The desk confirms it received 35 bytes; it does not refuse the message or fail.',
        testData: `The text ${API_BROKEN_JSON}` },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/ledger?q=sb-int-edge-broken-{{rand}}{{ts}}', expected_status: 200,
        expect_json: [
          { path: 'data', min_length: 1, max_length: 1 },
          { path: 'data.0.direction', equals: 'receive' },
          { path: 'data.0.payload.raw', equals: API_BROKEN_JSON },
          { path: 'data.0.payload.amount', exists: false },
        ],
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'the desk\'s record keeps the incomplete text as it arrived, not half-read',
        text: 'Search the API desk\'s record for this run\'s address',
        expected: 'Exactly one received entry is found, holding the incomplete text exactly; the desk did not pretend to read an amount from it.' },
    ],
    atomicityNote: API_HISTORY_STAYS,
    timeoutSeconds: 30,
    owner: OWNER, component: 'API desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'api', 'malformed', 'inbound'],
    dataProfile: { profile: 'adversarial', data: 'A structured message cut off before its closing brace, at an address unique to this run.', source: 'inline' },
    expected: 'Received (35 bytes) and kept exactly as the incomplete text.',
    commonFailureCauses: 'The API desk is not running, or it now refuses or drops a broken message.',
  },
  {
    key: 'SB-INT-EDGE-API-LARGE-TEXT-COUNTED-AND-KEPT-WHOLE',
    name: 'A plain-text message of about 100,000 characters is received whole by the API desk and its size reported exactly',
    objective: 'Confirm the API desk takes in a much larger message than usual without cutting it: it reports the exact size of what arrived and keeps every character, so a person comparing sizes can trust the desk.',
    description: 'POST {{apiPortal}}/inbound/sb-int-edge-large-<per run> with content-type text/plain and a raw text of 100,029 characters ("SB-INT-EDGE large text start|" then 100,000 filler letters) answers 200 {received:true, contentType:"text/plain", bytes:100029} (server.mjs readRaw has no size limit; bytes is Buffer.byteLength). {{apiPortal}}/app/ledger?q=<that address> holds one receive row whose payload.raw is 100,029 characters long and starts with the marker. Source: gavriq-api-desk apps/apidesk/server.mjs.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The API desk is running.',
    steps: [
      { action: 'request', method: 'POST', url: '{{apiPortal}}/inbound/sb-int-edge-large-{{rand}}{{ts}}',
        headers: { 'content-type': 'text/plain' },
        body_raw: API_LARGE_TEXT,
        expected_status: 200,
        expect_json: [
          { path: 'received', equals: true },
          { path: 'path', equals: '/inbound/sb-int-edge-large-{{rand}}{{ts}}' },
          { path: 'contentType', equals: 'text/plain' },
          { path: 'bytes', equals: 100029 },
        ],
        description: 'a plain-text message of 100,029 bytes is received and its size reported exactly',
        text: 'Send the API desk a plain-text message of about 100,000 characters, at an address made up for this run',
        expected: 'The desk confirms receipt and reports exactly 100,029 bytes.',
        testData: 'A start marker followed by 100,000 filler letters: 100,029 characters in all.' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/ledger?q=sb-int-edge-large-{{rand}}{{ts}}', expected_status: 200,
        expect_json: [
          { path: 'data', min_length: 1, max_length: 1 },
          { path: 'data.0.direction', equals: 'receive' },
          { path: 'data.0.payload.raw', min_length: 100029, max_length: 100029 },
          { path: 'data.0.payload.raw', matches: '^SB-INT-EDGE large text start\\|z' },
        ],
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'the desk\'s record keeps all 100,029 characters, starting with the marker',
        text: 'Search the API desk\'s record for this run\'s address',
        expected: 'Exactly one received entry is found, holding all 100,029 characters, starting with the marker.' },
    ],
    atomicityNote: API_HISTORY_STAYS,
    timeoutSeconds: 30,
    owner: OWNER, component: 'API desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'api', 'large-payload', 'inbound'],
    dataProfile: { profile: 'synthetic', data: 'One plain-text message of 100,029 characters at an address unique to this run.', source: 'inline' },
    expected: 'Received whole; size reported as exactly 100,029 bytes; kept in full.',
    commonFailureCauses: 'The API desk is not running, or a size limit was put in front of it.',
  },
  {
    key: 'SB-INT-EDGE-API-ADDRESS-WITH-SPACES-AND-ACCENTS-KEPT',
    name: 'An API desk address with spaces and accented letters is recorded exactly as it was called',
    objective: 'Confirm that when a sender calls the API desk at an address containing spaces and accented letters, the desk accepts the call and records the address exactly as it arrived, in its web-safe coded form, so it can be found again by searching for it.',
    description: 'POST {{apiPortal}}/inbound/Zahlung%20f%C3%BCr%20M%C3%BCller%20sb-int-edge-sp-<per run> {tag} answers 200 {received:true, path:"/inbound/Zahlung%20f%C3%BCr%20M%C3%BCller%20sb-int-edge-sp-<per run>"}: the desk reads the address with new URL(...).pathname, which keeps the coded spaces and letters. {{apiPortal}}/app/ledger?q=sb-int-edge-sp-<per run> holds one receive row with that path and payload.tag. Source: gavriq-api-desk apps/apidesk/server.mjs.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'The API desk is running.',
    steps: [
      { action: 'request', method: 'POST', url: '{{apiPortal}}/inbound/Zahlung%20f%C3%BCr%20M%C3%BCller%20sb-int-edge-sp-{{rand}}{{ts}}',
        body: { tag: 'SB-INT-EDGE-APISP-{{rand}}-{{ts}}' },
        expected_status: 200,
        expect_json: [
          { path: 'received', equals: true },
          { path: 'path', equals: '/inbound/Zahlung%20f%C3%BCr%20M%C3%BCller%20sb-int-edge-sp-{{rand}}{{ts}}' },
          { path: 'contentType', contains: 'application/json' },
        ],
        description: 'a call at an address with spaces and accents is received; the address comes back exactly as called',
        text: 'Send the API desk a small message at the address "Zahlung für Müller …", written in its web-safe coded form',
        expected: 'The desk confirms receipt and repeats the address exactly as it was called.',
        testData: 'An address with spaces and accented letters, unique to this run, and a small message with a tag.' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/ledger?q=sb-int-edge-sp-{{rand}}{{ts}}', expected_status: 200,
        expect_json: [
          { path: 'data', min_length: 1, max_length: 1 },
          { path: 'data.0.direction', equals: 'receive' },
          { path: 'data.0.path', equals: '/inbound/Zahlung%20f%C3%BCr%20M%C3%BCller%20sb-int-edge-sp-{{rand}}{{ts}}' },
          { path: 'data.0.payload.tag', equals: 'SB-INT-EDGE-APISP-{{rand}}-{{ts}}' },
        ],
        poll: { timeout_ms: 5000, interval_ms: 500 },
        description: 'the desk\'s record holds the call under the exact address, with the message',
        text: 'Search the API desk\'s record for this run\'s part of the address',
        expected: 'Exactly one received entry is found under the exact address, holding the message.' },
    ],
    atomicityNote: API_HISTORY_STAYS,
    timeoutSeconds: 30,
    owner: OWNER, component: 'API desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'api', 'special-characters', 'inbound'],
    dataProfile: SYNTHETIC('One small message with a tag, at an address with spaces and accented letters unique to this run.'),
    expected: 'Received; the address is recorded exactly as it was called and can be found by searching.',
    commonFailureCauses: 'The API desk is not running, or it now rewrites addresses before recording them.',
  },
  {
    key: 'SB-INT-EDGE-API-HEALTH-READY-STATUS-AGREE',
    name: 'The API desk\'s health, readiness and status pages agree that it keeps its record in its own database',
    objective: 'Confirm the API desk tells the same story on its three self-check pages: each says it keeps what it receives in its own database rather than only in memory, and readiness confirms that database answers. A desk that silently fell back to memory would lose its record on every restart.',
    description: 'GET {{apiPortal}}/health answers {status:"ok", service:"apiportal", decoupled:true, mode:"postgres"}; GET {{apiPortal}}/ready answers 200 {ready:true, mode:"postgres"} after a query against the database (server.mjs: SELECT 1); GET {{apiPortal}}/app/status answers mode "postgres" and names the Sand Bench address it calls (app.base). The registered SB-API-PORTAL-HEALTH and SB-API-PORTAL-READY accept "postgres" or "memory" and SB-API-PORTAL-SBE-APP-REACHABLE checks app.ok; this case pins the same "postgres" on all three pages. The mode is "postgres" because the desk\'s compose.yaml sets DATABASE_URL (its own api-desk-db), as in the local layout (deploy/portals/local.md). Sources: gavriq-api-desk apps/apidesk/server.mjs, compose.yaml.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The API desk and its own database are running in the local layout.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'status', equals: 'ok' }, { path: 'service', equals: 'apiportal' }, { path: 'decoupled', equals: true }, { path: 'mode', equals: 'postgres' }],
        description: 'desk /health: up, and keeping its record in its database',
        text: 'Ask the API desk whether it is up',
        expected: 'The desk says it is up and keeps its record in its own database.' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/ready', expected_status: 200,
        expect_json: [{ path: 'ready', equals: true }, { path: 'mode', equals: 'postgres' }, { path: 'message', exists: false }],
        description: 'desk /ready: ready, its database answered',
        text: 'Ask the API desk whether it is ready',
        expected: 'The desk says it is ready, and the same database mode: its database answered.' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/status', expected_status: 200,
        expect_json: [{ path: 'mode', equals: 'postgres' }, { path: 'app.base', exists: true }],
        description: 'desk /app/status: the same database mode',
        text: 'Open the API desk\'s status page',
        expected: 'The status page names the same database mode as the other two pages.' },
    ],
    timeoutSeconds: 30,
    owner: OWNER, component: 'API desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'api', 'health', 'readiness'],
    dataProfile: READ_ONLY,
    expected: 'All three pages name the same database mode, and readiness confirms the database answers.',
    commonFailureCauses: 'The desk\'s database is not running or not configured (the desk then runs in memory only).',
  },
];

export const SB_NEW_INT_EDGES_CASES: CaseDef[] = tagSource('sandbench-new-int-desk-edges-cases.ts', C);
