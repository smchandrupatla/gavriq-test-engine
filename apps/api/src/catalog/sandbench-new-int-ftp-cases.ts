/**
 * New integration cases: file transfer end to end between Sand Bench, its file-transfer (FTP) server and the
 * standalone FTP desk (gavriq-ftp-desk), which shows the files that really landed on that server.
 *
 * What was already covered before this file (sandbench-portal-cases.ts SB-FTP-PORTAL-*, sandbench-event-roundtrip-cases.ts
 * SBE-RT-FTP-END-TO-END, sandbench-e2e-journey-cases.ts E2E-JOURNEY-FTP-DESK): the desk's health, readiness, plain file
 * list, an empty name filter, an empty search, a "../" name refused, a missing file on the view route, the page title,
 * an unknown path, the folder it reads; and one test run on the ftp channel found again by a search of the desk.
 *
 * What these cases add, each read from the source of the build under test:
 *
 *   The desk (gavriq-ftp-desk apps/ftpdesk/server.mjs, ledger.mjs, apps/desks/desk-kernel.mjs)
 *     - safePath(): a name is refused with 400 "invalid file name" unless it resolves strictly inside the folder the
 *       desk reads: no name at all, the folder itself ("."), an absolute path, a climb in the middle of a path.
 *     - /app/file and /app/download answer 404 "file not found" for a folder and for a missing file; a refusal never
 *       carries a download header.
 *     - every route is a read: any other method on /app/files or /app/file, and POST /hook, fall through to
 *       404 "not found".
 *     - /app/ledger with no search text (or only spaces) answers the newest arrivals, at most 80 (MAX_ROWS), with
 *       query "".
 *
 *   Sand Bench (apps/api/src/modules at the commit of the local stack)
 *     - externalSystems.ts sendDummyToSystem(): "send a message" to a connection of the ftp family (stored as
 *       channel "file", family "ftp") asks the desk for its health, then uploads the message as one file through
 *       delivery.ts FtpAdapter and answers { ok, family, system, deskConfigured, results: [{ target: "ftp-desk",
 *       status: "acknowledged", message: <path of the file> }] }. With no payload it sends sampleDummyPayload().
 *     - delivery.ts uniqueFtpPath(): a saved path ending in "/" is a folder and the file is named
 *       sandbench-<unique>.dat; a saved file name keeps its name and extension with -<unique> in between; "." and ".."
 *       parts are dropped, so a saved path can never climb out of the server's base folder.
 *     - registerExternalSystems.ts: /send, /probe and /test need the administrator permission (403 forbidden,
 *       "Missing permission admin:tenant"). An unknown id answering 404 is already covered by
 *       SB-INT-EVT-CONNECTION-UNKNOWN-IS-REFUSED-BY-EVERY-ACTION, so this file does not repeat it.
 *     - externalSystems.ts probeExternalSystem(): for an ftp connection one health request to the desk, named
 *       "ftp-desk"; ok is always false and transportVerified always false (a probe never claims a transfer worked).
 *     - externalSystemCheck.ts checkFtp(): "Test connection" opens a connection to the server's host and port and
 *       answers passed / failed / not_checked in plain words, naming the host only.
 *     - delivery.ts FtpAdapter: on the ftp channel of a test run every message is its own file.
 *
 * The built-in connection "Dummy FTP drop" (id ext_ftp, DEFAULT_EXTERNAL_SYSTEMS) is always listed, so the cases that
 * need an FTP connection but no folder of their own use it and create nothing. The cases that need their own folder
 * save a connection with an id and a folder unique to the run and delete it afterwards.
 *
 * Files delivered to the server stay there: neither the application nor the desk can delete a file. Each case finds
 * its own file by a tag or a folder unique to the run.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

const FILE = 'apps/api/src/catalog/sandbench-new-int-ftp-cases.ts';

export const SB_NEW_INT_FTP_SUITE: SuiteDef = {
  key: 'sb-new-int-ftp',
  name: 'File transfer to the FTP desk, end to end',
  description:
    'Files Sand Bench sends to its file-transfer server appear on the FTP desk, can be listed, read and downloaded there, and the desk and the application refuse what they must: wrong folders, missing files, and people without the administrator permission.',
  typeKey: 'ftpPortalIntegration',
  category: 'qa',
};

const SUITE = 'sb-new-int-ftp';
const OWNER = 'Sand Bench team';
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

const JSON_ANSWER = [{ name: 'content-type', contains: 'application/json' }];
const NO_DOWNLOAD = [{ name: 'content-type', contains: 'application/json' }, { name: 'content-disposition', exists: false }];
const INVALID_NAME = [{ path: 'error', equals: 'invalid file name' }, { path: 'content', exists: false }];
const FILE_NOT_FOUND = [{ path: 'error', equals: 'file not found' }, { path: 'content', exists: false }];
const NOT_FOUND = [{ path: 'error', equals: 'not found' }];

const READ_ONLY = { profile: 'none (read-only)', data: 'Reads only; nothing is created.', source: 'n/a' };

const FILES_STAY: NonNullable<CaseDef['atomicityNote']> = {
  reason: 'no-cleanup-endpoint',
  detail: 'Everything the case creates in Sand Bench (its connection or its run) is deleted afterwards and checked to be gone. The delivered file stays on the file-transfer server: neither the application nor the desk can delete a file, and the case finds its own file by a tag or a folder unique to the run.',
};

const NEEDS_SERVER = 'The file-transfer server is not running, the application cannot reach it, or the FTP desk reads a different folder from the one the server writes to.';
const SLOW_SERVER = 'On a very busy machine the desk or the file-transfer server can answer later than the application waits; the send step then tries again for up to 12 seconds.';
const RUN_AGAIN = 'Run the case again when the machine is less busy; if it still fails, check that the file-transfer server and the FTP desk are running.';

/** Save a case-owned connection of the ftp family whose saved path is the upload target. */
const saveConnection = (id: string, name: string, endpoint: string, what: string) => ({
  action: 'request', method: 'PUT', url: `{{api}}/api/v1/external-systems/${id}`, headers: ADMIN_BEARER,
  body: { name, kind: 'file', channel: 'file', family: 'ftp', endpoint, headers: {}, enabled: true },
  expected_status: 200,
  expect_json: [
    { path: 'id', equals: id },
    { path: 'channel', equals: 'file' },
    { path: 'family', equals: 'ftp' },
    { path: 'endpoint', equals: endpoint },
    { path: 'enabled', equals: true },
  ],
  save: { ftp_connection_id: 'id' },
  description: `save a case-owned FTP connection whose saved path is ${endpoint}`,
  text: `Save a file-transfer connection for this test only, ${what}`,
  expected: 'The connection is saved as a file-transfer connection with that path.',
  testData: 'A connection whose name, identity and path are unique to this run.',
});

/** "Send a message" to a connection of the ftp family: one real upload, acknowledged, with the path of the file. */
const sendTo = (id: string, body: Record<string, unknown>, landing: string, words: { text: string; expected: string; testData: string }) => ({
  action: 'request', method: 'POST', url: `{{api}}/api/v1/external-systems/${id}/send`, headers: ADMIN_BEARER,
  body,
  expected_status: 200,
  expect_json: [
    { path: 'ok', equals: true },
    { path: 'family', equals: 'ftp' },
    { path: 'system', equals: id },
    { path: 'deskConfigured', equals: true },
    { path: 'results', min_length: 1, max_length: 1 },
    { path: 'results.0.target', equals: 'ftp-desk' },
    { path: 'results.0.ok', equals: true },
    { path: 'results.0.status', equals: 'acknowledged' },
    { path: 'results.0.message', matches: landing },
  ],
  // The application waits 1.5 seconds for the desk's health and 10 seconds for the server. A person whose send was
  // reported as failed presses Send again; so does this step.
  poll: { timeout_ms: 12000, interval_ms: 3000 },
  description: `send one message through the connection: a real upload, acknowledged, landing at ${landing}`,
  ...words,
});

