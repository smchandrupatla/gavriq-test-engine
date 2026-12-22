/**
 * Functional checks of the application's API, first half of its resource groups (alphabetically: access, actions, admin,
 * ai-authoring, analytics, api-keys, assurance, attacks, audit, auth, business-domain, capabilities, catalog,
 * channel-targets, console, dashboard, data-feeder-runs, data-feeders, data-files, data-profiles, data-responders,
 * datasets, definitions, deliveries, devtools, dmn, drafts, events, external-systems, families, features, field-rules,
 * foundation, generated-messages, improvement-library, improvements). The second half starts at inbound.
 *
 * Inside that half, the registered catalogue and the other new files already cover datasets, definitions, data feeders,
 * external systems, events, deliveries, generated messages, the designer types, the administrator routes and the API
 * keys' secret / revoke / rotate / rename / scope journeys. What nobody checked yet, and this file does: personal
 * drafts (whole lifecycle, refusals, stale saves, autosave, privacy), field rules (lifecycle, refused constraints,
 * a name used twice, saves without the current version), Data Responder test stubs (archive before delete, archived
 * stubs locked, refused settings), not-found answers for those three, the refusals a revoked API key gets, and the
 * decision-table export of a rule condition. (A blank or empty API key rename is already checked by
 * SB-NEW-INT-APIDESK-KEY-RENAME-KEEPS-SECRET, so it is not repeated here.)
 *
 * Field rules apply to every generated message field whose data type equals the rule's fieldType, tenant-wide
 * (modules/generator.ts generateMessage). So every field rule made here uses a test-only field type
 * (te-fn-a-test-number, te-fn-a-test-code) that no message type has, and cannot change what other tests generate.
 *
 * Every fact was read from the product source of the build under test (D:\smchandrupatla\sbe-local-stack):
 *   - error envelope { error: { code, message, details, fields } }, empty JSON body parsed as {}: apps/api/src/app.ts
 *     (envelope(), addContentTypeParser), apps/api/src/kernel/errors.ts (validation 422, notFound 404, conflict 409,
 *     precondition 412 "If-Match does not match the current resource version"), kernel/validationErrorMapper.ts
 *   - ids drf_/frl_/drs_/key_ + 20 hex, quoted etags: apps/api/src/kernel/ids.ts (prefixedId, etagFrom)
 *   - drafts: apps/api/src/modules/registerDrafts.ts (routes, 201 on create, ?kind=, ?upsert=1), modules/drafts.ts
 *     (clean() messages, readOwn "Draft not found", owner-only reads, stale If-Match message, CLIENT_DRAFT_ID)
 *   - field rules: apps/api/src/app.ts (GET list, GET :id { data }, POST answers the row itself), modules/liveOps.ts
 *     (PUT / DELETE, "If-Match is required"), modules/catalogue.ts (createFieldRule: 409 "A field rule with this name
 *     already exists", compared case-insensitively; getFieldRule "Field rule not found"), modules/catalogueWrite.ts
 *     (updateFieldRule, deleteFieldRule { deleted: true }), modules/fieldRules.ts (validateFieldRule messages),
 *     db/migrations/002_catalogue.sql (columns constraint_kind, constraint_json, status default 'active')
 *   - data responders: apps/api/src/modules/registerDataResponders.ts (201 create, 204 delete, If-Match),
 *     modules/dataResponders.ts (normalizeResponderInput "Check the stub settings: …", getStub "Data Responder stub not
 *     found", updateStub / archiveStub conflicts), modules/dataResponderAttachments.ts (deleteStub "Stop (archive) the
 *     stub before deleting it.", soft delete to status 'deleted'), db/migrations/095 (status 'deleted' allowed)
 *   - API keys: apps/api/src/app.ts (routes), modules/apiKeys.ts (rotateApiKey "Cannot rotate a revoked API key",
 *     updateApiKey "API key not found or already revoked" for a revoked key)
 *   - decision-table export: apps/api/src/modules/liveOps.ts (POST /api/v1/dmn/export answers { feel, xml }),
 *     modules/dmnExport.ts (exportDmn, escapeXml), modules/ruleEngine/feel.ts (amount_gte renders "field >= value")
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

export const SB_NEW_API_A_SUITE: SuiteDef = {
  key: 'sb-new-api-a',
  name: 'Records kept through the application API: drafts, field rules, test stubs and keys',
  description: 'Records saved through the application API are created, read back, changed, refused when wrong and removed again.',
  typeKey: 'integration',
  category: 'qa',
};

const SUITE = SB_NEW_API_A_SUITE.key;

const LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{username}}', password: '{{password}}' },
  expected_status: 200, expect_json: [{ path: 'token', exists: true }], save: { token: 'token' },
  description: 'operator login', text: 'Sign in as the operator', expected: 'The sign-in is accepted.',
};
const BEARER = { authorization: 'Bearer {{token}}' };
const ADMIN_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{admin_username}}', password: '{{admin_password}}' },
  expected_status: 200, expect_json: [{ path: 'token', exists: true }], save: { adminToken: 'token' },
  description: 'administrator login', text: 'Sign in as the administrator', expected: 'The sign-in is accepted.',
};
const ADMIN_BEARER = { authorization: 'Bearer {{adminToken}}' };

const SIGNED_IN_DATA = 'The operator lent to this run signs in with the demo password.';

/* ---------------------------------------------------------------------------------------------------------------- */
/* cleanup helpers                                                                                                   */
/* ---------------------------------------------------------------------------------------------------------------- */

/** Delete a draft this case may have made, then prove it is gone. */
function draftCleanup(idVar: string) {
  return [
    { action: 'request', method: 'DELETE', url: `{{api}}/api/v1/drafts/{{${idVar}}}`, headers: BEARER,
      skip_if_missing: [idVar], expected_status: [200, 404],
      description: 'delete the case-owned draft', text: 'Delete the draft this test saved', expected: 'The draft is deleted, or was already gone.' },
    { action: 'request', method: 'GET', url: `{{api}}/api/v1/drafts/{{${idVar}}}`, headers: BEARER,
      skip_if_missing: [idVar], expected_status: 404, expect_json: [{ path: 'error.message', equals: 'Draft not found' }],
      description: 'verify the draft is gone', text: 'Try to open the draft again', expected: 'The application says there is no such draft.' },
  ];
}

/** Read a field rule's current version, delete it with that version, then prove it is gone. */
function fieldRuleCleanup(idVar: string) {
  const etagVar = `${idVar}_cleanup_etag`;
  return [
    { action: 'request', method: 'GET', url: `{{api}}/api/v1/field-rules/{{${idVar}}}`, headers: BEARER,
      skip_if_missing: [idVar], expected_status: [200, 404], save: { [etagVar]: 'data.etag' },
      description: 'read the current version of the case-owned field rule', text: 'Read the current version of the field rule this test made',
      expected: 'The current version is shown, or the rule is already gone.' },
    { action: 'request', method: 'DELETE', url: `{{api}}/api/v1/field-rules/{{${idVar}}}`, headers: { ...BEARER, 'if-match': `{{${etagVar}}}` },
      skip_if_missing: [idVar, etagVar], expected_status: [200, 404],
      description: 'delete the case-owned field rule', text: 'Delete the field rule this test made', expected: 'The rule is deleted, or was already gone.' },
    { action: 'request', method: 'GET', url: `{{api}}/api/v1/field-rules/{{${idVar}}}`, headers: BEARER,
      skip_if_missing: [idVar], expected_status: 404, expect_json: [{ path: 'error.message', equals: 'Field rule not found' }],
      description: 'verify the field rule is gone', text: 'Try to open the field rule again', expected: 'The application says there is no such field rule.' },
  ];
}

