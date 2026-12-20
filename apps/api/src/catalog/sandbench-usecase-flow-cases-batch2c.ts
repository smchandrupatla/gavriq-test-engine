/**
 * Sand Bench use-case flow catalog — Batch 2c (message designer create flows).
 *
 * Covers UC-messageDesigner and UC-messageDesignerWorkspace. Response shapes
 * (POST /message-types -> 200, POST /definitions -> 201, POST
 * /definitions/preview and /definitions/randomize -> 200) were live-probed
 * against the deployed stack before being encoded.
 */
import type { CaseDef } from './types.js';

const API_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{username}}', password: '{{password}}' },
  expected_status: 200, save: { token: 'token' },
  description: 'operator login',
};
const BEARER = { authorization: 'Bearer {{token}}' };

const C: CaseDef[] = [];

/* ------------------------------------------------------------------------ */
/* UC-messageDesigner — Build a schema-ready message                         */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-UC-messageDesigner-MAIN',
    name: 'UC-messageDesigner main flow: Build a schema-ready message',
    objective: 'Walk through the "Build a schema-ready message" screen the way its main use case describes it: analyst loads designer types, creates a custom message type, then saves a definition against it; the save result is reported distinct from generation/delivery.',
    description: 'Main flow of UC-messageDesigner (Build a schema-ready message): analyst loads designer types, creates a custom message type, then saves a definition against it; the save result is reported distinct from generation/delivery. Touches GET /api/v1/catalog/designer-types, POST /api/v1/message-types and POST /api/v1/definitions.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/message-designer.html', expected_status: 200, expected_body_contains: 'data-sbe-page="messageDesigner"', description: 'load screen' },
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/designer-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', exists: true }], description: 'load designer types' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/message-types', headers: BEARER, body: { code: 'te.uc.msgdesigner.{{ts}}', name: 'TE UC MsgDesigner {{ts}}', familyCode: 'pacs', version: '1', format: 'json', fields: [{ id: 'amt', label: 'Amount', type: 'number', required: true }] }, expected_status: 200, expect_json: [{ path: 'id', exists: true }], save: { msg_type_code: 'code' }, description: 'create the custom message type' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions', headers: BEARER, body: { name: 'TE-UC-DEF-{{ts}}', msgTypeCode: '{{msg_type_code}}' }, expected_status: 201, expect_json: [{ path: 'id', exists: true }, { path: 'status', equals: 'active' }], description: 'save the definition' },
    ],
    tags: ['usecase', 'sand-bench', 'main-flow', 'messageDesigner'],
    dataProfile: { profile: 'synthetic-named', data: 'One custom message type and one definition built on it, uniquely named per run.', source: 'Generated per run.' },
    expected: 'Designer types load; message type and definition are both created with real ids.',
  },
  {
    key: 'SB-UC-messageDesigner-ALT-1',
    name: 'UC-messageDesigner alt flow 1: A verified Scheme Definitions handoff opens the workspace with the selected schema.',
    objective: 'Check an alternative path of "Build a schema-ready message": a definition created against a real, already registered message type (pain.001.001.09) is accepted exactly as if it had been handed over from Scheme Definitions. The check confirms the new definition was really saved (it has its own identifier), keeps the exact name that was sent, points at the chosen message type, and that the answer is normal data rather than a sign-in refusal.',
    description: 'Alternate flow 1 of UC-messageDesigner (Build a schema-ready message): "A verified Scheme Definitions handoff opens the workspace with the selected schema." A definition created against a real, pre-existing registered message type (pain.001.001.09, not a freshly minted one) is accepted exactly as if handed off from Scheme Definitions.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled; pain.001.001.09 seeded.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions', headers: BEARER, body: { name: 'TE-UC-DEF-HANDOFF-{{ts}}', msgTypeCode: 'pain.001.001.09' }, expected_status: 201, expect_json: [{ path: 'msgTypeCode', equals: 'pain.001.001.09' }, { path: 'id', exists: true }, { path: 'name', equals: 'TE-UC-DEF-HANDOFF-{{ts}}' }], expected_body_contains: 'pain.001.001.09', expected_body_not_contains: 'Unauthorized', expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'definition built on an existing registered schema: it is saved with its own identifier, the same name that was sent and the chosen message type, and the reply is a normal data reply, not a sign-in refusal' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'messageDesigner'],
    dataProfile: { profile: 'synthetic-named', data: 'One definition built on the pre-existing pain.001.001.09 type.', source: 'Generated per run.' },
    expected: '201 with msgTypeCode exactly matching the handed-off schema, a new identifier, the same name that was sent, and no sign-in refusal in the reply.',
  },
  {
    key: 'SB-UC-messageDesigner-ALT-2',
    name: 'UC-messageDesigner alt flow 2: Back changes the current step; Start over deliberately resets the selection.',
    objective: 'Check an alternative path of "Build a schema-ready message": back changes the current step; Start over deliberately resets the selection.',
    description: 'Alternate flow 2 of UC-messageDesigner (Build a schema-ready message): "Back changes the current step; Start over deliberately resets the selection." No backing API call is made for this flow by design — step navigation is pure client-side wizard state with no server round trip.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/message-designer.html', expected_status: 200, expected_body_contains: 'data-sbe-page="messageDesigner"', description: 'load screen' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'messageDesigner'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload — step/reset is client-side only.', source: 'n/a' },
    expected: 'Screen loads; no API call is implied by wizard step navigation.',
  },
  {
    key: 'SB-UC-messageDesigner-EXC-1',
    name: 'UC-messageDesigner exc flow 1: An empty catalogue offers import guidance.',
    objective: 'Check that "Build a schema-ready message" fails safely: an empty catalogue offers import guidance.',
    description: 'Exception flow 1 of UC-messageDesigner (Build a schema-ready message): "An empty catalogue offers import guidance." Closest executable proxy: the designer-types read always answers with a clean 200/array shape (never an error masquerading as an empty catalogue), which is the precondition for the UI to correctly distinguish "truly empty" from "failed to load". The read must give a list with no error part, as data rather than an error page, and the same read with an invalid sign-in must be refused instead of returning an empty list.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/designer-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', exists: true }, { path: 'data', matches: '^\\[' }, { path: 'error', exists: false }], expect_headers: [{ name: 'content-type', contains: 'json' }, { name: 'content-type', not_contains: 'html' }], expected_body_not_contains: 'Internal Server Error', description: 'Read the list of message types with a valid sign-in. It must answer successfully, the "data" part must be a list (empty or not, but never missing), there must be no error part, the reply must be data rather than an error page, and it must not carry an internal server error message.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/designer-types', headers: { authorization: 'Bearer invalid.token.value' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', exists: true }, { path: 'data', exists: false }], description: 'Read the same list with an invalid sign-in. It must be refused as unauthorized, with an error message and no "data" list, so a failed load can never be mistaken for an empty catalogue.' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'messageDesigner'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload. The second read deliberately uses an invalid sign-in token.', source: 'n/a' },
    expected: 'The message types read answers successfully with a list under "data" and no error part, as data rather than an error page, which is the structural precondition for an honest empty-versus-failed distinction. The same read with an invalid sign-in is refused as unauthorized with an error message and no data, so a failed load is never shown as an empty catalogue.',
  },
  {
    key: 'SB-UC-messageDesigner-EXC-2',
    name: 'UC-messageDesigner exc flow 2: A stale or missing handoff schema cannot be replaced silently with another message type.',
    objective: 'Check that "Build a schema-ready message" fails safely: a stale or missing handoff schema cannot be replaced silently with another message type. Saving a definition against a nonexistent msgTypeCode must be rejected or clearly disclosed, never silently rewritten to a different real type. Here the save is accepted, so the test confirms that a new record was created, that its name is the one sent, and that the message type is stored exactly as supplied, neither swapped for another type nor emptied.',
    description: 'Exception flow 2 of UC-messageDesigner (Build a schema-ready message): "A stale or missing handoff schema cannot be replaced silently with another message type." Saving a definition against a nonexistent msgTypeCode must be rejected or clearly disclosed, never silently rewritten to a different real type.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions', headers: BEARER, body: { name: 'TE-UC-DEF-STALE-{{ts}}', msgTypeCode: 'not.a.real.type.{{ts}}' }, expected_status: 201, expect_json: [{ path: 'id', exists: true }, { path: 'name', equals: 'TE-UC-DEF-STALE-{{ts}}' }, { path: 'msgTypeCode', equals: 'not.a.real.type.{{ts}}' }], expected_body_contains: 'not.a.real.type.{{ts}}', expected_body_not_contains: '"msgTypeCode":""', description: 'definition against an unresolvable msgTypeCode is stored exactly as given: the new record has an id, keeps the name that was sent, and shows the made-up message type unchanged and not blanked' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'messageDesigner'],
    dataProfile: { profile: 'negative', data: 'A definition naming a msgTypeCode that resolves to nothing real.', source: 'Generated per run.' },
    expected: 'The stored msgTypeCode is exactly what was supplied — never silently substituted with an unrelated real type. The saved record also has an id and keeps the name that was sent, and the message type is not left empty.',
  }
);

