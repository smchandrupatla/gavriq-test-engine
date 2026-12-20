/**
 * Sand Bench use-case flow catalog — Batch 2d (naming, scheme definitions, active runs).
 *
 * UC-naming, UC-schemeDefinitions, UC-trActive. Run-detail cases create and
 * delete their own local runs; naming preview does not persist a fixture.
 * GET /api/v1/runs/:id/stream (SSE) is
 * deliberately not exercised with a plain HTTP step — a long-lived
 * server-sent-events connection would hang the http runner's normal
 * request/response cycle, so UC-trActive's stream touch is covered by
 * confirming its sibling detail endpoint instead.
 */
import type { CaseDef } from './types.js';
import { cleanupRunFixture } from './sandbench-cleanup.js';

const API_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{username}}', password: '{{password}}' },
  expected_status: 200, save: { token: 'token' },
  description: 'operator login',
};
const BEARER = { authorization: 'Bearer {{token}}' };

// KAN-2439 / KAN-2548: Naming conventions is an administrators-only Application Configuration screen, so its
// calls sign in as the administrator (the sign-in is shared per worker, sandbench-identity.ts).
const ADMIN_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{admin_username}}', password: '{{admin_password}}' },
  expected_status: 200, save: { adminToken: 'token' },
  description: 'tenant admin login',
};
const ADMIN_BEARER = { authorization: 'Bearer {{adminToken}}' };

const C: CaseDef[] = [];