/** A test stub is removed in two moves (archive, then delete), each with the stub's current version. */
function stubCleanup(idVar: string) {
  const first = `${idVar}_cleanup_etag`;
  const second = `${idVar}_cleanup_etag2`;
  return [
    { action: 'request', method: 'GET', url: `{{api}}/api/v1/data-responders/{{${idVar}}}`, headers: BEARER,
      skip_if_missing: [idVar], expected_status: [200, 404], save: { [first]: 'etag' },
      description: 'read the current version of the case-owned stub', text: 'Read the current version of the test stub this test made',
      expected: 'The stub and its current version are shown.' },
    { action: 'request', method: 'POST', url: `{{api}}/api/v1/data-responders/{{${idVar}}}/archive`, headers: { ...BEARER, 'if-match': `{{${first}}}` },
      skip_if_missing: [idVar, first], expected_status: [200, 409],
      description: 'archive the case-owned stub (already archived or deleted is fine)', text: 'Archive the test stub',
      expected: 'The stub is archived, or was already archived or deleted.' },
    { action: 'request', method: 'GET', url: `{{api}}/api/v1/data-responders/{{${idVar}}}`, headers: BEARER,
      skip_if_missing: [idVar], expected_status: [200, 404], save: { [second]: 'etag' },
      description: 'read the stub version after archiving', text: 'Read the test stub again to get its new version', expected: 'The stub is shown with its new version.' },
    { action: 'request', method: 'DELETE', url: `{{api}}/api/v1/data-responders/{{${idVar}}}`, headers: { ...BEARER, 'if-match': `{{${second}}}` },
      skip_if_missing: [idVar, second], expected_status: [204, 409],
      description: 'delete the case-owned stub (already deleted is fine)', text: 'Delete the test stub', expected: 'The stub is deleted, or was already deleted.' },
    { action: 'request', method: 'GET', url: `{{api}}/api/v1/data-responders/{{${idVar}}}`, headers: BEARER,
      skip_if_missing: [idVar], expected_status: 200, expect_json: [{ path: 'status', equals: 'deleted' }],
      description: 'verify the stub is marked deleted', text: 'Open the test stub once more', expected: 'It is marked deleted.' },
  ];
}

/** Revoke an API key this case made (already revoked is fine), then prove it is revoked. */
function keyCleanup(idVar: string) {
  return [
    { action: 'request', method: 'DELETE', url: `{{api}}/api/v1/api-keys/{{${idVar}}}`, headers: BEARER,
      skip_if_missing: [idVar], expected_status: [200, 404],
      description: 'revoke the case-owned API key', text: 'Revoke the API key this test made', expected: 'The key is revoked, or was already revoked.' },
    { action: 'request', method: 'DELETE', url: `{{api}}/api/v1/api-keys/{{${idVar}}}`, headers: BEARER,
      skip_if_missing: [idVar], expected_status: 404, expect_json: [{ path: 'error.message', equals: 'API key not found or already revoked' }],
      description: 'a second revoke reports the key is already revoked', text: 'Try to revoke the same key once more',
      expected: 'The application reports the key is already revoked.' },
  ];
}

const C: CaseDef[] = [];

/* ---------------------------------------------------------------------------------------------------------------- */
/* personal drafts                                                                                                   */
/* ---------------------------------------------------------------------------------------------------------------- */