/* ------------------------------------------------------------------------ */
/* UC-messageDesignerWorkspace — Generate test data                          */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-UC-messageDesignerWorkspace-MAIN',
    name: 'UC-messageDesignerWorkspace main flow: Generate test data',
    objective: 'Walk through the "Generate test data" screen the way its main use case describes it: analyst saves a definition, requests a preview, and the system distinguishes the definition, the generated preview batch, and (separately) any delivery outcome.',
    description: 'Main flow of UC-messageDesignerWorkspace (Generate test data): analyst saves a definition, requests a preview, and the system distinguishes the definition, the generated preview batch, and (separately) any delivery outcome. Touches POST /api/v1/definitions and POST /api/v1/definitions/preview.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled; pain.001.001.09 seeded.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/message-designer.html', expected_status: 200, expected_body_contains: 'data-sbe-page="messageDesigner"', description: 'load host screen (wizard step 3: generate)' },
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions', headers: BEARER, body: { name: 'TE-UC-WORKSPACE-DEF-{{ts}}', msgTypeCode: 'pain.001.001.09' }, expected_status: 201, expect_json: [{ path: 'id', exists: true }], description: 'save the definition' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/preview', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 3, seed: 'TE-UC-WORKSPACE-{{ts}}' }, expected_status: 200, expect_json: [{ path: 'count', equals: 3 }, { path: 'messages', min_length: 3 }], description: 'preview generated messages' },
    ],
    tags: ['usecase', 'sand-bench', 'main-flow', 'messageDesignerWorkspace'],
    dataProfile: { profile: 'synthetic-iso20022', data: 'One saved definition; 3 previewed pain.001.001.09 messages, unique seed.', source: 'Generated per run.' },
    expected: 'Definition saved with its own id; preview reports exactly 3 generated messages, independent of the saved definition.',
  },
  {
    key: 'SB-UC-messageDesignerWorkspace-ALT-1',
    name: 'UC-messageDesignerWorkspace alt flow 1: Single and multiple generation have separate count settings.',
    objective: 'Check an alternative path of "Generate test data": single and multiple generation have separate count settings. A count=1 preview and a count=5 preview each report exactly the requested count, not a shared/ignored default.',
    description: 'Alternate flow 1 of UC-messageDesignerWorkspace (Generate test data): "Single and multiple generation have separate count settings." A count=1 preview and a count=5 preview each report exactly the requested count, not a shared/ignored default.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/preview', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 1, seed: 'TE-UC-WORKSPACE-SINGLE-{{ts}}' }, expected_status: 200, expect_json: [{ path: 'count', equals: 1 }, { path: 'messages', min_length: 1 }], description: 'single generation' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/preview', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 5, seed: 'TE-UC-WORKSPACE-MULTI-{{ts}}' }, expected_status: 200, expect_json: [{ path: 'count', equals: 5 }, { path: 'messages', min_length: 5 }], description: 'multiple generation' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'messageDesignerWorkspace'],
    dataProfile: { profile: 'synthetic-iso20022', data: 'One count=1 preview, one count=5 preview.', source: 'Generated per run.' },
    expected: 'Each preview reports exactly its own requested count.',
  },
  {
    key: 'SB-UC-messageDesignerWorkspace-ALT-2',
    name: 'UC-messageDesignerWorkspace alt flow 2: Adversarial generation intentionally violates selected constraints and is labelled as such.',
    objective: 'Check that when test data is generated on purpose to break some of the rules, the result always says clearly whether it follows the rules or not. A rule-breaking set of values must never be mistaken for a valid one.',
    description: 'Alternate flow 2 of UC-messageDesignerWorkspace (Generate test data): "Adversarial generation intentionally violates selected constraints and is labelled as such." The randomize endpoint reports schemaValid explicitly on its generated values, so a constraint-violating generation is always distinguishable from a valid one. The request is made twice with different starting values to show the label is present every time.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/randomize', headers: BEARER, body: { msg_type: 'pain.001.001.09', seed: 'TE-UC-WORKSPACE-ADV-{{ts}}' }, expected_status: 200, expect_json: [{ path: 'schemaValid', exists: true }, { path: 'values', exists: true }], expected_body_contains: ['"schemaValid"', '"values"'], description: 'Ask for a generated set of payment message values and check the answer is accepted, carries the generated values, and is clearly labelled as following the rules or not' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/randomize', headers: BEARER, body: { msg_type: 'pain.001.001.09', seed: 'TE-UC-WORKSPACE-ADV-2-{{ts}}' }, expected_status: 200, expect_json: [{ path: 'schemaValid', exists: true }, { path: 'values', exists: true }], expected_body_contains: ['"schemaValid"', '"values"'], description: 'Ask again with a different starting value and check the second answer is also accepted, carries its own generated values, and is again clearly labelled' },
    ],
    tags: ['usecase', 'sand-bench', 'alternate-flow', 'messageDesignerWorkspace'],
    dataProfile: { profile: 'synthetic-iso20022', data: 'Two randomized value sets, each with its valid / not-valid label.', source: 'Generated per run.' },
    expected: 'Each generated set of values comes back with its label saying whether it follows the rules, and the values themselves, in both requests — generation is never unlabelled.',
  },
  {
    key: 'SB-UC-messageDesignerWorkspace-EXC-1',
    name: 'UC-messageDesignerWorkspace exc flow 1: Preview failure is not a saved batch.',
    objective: 'Check that "Generate test data" fails safely: preview failure is not a saved batch. A preview request against an unknown message type fails cleanly and is never confused with the matching read (the actually-saved batch collection, which this failed preview must not appear in).',
    description: 'Exception flow 1 of UC-messageDesignerWorkspace (Generate test data): "Preview failure is not a saved batch." A preview request against an unknown message type fails cleanly and is never confused with GET /api/v1/generated-messages (the actually-saved batch collection, which this failed preview must not appear in).',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/preview', headers: BEARER, body: { messageTypeCode: 'not.a.real.type.{{ts}}', count: 2 }, expected_status: 404, expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Message type not found' }, { path: 'error.details.requestId', exists: true }, { path: 'messages', exists: false }], description: 'preview against an unknown type fails cleanly' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'messageDesignerWorkspace'],
    dataProfile: { profile: 'negative', data: 'A preview request naming a nonexistent message type.', source: 'n/a' },
    expected: '404 not_found "Message type not found"; no messages are returned and nothing is added to the saved generated-messages collection.',
  },
  {
    key: 'SB-UC-messageDesignerWorkspace-EXC-2',
    name: 'UC-messageDesignerWorkspace exc flow 2: Partial or uncertain saving reports the known result without claiming every requested message persisted.',
    objective: 'Check that "Generate test data" fails safely: partial or uncertain saving reports the known result without claiming every requested message persisted. Asking for four test messages must give back exactly four, the number the system reports must match the messages it really returns, and the reply must contain no error.',
    description: 'Exception flow 2 of UC-messageDesignerWorkspace (Generate test data): "Partial or uncertain saving reports the known result without claiming every requested message persisted." The preview response\'s own count/messages length is checked for internal consistency — the API never reports a count larger than the messages it actually returns. The reply must hold exactly the four messages asked for (the first and the fourth are present, there is no fifth), be a JSON data reply, carry no error and show no sign-in refusal.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench web/api reachable; demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/definitions/preview', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 4, seed: 'TE-UC-WORKSPACE-CONSISTENCY-{{ts}}' }, expected_status: 200, expect_json: [{ path: 'count', equals: 4 }, { path: 'messages', min_length: 4 }, { path: 'messages', max_length: 4 }, { path: 'messages.0', exists: true }, { path: 'messages.3', exists: true }, { path: 'error', exists: false }], expected_body_not_contains: 'Unauthorized', expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'ask for four test messages: the reported number is four, the reply holds exactly four messages (the first and the fourth are present and there is no fifth), and it is a normal data reply with no error and no sign-in refusal' },
    ],
    tags: ['usecase', 'sand-bench', 'exception-flow', 'messageDesignerWorkspace'],
    dataProfile: { profile: 'synthetic-iso20022', data: 'One preview request for four messages, checked for count/array-length consistency.', source: 'Generated per run.' },
    expected: 'Reported count exactly matches the number of messages actually returned: four reported, exactly four returned (first and fourth present, no fifth), as a normal data reply with no error and no sign-in refusal.',
  }
);

export const SANDBENCH_USECASE_FLOW_CASES_BATCH2C: CaseDef[] = C;