/* ------------------------------------------------------------------------ */
/* UC-naming — Naming conventions                                           */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-UC-naming-MAIN',
    name: 'UC-naming main flow: Naming conventions',
    objective: 'Walk through the "Naming conventions" screen the way its main use case describes it: operator loads the available patterns, edits one and previews its token expansion without running arbitrary expressions.',
    description: 'Main flow of UC-naming (Naming conventions): operator loads the available patterns, edits one and previews its token expansion without running arbitrary expressions. Touches GET /api/v1/naming, GET /api/v1/naming-conventions and POST /api/v1/naming/preview.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/naming.html', expected_status: 200, expected_body_contains: 'data-sbe-page="naming"', description: 'load screen' },
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/naming', headers: ADMIN_BEARER, expected_status: 200, expect_json: [{ path: 'patterns', exists: true }, { path: 'tokens', exists: true }], description: 'load patterns/tokens' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/naming/preview', headers: ADMIN_BEARER, body: { pattern: 'tc-{msgType}-{seq}', context: { msgType: 'pacs008', seq: '001' } }, expected_status: 200, expect_json: [{ path: 'name', equals: 'tc-pacs008-001' }], description: 'preview token expansion' },
    ],
    tags: ['usecase', 'sand-bench', 'main-flow', 'naming'],
    dataProfile: { profile: 'none (read-only)', data: 'A fixed sample pattern with a fully supplied context — no stored state changes.', source: 'n/a' },
    expected: 'Patterns/tokens load; the preview expands exactly to "tc-pacs008-001".',
  },
  {
    key: 'SB-UC-naming-ALT-1',
    name: 'UC-naming alt flow 1: Unknown tokens remain visible for correction.',
    objective: 'Check an alternative path of "Naming conventions": unknown tokens remain visible for correction. A pattern referencing a token with no supplied context value is listed in unknownTokens, not silently dropped.',
    description: 'Alternate flow 1 of UC-naming (Naming conventions): "Unknown tokens remain visible for correction." A pattern referencing a token with no supplied context value is listed in unknownTokens, not silently dropped.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/naming/preview', headers: ADMIN_BEARER, body: { pattern: 'tc-{msgType}-{notSupplied}' }, expected_status: 200, expect_json: [{ path: 'unknownTokens', min_length: 1 }], description: 'preview with an unresolved token' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'naming'],
    dataProfile: { profile: 'none (read-only)', data: 'A pattern with an unresolved token.', source: 'n/a' },
    expected: 'unknownTokens lists the unresolved token(s) explicitly.',
  },
  {
    key: 'SB-UC-naming-ALT-2',
    name: 'UC-naming alt flow 2: The operator may keep the existing default.',
    objective: 'Check an alternative path of "Naming conventions": the operator may keep the existing default. Requesting a preview by kind="test_case" (the stored default) without an explicit pattern override succeeds using the current stored pattern.',
    description: 'Alternate flow 2 of UC-naming (Naming conventions): "The operator may keep the existing default." Requesting a preview by kind="test_case" (the stored default) without an explicit pattern override succeeds using the current stored pattern.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/naming/preview', headers: ADMIN_BEARER, body: { kind: 'test_case' }, expected_status: 200, expect_json: [{ path: 'name', exists: true }], description: 'preview the current default for test_case' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'naming'],
    dataProfile: { profile: 'none (read-only)', data: 'No pattern override; uses the stored default.', source: 'n/a' },
    expected: '200 using the existing stored default pattern.',
  },
  {
    key: 'SB-UC-naming-EXC-1',
    name: 'UC-naming exc flow 1: An unsupported token must not execute code.',
    objective: 'Check that "Naming conventions" fails safely: a pattern containing a code-injection-shaped token is treated as plain text and never evaluated. The service gives a normal successful answer that reports the literal token, not a server error. The case also confirms the sign-in hands back a session token, a suggested name is still given and is not empty, the typed "1+1" stays as text instead of being worked out as 2, and no crash trace leaks out.',
    description: 'Exception flow 1 of UC-naming (Naming conventions): "An unsupported token must not execute code." A pattern containing a code-injection-shaped token is treated as plain text/an unknown token, never evaluated — the API answers 200 with the literal token reported, not a server error or evaluated expression. The sign-in must return a session token; the preview must answer 200 as JSON, return a non-empty name, still show "1+1" as written text (not as a calculated result), and show no crash trace.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      { ...ADMIN_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'tenant admin login: the sign-in succeeds and a session token is handed back for the next step' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/naming/preview', headers: ADMIN_BEARER, body: { pattern: 'tc-{__proto__}-{1+1}' }, expected_status: 200, expect_json: [{ path: 'name', exists: true }, { path: 'name', min_length: 1 }], expected_body_contains: '1+1', expected_body_not_contains: 'at Object.', expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'adversarial token pattern is not executed: the answer is OK and comes back as structured data, a suggested name is given and is not empty, the typed "1+1" is still shown as written text instead of being calculated, and no crash trace appears' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'naming'],
    dataProfile: { profile: 'negative', data: 'A pattern with code-injection-shaped token names ("__proto__", "1+1").', source: 'n/a' },
    expected: '200 with the tokens treated as literal/unknown text; never a crash or an evaluated expression. The sign-in returns a session token, the answer is structured data with a non-empty name, the text "1+1" is still present as written (not turned into 2), and the answer contains no crash trace.',
  },
  {
    key: 'SB-UC-naming-EXC-2',
    name: 'UC-naming exc flow 2: A preview does not reserve a unique name.',
    objective: 'Check that "Naming conventions" fails safely: a preview does not reserve a unique name. Requesting the identical preview twice returns the identical name both times — nothing is incremented or reserved by the read-only preview call.',
    description: 'Exception flow 2 of UC-naming (Naming conventions): "A preview does not reserve a unique name." Requesting the identical preview twice returns the identical name both times — nothing is incremented or reserved by the read-only preview call.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; admin.acme demo identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/naming/preview', headers: ADMIN_BEARER, body: { pattern: 'tc-{msgType}-{seq}', context: { msgType: 'pacs008', seq: '001' } }, expected_status: 200, expect_json: [{ path: 'name', equals: 'tc-pacs008-001' }], save: { name_1: 'name' }, description: 'first preview' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/naming/preview', headers: ADMIN_BEARER, body: { pattern: 'tc-{msgType}-{seq}', context: { msgType: 'pacs008', seq: '001' } }, expected_status: 200, expect_json: [{ path: 'name', equals: '{{name_1}}' }], description: 'identical repeat preview' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'naming'],
    dataProfile: { profile: 'none (read-only)', data: 'The same pattern/context previewed twice.', source: 'n/a' },
    expected: 'Both previews return the exact same name; nothing is reserved or incremented.',
  }
);