/** The desk's file list, narrowed to one folder, holds exactly this many files. */
const deskFolderHolds = (prefix: string, count: number, namePattern: string, words: { text: string; expected: string }) => ({
  action: 'request', method: 'GET', url: `{{ftpPortal}}/app/files?prefix=${prefix}`, expected_status: 200,
  expect_json: [
    { path: 'data', min_length: count, max_length: count },
    { path: 'data.0.name', matches: namePattern },
    { path: 'data.0.bytes', min: 1 },
    { path: 'data.0.modifiedAt', exists: true },
  ],
  poll: { timeout_ms: 8000, interval_ms: 1000 },
  description: `desk /app/files?prefix=${prefix} lists exactly ${count} file(s) named like ${namePattern}`,
  ...words,
});

/** The desk's search (file names and contents) finds exactly one file for this text. */
const deskFindsOne = (needle: string, save: Record<string, string> | undefined, words: { text: string; expected: string }) => ({
  action: 'request', method: 'GET', url: `{{ftpPortal}}/app/ledger?q=${needle}`, expected_status: 200,
  expect_json: [
    { path: 'query', equals: needle },
    { path: 'data', min_length: 1, max_length: 1 },
    { path: 'data.0.matchedIn', equals: 'content' },
    { path: 'data.0.snippet', contains: needle },
    { path: 'data.0.name', exists: true },
  ],
  ...(save ? { save } : {}),
  poll: { timeout_ms: 8000, interval_ms: 1000 },
  description: `desk /app/ledger?q=${needle} finds exactly one file, matched in its content`,
  ...words,
});

/** The desk's search finds nothing for this text. */
const deskFindsNothing = (needle: string, words: { text: string; expected: string }) => ({
  action: 'request', method: 'GET', url: `{{ftpPortal}}/app/ledger?q=${needle}`, expected_status: 200,
  expect_json: [{ path: 'query', equals: needle }, { path: 'data', exists: true }, { path: 'data', max_length: 0 }],
  description: `desk /app/ledger?q=${needle} finds no file`,
  ...words,
});

/** Delete the case-owned connection and check it is no longer listed. */
const CONNECTION_CLEANUP = [
  { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/external-systems/{{ftp_connection_id}}', headers: ADMIN_BEARER,
    skip_if_missing: ['ftp_connection_id', 'adminToken'], expected_status: 200,
    description: 'delete the case-owned connection',
    text: 'Remove the connection this test saved', expected: 'The connection is removed.' },
  { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems', headers: ADMIN_BEARER,
    skip_if_missing: ['ftp_connection_id', 'adminToken'], expected_status: 200,
    expect_json: [{ path: 'data', min_length: 1 }],
    expected_body_not_contains: '{{ftp_connection_id}}',
    description: 'verify the connection is no longer listed',
    text: 'Check that the connection is no longer listed', expected: 'The list of connections does not contain it.' },
];