C.push(
  {
    key: 'SB-FN-A-DRAFT-SAVE-REOPEN-DELETE',
    name: 'A saved draft can be reopened with its content and then deleted for good',
    objective: 'Save a piece of unfinished work as a personal draft, reopen it and find all of its content again, see that the list of drafts shows it without the content, then delete it and confirm it can no longer be opened.',
    description: 'POST {{api}}/api/v1/drafts {kind, name, payload} answers 201 { data } with id drf_ + 20 hex, isAuto false and the payload; GET /drafts/{id} answers the same payload and etag; GET /drafts?kind=<run kind> lists exactly this draft without its payload (listDrafts selects every column but payload); DELETE /drafts/{id} answers { data: { id, deleted: true } }; GET /drafts/{id} then answers 404 not_found "Draft not found". Cleanup deletes again (404 accepted) and re-checks 404. Source: modules/registerDrafts.ts, modules/drafts.ts.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/drafts', headers: BEARER,
        body: { kind: 'te-fn-a-draft-{{rand}}{{ts}}', name: 'TE-FN-A-DRAFT-{{rand}}-{{ts}}', payload: { step: 'review', amount: 125, currency: 'EUR' } },
        expected_status: 201,
        expect_json: [
          { path: 'data.id', matches: '^drf_[0-9a-f]{20}$' },
          { path: 'data.name', equals: 'TE-FN-A-DRAFT-{{rand}}-{{ts}}' },
          { path: 'data.isAuto', equals: false },
          { path: 'data.payload.amount', equals: 125 },
        ],
        save: { draft_id: 'data.id', draft_etag: 'data.etag' },
        description: 'save a case-owned draft', text: 'Save a draft with a name unique to this run and some content',
        expected: 'The draft is saved and given its own identity.', testData: 'Draft content: step "review", amount 125, currency EUR.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/drafts/{{draft_id}}', headers: BEARER, expected_status: 200,
        expect_json: [
          { path: 'data.id', equals: '{{draft_id}}' },
          { path: 'data.payload.step', equals: 'review' },
          { path: 'data.payload.currency', equals: 'EUR' },
          { path: 'data.etag', equals: '{{draft_etag}}' },
        ],
        description: 'reopen the draft', text: 'Reopen the draft', expected: 'All of its content is there, unchanged.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/drafts?kind=te-fn-a-draft-{{rand}}{{ts}}', headers: BEARER, expected_status: 200,
        expect_json: [
          { path: 'data', min_length: 1, max_length: 1 },
          { path: 'data.0.id', equals: '{{draft_id}}' },
          { path: 'data.0.payload', exists: false },
        ],
        description: 'the draft list shows this draft without its content', text: 'Look at the list of drafts of this kind',
        expected: 'Exactly this draft is listed, without its content.' },
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/drafts/{{draft_id}}', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data.id', equals: '{{draft_id}}' }, { path: 'data.deleted', equals: true }],
        description: 'delete the draft', text: 'Delete the draft', expected: 'The application confirms it is deleted.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/drafts/{{draft_id}}', headers: BEARER, expected_status: 404,
        expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Draft not found' }],
        description: 'the deleted draft can no longer be opened', text: 'Try to reopen the deleted draft', expected: 'The application says there is no such draft.' },
    ],
    cleanupSteps: draftCleanup('draft_id'),
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'api', 'drafts', 'auth-required', 'lifecycle'],
    dataProfile: { profile: 'synthetic', data: 'One draft whose name and kind are unique to this run, with three content fields.', source: 'generated at run time' },
    expected: 'The draft is saved, reopened with its content, listed without it, deleted, and then reported missing.',
    commonFailureCauses: 'The operator already keeps 200 drafts (the per-person limit), so saving is refused as a conflict.',
  },
  {
    key: 'SB-FN-A-DRAFT-INCOMPLETE-REFUSED',
    name: 'A draft without a kind, without a name or with content that is not a set of fields is refused',
    objective: 'Try to save three incomplete drafts: one that does not say what kind of work it is, one without a name, and one whose content is a plain list. Confirm each is refused with a message naming what is missing, and that nothing was saved.',
    description: 'POST {{api}}/api/v1/drafts three times: without kind -> 422 validation_failed "kind is required (200 characters at most)", fields.kind "required"; without name -> 422 "name is required (200 characters at most)", fields.name "required"; payload [1,2] -> 422 "payload must be an object", fields.payload "invalid". Then GET /drafts?kind=<run kind> lists nothing. Any draft wrongly saved is deleted in cleanup. Source: modules/drafts.ts clean().',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/drafts', headers: BEARER,
        body: { name: 'TE-FN-A-DRAFT-NOKIND-{{rand}}-{{ts}}', payload: { note: 'no kind' } },
        expected_status: 422, save: { nokind_id: 'data.id' },
        expect_json: [
          { path: 'error.code', equals: 'validation_failed' },
          { path: 'error.message', equals: 'kind is required (200 characters at most)' },
          { path: 'error.fields.kind', equals: 'required' },
        ],
        description: 'a draft without a kind is refused', text: 'Try to save a draft that does not say what kind of work it is',
        expected: 'It is refused, and the message says the kind is required.' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/drafts', headers: BEARER,
        body: { kind: 'te-fn-a-incomplete-{{rand}}{{ts}}', payload: { note: 'no name' } },
        expected_status: 422, save: { noname_id: 'data.id' },
        expect_json: [
          { path: 'error.code', equals: 'validation_failed' },
          { path: 'error.message', equals: 'name is required (200 characters at most)' },
          { path: 'error.fields.name', equals: 'required' },
        ],
        description: 'a draft without a name is refused', text: 'Try to save a draft without a name',
        expected: 'It is refused, and the message says the name is required.' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/drafts', headers: BEARER,
        body: { kind: 'te-fn-a-incomplete-{{rand}}{{ts}}', name: 'TE-FN-A-DRAFT-LIST-{{rand}}-{{ts}}', payload: [1, 2] },
        expected_status: 422, save: { listpayload_id: 'data.id' },
        expect_json: [
          { path: 'error.code', equals: 'validation_failed' },
          { path: 'error.message', equals: 'payload must be an object' },
          { path: 'error.fields.payload', equals: 'invalid' },
        ],
        description: 'a draft whose content is a list is refused', text: 'Try to save a draft whose content is a plain list of numbers',
        expected: 'It is refused, and the message says the content must be a set of named fields.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/drafts?kind=te-fn-a-incomplete-{{rand}}{{ts}}', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', max_length: 0 }],
        description: 'nothing of this kind was saved', text: 'Look at the list of drafts of this run\'s kind', expected: 'The list is empty.' },
    ],
    cleanupSteps: [...draftCleanup('nokind_id'), ...draftCleanup('noname_id'), ...draftCleanup('listpayload_id')],
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'api', 'drafts', 'auth-required', 'validation', 'negative'],
    dataProfile: { profile: 'invalid input', data: 'Three incomplete drafts: no kind, no name, and content that is a list.', source: 'generated at run time' },
    expected: 'Each incomplete draft is refused with its own message and nothing is saved.',
    atomicityNote: { reason: 'tests-independence', detail: 'Three different refusals of the same save are checked side by side; none is expected to save anything, and any that does is deleted in cleanup.' },
  },
  {
    key: 'SB-FN-A-DRAFT-STALE-SAVE-REFUSED',
    name: 'Saving over a draft that changed since it was opened is refused',
    objective: 'Save a draft, change it once with its current version, then try to save again with the old version, as a second browser tab would. Confirm the second save is refused with a plain explanation and that the first change is kept.',
    description: 'POST {{api}}/api/v1/drafts, then PUT /drafts/{id} with If-Match = the first etag renames it (200, new etag); a second PUT with the same old If-Match answers 412 precondition_failed "This draft changed since you opened it. Reload to see the latest."; GET shows the first rename kept. Cleanup deletes the draft and checks 404. Source: modules/drafts.ts updateDraft.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/drafts', headers: BEARER,
        body: { kind: 'te-fn-a-stale-{{rand}}{{ts}}', name: 'TE-FN-A-STALE-{{rand}}-{{ts}}', payload: { version: 'first' } },
        expected_status: 201, expect_json: [{ path: 'data.id', matches: '^drf_' }, { path: 'data.etag', exists: true }],
        save: { stale_id: 'data.id', stale_etag: 'data.etag' },
        description: 'save a case-owned draft', text: 'Save a draft with a name unique to this run', expected: 'The draft is saved.' },
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/drafts/{{stale_id}}', headers: { ...BEARER, 'if-match': '{{stale_etag}}' },
        body: { name: 'TE-FN-A-STALE-RENAMED-{{rand}}-{{ts}}', payload: { version: 'second' } },
        expected_status: 200,
        expect_json: [{ path: 'data.name', equals: 'TE-FN-A-STALE-RENAMED-{{rand}}-{{ts}}' }, { path: 'data.payload.version', equals: 'second' }],
        description: 'change the draft with its current version', text: 'Change the draft, saying which version it is being changed from',
        expected: 'The change is saved.' },
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/drafts/{{stale_id}}', headers: { ...BEARER, 'if-match': '{{stale_etag}}' },
        body: { name: 'TE-FN-A-STALE-OVERWRITE-{{rand}}-{{ts}}', payload: { version: 'stale' } },
        expected_status: 412,
        expect_json: [
          { path: 'error.code', equals: 'precondition_failed' },
          { path: 'error.message', equals: 'This draft changed since you opened it. Reload to see the latest.' },
        ],
        description: 'a save based on the old version is refused', text: 'Try to save again from the old version, as a second tab would',
        expected: 'It is refused: the draft changed since it was opened.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/drafts/{{stale_id}}', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data.name', equals: 'TE-FN-A-STALE-RENAMED-{{rand}}-{{ts}}' }, { path: 'data.payload.version', equals: 'second' }],
        description: 'the first change is kept', text: 'Reopen the draft', expected: 'It still holds the first change, not the refused one.' },
    ],
    cleanupSteps: draftCleanup('stale_id'),
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'api', 'drafts', 'auth-required', 'concurrency', 'negative'],
    dataProfile: { profile: 'synthetic', data: 'One draft unique to this run, changed once and then saved over from its old version.', source: 'generated at run time' },
    expected: 'The save from the old version is refused and the draft keeps the first change.',
  },
  {
    key: 'SB-FN-A-DRAFT-AUTOSAVE-KEEPS-ONE',
    name: 'Autosaving the same work twice keeps one draft, not two',
    objective: 'Autosave a piece of work under a name the screen chose for it, then autosave it again with newer content. Confirm there is still exactly one draft, holding the newer content, so automatic saving never fills the list with copies.',
    description: 'GET {{api}}/api/v1/ux/clock gives epochMs (modules/uxPack.ts clockPayload), saved and used as the client-chosen draft id drf_te<epochMs> (matches CLIENT_DRAFT_ID ^drf_[a-z0-9]{8,40}$; a saved value, so the atomicity audit sees the id as the case\'s own); PUT /drafts/drf_te<epochMs>?upsert=1 with isAuto true creates the draft (200 { data }, id equal to the chosen id); the same PUT again with newer payload updates it in place; GET /drafts?kind=<run kind> lists exactly one entry with that id. Cleanup deletes it and checks 404. Source: modules/registerDrafts.ts PUT ?upsert=1, modules/drafts.ts updateDraft / CLIENT_DRAFT_ID.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/ux/clock', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'epochMs', min: 1 }, { path: 'utc', exists: true }], save: { auto_clock: 'epochMs' },
        description: 'read the application clock to name the work', text: 'Read the application\'s clock, to give the work a name of its own, the way the screen does',
        expected: 'The current time is shown.' },
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/drafts/drf_te{{auto_clock}}?upsert=1', headers: BEARER,
        body: { kind: 'te-fn-a-auto-{{rand}}{{ts}}', name: 'TE-FN-A-AUTO-{{rand}}-{{ts}}', payload: { revision: 1 }, isAuto: true },
        expected_status: 200,
        expect_json: [
          { path: 'data.id', equals: 'drf_te{{auto_clock}}' },
          { path: 'data.isAuto', equals: true },
          { path: 'data.payload.revision', equals: 1 },
        ],
        save: { auto_id: 'data.id' },
        description: 'first autosave creates the draft under the chosen name', text: 'Autosave the work for the first time',
        expected: 'A draft is created under the name the screen chose.', testData: 'Content revision 1.' },
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/drafts/drf_te{{auto_clock}}?upsert=1', headers: BEARER,
        body: { kind: 'te-fn-a-auto-{{rand}}{{ts}}', name: 'TE-FN-A-AUTO-{{rand}}-{{ts}}', payload: { revision: 2 }, isAuto: true },
        expected_status: 200,
        expect_json: [{ path: 'data.id', equals: '{{auto_id}}' }, { path: 'data.payload.revision', equals: 2 }],
        description: 'second autosave updates the same draft', text: 'Autosave the same work again with newer content',
        expected: 'The same draft now holds the newer content.', testData: 'Content revision 2.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/drafts?kind=te-fn-a-auto-{{rand}}{{ts}}', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', min_length: 1, max_length: 1 }, { path: 'data.0.id', equals: '{{auto_id}}' }, { path: 'data.0.isAuto', equals: true }],
        description: 'exactly one draft exists for this work', text: 'Look at the list of drafts of this run\'s kind',
        expected: 'There is exactly one, not two.' },
    ],
    cleanupSteps: draftCleanup('auto_id'),
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'api', 'drafts', 'auth-required', 'autosave', 'idempotency'],
    dataProfile: { profile: 'synthetic', data: 'One autosaved draft whose name and kind are unique to this run, saved twice.', source: 'generated at run time' },
    expected: 'Two autosaves of the same work leave one draft with the newer content.',
    atomicityNote: { reason: 'tests-idempotency', detail: 'The same autosave is sent twice on purpose to prove it keeps one draft; cleanup deletes that draft.' },
  },
  {
    key: 'SB-FN-A-DRAFT-PRIVATE-TO-OWNER',
    name: 'A person\'s draft cannot be opened, found or deleted by anyone else, not even the administrator',
    objective: 'Save a draft as the operator, then, signed in as the administrator, try to open it, look for it in the list and delete it. Confirm the administrator is told there is no such draft every time and that the operator still has it, because drafts are personal unsaved work.',
    description: 'Operator POST {{api}}/api/v1/drafts; administrator GET /drafts/{id} -> 404 "Draft not found", GET /drafts?kind=<run kind> -> empty list, DELETE /drafts/{id} -> 404 "Draft not found" (readOwn filters on owner_user_id, with no administrator exception); operator GET /drafts/{id} still answers 200 with the name. Cleanup: the operator deletes it and checks 404. Source: modules/drafts.ts readOwn, listDrafts.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running; the operator and the administrator can sign in.',
    steps: [
      LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/drafts', headers: BEARER,
        body: { kind: 'te-fn-a-private-{{rand}}{{ts}}', name: 'TE-FN-A-PRIVATE-{{rand}}-{{ts}}', payload: { note: 'only mine' } },
        expected_status: 201, expect_json: [{ path: 'data.id', matches: '^drf_' }, { path: 'data.name', equals: 'TE-FN-A-PRIVATE-{{rand}}-{{ts}}' }],
        save: { private_id: 'data.id' },
        description: 'the operator saves a case-owned draft', text: 'As the operator, save a draft unique to this run', expected: 'The draft is saved.' },
      ADMIN_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/drafts/{{private_id}}', headers: ADMIN_BEARER, expected_status: 404,
        expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Draft not found' }],
        description: 'the administrator cannot open the operator\'s draft', text: 'As the administrator, try to open the operator\'s draft',
        expected: 'The administrator is told there is no such draft.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/drafts?kind=te-fn-a-private-{{rand}}{{ts}}', headers: ADMIN_BEARER, expected_status: 200,
        expect_json: [{ path: 'data', max_length: 0 }], expected_body_not_contains: '{{private_id}}',
        description: 'the administrator\'s draft list does not show it', text: 'As the administrator, look for drafts of this run\'s kind',
        expected: 'None are listed.' },
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/drafts/{{private_id}}', headers: ADMIN_BEARER, expected_status: 404,
        expect_json: [{ path: 'error.message', equals: 'Draft not found' }],
        description: 'the administrator cannot delete the operator\'s draft', text: 'As the administrator, try to delete the operator\'s draft',
        expected: 'The administrator is told there is no such draft.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/drafts/{{private_id}}', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data.name', equals: 'TE-FN-A-PRIVATE-{{rand}}-{{ts}}' }, { path: 'data.payload.note', equals: 'only mine' }],
        description: 'the operator still has the draft', text: 'As the operator, reopen the draft', expected: 'It is still there, unchanged.' },
    ],
    cleanupSteps: draftCleanup('private_id'),
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'api', 'drafts', 'auth-required', 'privacy', 'administrator', 'negative'],
    dataProfile: { profile: 'synthetic', data: 'One operator draft unique to this run; the administrator only reads and tries to delete it.', source: 'generated at run time' },
    expected: 'The administrator can neither open, find nor delete the operator\'s draft; the operator keeps it.',
  },
);