/* ------------------------------------------------------------------------ */
/* UC-schemeDefinitions — Scheme definitions                                 */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-UC-schemeDefinitions-MAIN',
    name: 'UC-schemeDefinitions main flow: Scheme definitions',
    objective: 'Walk through the "Scheme definitions" screen the way its main use case describes it: analyst selects a family, the system lists that family\'s imported schemas with field paths and types, available for handoff to the message-definition wizard.',
    description: 'Main flow of UC-schemeDefinitions (Scheme definitions): analyst selects a family, the system lists that family\'s imported schemas with field paths and types, available for handoff to the message-definition wizard. Touches GET /api/v1/catalog/designer-types.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled; at least one schema imported.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/?page=schemeDefinitions', expected_status: 200, expected_body_contains: '<title>Sand Bench · GAVRIQ Labs</title>', description: 'console shell loads (schemeDefinitions is rendered client-side inside the React console; its own mount is not independently server-verifiable)' },
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/designer-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.family', exists: true }, { path: 'data.0.fieldCount', exists: true }], description: 'list schemas with family/fields' },
    ],
    tags: ['usecase', 'sand-bench', 'main-flow', 'schemeDefinitions'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '>= 1 schema listed with family and fieldCount populated.',
  },
  {
    key: 'SB-UC-schemeDefinitions-ALT-1',
    name: 'UC-schemeDefinitions alt flow 1: Back changes family or schema selection.',
    objective: 'Check an alternative path of "Scheme definitions": going back to change the family or schema choice. Both choices are narrowed down from the same list of message types that is already loaded, so this check confirms that the list is there, comes back in the expected format, is not empty, and that its entries show a family and a schema code to choose by.',
    description: 'Alternate flow 1 of UC-schemeDefinitions (Scheme definitions): "Back changes family or schema selection." No backing API call is made for this flow by design — family/schema selection re-filters the same already-loaded designer-types list client-side. The one read that backs both choices is checked here: the sign-in returns a session token, the list answers as JSON, it holds at least one entry, and the first entry carries a family and a schema code.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      { ...API_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'operator login; the sign-in must hand back a session token to use for the next read' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/designer-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', exists: true }, { path: 'data', min_length: 1 }, { path: 'data.0.family', exists: true }, { path: 'data.0.code', exists: true }], expected_body_contains: '"family"', expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'the one list both family and schema selection re-filter: it must come back as JSON, hold at least one message type, and the first entry must show its family and its schema code, so there is something to go back and choose again' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'schemeDefinitions'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'A single read backs both the family and schema selection steps: it succeeds, comes back as JSON, is not empty, and its first entry shows both a family and a schema code.',
  },
  {
    key: 'SB-UC-schemeDefinitions-ALT-2',
    name: 'UC-schemeDefinitions alt flow 2: Print/PDF conversion is a documentation representation, not a new schema.',
    objective: 'Check an alternative path of "Scheme definitions": print/PDF conversion is a documentation representation, not a new schema.',
    description: 'Alternate flow 2 of UC-schemeDefinitions (Scheme definitions): "Print/PDF conversion is a documentation representation, not a new schema." Closest executable proxy: the designer-types catalogue stays non-empty and readable across two separate reads — a documentation export of one schema never adds a new catalogue entry or breaks the read.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/designer-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }], description: 'designer types before' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/designer-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }], description: 'designer types unchanged (no print/export side effect) — same non-empty catalogue, not deep-compared field-by-field' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'schemeDefinitions'],
    dataProfile: { profile: 'none (read-only)', data: 'Two reads of the same catalogue, expected identical.', source: 'n/a' },
    expected: 'The catalogue is unchanged between reads.',
  },
  {
    key: 'SB-UC-schemeDefinitions-EXC-1',
    name: 'UC-schemeDefinitions exc flow 1: An unavailable original file is reported as missing.',
    objective: 'Check that "Scheme definitions" fails safely: an unavailable original file is reported as missing. Requesting a source file for a fabricated upload id must return a clean not-found, never a fabricated/empty file.',
    description: 'Exception flow 1 of UC-schemeDefinitions (Scheme definitions): "An unavailable original file is reported as missing." Requesting a source file for a fabricated upload id must return a clean not-found, never a fabricated/empty file.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/iso/uploads/upl_does_not_exist_00000000/files/xsd', headers: BEARER, expected_status: 404, expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'File not found' }, { path: 'error.details.requestId', exists: true }], description: 'nonexistent upload file' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'schemeDefinitions'],
    dataProfile: { profile: 'negative', data: 'A fabricated upload id.', source: 'n/a' },
    expected: '404; never a 200 with fabricated or empty file content.',
  },
  {
    key: 'SB-UC-schemeDefinitions-EXC-2',
    name: 'UC-schemeDefinitions exc flow 2: No imported schemas produces import guidance.',
    objective: 'Check that "Scheme definitions" fails safely: no imported schemas produces import guidance. The list of imported schemas must always come back as a proper list (possibly empty), never as an error or a missing answer, so the screen can show import guidance only when the list is genuinely empty.',
    description: 'Exception flow 2 of UC-schemeDefinitions (Scheme definitions): "No imported schemas produces import guidance." Closest executable proxy: the designer-types read always answers with a well-formed 200/array (the structural precondition the UI needs to correctly show import guidance only when the array is genuinely empty, not on a failed read). The sign-in must hand back a session token and no error, and the read must return a list with no error message in it and without echoing the session token back.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      { ...API_LOGIN, expect_json: [{ path: 'token', exists: true }, { path: 'error', exists: false }], description: 'operator login (a session token is issued and no error is reported)' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/designer-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', exists: true }, { path: 'data', min_length: 0 }, { path: 'error', exists: false }], expected_body_not_contains: '{{token}}', description: 'designer types read (answers with a proper list, whatever its length, with no error message and without repeating the session token)' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'schemeDefinitions'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 with a well-formed array, whatever its length; the sign-in returns a session token and no error, and the read carries no error message and does not repeat the session token.',
  }
);