const C: CaseDef[] = [
  /* ----------------------------------------------------------------------- */
  /* The desk on its own: refusals and limits                                */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-NEW-INT-FTP-DESK-NAME-OUTSIDE-FOLDER-REFUSED',
    name: 'FTP desk refuses to open anything that is not a file inside its own folder',
    objective: 'Confirm the FTP desk only ever opens files inside the folder it shows. Asking with no file name, for the folder itself, for a full path elsewhere on the machine, or for a path that climbs out halfway is refused each time with the same short message, whether the file is to be shown or downloaded, and the desk stays healthy afterwards.',
    description: 'safePath() in gavriq-ftp-desk apps/ftpdesk/server.mjs resolves the name against the folder the desk reads and refuses anything that is not strictly inside it. GET {{ftpPortal}}/app/file with no name, name=., name=/etc/passwd and name=outbound/../../etc/passwd each answer 400 {"error":"invalid file name"}; GET {{ftpPortal}}/app/download with no name and with name=/etc/passwd answer the same. GET {{ftpPortal}}/health then still answers status "ok".',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The FTP desk is running and reachable.',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/file', expected_status: 400,
        expect_json: INVALID_NAME, expect_headers: JSON_ANSWER,
        description: 'view route with no name: 400 invalid file name',
        text: 'Ask the desk to show a file without saying which one',
        expected: 'The desk refuses with the message "invalid file name" and shows no content.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/file?name=.', expected_status: 400,
        expect_json: INVALID_NAME,
        description: 'view route with name "." (the folder itself): 400 invalid file name',
        text: 'Ask the desk to show its own folder as if it were a file',
        expected: 'The desk refuses with the message "invalid file name".' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/file?name=/etc/passwd', expected_status: 400,
        expect_json: INVALID_NAME, expected_body_not_contains: 'root:',
        description: 'view route with an absolute path: 400 invalid file name',
        text: 'Ask the desk to show a file by its full path elsewhere on the machine',
        expected: 'The desk refuses with the message "invalid file name" and returns nothing from that file.',
        testData: 'The full path of a system file that exists on every machine of this kind.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/file?name=outbound/../../etc/passwd', expected_status: 400,
        expect_json: INVALID_NAME, expected_body_not_contains: 'root:',
        description: 'view route with a climb in the middle of the path: 400 invalid file name',
        text: 'Ask the desk to show a file whose path starts inside the folder and then climbs out of it',
        expected: 'The desk refuses with the message "invalid file name".',
        testData: 'A path that starts with a real folder name and then steps up twice.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/download', expected_status: 400,
        expect_json: INVALID_NAME, expect_headers: NO_DOWNLOAD,
        description: 'download route with no name: 400 invalid file name, no download header',
        text: 'Ask the desk to download a file without saying which one',
        expected: 'The desk refuses with the message "invalid file name" and starts no download.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/download?name=/etc/passwd', expected_status: 400,
        expect_json: INVALID_NAME, expect_headers: NO_DOWNLOAD, expected_body_not_contains: 'root:',
        description: 'download route with an absolute path: 400 invalid file name, no download header',
        text: 'Ask the desk to download a file by its full path elsewhere on the machine',
        expected: 'The desk refuses with the message "invalid file name" and starts no download.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'status', equals: 'ok' }, { path: 'service', equals: 'ftpdesk' }],
        description: 'the desk still reports itself healthy',
        text: 'Ask the desk how it is doing after the refusals',
        expected: 'The desk answers that it is healthy.' },
    ],
    timeoutSeconds: 30,
    owner: OWNER, component: 'FTP desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'security', 'negative'],
    dataProfile: { profile: 'adversarial', data: 'File names that are empty, name the folder itself, or point outside it.', source: 'inline' },
    expected: 'Every request is refused with "invalid file name"; no file content and no download is returned; the desk stays healthy.',
    commonFailureCauses: 'The FTP desk is not running, or it was changed to open paths outside the folder it shows.',
  },
  {
    key: 'SB-NEW-INT-FTP-DESK-FOLDER-IS-NOT-A-FILE',
    name: 'FTP desk answers "file not found" when asked to open a folder',
    objective: 'Confirm the FTP desk treats a folder name as "no such file": it neither lists the folder nor fails, whether the folder is to be shown or downloaded. A person who mistypes a file name as its folder gets a clear answer.',
    description: 'GET {{ftpPortal}}/app/file?name=outbound and GET {{ftpPortal}}/app/download?name=outbound answer 404 {"error":"file not found"} as JSON: reading a folder as a file fails inside the route and is reported as a missing file (apps/ftpdesk/server.mjs). The answer is the same whether or not the folder exists yet, so the case does not depend on earlier deliveries.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The FTP desk is running and reachable.',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/file?name=outbound', expected_status: 404,
        expect_json: [...FILE_NOT_FOUND, { path: 'data', exists: false }], expect_headers: JSON_ANSWER,
        expected_body_not_contains: '<html',
        description: 'view route with a folder name: 404 file not found',
        text: 'Ask the desk to show the folder that deliveries land in, as if it were a file',
        expected: 'The desk answers "file not found" in its usual short form, with no content and no list of the folder.',
        testData: 'The name of the folder deliveries land in.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/download?name=outbound', expected_status: 404,
        expect_json: FILE_NOT_FOUND, expect_headers: NO_DOWNLOAD,
        description: 'download route with a folder name: 404 file not found, no download header',
        text: 'Ask the desk to download that folder',
        expected: 'The desk answers "file not found" and starts no download.' },
    ],
    timeoutSeconds: 30,
    owner: OWNER, component: 'FTP desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'files', 'negative'],
    dataProfile: { profile: 'boundary', data: 'A folder name used where a file name belongs.', source: 'inline' },
    expected: 'Showing and downloading the folder both answer "file not found"; nothing is listed and nothing is downloaded.',
    commonFailureCauses: 'The FTP desk is not running.',
  },
  {
    key: 'SB-NEW-INT-FTP-DESK-DOWNLOAD-MISSING-FILE',
    name: 'FTP desk download reports a missing file instead of sending an empty one',
    objective: 'Confirm that downloading a file that is not on the server gives a clear "file not found" answer and no download at all. Without this a person could save an empty file and believe the delivery had arrived.',
    description: 'GET {{ftpPortal}}/app/download?name=outbound/te-int-none-<per run>.dat and the same for a file in a folder that does not exist answer 404 {"error":"file not found"} as JSON with no content-disposition header (apps/ftpdesk/server.mjs: the read fails and the route answers 404; only a successful read sets the attachment header).',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The FTP desk is running and reachable.',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/download?name=outbound/te-int-none-{{rand}}-{{ts}}.dat', expected_status: 404,
        expect_json: FILE_NOT_FOUND, expect_headers: NO_DOWNLOAD, expected_body_not_contains: '<html',
        description: 'download of a file name that cannot exist: 404 file not found, no download header',
        text: 'Ask the desk to download a file whose name was made up for this run',
        expected: 'The desk answers "file not found" in its usual short form and starts no download.',
        testData: 'A file name unique to this run, which cannot exist on the server.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/download?name=te-int-no-folder-{{rand}}-{{ts}}/file.dat', expected_status: 404,
        expect_json: FILE_NOT_FOUND, expect_headers: NO_DOWNLOAD,
        description: 'download from a folder that does not exist: 404 file not found, no download header',
        text: 'Ask the desk to download a file from a folder that was made up for this run',
        expected: 'The desk answers "file not found" and starts no download.',
        testData: 'A folder name unique to this run, which cannot exist on the server.' },
    ],
    timeoutSeconds: 30,
    owner: OWNER, component: 'FTP desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'files', 'negative'],
    dataProfile: { profile: 'synthetic', data: 'A file name and a folder name unique to this run, neither of which exists.', source: 'generated at run time' },
    expected: 'Both requests answer "file not found" with no download.',
    commonFailureCauses: 'The FTP desk is not running.',
  },
  {
    key: 'SB-NEW-INT-FTP-DESK-NOTHING-CAN-BE-WRITTEN',
    name: 'FTP desk offers no way to add, change or remove a file',
    objective: 'Confirm the FTP desk is a window onto the server and nothing more: attempts to add a file, replace one, delete one or push a copy of a message to it are all turned away, and nothing new appears in its record. What the desk shows can therefore only be what the server really received.',
    description: 'Every file route of gavriq-ftp-desk apps/ftpdesk/server.mjs (/app/files, /app/file, /app/log, /app/ledger, /app/download) answers GET only, and there is no /hook route; any other request falls through to 404 {"error":"not found"}. POST {{ftpPortal}}/app/files, PUT and DELETE {{ftpPortal}}/app/file?name=<per run> and POST {{ftpPortal}}/hook (the route the other desks take pushed copies on) all answer 404 "not found"; {{ftpPortal}}/app/ledger?q=<per run> then finds nothing.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The FTP desk is running and reachable.',
    steps: [
      { action: 'request', method: 'POST', url: '{{ftpPortal}}/app/files',
        body: { name: 'te-int-write-{{rand}}-{{ts}}.dat', content: 'te-int-write-{{rand}}-{{ts}}' },
        expected_status: 404, expect_json: NOT_FOUND, expect_headers: JSON_ANSWER,
        description: 'POST /app/files: 404 not found (the desk has no upload)',
        text: 'Try to add a file through the desk',
        expected: 'The desk answers that there is no such action.',
        testData: 'A file name and a line of text unique to this run.' },
      { action: 'request', method: 'PUT', url: '{{ftpPortal}}/app/file?name=te-int-write-{{rand}}-{{ts}}.dat',
        body: { content: 'te-int-write-{{rand}}-{{ts}}' },
        expected_status: 404, expect_json: NOT_FOUND,
        description: 'PUT /app/file: 404 not found (the desk cannot replace a file)',
        text: 'Try to replace the content of a file through the desk',
        expected: 'The desk answers that there is no such action.' },
      { action: 'request', method: 'DELETE', url: '{{ftpPortal}}/app/file?name=te-int-write-{{rand}}-{{ts}}.dat',
        expected_status: 404, expect_json: NOT_FOUND,
        description: 'DELETE /app/file: 404 not found (the desk cannot delete a file)',
        text: 'Try to delete a file through the desk',
        expected: 'The desk answers that there is no such action.' },
      { action: 'request', method: 'POST', url: '{{ftpPortal}}/hook',
        body: { kind: 'event', channel: 'ftp', payload: { tag: 'te-int-write-{{rand}}-{{ts}}' } },
        expected_status: 404, expect_json: NOT_FOUND,
        description: 'POST /hook: 404 not found (the FTP desk takes no pushed copies)',
        text: 'Try to push a copy of a message straight to the desk, the way the other desks accept one',
        expected: 'The desk answers that there is no such action.' },
      deskFindsNothing('te-int-write-{{rand}}-{{ts}}', {
        text: 'Search the desk for the text used in those attempts',
        expected: 'Nothing is found: none of the attempts left a file behind.' }),
    ],
    timeoutSeconds: 30,
    owner: OWNER, component: 'FTP desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'security', 'negative'],
    dataProfile: { profile: 'adversarial', data: 'Four attempts to write through the desk, each carrying a text unique to this run.', source: 'generated at run time' },
    expected: 'All four attempts are turned away and the desk holds no file with this run\'s text.',
    commonFailureCauses: 'The FTP desk is not running, or it was given a way to write files.',
  },
  {
    key: 'SB-NEW-INT-FTP-DESK-BLANK-SEARCH-SHOWS-ARRIVALS',
    name: 'FTP desk shows the newest arrivals when the search box is left blank',
    objective: 'Confirm that searching the FTP desk with nothing typed, or with only spaces, does not fail: it answers the newest files that arrived, never more than 80 at a time, and says that no search text was used. The arrivals list keeps to the same limit.',
    description: 'ledger() in gavriq-ftp-desk apps/ftpdesk/ledger.mjs: with an empty or blank q the route answers the newest files, at most MAX_ROWS (80), and query "". GET {{ftpPortal}}/app/ledger and GET {{ftpPortal}}/app/ledger?q=%20%20 answer 200 with query "" and a data list of at most 80 entries; GET {{ftpPortal}}/app/log answers a data list of at most 80 entries.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The FTP desk is running and reachable. The folder it reads may be empty or hold any number of files.',
    steps: [
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/ledger', expected_status: 200,
        expect_headers: JSON_ANSWER,
        expect_json: [{ path: 'query', equals: '' }, { path: 'data', exists: true }, { path: 'data', max_length: 80 }, { path: 'error', exists: false }],
        description: 'search with no text: 200, query "", at most 80 rows',
        text: 'Search the desk without typing anything',
        expected: 'The desk answers a list of at most 80 files and reports that no search text was used.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/ledger?q=%20%20', expected_status: 200,
        expect_json: [{ path: 'query', equals: '' }, { path: 'data', exists: true }, { path: 'data', max_length: 80 }, { path: 'error', exists: false }],
        description: 'search with only spaces: 200, query "", at most 80 rows',
        text: 'Search the desk with only spaces typed',
        expected: 'The desk treats the spaces as nothing typed and answers the same kind of list.',
        testData: 'Two spaces.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/log', expected_status: 200,
        expect_json: [{ path: 'data', exists: true }, { path: 'data', max_length: 80 }],
        description: 'arrivals list: at most 80 rows',
        text: 'Open the desk\'s list of recent arrivals',
        expected: 'The list holds at most 80 files.' },
    ],
    timeoutSeconds: 30,
    owner: OWNER, component: 'FTP desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'search', 'boundary'],
    dataProfile: READ_ONLY,
    expected: 'A blank search answers the newest arrivals, at most 80, with an empty search text; the arrivals list keeps to 80 as well.',
    commonFailureCauses: 'The FTP desk is not running.',
  },

  /* ----------------------------------------------------------------------- */
  /* Sand Bench sends, the desk shows                                        */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-NEW-INT-FTP-SEND-LANDS-IN-CONNECTION-FOLDER',
    name: 'A message sent through an FTP connection lands as a file in that connection\'s own folder',
    objective: 'Confirm the folder saved on a file-transfer connection really decides where the file goes: a message sent through the connection is reported as delivered with the path of its file, and the FTP desk lists exactly one new file in exactly that folder.',
    description: 'The case saves its own connection (PUT /api/v1/external-systems/{id}: channel file, family ftp, endpoint /outbound/te-int-own-<per run>/). POST /api/v1/external-systems/{id}/send {payload:{tag}} answers 200 with ok true, family ftp, deskConfigured true and one result: target ftp-desk, status acknowledged, message = the path /outbound/te-int-own-<per run>/sandbench-<unique>.dat (externalSystems.ts sendDummyToSystem, delivery.ts FtpAdapter and uniqueFtpPath). {{ftpPortal}}/app/files?prefix=outbound/te-int-own-<per run>/ then lists exactly one file with that name pattern and at least one byte. The case then deletes the connection and reads the connection list again for a few seconds until it is gone (on a busy machine the list can still show a just-deleted connection for a moment). Cleanup deletes the connection again if a step failed before that.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'The application, its file-transfer server and the FTP desk (reading the folder the server writes to) are running, and the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      saveConnection('ext_te_int_ftp_own_{{rand}}{{ts}}', 'TE file transfer own folder {{rand}}-{{ts}}', '/outbound/te-int-own-{{rand}}-{{ts}}/', 'with a folder made up for this run as the place files go'),
      sendTo('ext_te_int_ftp_own_{{rand}}{{ts}}', { payload: { tag: 'SB-INT-FTP-OWN-{{rand}}-{{ts}}', note: 'file transfer integration check' } },
        '^/outbound/te-int-own-{{rand}}-{{ts}}/sandbench-[0-9]+-[a-z0-9]*\\.dat$', {
          text: 'Ask the application to send one message, carrying a tag unique to this run, through that connection (and again if it reports that the server did not answer)',
          expected: 'The application reports the message as delivered and acknowledged, and names a file inside the connection\'s folder.',
          testData: 'One small message with a tag unique to this run.' }),
      deskFolderHolds('outbound/te-int-own-{{rand}}-{{ts}}/', 1, '^outbound/te-int-own-{{rand}}-{{ts}}/sandbench-[0-9]+-[a-z0-9]*\\.dat$', {
        text: 'Ask the FTP desk for the files in that folder',
        expected: 'The desk lists exactly one file there, and the file is not empty.' }),
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/external-systems/{{ftp_connection_id}}', headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [{ path: 'deleted', equals: true }],
        description: 'delete the case-owned connection',
        text: 'Remove the connection this test saved', expected: 'The application confirms the removal.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems', headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [{ path: 'data', min_length: 1 }],
        expected_body_not_contains: '{{ftp_connection_id}}',
        poll: { timeout_ms: 8000, interval_ms: 1000 },
        description: 'verify the connection is no longer listed',
        text: 'Check that the connection is no longer listed (and look again for a few seconds if it still is)', expected: 'The list of connections does not contain it.' },
    ],
    cleanupSteps: [CONNECTION_CLEANUP[0]],
    atomicityNote: FILES_STAY,
    timeoutSeconds: 30,
    owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'round-trip', 'connections', 'auth-required', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: 'One connection and one small message, each with a name or tag unique to this run.', source: 'generated at run time' },
    expected: 'Send acknowledged with the path of the file; the desk lists exactly one file in the connection\'s folder; the connection is removed.',
    commonFailureCauses: NEEDS_SERVER,
    flakinessNotes: SLOW_SERVER,
    knownWorkarounds: RUN_AGAIN,
  },
  {
    key: 'SB-NEW-INT-FTP-SENT-FILE-READ-AND-DOWNLOADED',
    name: 'A file Sand Bench sent can be found, read and downloaded through the FTP desk',
    objective: 'Confirm that what arrives is what was sent: after the application sends a message through its built-in file-transfer connection, the FTP desk finds the file by a tag inside it, shows its content with that tag, and offers the same content as a download.',
    description: 'POST /api/v1/external-systems/ext_ftp/send {payload:{tag}} through the built-in connection "Dummy FTP drop" (always listed; family ftp) answers 200 with ok true and one acknowledged result. {{ftpPortal}}/app/ledger?q=<tag> finds exactly one file, matchedIn "content", with the tag in its snippet. {{ftpPortal}}/app/file?name=<that file> answers its name, bytes, truncated false and content holding the tag; {{ftpPortal}}/app/download?name=<that file> answers the content as application/octet-stream with an attachment header. Nothing is created in Sand Bench.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'The application, its file-transfer server and the FTP desk (reading the folder the server writes to) are running, and the administrator can sign in. The built-in connection "Dummy FTP drop" is in place, as on every installation.',
    steps: [
      ADMIN_LOGIN,
      sendTo('ext_ftp', { payload: { tag: 'SB-INT-FTP-READ-{{rand}}-{{ts}}', note: 'file transfer integration check' } }, '^/.+', {
        text: 'Ask the application to send one message, carrying a tag unique to this run, through its built-in file-transfer connection (and again if it reports that the server did not answer)',
        expected: 'The application reports the message as delivered and acknowledged, and names the file it wrote.',
        testData: 'One small message with a tag unique to this run.' }),
      deskFindsOne('SB-INT-FTP-READ-{{rand}}-{{ts}}', { ftp_file_name: 'data.0.name' }, {
        text: 'Search the FTP desk for this run\'s tag and note the name of the file it finds',
        expected: 'Exactly one file is found, matched by its content, and the desk shows the tag in a short extract.' }),
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/file?name={{ftp_file_name}}', expected_status: 200,
        expect_json: [
          { path: 'name', equals: '{{ftp_file_name}}' },
          { path: 'bytes', min: 1 },
          { path: 'truncated', equals: false },
          { path: 'content', contains: 'SB-INT-FTP-READ-{{rand}}-{{ts}}' },
          { path: 'content', contains: 'file transfer integration check' },
        ],
        description: 'desk /app/file shows the file: its name, size, not cut short, and the message with the tag',
        text: 'Open that file on the desk',
        expected: 'The desk shows the whole file, and its content is the message that was sent, tag included.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/download?name={{ftp_file_name}}', expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: 'application/octet-stream' }, { name: 'content-disposition', contains: 'attachment' }],
        expected_body_contains: 'SB-INT-FTP-READ-{{rand}}-{{ts}}',
        description: 'desk /app/download sends the same content as an attachment',
        text: 'Download that file from the desk',
        expected: 'The desk sends the file as a download, and it holds the tag.' },
    ],
    atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'The case creates nothing in Sand Bench: it sends through the built-in connection. The delivered file stays on the file-transfer server, which has no delete operation, and is found by a tag unique to this run.' },
    timeoutSeconds: 30,
    owner: OWNER, component: 'FTP desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'round-trip', 'files', 'auth-required', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: 'One small message carrying a tag unique to this run.', source: 'generated at run time' },
    expected: 'Send acknowledged; the desk finds exactly one file by the tag, shows the message in it and offers it as a download.',
    commonFailureCauses: NEEDS_SERVER,
    flakinessNotes: SLOW_SERVER,
    knownWorkarounds: RUN_AGAIN,
  },
  {
    key: 'SB-NEW-INT-FTP-SAVED-FILE-NAME-IS-KEPT',
    name: 'A file name saved on an FTP connection is kept, with a unique ending added before its extension',
    objective: 'Confirm that when a connection names a file rather than a folder, the delivered file keeps that name and its extension, with a unique part added in between so that one delivery can never overwrite another. The FTP desk shows the file under that name.',
    description: 'The case saves its own connection with endpoint /outbound/te-int-name-<per run>/statement.dat. POST …/send answers acknowledged with message /outbound/te-int-name-<per run>/statement-<unique>.dat (delivery.ts uniqueFtpPath: the unique part goes before the extension). {{ftpPortal}}/app/files?prefix=outbound/te-int-name-<per run>/statement- lists exactly that one file. Cleanup deletes the connection.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application, its file-transfer server and the FTP desk (reading the folder the server writes to) are running, and the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      saveConnection('ext_te_int_ftp_name_{{rand}}{{ts}}', 'TE file transfer file name {{rand}}-{{ts}}', '/outbound/te-int-name-{{rand}}-{{ts}}/statement.dat', 'naming the file "statement.dat" in a folder made up for this run'),
      sendTo('ext_te_int_ftp_name_{{rand}}{{ts}}', { payload: { tag: 'SB-INT-FTP-NAME-{{rand}}-{{ts}}', note: 'file transfer integration check' } },
        '^/outbound/te-int-name-{{rand}}-{{ts}}/statement-[0-9]+-[a-z0-9]*\\.dat$', {
          text: 'Ask the application to send one message through that connection (and again if it reports that the server did not answer)',
          expected: 'The application reports the message as delivered, in a file called "statement", a unique ending, then ".dat".',
          testData: 'One small message with a tag unique to this run.' }),
      deskFolderHolds('outbound/te-int-name-{{rand}}-{{ts}}/statement-', 1, '^outbound/te-int-name-{{rand}}-{{ts}}/statement-[0-9]+-[a-z0-9]*\\.dat$', {
        text: 'Ask the FTP desk for the files in that folder whose name starts with "statement-"',
        expected: 'The desk lists exactly one file, with the saved name, the unique ending and the saved extension.' }),
    ],
    cleanupSteps: CONNECTION_CLEANUP,
    atomicityNote: FILES_STAY,
    timeoutSeconds: 30,
    owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'round-trip', 'connections', 'auth-required', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: 'One connection naming a file in a folder unique to this run, and one small message.', source: 'generated at run time' },
    expected: 'The delivered file keeps the saved name and extension with a unique ending in between; the desk lists it; the connection is removed.',
    commonFailureCauses: NEEDS_SERVER,
    flakinessNotes: SLOW_SERVER,
    knownWorkarounds: RUN_AGAIN,
  },
  {
    key: 'SB-NEW-INT-FTP-TWO-SENDS-MAKE-TWO-FILES',
    name: 'Two messages sent one after the other through an FTP connection arrive as two separate files',
    objective: 'Confirm a second delivery never replaces the first: two messages sent straight after each other through one connection are both acknowledged, the FTP desk shows two files in the folder, and each message is found in a file of its own.',
    description: 'The case saves its own connection with endpoint /outbound/te-int-two-<per run>/ and calls POST …/send twice with two different tags. delivery.ts uploadToFtp opens and closes its own connection to the server for each upload, and uniqueFtpPath gives each file a different name. {{ftpPortal}}/app/files?prefix=outbound/te-int-two-<per run>/ lists exactly two files; {{ftpPortal}}/app/ledger?q=<tag> finds exactly one file for each tag. Cleanup deletes the connection.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application, its file-transfer server and the FTP desk (reading the folder the server writes to) are running, and the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      saveConnection('ext_te_int_ftp_two_{{rand}}{{ts}}', 'TE file transfer two sends {{rand}}-{{ts}}', '/outbound/te-int-two-{{rand}}-{{ts}}/', 'with a folder made up for this run as the place files go'),
      sendTo('ext_te_int_ftp_two_{{rand}}{{ts}}', { payload: { tag: 'SB-INT-FTP-TWO-A-{{rand}}-{{ts}}', note: 'first of two' } },
        '^/outbound/te-int-two-{{rand}}-{{ts}}/sandbench-[0-9]+-[a-z0-9]*\\.dat$', {
          text: 'Ask the application to send a first message, carrying tag A, through that connection (and again if it reports that the server did not answer)',
          expected: 'The application reports the first message as delivered and acknowledged.',
          testData: 'A small message with tag A, unique to this run.' }),
      sendTo('ext_te_int_ftp_two_{{rand}}{{ts}}', { payload: { tag: 'SB-INT-FTP-TWO-B-{{rand}}-{{ts}}', note: 'second of two' } },
        '^/outbound/te-int-two-{{rand}}-{{ts}}/sandbench-[0-9]+-[a-z0-9]*\\.dat$', {
          text: 'Straight afterwards, ask the application to send a second message, carrying tag B, through the same connection',
          expected: 'The application reports the second message as delivered and acknowledged as well.',
          testData: 'A small message with tag B, unique to this run.' }),
      deskFolderHolds('outbound/te-int-two-{{rand}}-{{ts}}/', 2, '^outbound/te-int-two-{{rand}}-{{ts}}/sandbench-[0-9]+-[a-z0-9]*\\.dat$', {
        text: 'Ask the FTP desk for the files in that folder',
        expected: 'The desk lists exactly two files.' }),
      deskFindsOne('SB-INT-FTP-TWO-A-{{rand}}-{{ts}}', undefined, {
        text: 'Search the FTP desk for tag A',
        expected: 'Exactly one file holds the first message.' }),
      deskFindsOne('SB-INT-FTP-TWO-B-{{rand}}-{{ts}}', undefined, {
        text: 'Search the FTP desk for tag B',
        expected: 'Exactly one file holds the second message.' }),
    ],
    cleanupSteps: CONNECTION_CLEANUP,
    atomicityNote: FILES_STAY,
    timeoutSeconds: 30,
    owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'round-trip', 'multi-message', 'reconnect', 'auth-required', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: 'One connection with a folder unique to this run and two small messages with different tags.', source: 'generated at run time' },
    expected: 'Both sends acknowledged; the desk lists two files in the folder and finds each message in one file; the connection is removed.',
    commonFailureCauses: NEEDS_SERVER,
    flakinessNotes: SLOW_SERVER,
    knownWorkarounds: RUN_AGAIN,
  },
  {
    key: 'SB-NEW-INT-FTP-FOLDER-CLIMB-STAYS-INSIDE',
    name: 'A connection folder written to climb upwards still delivers inside the folder it names',
    objective: 'Confirm a saved path cannot be used to step out of the place files belong: when the folder on a connection ends with "go up three levels", the application ignores the climbing parts, delivers into the named folder, and says so. The FTP desk shows the file there.',
    description: 'The case saves its own connection with endpoint /outbound/te-int-climb-<per run>/../../../. delivery.ts uniqueFtpPath drops "." and ".." parts, so POST …/send answers acknowledged with message /outbound/te-int-climb-<per run>/sandbench-<unique>.dat (no ".." in it) instead of a file three levels up. {{ftpPortal}}/app/files?prefix=outbound/te-int-climb-<per run>/ lists exactly that one file. Cleanup deletes the connection.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application, its file-transfer server and the FTP desk (reading the folder the server writes to) are running, and the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      saveConnection('ext_te_int_ftp_climb_{{rand}}{{ts}}', 'TE file transfer climbing folder {{rand}}-{{ts}}', '/outbound/te-int-climb-{{rand}}-{{ts}}/../../../', 'whose folder is made up for this run and ends with three steps upwards'),
      sendTo('ext_te_int_ftp_climb_{{rand}}{{ts}}', { payload: { tag: 'SB-INT-FTP-CLIMB-{{rand}}-{{ts}}', note: 'file transfer integration check' } },
        '^/outbound/te-int-climb-{{rand}}-{{ts}}/sandbench-[0-9]+-[a-z0-9]*\\.dat$', {
          text: 'Ask the application to send one message through that connection (and again if it reports that the server did not answer)',
          expected: 'The application reports the message as delivered into the named folder; the path it reports has no upward steps left in it.',
          testData: 'One small message with a tag unique to this run.' }),
      deskFolderHolds('outbound/te-int-climb-{{rand}}-{{ts}}/', 1, '^outbound/te-int-climb-{{rand}}-{{ts}}/sandbench-[0-9]+-[a-z0-9]*\\.dat$', {
        text: 'Ask the FTP desk for the files in the named folder',
        expected: 'The desk lists exactly one file there: the delivery stayed inside the folder.' }),
      deskFindsOne('SB-INT-FTP-CLIMB-{{rand}}-{{ts}}', undefined, {
        text: 'Search the whole FTP desk for this run\'s tag',
        expected: 'Exactly one file holds the message, so no second copy was written anywhere else.' }),
    ],
    cleanupSteps: CONNECTION_CLEANUP,
    atomicityNote: FILES_STAY,
    timeoutSeconds: 30,
    owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'round-trip', 'security', 'auth-required', 'needs-broker'],
    dataProfile: { profile: 'adversarial', data: 'One connection whose folder ends with three upward steps, and one small message with a tag unique to this run.', source: 'generated at run time' },
    expected: 'The file is delivered inside the named folder, the reported path has no upward steps, the desk holds exactly one copy; the connection is removed.',
    commonFailureCauses: NEEDS_SERVER,
    flakinessNotes: SLOW_SERVER,
    knownWorkarounds: RUN_AGAIN,
  },
  {
    key: 'SB-NEW-INT-FTP-EMPTY-SEND-DELIVERS-SAMPLE',
    name: 'Sending through an FTP connection with no message of your own delivers the sample message',
    objective: 'Confirm that pressing Send with nothing filled in still delivers something recognisable: the application sends its own sample message, marked as a practice message and carrying the name of the connection, and the FTP desk shows exactly that content in the delivered file.',
    description: 'The case saves its own connection (family ftp). GET /api/v1/external-systems/{id}/sample answers the sample (dummy true, family ftp, channel file, target = the connection id); the read is repeated for up to 8 seconds until the application knows the freshly saved connection. POST …/send with an empty body sends sampleDummyPayload() (externalSystems.ts) and answers acknowledged. {{ftpPortal}}/app/ledger?q=<connection id> finds exactly one file by its content; {{ftpPortal}}/app/file?name=<that file> shows "dummy":true, the connection id and the sample debtor name. Cleanup deletes the connection.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application, its file-transfer server and the FTP desk (reading the folder the server writes to) are running, and the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      saveConnection('ext_te_int_ftp_smp_{{rand}}{{ts}}', 'TE file transfer sample {{rand}}-{{ts}}', '/outbound/te-int-smp-{{rand}}-{{ts}}/', 'with a folder made up for this run as the place files go'),
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/ext_te_int_ftp_smp_{{rand}}{{ts}}/sample', headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [
          { path: 'data.dummy', equals: true },
          { path: 'data.family', equals: 'ftp' },
          { path: 'data.channel', equals: 'file' },
          { path: 'data.target', equals: 'ext_te_int_ftp_smp_{{rand}}{{ts}}' },
          { path: 'data.name', equals: 'TE file transfer sample {{rand}}-{{ts}}' },
          { path: 'data.MsgId', matches: '^DUM-[0-9]+$' },
        ],
        poll: { timeout_ms: 8000, interval_ms: 1000 },
        description: 'read the sample message the application would send for this connection (asked again until the freshly saved connection is known)',
        text: 'Ask the application which sample message it would send through this connection (and again if it does not know the freshly saved connection yet)',
        expected: 'The application shows a sample marked as a practice message, carrying this connection\'s name and identity.' },
      sendTo('ext_te_int_ftp_smp_{{rand}}{{ts}}', {}, '^/outbound/te-int-smp-{{rand}}-{{ts}}/sandbench-[0-9]+-[a-z0-9]*\\.dat$', {
        text: 'Ask the application to send through that connection without giving it any message (and again if it reports that the server did not answer)',
        expected: 'The application reports a delivery, acknowledged, into the connection\'s folder.',
        testData: 'No message at all.' }),
      deskFindsOne('ext_te_int_ftp_smp_{{rand}}{{ts}}', { ftp_file_name: 'data.0.name' }, {
        text: 'Search the FTP desk for this connection\'s identity, which the sample message carries, and note the file it finds',
        expected: 'Exactly one file is found, matched by its content.' }),
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/file?name={{ftp_file_name}}', expected_status: 200,
        expect_json: [
          { path: 'name', matches: '^outbound/te-int-smp-{{rand}}-{{ts}}/sandbench-' },
          { path: 'truncated', equals: false },
          { path: 'content', contains: '"dummy":true' },
          { path: 'content', contains: '"target":"ext_te_int_ftp_smp_{{rand}}{{ts}}"' },
          { path: 'content', contains: 'NEAR MATCH PERSON' },
          { path: 'content', contains: '"family":"ftp"' },
        ],
        description: 'desk /app/file shows the sample message: dummy true, the connection id, the sample debtor name',
        text: 'Open that file on the desk',
        expected: 'The file holds the sample message: marked as a practice message, naming this connection, with the sample person\'s name.' },
    ],
    cleanupSteps: CONNECTION_CLEANUP,
    atomicityNote: FILES_STAY,
    timeoutSeconds: 30,
    owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'round-trip', 'connections', 'auth-required', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: 'One connection with a name and folder unique to this run; the message is the application\'s own sample.', source: 'generated by the application' },
    expected: 'The sample message is delivered and the desk shows it in the file; the connection is removed.',
    commonFailureCauses: NEEDS_SERVER,
    flakinessNotes: SLOW_SERVER,
    knownWorkarounds: RUN_AGAIN,
  },
  {
    key: 'SB-NEW-INT-FTP-RUN-TWO-MESSAGES-TWO-FILES',
    name: 'A test run of two messages on the file-transfer channel puts two separate files on the FTP desk',
    objective: 'Confirm a test run delivers every message as a file of its own: a run of two messages on the file-transfer channel reports both as delivered, the FTP desk finds one file for each message by its unique reference, and the first file does not contain the second message.',
    description: `POST /api/v1/runs {messageTypeCode:${MESSAGE_TYPE}, count:2, channel:ftp} answers 202 with status completed, generated 2, delivery.sent 2, simulated 0, failed 0. GET /api/v1/runs/{runId}/deliveries lists two acknowledged deliveries, each naming a file under /outbound/ (delivery.ts FtpAdapter: every message is its own file). {{ftpPortal}}/app/ledger?q=<uetr> finds exactly one file for each of the two references; {{ftpPortal}}/app/file?name=<first file> holds the first reference and not the second. Cleanup deletes the run.`,
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: `The application, its file-transfer server and the FTP desk (reading the folder the server writes to) are running, and the operator can sign in. The baseline message type ${MESSAGE_TYPE} is installed.`,
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER,
        body: { messageTypeCode: MESSAGE_TYPE, count: 2, channel: 'ftp', seed: 'SB-INT-FTP-RUN-{{rand}}-{{ts}}' },
        expected_status: 202,
        expect_json: [
          { path: 'accepted', equals: true },
          { path: 'status', equals: 'completed' },
          { path: 'generated', equals: 2 },
          { path: 'delivery.sent', equals: 2 },
          { path: 'delivery.simulated', equals: 0 },
          { path: 'delivery.failed', equals: 0 },
          { path: 'delivery.blocked', equals: 0 },
          { path: 'delivery.results.0.status', equals: 'acknowledged' },
          { path: 'delivery.results.1.status', equals: 'acknowledged' },
        ],
        save: { ftp_run_id: 'runId' },
        description: 'start a two-message run on the ftp channel: two real file transfers',
        text: 'Start a test run that sends two messages on the file-transfer channel',
        expected: 'The run finishes and reports both messages as delivered and acknowledged.',
        testData: `Two ${MESSAGE_TYPE} messages, generated by the application.` },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/runs/{{ftp_run_id}}/deliveries', headers: BEARER,
        expected_status: 200,
        expect_json: [
          { path: 'data', min_length: 2, max_length: 2 },
          { path: 'data.0.channel', equals: 'ftp' },
          { path: 'data.0.status', equals: 'acknowledged' },
          { path: 'data.0.detail', contains: '/outbound/' },
          { path: 'data.0.request_payload.uetr', exists: true },
          { path: 'data.1.channel', equals: 'ftp' },
          { path: 'data.1.status', equals: 'acknowledged' },
          { path: 'data.1.detail', contains: '/outbound/' },
          { path: 'data.1.request_payload.uetr', exists: true },
        ],
        save: { ftp_reference_a: 'data.0.request_payload.uetr', ftp_reference_b: 'data.1.request_payload.uetr' },
        description: 'the delivery record names a file for each message; keep both unique references (uetr)',
        text: 'Open the run\'s delivery record and note the unique reference of each of the two messages',
        expected: 'Two acknowledged deliveries are listed, each with the path of its file.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/ledger?q={{ftp_reference_a}}', expected_status: 200,
        expect_json: [{ path: 'query', equals: '{{ftp_reference_a}}' }, { path: 'data', min_length: 1, max_length: 1 }, { path: 'data.0.name', exists: true }],
        save: { ftp_file_a: 'data.0.name' },
        poll: { timeout_ms: 8000, interval_ms: 1000 },
        description: 'the desk holds exactly one file with the first message',
        text: 'Search the FTP desk for the first message\'s reference and note the file it finds',
        expected: 'Exactly one file is found.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/ledger?q={{ftp_reference_b}}', expected_status: 200,
        expect_json: [{ path: 'query', equals: '{{ftp_reference_b}}' }, { path: 'data', min_length: 1, max_length: 1 }, { path: 'data.0.name', exists: true }],
        poll: { timeout_ms: 8000, interval_ms: 1000 },
        description: 'the desk holds exactly one file with the second message',
        text: 'Search the FTP desk for the second message\'s reference',
        expected: 'Exactly one file is found.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/app/file?name={{ftp_file_a}}', expected_status: 200,
        expect_json: [{ path: 'content', contains: '{{ftp_reference_a}}' }, { path: 'truncated', equals: false }],
        expected_body_not_contains: '{{ftp_reference_b}}',
        description: 'the first file holds the first message only',
        text: 'Open the first file on the desk',
        expected: 'It holds the first message and not the second: the two messages are in separate files.' },
    ],
    cleanupSteps: [
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/runs/{{ftp_run_id}}', headers: BEARER,
        skip_if_missing: ['ftp_run_id', 'token'], expected_status: [200, 404],
        description: 'remove the run created by this case',
        text: 'Remove this test\'s run', expected: 'The run is removed, or was already gone.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/runs/{{ftp_run_id}}', headers: BEARER,
        skip_if_missing: ['ftp_run_id', 'token'], expected_status: 404,
        expect_json: [{ path: 'error.code', equals: 'not_found' }],
        description: 'verify the run is no longer available',
        text: 'Check that the run can no longer be opened', expected: 'The application reports that the run does not exist.' },
    ],
    atomicityNote: FILES_STAY,
    timeoutSeconds: 30,
    owner: OWNER, component: 'Test runs', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'round-trip', 'multi-message', 'auth-required', 'needs-broker'],
    dataProfile: { profile: 'synthetic', data: `Two disposable ${MESSAGE_TYPE} messages generated by Sand Bench.`, source: 'generated at run time' },
    expected: 'Both messages acknowledged; the desk holds one file for each, and the files are separate; the run is removed.',
    commonFailureCauses: NEEDS_SERVER,
    flakinessNotes: 'On a very busy machine the two transfers can take longer than usual; the searches of the desk wait up to 8 seconds for the files.',
    knownWorkarounds: RUN_AGAIN,
  },

  /* ----------------------------------------------------------------------- */
  /* Health and connection checks from Sand Bench                             */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-NEW-INT-FTP-CONNECTION-PROBE-ASKS-THE-DESK',
    name: 'Checking an FTP connection asks the FTP desk for its health and does not claim a transfer worked',
    objective: 'Confirm the quick check on a file-transfer connection is honest: the application asks the FTP desk whether it is healthy and reports that answer, says a file-transfer server is set up, and still does not claim that a transfer was proved, because no file was sent.',
    description: 'POST /api/v1/external-systems/ext_ftp/probe as the administrator, on the built-in connection "Dummy FTP drop" (family ftp). probeExternalSystem() in externalSystems.ts makes one health request to the desk the application is pointed at and answers 200 with family ftp, channel file, system ext_ftp, deskConfigured true, deskOk true, transportConfigured true, transportVerified false, ok false, and exactly one result: name ftp-desk, ok true, status 200. Nothing is stored or sent.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application and the FTP desk are running, the application is pointed at the desk and at a file-transfer server, and the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/ext_ftp/probe', headers: ADMIN_BEARER,
        body: {},
        expected_status: 200,
        expect_json: [
          { path: 'system', equals: 'ext_ftp' },
          { path: 'family', equals: 'ftp' },
          { path: 'channel', equals: 'file' },
          { path: 'deskConfigured', equals: true },
          { path: 'deskOk', equals: true },
          { path: 'transportConfigured', equals: true },
          { path: 'transportVerified', equals: false },
          { path: 'ok', equals: false },
          { path: 'results', min_length: 1, max_length: 1 },
          { path: 'results.0.name', equals: 'ftp-desk' },
          { path: 'results.0.ok', equals: true },
          { path: 'results.0.status', equals: 200 },
        ],
        // The application waits 1.5 seconds for the desk's health; on a busy machine a first try can miss it.
        poll: { timeout_ms: 10000, interval_ms: 2500 },
        description: 'probe the built-in FTP connection: one health request to the desk, answered; no transfer is claimed',
        text: 'Ask the application to check its built-in file-transfer connection (and again if the desk was slow to answer)',
        expected: 'The application reports that the FTP desk answered as healthy and that a server is set up, and does not claim that a transfer was proved.' },
      { action: 'request', method: 'GET', url: '{{ftpPortal}}/health', expected_status: 200,
        expect_json: [{ path: 'status', equals: 'ok' }, { path: 'service', equals: 'ftpdesk' }],
        description: 'the desk itself reports healthy, as the application said',
        text: 'Ask the FTP desk directly how it is doing',
        expected: 'The desk answers that it is healthy, which matches what the application reported.' },
    ],
    timeoutSeconds: 30,
    owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'health', 'connections', 'auth-required'],
    dataProfile: { profile: 'none (read-only)', data: 'One check of the built-in file-transfer connection; nothing is created or sent.', source: 'n/a' },
    expected: 'The check reports the desk as healthy and a server as set up, with no transfer claimed.',
    commonFailureCauses: 'The FTP desk is not running, or the application is not pointed at it or cannot reach it.',
    flakinessNotes: 'On a very busy machine the desk can answer later than the 1.5 seconds the application waits; the step then tries again for up to 10 seconds.',
    knownWorkarounds: RUN_AGAIN,
  },
  {
    key: 'SB-NEW-INT-FTP-CONNECTION-TEST-REACHES-SERVER',
    name: 'Testing an FTP connection really reaches the file-transfer server and says so in plain words',
    objective: 'Confirm "Test connection" on a file-transfer connection is a real check, told plainly: the application opens a connection to the file-transfer server, reports that the server accepted it, lists the two things it checked, and names the server only by its machine name: the full address, which holds the sign-in details, is never shown.',
    description: 'POST /api/v1/external-systems/ext_ftp/test as the administrator, on the built-in connection "Dummy FTP drop". checkFtp() in externalSystemCheck.ts checks that the server\'s host may be contacted and opens a connection to its port. The answer is 200 with data.systemId ext_ftp, family ftp, status passed, summary "The FTP server at <host> accepted a connection.", and two steps, "Address is allowed" and "Server accepts a connection", both ok. The answer names the host only: it never contains "ftp://". The result is remembered under the built-in connection\'s id and replaced on every run, so nothing accumulates.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application and its file-transfer server are running, the application is allowed to contact the server, and the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/ext_ftp/test', headers: ADMIN_BEARER,
        body: {},
        expected_status: 200,
        expect_json: [
          { path: 'data.systemId', equals: 'ext_ftp' },
          { path: 'data.family', equals: 'ftp' },
          { path: 'data.status', equals: 'passed' },
          { path: 'data.summary', matches: '^The FTP server at .+ accepted a connection\\.$' },
          { path: 'data.steps', min_length: 2, max_length: 2 },
          { path: 'data.steps.0.name', equals: 'Address is allowed' },
          { path: 'data.steps.0.ok', equals: true },
          { path: 'data.steps.1.name', equals: 'Server accepts a connection' },
          { path: 'data.steps.1.ok', equals: true },
          { path: 'data.checkedAt', exists: true },
          { path: 'data.durationMs', min: 0 },
        ],
        expected_body_not_contains: 'ftp://',
        // The application waits 3 seconds for the server to accept a connection; on a busy machine a first try can miss it.
        poll: { timeout_ms: 10000, interval_ms: 2500 },
        description: 'test the built-in FTP connection: passed, the server accepted a connection, host only in the wording',
        text: 'Ask the application to test its built-in file-transfer connection (and again if the server was slow to answer)',
        expected: 'The application reports that the server accepted a connection, lists the two things it checked as passed, and shows no full address or sign-in details.' },
    ],
    atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'The application remembers the latest test result of each connection and offers no way to remove it; the case tests the built-in connection, so the one remembered result is replaced on every run and nothing accumulates.' },
    timeoutSeconds: 30,
    owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'ftp', 'health', 'connections', 'auth-required', 'needs-broker'],
    dataProfile: { profile: 'none (read-only)', data: 'One test of the built-in file-transfer connection; no file is sent.', source: 'n/a' },
    expected: 'The test passes with a plain summary naming the server\'s host only, and two passed checks.',
    commonFailureCauses: 'The file-transfer server is not running, or the application is not allowed to contact it.',
    flakinessNotes: 'On a very busy machine the server can accept the connection later than the 3 seconds the application waits; the step then tries again for up to 10 seconds.',
    knownWorkarounds: RUN_AGAIN,
  },

  /* ----------------------------------------------------------------------- */
  /* Refusals by Sand Bench: nothing reaches the server                       */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-NEW-INT-FTP-SEND-NEEDS-ADMINISTRATOR',
    name: 'A person who is not an administrator cannot send, check or test through an FTP connection',
    objective: 'Confirm only an administrator can make the application reach out to the file-transfer server: an operator who tries to send a message through a file-transfer connection, to check it or to test it is refused each time with a clear reason, and no file with the operator\'s tag reaches the FTP desk.',
    description: 'As the lane operator: POST /api/v1/external-systems/ext_ftp/send {payload:{tag}}, POST …/ext_ftp/probe and POST …/ext_ftp/test each answer 403 with error.code "forbidden" and error.message "Missing permission admin:tenant" (registerExternalSystems.ts canRun: outbound calls need the administrator permission). {{ftpPortal}}/app/ledger?q=<tag> then finds nothing: the refused send uploaded no file.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'The application and the FTP desk are running, and the operator, who is not an administrator, can sign in.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/ext_ftp/send', headers: BEARER,
        body: { payload: { tag: 'SB-INT-FTP-DENIED-{{rand}}-{{ts}}', note: 'must never be delivered' } },
        expected_status: 403,
        expect_json: [{ path: 'error.code', equals: 'forbidden' }, { path: 'error.message', equals: 'Missing permission admin:tenant' }, { path: 'ok', exists: false }, { path: 'results', exists: false }],
        description: 'operator send through the built-in FTP connection: 403 forbidden',
        text: 'As the operator, ask the application to send a message, carrying a tag unique to this run, through the built-in file-transfer connection',
        expected: 'The application refuses and says the administrator permission is missing; it reports no delivery.',
        testData: 'One small message with a tag unique to this run.' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/ext_ftp/probe', headers: BEARER,
        body: {},
        expected_status: 403,
        expect_json: [{ path: 'error.code', equals: 'forbidden' }, { path: 'error.message', equals: 'Missing permission admin:tenant' }, { path: 'results', exists: false }],
        description: 'operator probe of the built-in FTP connection: 403 forbidden',
        text: 'As the operator, ask the application to check that connection',
        expected: 'The application refuses for the same reason.' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/ext_ftp/test', headers: BEARER,
        body: {},
        expected_status: 403,
        expect_json: [{ path: 'error.code', equals: 'forbidden' }, { path: 'error.message', equals: 'Missing permission admin:tenant' }, { path: 'data', exists: false }],
        description: 'operator test of the built-in FTP connection: 403 forbidden',
        text: 'As the operator, ask the application to test that connection',
        expected: 'The application refuses for the same reason.' },
      deskFindsNothing('SB-INT-FTP-DENIED-{{rand}}-{{ts}}', {
        text: 'Search the FTP desk for the operator\'s tag',
        expected: 'Nothing is found: the refused message never reached the server.' }),
    ],
    timeoutSeconds: 30,
    owner: OWNER, component: 'Connections', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'portal', 'ftp', 'security', 'permissions', 'negative', 'auth-required'],
    dataProfile: { profile: 'adversarial', data: 'Three requests by a signed-in operator who lacks the administrator permission; the message carries a tag unique to this run.', source: 'generated at run time' },
    expected: 'All three requests are refused for the missing administrator permission, and the desk holds no file with the tag.',
    commonFailureCauses: 'The operator the run was given has been made an administrator, or the application no longer checks the permission.',
  },
];

export const SB_NEW_INT_FTP_CASES: CaseDef[] = tagSource(FILE, C);