/* ---------------------------------------------------------------------------------------------------------------- */
/* field rules                                                                                                       */
/* ---------------------------------------------------------------------------------------------------------------- */

const FR_NAME = 'TE-FN-A-FR-{{rand}}-{{ts}}';

C.push(
  {
    key: 'SB-FN-A-FIELD-RULE-LIFECYCLE',
    name: 'A field rule can be created, read back, changed to another kind of limit and deleted',
    objective: 'Create a field rule that keeps a number between 10 and 900, read it back, change it into a fixed list of two allowed codes, then delete it and confirm it can no longer be opened. The rule is for a kind of field no message uses, so no other test is affected while it exists.',
    description: 'Field rules apply tenant-wide to every generated field whose data type equals their fieldType (generator.ts generateMessage, catalogueWrite.ts, detectionRules.ts), so every field rule in this file uses the test-only field types te-fn-a-test-number / te-fn-a-test-code that no message type has. POST {{api}}/api/v1/field-rules {name, fieldType te-fn-a-test-number, constraintKind: range, constraint {min 10, max 900}} answers 200 with the row itself (id frl_ + 20 hex, constraint_kind, constraint_json, status active, etag); GET /field-rules/{id} answers { data } with the same etag; PUT with If-Match = etag, fieldType te-fn-a-test-code and constraintKind enum, values [EUR, GBP] answers the updated row (field_type changed); DELETE with the new If-Match answers { deleted: true }; GET then answers 404 not_found "Field rule not found". Cleanup re-reads the version, deletes (404 accepted) and checks 404. Source: app.ts, modules/liveOps.ts, modules/catalogue.ts, modules/catalogueWrite.ts, db/migrations/002_catalogue.sql.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/field-rules', headers: BEARER,
        body: { name: FR_NAME, fieldType: 'te-fn-a-test-number', constraintKind: 'range', constraint: { min: 10, max: 900 } },
        expected_status: 200,
        expect_json: [
          { path: 'id', matches: '^frl_[0-9a-f]{20}$' },
          { path: 'name', equals: FR_NAME },
          { path: 'constraint_kind', equals: 'range' },
          { path: 'constraint_json.max', equals: 900 },
          { path: 'status', equals: 'active' },
        ],
        save: { fr_id: 'id', fr_etag: 'etag' },
        description: 'create a case-owned field rule', text: 'Create a field rule that keeps a number between 10 and 900',
        expected: 'The rule is created and given its own identity.', testData: 'Name unique to this run; a test-only kind of field; a number from 10 to 900.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/field-rules/{{fr_id}}', headers: BEARER, expected_status: 200,
        expect_json: [
          { path: 'data.id', equals: '{{fr_id}}' },
          { path: 'data.constraint_json.min', equals: 10 },
          { path: 'data.etag', equals: '{{fr_etag}}' },
        ],
        description: 'read the field rule back', text: 'Open the field rule', expected: 'It shows the limits it was given.' },
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/field-rules/{{fr_id}}', headers: { ...BEARER, 'if-match': '{{fr_etag}}' },
        body: { name: FR_NAME, fieldType: 'te-fn-a-test-code', constraintKind: 'enum', constraint: { values: ['EUR', 'GBP'] } },
        expected_status: 200,
        expect_json: [
          { path: 'id', equals: '{{fr_id}}' },
          { path: 'constraint_kind', equals: 'enum' },
          { path: 'field_type', equals: 'te-fn-a-test-code' },
          { path: 'constraint_json.values', contains: 'GBP' },
        ],
        save: { fr_etag2: 'etag' },
        description: 'change the rule into a list of allowed codes', text: 'Change the rule into a fixed list of allowed codes',
        expected: 'The change is saved.', testData: 'Allowed codes EUR and GBP, for a second test-only kind of field.' },
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/field-rules/{{fr_id}}', headers: { ...BEARER, 'if-match': '{{fr_etag2}}' },
        expected_status: 200, expect_json: [{ path: 'deleted', equals: true }],
        description: 'delete the field rule with its current version', text: 'Delete the field rule', expected: 'The application confirms it is deleted.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/field-rules/{{fr_id}}', headers: BEARER, expected_status: 404,
        expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Field rule not found' }],
        description: 'the deleted rule can no longer be opened', text: 'Try to open the deleted field rule', expected: 'The application says there is no such field rule.' },
    ],
    cleanupSteps: fieldRuleCleanup('fr_id'),
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'api', 'field-rules', 'auth-required', 'lifecycle'],
    dataProfile: { profile: 'synthetic', data: 'One field rule whose name is unique to this run, on a test-only kind of field: first a number range, then a list of two codes.', source: 'generated at run time' },
    expected: 'The field rule is created, read, changed, deleted and then reported missing.',
  },
  {
    key: 'SB-FN-A-FIELD-RULE-NONSENSE-LIMITS-REFUSED',
    name: 'A field rule whose limits make no sense is refused with a message saying why',
    objective: 'Try to create three field rules that cannot work: a range whose lowest value is above its highest, a rule of a kind the application does not know, and a list of allowed values that is empty. Confirm each is refused with its own explanation and that none was saved.',
    description: 'POST {{api}}/api/v1/field-rules three times, each answering 422 validation_failed: range {min 900, max 10} -> "range requires numeric min <= max"; constraintKind "between" -> "constraintKind must be range, fixed, enum, or correlated"; enum {values: []} -> "enum requires a non-empty values array". GET /field-rules then does not contain the run name. Any rule wrongly saved is deleted in cleanup. Source: modules/fieldRules.ts validateFieldRule, modules/catalogue.ts createFieldRule.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/field-rules', headers: BEARER,
        body: { name: 'TE-FN-A-FRBAD-{{rand}}{{ts}}-RANGE', fieldType: 'te-fn-a-test-number', constraintKind: 'range', constraint: { min: 900, max: 10 } },
        expected_status: 422, save: { bad_range_id: 'id' },
        expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'range requires numeric min <= max' }],
        description: 'a range whose lowest value is above its highest is refused', text: 'Try to create a range from 900 down to 10',
        expected: 'It is refused: the lowest value must not be above the highest.' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/field-rules', headers: BEARER,
        body: { name: 'TE-FN-A-FRBAD-{{rand}}{{ts}}-KIND', fieldType: 'te-fn-a-test-number', constraintKind: 'between', constraint: { min: 1, max: 2 } },
        expected_status: 422, save: { bad_kind_id: 'id' },
        expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'constraintKind must be range, fixed, enum, or correlated' }],
        description: 'an unknown kind of rule is refused', text: 'Try to create a rule of a kind the application does not know',
        expected: 'It is refused, and the message lists the four kinds it does know.' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/field-rules', headers: BEARER,
        body: { name: 'TE-FN-A-FRBAD-{{rand}}{{ts}}-EMPTY', fieldType: 'te-fn-a-test-code', constraintKind: 'enum', constraint: { values: [] } },
        expected_status: 422, save: { bad_enum_id: 'id' },
        expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'enum requires a non-empty values array' }],
        description: 'an empty list of allowed values is refused', text: 'Try to create a list of allowed codes with nothing in it',
        expected: 'It is refused: the list needs at least one value.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/field-rules', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', exists: true }], expected_body_not_contains: 'TE-FN-A-FRBAD-{{rand}}{{ts}}',
        description: 'none of the refused rules was saved', text: 'Look at the list of field rules', expected: 'None of the three refused rules is in it.' },
    ],
    cleanupSteps: [...fieldRuleCleanup('bad_range_id'), ...fieldRuleCleanup('bad_kind_id'), ...fieldRuleCleanup('bad_enum_id')],
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'api', 'field-rules', 'auth-required', 'validation', 'negative'],
    dataProfile: { profile: 'invalid input', data: 'Three impossible field rules: a reversed range, an unknown kind and an empty list.', source: 'generated at run time' },
    expected: 'Each impossible rule is refused with its own message and none is saved.',
    atomicityNote: { reason: 'tests-independence', detail: 'Three different refusals of the same create are checked side by side; none is expected to save anything, and any that does is deleted in cleanup.' },
    commonFailureCauses: 'The wording of the refusal messages changed in the application, or a refused rule was saved after all (it is then removed by the cleanup).',
  },
  {
    key: 'SB-FN-A-FIELD-RULE-NAME-USED-ONCE',
    name: 'A second field rule cannot reuse a name, even written in different capital letters',
    objective: 'Create a field rule, then try to create another with the same name written in small letters. Confirm the second is refused because the name is taken, and that only the first rule exists.',
    description: 'POST {{api}}/api/v1/field-rules with a run-unique upper-case name (200, saved); POST again with the same name lower-cased answers 409 conflict "A field rule with this name already exists" (createFieldRule compares lower(name); unique index field_rules_tenant_name on lower(name)); GET /field-rules contains the upper-case name and not the lower-case one. Cleanup deletes both ids if present. Source: modules/catalogue.ts createFieldRule, db/migrations/002_catalogue.sql.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/field-rules', headers: BEARER,
        body: { name: 'TE-FN-A-FRDUP-{{rand}}-{{ts}}', fieldType: 'te-fn-a-test-number', constraintKind: 'fixed', constraint: { value: 100 } },
        expected_status: 200, expect_json: [{ path: 'id', matches: '^frl_' }, { path: 'name', equals: 'TE-FN-A-FRDUP-{{rand}}-{{ts}}' }, { path: 'constraint_json.value', equals: 100 }],
        save: { dup_first_id: 'id' },
        description: 'create the first field rule', text: 'Create a field rule with a name unique to this run', expected: 'The rule is created.' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/field-rules', headers: BEARER,
        body: { name: 'te-fn-a-frdup-{{rand}}-{{ts}}', fieldType: 'te-fn-a-test-number', constraintKind: 'fixed', constraint: { value: 200 } },
        expected_status: 409, save: { dup_second_id: 'id' },
        expect_json: [{ path: 'error.code', equals: 'conflict' }, { path: 'error.message', equals: 'A field rule with this name already exists' }],
        description: 'the same name in small letters is refused', text: 'Try to create a second rule with the same name in small letters',
        expected: 'It is refused because the name is already taken.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/field-rules', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', some: { id: '{{dup_first_id}}', name: 'TE-FN-A-FRDUP-{{rand}}-{{ts}}' } }],
        expected_body_not_contains: 'te-fn-a-frdup-{{rand}}-{{ts}}',
        description: 'only the first rule exists', text: 'Look at the list of field rules', expected: 'Only the first rule is there.' },
    ],
    cleanupSteps: [...fieldRuleCleanup('dup_first_id'), ...fieldRuleCleanup('dup_second_id')],
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'api', 'field-rules', 'auth-required', 'duplicate', 'negative'],
    dataProfile: { profile: 'synthetic', data: 'One field rule with a name unique to this run, and a second attempt with that name in small letters.', source: 'generated at run time' },
    expected: 'The second rule is refused as a duplicate name and only the first exists.',
    atomicityNote: { reason: 'tests-interaction', detail: 'The second create is the behaviour under test: it must be refused because the first rule holds the name; cleanup deletes both if present.' },
  },
  {
    key: 'SB-FN-A-FIELD-RULE-NEEDS-CURRENT-VERSION',
    name: 'Changing or deleting a field rule without its current version is refused and leaves it untouched',
    objective: 'Create a field rule, then try to change it without saying which version it is changed from, try again with an out-of-date version, and try to delete it without a version. Confirm all three are refused and the rule is exactly as it was created.',
    description: 'POST {{api}}/api/v1/field-rules (range 10..900). PUT /field-rules/{id} without If-Match -> 412 precondition_failed "If-Match is required"; PUT with If-Match "stale-version" -> 412 "If-Match does not match the current resource version"; DELETE without If-Match -> 412 "If-Match is required"; GET shows the original etag and max 900. Cleanup deletes with the current version and checks 404. Source: modules/liveOps.ts PUT / DELETE /api/v1/field-rules/:id, modules/catalogueWrite.ts, kernel/errors.ts precondition().',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/field-rules', headers: BEARER,
        body: { name: 'TE-FN-A-FRVER-{{rand}}-{{ts}}', fieldType: 'te-fn-a-test-number', constraintKind: 'range', constraint: { min: 10, max: 900 } },
        expected_status: 200, expect_json: [{ path: 'id', matches: '^frl_' }, { path: 'etag', exists: true }],
        save: { ver_id: 'id', ver_etag: 'etag' },
        description: 'create a case-owned field rule', text: 'Create a field rule that keeps a number between 10 and 900', expected: 'The rule is created.', testData: 'Name unique to this run; a test-only kind of field.' },
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/field-rules/{{ver_id}}', headers: BEARER,
        body: { name: 'TE-FN-A-FRVER-{{rand}}-{{ts}}', fieldType: 'te-fn-a-test-number', constraintKind: 'range', constraint: { min: 10, max: 9000 } },
        expected_status: 412,
        expect_json: [{ path: 'error.code', equals: 'precondition_failed' }, { path: 'error.message', equals: 'If-Match is required' }],
        description: 'a change that does not name a version is refused', text: 'Try to raise the highest number without saying which version is being changed',
        expected: 'It is refused: the version must be given.' },
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/field-rules/{{ver_id}}', headers: { ...BEARER, 'if-match': '"stale-version"' },
        body: { name: 'TE-FN-A-FRVER-{{rand}}-{{ts}}', fieldType: 'te-fn-a-test-number', constraintKind: 'range', constraint: { min: 10, max: 9000 } },
        expected_status: 412,
        expect_json: [{ path: 'error.code', equals: 'precondition_failed' }, { path: 'error.message', equals: 'If-Match does not match the current resource version' }],
        description: 'a change from an out-of-date version is refused', text: 'Try the same change from an out-of-date version',
        expected: 'It is refused: the version is not the current one.' },
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/field-rules/{{ver_id}}', headers: BEARER, expected_status: 412,
        expect_json: [{ path: 'error.code', equals: 'precondition_failed' }, { path: 'error.message', equals: 'If-Match is required' }],
        description: 'a delete that does not name a version is refused', text: 'Try to delete the rule without saying which version',
        expected: 'It is refused: the version must be given.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/field-rules/{{ver_id}}', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data.etag', equals: '{{ver_etag}}' }, { path: 'data.constraint_json.max', equals: 900 }, { path: 'data.status', equals: 'active' }],
        description: 'the rule is unchanged', text: 'Open the field rule', expected: 'It is exactly as it was created: still 10 to 900, same version.' },
    ],
    cleanupSteps: fieldRuleCleanup('ver_id'),
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'api', 'field-rules', 'auth-required', 'concurrency', 'negative'],
    dataProfile: { profile: 'synthetic', data: 'One field rule unique to this run and three refused attempts to change or delete it.', source: 'generated at run time' },
    expected: 'All three attempts are refused and the rule keeps its original limits and version.',
  },
);