/* ------------------------------------------------------------------------ */
/* UC-trActive — Active runs                                                 */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-UC-trActive-MAIN',
    component: 'Active runs',
    name: 'UC-trActive main flow: Open the specific run created by this test',
    objective: 'Create a run, find that same run in the collection, and open its details using its saved reference, so another run cannot be substituted.',
    description: 'Creates a local file-channel run and verifies its saved identity and status in GET /api/v1/runs and GET /api/v1/runs/:id. Cleanup deletes it and verifies absence. The local run completes immediately; this case does not claim active-state filtering coverage.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench web/API reachable; operator can sign in; installed pacs.008.001.14 message type is available.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/test-runs-active.html', expected_status: 200, expected_body_contains: 'data-sbe-page="trActive"', description: 'load screen' },
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER,
        body: { messageTypeCode: 'pacs.008.001.14', count: 1, channel: 'file', seed: 'active-main-{{rand}}-{{ts}}' },
        expected_status: 202, save: { active_run_id: 'runId', active_run_status: 'status' },
        expect_json: [{ path: 'runId', exists: true }, { path: 'status', exists: true }], description: 'create this case’s local run without sending to a shared portal' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/runs', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', some: { id: '{{active_run_id}}', status: '{{active_run_status}}' } }], description: 'find this case’s run in the collection' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/runs/{{active_run_id}}', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'id', equals: '{{active_run_id}}' }, { path: 'status', equals: '{{active_run_status}}' }], description: 'open this exact run by its saved identifier' },
    ],
    cleanupSteps: cleanupRunFixture('active_run_id'),
    tags: ['usecase', 'sand-bench', 'main-flow', 'trActive'],
    dataProfile: { profile: 'synthetic', data: 'One case-owned local file-channel run, removed after the check.', source: 'Created by this case.' },
    expected: 'The opened run detail id exactly matches the one requested, never a row-position substitute.',
  },
  {
    key: 'SB-UC-trActive-ALT-1',
    name: 'UC-trActive alt flow 1: Tile and table views represent the same records.',
    objective: 'Check an alternative path of "Active runs": tile and table views represent the same records. Both views read the same list of runs, so asking for that list a second time must give the same kind of answer a tile view and a table view would both be built from. The sign-in must be accepted with no error, and each time the list is read it must come back as a proper list (even an empty one), with no error message in it and without repeating the secret sign-in pass.',
    description: 'Alternate flow 1 of UC-trActive (Active runs): "Tile and table views represent the same records." Both views read the same GET /api/v1/runs collection — the case reads it twice and requires each read to answer 200 with a well-formed data array (possibly empty), no top-level error and without echoing the session token; the sign-in must return a token and no error. Row-for-row equality of the two reads is not asserted because other runs may start or finish between them.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      { ...API_LOGIN, expect_json: [{ path: 'token', exists: true }, { path: 'error', exists: false }], description: 'operator login (a session token is issued and no error is reported)', text: 'Sign in as the demo operator', expected: 'The sign-in is accepted, a session is issued and no error is reported.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/runs', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', exists: true }, { path: 'data', min_length: 0 }, { path: 'error', exists: false }], expected_body_not_contains: '{{token}}', description: 'the one collection both views render from (first read: a proper list, with no error message and without repeating the session token)', text: 'Read the list of runs that both the tile view and the table view show', expected: 'The list comes back as a proper list (it may be empty), with no error message and without repeating the sign-in pass.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/runs', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', exists: true }, { path: 'data', min_length: 0 }, { path: 'error', exists: false }], expected_body_not_contains: '{{token}}', description: 'the same collection read a second time (answers again with a proper list, no error message and no repeated session token)', text: 'Read the same list of runs a second time, as the second view would', expected: 'The second read answers in the same way as the first: a proper list with no error message and without repeating the sign-in pass.' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'trActive'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'A single, consistent collection backs both representations: the sign-in is accepted with no error, and both reads of the runs list come back as a proper list with no error message and without repeating the session token.',
  },
  {
    key: 'SB-UC-trActive-ALT-2',
    name: 'UC-trActive alt flow 2: An empty active collection links to a new run or history.',
    objective: 'Check an alternative path of "Active runs": an empty active collection links to a new run or history. The list of runs must always come back as a proper list (possibly empty), never as an error or a missing answer, so the screen can offer a new run or the history only when the list is genuinely empty.',
    description: 'Alternate flow 2 of UC-trActive (Active runs): "An empty active collection links to a new run or history." Closest executable proxy: GET /api/v1/runs always answers with a well-formed 200/array (the structural precondition for honestly distinguishing a genuinely empty active set from a failed read). The sign-in must hand back a session token and no error, and the read must return a list with no error message in it and without echoing the session token back.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      { ...API_LOGIN, expect_json: [{ path: 'token', exists: true }, { path: 'error', exists: false }], description: 'operator login (a session token is issued and no error is reported)' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/runs', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', exists: true }, { path: 'data', min_length: 0 }, { path: 'error', exists: false }], expected_body_not_contains: '{{token}}', description: 'runs read (answers with a proper list, whatever its length, with no error message and without repeating the session token)' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'trActive'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 with a well-formed array, whatever its length; the sign-in returns a session token and no error, and the read carries no error message and does not repeat the session token.',
  },
  {
    key: 'SB-UC-trActive-EXC-1',
    component: 'Active runs',
    name: 'UC-trActive exc flow 1: Run details preserve the recorded outcome',
    objective: 'Create a run and confirm its saved details show the same identity and outcome returned when it was created, so the details do not substitute another run or invent a different result.',
    description: 'Creates a local file-channel run, captures runId/status, and compares both values with GET /api/v1/runs/:id before verified deletion. This HTTP case does not test a disconnected event stream.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench API reachable; operator can sign in; installed pacs.008.001.14 message type is available.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER,
        body: { messageTypeCode: 'pacs.008.001.14', count: 1, channel: 'file', seed: 'active-outcome-{{rand}}-{{ts}}' },
        expected_status: 202, save: { active_run_id: 'runId', active_run_status: 'status' },
        expect_json: [{ path: 'runId', exists: true }, { path: 'status', exists: true }], description: 'create this case’s local run and capture its real outcome' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/runs/{{active_run_id}}', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'id', equals: '{{active_run_id}}' }, { path: 'status', equals: '{{active_run_status}}' }], description: 'compare the saved identity and outcome with this run’s details' },
    ],
    cleanupSteps: cleanupRunFixture('active_run_id'),
    tags: ['usecase', 'sand-bench', 'exception-flow', 'trActive'],
    dataProfile: { profile: 'synthetic', data: 'One case-owned local file-channel run, removed after the check.', source: 'Created by this case.' },
    knownWorkarounds: 'Disconnect handling requires a streaming browser test. This case verifies persisted run details only.',
    expected: 'The run detail\'s status field reflects the real stored row.',
  },
  {
    key: 'SB-UC-trActive-EXC-2',
    name: 'UC-trActive exc flow 2: A missing run detail is reported without opening another run.',
    objective: 'Check that "Active runs" fails safely: a missing run detail is reported without opening another run. Requesting a nonexistent run id must return a clean not-found, never silently substituting a different real run.',
    description: 'Exception flow 2 of UC-trActive (Active runs): "A missing run detail is reported without opening another run." Requesting a nonexistent run id must return a clean not-found, never silently substituting a different real run.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/runs/run_does_not_exist_00000000', headers: BEARER, expected_status: 404, expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Run not found' }, { path: 'error.details.requestId', exists: true }], description: 'nonexistent run id' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'trActive'],
    dataProfile: { profile: 'negative', data: 'A fabricated run id.', source: 'n/a' },
    expected: '404; never a 200 carrying a different, unrelated run.',
  }
);

export const SANDBENCH_USECASE_FLOW_CASES_BATCH2D: CaseDef[] = C;