/* ---------------------------------------------------------------------------------------------------------------- */
/* Data Responder test stubs                                                                                         */
/* ---------------------------------------------------------------------------------------------------------------- */

C.push(
  {
    key: 'SB-FN-A-STUB-ARCHIVE-BEFORE-DELETE',
    name: 'A test stub has to be archived before it can be deleted',
    objective: 'Create a test stub that pretends to be a downstream service, try to delete it straight away and confirm that is refused with advice to archive it first. Then archive it, delete it, and confirm it is marked deleted and no longer listed.',
    description: 'POST {{api}}/api/v1/data-responders {name, technology api} answers 201 (id drs_ + 20 hex, status draft, etag header); DELETE /data-responders/{id} with If-Match answers 409 conflict "Stop (archive) the stub before deleting it."; POST /{id}/archive with If-Match answers 200 status archived and a new etag; DELETE with that etag answers 204; GET /{id} answers status deleted with deletedAt set; GET /data-responders?include=archived does not contain the id. Cleanup re-archives / re-deletes (409 accepted) and checks status deleted. Source: modules/registerDataResponders.ts, modules/dataResponders.ts, modules/dataResponderAttachments.ts deleteStub.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders', headers: BEARER,
        body: { name: 'TE-FN-A-STUB-{{rand}}-{{ts}}', description: 'Made by an automatic check and deleted when it ends.', technology: 'api' },
        expected_status: 201,
        expect_json: [
          { path: 'id', matches: '^drs_[0-9a-f]{20}$' },
          { path: 'name', equals: 'TE-FN-A-STUB-{{rand}}-{{ts}}' },
          { path: 'technology', equals: 'api' },
          { path: 'status', equals: 'draft' },
        ],
        expect_headers: [{ name: 'etag', exists: true }],
        save: { stub_id: 'id', stub_etag: 'etag' },
        description: 'create a case-owned test stub', text: 'Create a test stub with a name unique to this run',
        expected: 'The stub is created as a draft.', testData: 'Stub name unique to this run; it answers over the API.' },
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/data-responders/{{stub_id}}', headers: { ...BEARER, 'if-match': '{{stub_etag}}' },
        expected_status: 409,
        expect_json: [{ path: 'error.code', equals: 'conflict' }, { path: 'error.message', equals: 'Stop (archive) the stub before deleting it.' }],
        description: 'deleting a stub that is not archived is refused', text: 'Try to delete the stub straight away',
        expected: 'It is refused, with advice to archive it first.' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{stub_id}}/archive', headers: { ...BEARER, 'if-match': '{{stub_etag}}' },
        expected_status: 200, expect_json: [{ path: 'id', equals: '{{stub_id}}' }, { path: 'status', equals: 'archived' }],
        save: { stub_etag2: 'etag' },
        description: 'archive the stub', text: 'Archive the stub', expected: 'The stub is archived.' },
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/data-responders/{{stub_id}}', headers: { ...BEARER, 'if-match': '{{stub_etag2}}' },
        expected_status: 204, expected_body_not_contains: 'error',
        description: 'delete the archived stub', text: 'Delete the archived stub', expected: 'The application accepts the deletion and sends nothing back.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-responders/{{stub_id}}', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'status', equals: 'deleted' }, { path: 'deletedAt', exists: true }],
        description: 'the stub is marked deleted', text: 'Open the stub again', expected: 'It is marked deleted.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-responders?include=archived', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', exists: true }], expected_body_not_contains: '{{stub_id}}',
        description: 'a deleted stub is not listed, even with archived ones', text: 'Look at the list of stubs, archived ones included',
        expected: 'The deleted stub is not in it.' },
    ],
    cleanupSteps: stubCleanup('stub_id'),
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'api', 'data-responders', 'test-stubs', 'auth-required', 'lifecycle'],
    dataProfile: { profile: 'synthetic', data: 'One API test stub whose name is unique to this run.', source: 'generated at run time' },
    expected: 'Deleting first is refused; after archiving, the stub is deleted and no longer listed.',
  },
  {
    key: 'SB-FN-A-STUB-ARCHIVED-IS-LOCKED',
    name: 'An archived test stub cannot be edited or archived a second time',
    objective: 'Create a test stub and archive it, then try to rename it and try to archive it again. Confirm both are refused with a plain reason and that the stub keeps its name and stays archived.',
    description: 'POST {{api}}/api/v1/data-responders (201); POST /{id}/archive with If-Match (200, new etag); PUT /{id} with the new If-Match answers 409 conflict "Archived or deleted Data Responder stubs cannot be edited; duplicate it instead."; POST /{id}/archive again answers 409 "Already archived."; GET shows the original name and status archived. Cleanup deletes the stub and checks status deleted. Source: modules/dataResponders.ts updateStub, archiveStub.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders', headers: BEARER,
        body: { name: 'TE-FN-A-STUBLOCK-{{rand}}-{{ts}}', technology: 'api' },
        expected_status: 201, expect_json: [{ path: 'id', matches: '^drs_' }, { path: 'status', equals: 'draft' }],
        save: { lock_id: 'id', lock_etag: 'etag' },
        description: 'create a case-owned test stub', text: 'Create a test stub with a name unique to this run', expected: 'The stub is created as a draft.' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{lock_id}}/archive', headers: { ...BEARER, 'if-match': '{{lock_etag}}' },
        expected_status: 200, expect_json: [{ path: 'status', equals: 'archived' }], save: { lock_etag2: 'etag' },
        description: 'archive the stub', text: 'Archive the stub', expected: 'The stub is archived.' },
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/data-responders/{{lock_id}}', headers: { ...BEARER, 'if-match': '{{lock_etag2}}' },
        body: { name: 'TE-FN-A-STUBLOCK-RENAMED-{{rand}}-{{ts}}', technology: 'api' },
        expected_status: 409,
        expect_json: [{ path: 'error.code', equals: 'conflict' }, { path: 'error.message', equals: 'Archived or deleted Data Responder stubs cannot be edited; duplicate it instead.' }],
        description: 'renaming an archived stub is refused', text: 'Try to rename the archived stub',
        expected: 'It is refused, with advice to make a copy instead.' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders/{{lock_id}}/archive', headers: { ...BEARER, 'if-match': '{{lock_etag2}}' },
        expected_status: 409, expect_json: [{ path: 'error.code', equals: 'conflict' }, { path: 'error.message', equals: 'Already archived.' }],
        description: 'archiving it again is refused', text: 'Try to archive the stub a second time', expected: 'It is refused: the stub is already archived.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-responders/{{lock_id}}', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'name', equals: 'TE-FN-A-STUBLOCK-{{rand}}-{{ts}}' }, { path: 'status', equals: 'archived' }, { path: 'etag', equals: '{{lock_etag2}}' }],
        description: 'the stub is unchanged', text: 'Open the stub', expected: 'It keeps its original name and is still archived.' },
    ],
    cleanupSteps: stubCleanup('lock_id'),
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'api', 'data-responders', 'test-stubs', 'auth-required', 'negative'],
    dataProfile: { profile: 'synthetic', data: 'One API test stub unique to this run, archived, then a refused rename and a refused second archive.', source: 'generated at run time' },
    expected: 'The archived stub cannot be renamed or archived again and is left as it was.',
  },
  {
    key: 'SB-FN-A-STUB-SETTINGS-REFUSED',
    name: 'A test stub without a name or with an unknown way of receiving messages is refused',
    objective: 'Try to create a test stub with no name, and another that claims to receive messages in a way the application does not offer. Confirm each is refused with a message naming the wrong setting and that neither stub was made.',
    description: 'POST {{api}}/api/v1/data-responders {technology api} without name -> 422 validation_failed "Check the stub settings: name (required)", fields.name "required"; with technology "carrier-pigeon" -> 422 "Check the stub settings: technology (unknown)", fields.technology "unknown". GET /data-responders?include=archived does not contain the run name. Any stub wrongly created is archived and deleted in cleanup. Source: modules/dataResponders.ts normalizeResponderInput.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders', headers: BEARER,
        body: { description: 'TE-FN-A-STUBBAD-{{rand}}{{ts}}-NONAME', technology: 'api' },
        expected_status: 422, save: { bad_noname_stub: 'id' },
        expect_json: [
          { path: 'error.code', equals: 'validation_failed' },
          { path: 'error.message', equals: 'Check the stub settings: name (required)' },
          { path: 'error.fields.name', equals: 'required' },
        ],
        description: 'a stub without a name is refused', text: 'Try to create a test stub without a name',
        expected: 'It is refused, and the message names the missing name.' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/data-responders', headers: BEARER,
        body: { name: 'TE-FN-A-STUBBAD-{{rand}}{{ts}}-TECH', technology: 'carrier-pigeon' },
        expected_status: 422, save: { bad_tech_stub: 'id' },
        expect_json: [
          { path: 'error.code', equals: 'validation_failed' },
          { path: 'error.message', equals: 'Check the stub settings: technology (unknown)' },
          { path: 'error.fields.technology', equals: 'unknown' },
        ],
        description: 'a stub with an unknown technology is refused', text: 'Try to create a test stub that receives messages by an unknown means',
        expected: 'It is refused, and the message names the unknown setting.', testData: 'Technology "carrier-pigeon" (not kafka, api, mq or ftp).' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-responders?include=archived', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', exists: true }], expected_body_not_contains: 'TE-FN-A-STUBBAD-{{rand}}{{ts}}',
        description: 'neither refused stub was made', text: 'Look at the list of stubs, archived ones included', expected: 'Neither refused stub is in it.' },
    ],
    cleanupSteps: [...stubCleanup('bad_noname_stub'), ...stubCleanup('bad_tech_stub')],
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'api', 'data-responders', 'test-stubs', 'auth-required', 'validation', 'negative'],
    dataProfile: { profile: 'invalid input', data: 'Two impossible test stubs: one without a name and one with an unknown technology.', source: 'generated at run time' },
    expected: 'Both stubs are refused with their own message and neither is created.',
    atomicityNote: { reason: 'tests-independence', detail: 'Two different refusals of the same create are checked side by side; neither is expected to create a stub, and any that does is removed in cleanup.' },
  },
);

/* ---------------------------------------------------------------------------------------------------------------- */
/* not found                                                                                                         */
/* ---------------------------------------------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-A-MISSING-RECORDS-REPORTED',
  name: 'Asking for a draft, a field rule or a test stub that does not exist says plainly that it is not there',
  objective: 'Ask for a draft, a field rule and a test stub that do not exist, and try to save a draft that does not exist. Confirm each answer says which kind of record is missing, and that the save did not quietly create a new draft.',
  description: 'GET {{api}}/api/v1/drafts/does-not-exist -> 404 not_found "Draft not found"; GET /field-rules/does-not-exist -> 404 "Field rule not found"; GET /data-responders/does-not-exist -> 404 "Data Responder stub not found"; PUT /drafts/does-not-exist (no ?upsert) with a full body -> 404 "Draft not found"; GET /drafts?kind=<run kind> is empty. Nothing is created. Source: modules/drafts.ts readOwn / updateDraft, modules/catalogue.ts getFieldRule, modules/dataResponders.ts getStub.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running and the operator can sign in.',
  steps: [
    LOGIN,
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/drafts/does-not-exist', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Draft not found' }],
      description: 'an unknown draft is reported missing', text: 'Ask for a draft that does not exist', expected: 'The application says there is no such draft.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/field-rules/does-not-exist', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Field rule not found' }],
      description: 'an unknown field rule is reported missing', text: 'Ask for a field rule that does not exist', expected: 'The application says there is no such field rule.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/data-responders/does-not-exist', headers: BEARER, expected_status: 404,
      expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Data Responder stub not found' }],
      description: 'an unknown test stub is reported missing', text: 'Ask for a test stub that does not exist', expected: 'The application says there is no such stub.' },
    { action: 'request', method: 'PUT', url: '{{api}}/api/v1/drafts/does-not-exist', headers: BEARER,
      body: { kind: 'te-fn-a-missing-{{rand}}{{ts}}', name: 'TE-FN-A-MISSING-{{rand}}-{{ts}}', payload: { note: 'should not be saved' } },
      expected_status: 404, expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'Draft not found' }],
      description: 'saving a draft that does not exist is refused', text: 'Try to save changes to a draft that does not exist',
      expected: 'The application says there is no such draft.' },
    { action: 'request', method: 'GET', url: '{{api}}/api/v1/drafts?kind=te-fn-a-missing-{{rand}}{{ts}}', headers: BEARER, expected_status: 200,
      expect_json: [{ path: 'data', max_length: 0 }],
      description: 'the refused save created nothing', text: 'Look at the list of drafts of this run\'s kind', expected: 'The list is empty.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'not-found', 'drafts', 'field-rules', 'data-responders', 'auth-required', 'negative'],
  dataProfile: { profile: 'none (read-only)', data: 'References that do not exist; one refused save whose kind is unique to this run.', source: 'generated at run time' },
  expected: 'Each missing record is reported by kind, and the refused save leaves no draft behind.',
});

/* ---------------------------------------------------------------------------------------------------------------- */
/* API keys: the two refusals no other case checks                                                                   */
/* ---------------------------------------------------------------------------------------------------------------- */

C.push(
  {
    key: 'SB-FN-A-API-KEY-REVOKED-CANNOT-RETURN',
    name: 'A revoked API key cannot be renewed or renamed back into use',
    objective: 'Create an API key for automation, revoke it, then try to give it a new secret and try to rename it. Confirm both are refused, so a revoked key stays out of use, and that its name is unchanged.',
    description: 'POST {{api}}/api/v1/api-keys (201 { data }, id key_ + 20 hex); DELETE /api-keys/{id} answers { data: { revoked: true } }; POST /api-keys/{id}/rotate answers 422 validation_failed "Cannot rotate a revoked API key" (rotateApiKey finds the row, sees revoked_at); PATCH /api-keys/{id} {name} answers 404 not_found "API key not found or already revoked" (updateApiKey only touches unrevoked rows); GET /api-keys still lists it under its original name. Cleanup revokes again (404 accepted) and proves it is revoked. Source: app.ts API key routes, modules/apiKeys.ts.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/api-keys', headers: BEARER,
        body: { name: 'TE-FN-A-KEY-{{rand}}-{{ts}}', notes: 'Made by an automatic check and revoked straight away.' },
        expected_status: 201,
        expect_json: [{ path: 'data.id', matches: '^key_[0-9a-f]{20}$' }, { path: 'data.name', equals: 'TE-FN-A-KEY-{{rand}}-{{ts}}' }, { path: 'data.secret', exists: true }],
        save: { revoked_key_id: 'data.id' },
        description: 'create a case-owned API key', text: 'Create an API key with a name unique to this run', expected: 'The key is created and its secret is shown once.' },
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/api-keys/{{revoked_key_id}}', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data.revoked', equals: true }],
        description: 'revoke the key', text: 'Revoke the key', expected: 'The application confirms the key is revoked.' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/api-keys/{{revoked_key_id}}/rotate', headers: BEARER, expected_status: 422,
        expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Cannot rotate a revoked API key' }],
        expected_body_not_contains: '"secret"',
        description: 'giving the revoked key a new secret is refused', text: 'Try to give the revoked key a new secret',
        expected: 'It is refused, and no new secret is handed out.' },
      { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/api-keys/{{revoked_key_id}}', headers: BEARER,
        body: { name: 'TE-FN-A-KEY-RENAMED-{{rand}}-{{ts}}' }, expected_status: 404,
        expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'API key not found or already revoked' }],
        description: 'renaming the revoked key is refused', text: 'Try to rename the revoked key', expected: 'It is refused: the key is already revoked.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/api-keys', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', some: { id: '{{revoked_key_id}}', name: 'TE-FN-A-KEY-{{rand}}-{{ts}}' } }],
        expected_body_not_contains: 'TE-FN-A-KEY-RENAMED-{{rand}}-{{ts}}',
        description: 'the key keeps its original name', text: 'Look at the list of API keys', expected: 'The revoked key is listed under its original name.' },
    ],
    cleanupSteps: keyCleanup('revoked_key_id'),
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'api', 'api-keys', 'auth-required', 'negative'],
    dataProfile: { profile: 'synthetic', data: 'One API key whose name is unique to this run, revoked at once.', source: 'generated at run time' },
    expected: 'The revoked key can be neither renewed nor renamed and keeps its name.',
  },
);

/* ---------------------------------------------------------------------------------------------------------------- */
/* decision-table export                                                                                             */
/* ---------------------------------------------------------------------------------------------------------------- */

C.push({
  key: 'SB-FN-A-DMN-EXPORT-NAMES-RULE-AND-TEST',
  name: 'A rule condition exports as a decision table that carries the rule name and its test',
  objective: 'Ask the application to turn a simple rule, "the amount is 1000 or more", into a decision table file that other rule tools can import. Confirm the file is in the standard decision table format, carries the rule name with its special characters written safely, and holds the test written out in words.',
  description: 'POST {{api}}/api/v1/dmn/export {name: "TE-FN-A-DMN-<rand> & partners", condition {kind amount_gte, field instdAmt, value 1000}} answers 200 { feel, xml }: feel equals "instdAmt >= 1000" (ruleEngine/feel.ts); xml carries the DMN 1.3 namespace https://www.omg.org/spec/DMN/20191111/MODEL/, name="TE-FN-A-DMN-<rand> &amp; partners" (escapeXml) and <text>instdAmt &gt;= 1000</text>. Nothing is stored. Source: modules/liveOps.ts POST /api/v1/dmn/export, modules/dmnExport.ts.',
  suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The application is running and the operator can sign in.',
  steps: [
    LOGIN,
    { action: 'request', method: 'POST', url: '{{api}}/api/v1/dmn/export', headers: BEARER,
      body: { name: 'TE-FN-A-DMN-{{rand}} & partners', category: 'aml', severity: 'medium', condition: { kind: 'amount_gte', field: 'instdAmt', value: 1000 } },
      expected_status: 200,
      expect_json: [
        { path: 'feel', equals: 'instdAmt >= 1000' },
        { path: 'xml', contains: '<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/"' },
        { path: 'xml', contains: 'name="TE-FN-A-DMN-{{rand}} &amp; partners"' },
        { path: 'xml', contains: '<text>instdAmt &gt;= 1000</text>' },
      ],
      description: 'export the rule as a decision table', text: 'Export the rule "the amount is 1000 or more" as a decision table',
      expected: 'A decision table comes back with the rule name written safely and the test written out.',
      testData: 'Rule name unique to this run containing an ampersand; amount 1000 or more.' },
  ],
  timeoutSeconds: 30,
  tags: ['integration', 'sand-bench', 'api', 'rules', 'dmn', 'export', 'auth-required'],
  dataProfile: { profile: 'synthetic', data: 'One rule condition (amount 1000 or more) and a run-unique name with an ampersand.', source: 'generated at run time' },
  expected: 'The export is a standard decision table with the escaped rule name and the amount test.',
});

export const SB_NEW_API_A_CASES: CaseDef[] = tagSource('sandbench-new-api-a-cases.ts', C);
