/**
 * The API desk (gavriq-api-desk) together with Sand Bench's API access: what the desk sends on to Sand Bench and
 * what Sand Bench answers, the desk's own records and saved requests, and Sand Bench's API keys (created, used,
 * renamed, rotated, narrowed, revoked) and its published API description.
 *
 * What the existing catalogue already holds for this area (not repeated here): the desk's health, readiness and
 * status, its header list, its landing page title, an unknown address, the JSON download, deliveries posted to the
 * desk's inbound and hook addresses and found in its record (sandbench-portal-cases.ts, SB-API-PORTAL-*); Sand Bench
 * delivering to the desk through a saved connection (sandbench-event-roundtrip-cases.ts, sandbench-resilience-cases.ts,
 * sandbench-e2e-journey-cases.ts); one shallow call per Sand Bench route, including the API key routes and the
 * published description (sandbench-api-coverage-cases.ts, generated SB-API-*); the API Keys screen loading
 * (sandbench-e2e-gui-cases.ts). None of them sends anything FROM the desk to Sand Bench, and none creates, uses or
 * revokes an API key.
 *
 * Where each fact was read (product source of the build under test):
 *   - Desk: D:/smchandrupatla/gavriq-api-desk/apps/apidesk/server.mjs (POST /app/send forwards
 *     {channel: kind, systemId "apidesk", systemName "GARVIQ API Desk", headers, payload} to SBE_APP_BASE + path, with
 *     the headers also sent as HTTP headers; answers 200 + forwarded:true when Sand Bench says yes, 202 +
 *     forwarded:false otherwise; the row is recorded either way), apps/apidesk/headers.mjs (API_HEADER_CATALOG, the
 *     standard headers used when none are given; empty values are left out, sent-at is filled with the time),
 *     apps/desks/desk-kernel.mjs (record, filterLedger, /app/templates, /app/retry, /app/duplicate, /app/openapi.json
 *     and its openApiSnippet). compose.yaml: SBE_INBOUND_PATH /api/v1/inbound/events.
 *   - Sand Bench inbound: sbe-local-stack apps/api/src/modules/liveConsole.ts (POST /api/v1/inbound/events answers 202
 *     {accepted:true, event}; event.direction "testhub-to-app"; channel, systemId, systemName, headers, payload echoed),
 *     kernel/publicRoutes.ts (INTEGRATION_ROUTES: open to the simulators without a user in a sandbox classification;
 *     the generated sweep's PUBLIC_INVALID_WRITES shows this deployment accepts it without a user).
 *   - Refusals: app.ts deny-by-default preHandler (401 unauthorized "Authentication required"; a scoped key whose scopes
 *     do not cover the method gets 403 forbidden "API key lacks a scope for this request"), kernel/errors.ts and
 *     app.ts envelope ({error:{code,message,details}}).
 *   - API keys: app.ts routes /api/v1/api-keys (GET, POST 201 {data}, PATCH /:id, DELETE /:id, POST /:id/rotate,
 *     GET /:id/history), the X-Api-Key header read in app.ts; modules/apiKeys.ts (secret "sb_" + 48 hex characters,
 *     returned only on create and rotate; list columns id, name, notes, key_prefix, scopes, created_at, revoked_at,
 *     last_used_at; "Name cannot be empty", "No fields to update", "API key not found or already revoked"; audit actions
 *     api_key.create / api_key.update / api_key.rotate / api_key.revoke); modules/apiKeyScopes.ts (a scoped key may
 *     never create or rotate: "A scoped API key cannot create or rotate API keys; use a session or an unscoped key").
 *   - Published description: app.ts GET /api/v1/openapi.json (public) serving
 *     docs/api/sand-bench-identity-access-admin-api.openapi.json (openapi 3.1.0, title "Sand Bench Identity, Access and
 *     Admin API", /api-keys post operationId createApiKey, 201 "Created key with secret (shown once)").
 *
 * Every API key a case creates is revoked by that case (in its steps or its clean-up). The desk keeps no delete
 * operation for its record or its saved requests, so those entries stay; each is found by a tag unique to the run.
 * Nothing in these cases puts a session or a key into the desk's record.
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

export const SB_NEW_INT_APIDESK_SUITE: SuiteDef = {
  key: 'sb-new-int-apidesk',
  name: 'API desk and API access: sending to Sand Bench, refusals and API keys',
  description:
    'Messages sent from the API desk reach Sand Bench and are recorded by the desk, calls without a valid key are refused, and API keys are shown once, work until revoked and are never shown back.',
  typeKey: 'apiPortalIntegration',
  category: 'qa',
};

const SUITE = 'sb-new-int-apidesk';
const INBOUND = '/api/v1/inbound/events';
const BEARER = { authorization: 'Bearer {{token}}' };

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

const DESK_RECORD_STAYS: NonNullable<CaseDef['atomicityNote']> = {
  reason: 'no-cleanup-endpoint',
  detail: 'The API desk keeps every send in its record and has no delete operation for it; Sand Bench keeps an anonymous inbound message in memory only. Each entry is found by a tag unique to the run.',
};

/** The tag a case writes into what it sends, so it finds its own entry and nobody else's. */
const tagOf = (what: string) => `APIDESK-CHECK-${what}-{{rand}}-{{ts}}`;

/** Ask the API desk to send one message on to Sand Bench's inbound address. */
function deskSendStep(tag: string, opts: { kind?: string; headers?: Record<string, string>; path?: string } = {}) {
  const body: Record<string, unknown> = { path: opts.path || INBOUND, payload: { MsgId: tag, apideskTag: tag } };
  if (opts.kind) body.kind = opts.kind;
  if (opts.headers) body.headers = opts.headers;
  return { action: 'request', method: 'POST', url: '{{apiPortal}}/app/send', body } as const;
}

/**
 * The desk gives the application 2.5 seconds to answer (server.mjs sendToApp); on a busy machine that can run out,
 * and the desk then answers forwarded false. Like the test hub cases in sandbench-cases.ts, the send is repeated
 * until the application's answer arrives. Every attempt is recorded by the desk, so the record check below looks at
 * the newest entry with the tag (the desk puts new entries first) instead of demanding exactly one.
 */
const SEND_RETRY = { timeout_ms: 15000, interval_ms: 2000 } as const;

/** The newest entry with this tag in the desk's record is a send to the given address with the application's answer. */
function deskRecordHasOne(tag: string, path: string, sandBenchStatus: number, expected: string) {
  return {
    action: 'request', method: 'GET', url: `{{apiPortal}}/app/ledger?q=${tag}`, expected_status: 200,
    expect_json: [
      { path: 'data', min_length: 1 },
      { path: 'data.0.direction', equals: 'send' },
      { path: 'data.0.path', equals: path },
      { path: 'data.0.payload.apideskTag', equals: tag },
      { path: 'data.0.result.status', equals: sandBenchStatus },
    ],
    poll: { timeout_ms: 5000, interval_ms: 500 },
    description: 'desk record: the newest entry with this run\'s tag is the send, with the application\'s answer',
    text: 'Search the API desk\'s record for this run\'s tag',
    expected,
  } as const;
}

/** Create an API key owned by the signed-in operator; its name carries this run's tag. */
function createKeyStep(tag: string, scopes?: string[]) {
  const body: Record<string, unknown> = { name: tag, notes: 'Made by an automatic check and revoked when the check ends.' };
  if (scopes) body.scopes = scopes;
  return {
    action: 'request', method: 'POST', url: '{{api}}/api/v1/api-keys', headers: BEARER, body,
    expected_status: 201,
    expect_json: [
      { path: 'data.id', matches: '^key_[0-9a-f]{20}$' },
      { path: 'data.name', equals: tag },
      { path: 'data.secret', matches: '^sb_[0-9a-f]{48}$' },
      ...(scopes ? [{ path: 'data.scopes', min_length: scopes.length, max_length: scopes.length }, { path: 'data.scopes.0', equals: scopes[0] }] : []),
    ],
    save: { key_id: 'data.id', key_secret: 'data.secret' },
    description: scopes ? `create a case-owned API key limited to ${scopes.join(', ')}` : 'create a case-owned API key',
    text: scopes ? 'Create an API key for this test that may only do a limited set of things' : 'Create an API key for this test',
    expected: 'The key is created and its secret is shown, this one time.',
    testData: 'A key name unique to this run.',
  } as const;
}

/** Revoke the case's key (already revoked is fine), then prove it is revoked. */
const REVOKE_KEY_CLEANUP = [
  { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/api-keys/{{key_id}}', headers: BEARER,
    skip_if_missing: ['key_id'], expected_status: [200, 404],
    description: 'revoke the case-owned API key',
    text: 'Revoke the API key this test created', expected: 'The key is revoked, or was already revoked.' },
  { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/api-keys/{{key_id}}', headers: BEARER,
    skip_if_missing: ['key_id'], expected_status: 404,
    expect_json: [{ path: 'error.message', equals: 'API key not found or already revoked' }],
    description: 'a second revoke reports the key is already revoked',
    text: 'Try to revoke the same key once more', expected: 'The application reports the key is already revoked.' },
];

const KEY_DATA = { profile: 'synthetic', data: 'One API key with a name unique to this run; it is revoked before the case ends.', source: 'generated at run time' };

const C: CaseDef[] = [
  /* ----------------------------------------------------------------------- */
  /* Sending from the API desk to Sand Bench                                  */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-NEW-INT-APIDESK-SEND-REACHES-SAND-BENCH',
    name: 'A message sent from the API desk is accepted by Sand Bench and recorded by the desk',
    objective: 'Send one message from the API desk to Sand Bench and confirm Sand Bench accepts it, names the desk as the sender and keeps the content unchanged, and that the desk records the send together with Sand Bench\'s answer.',
    description: `POST {{apiPortal}}/app/send {path:"${INBOUND}", headers:{"x-sandbench-message-id":<tag>}, payload:{MsgId:<tag>, apideskTag:<tag>}} (kind left out, so "event"). The desk forwards it to Sand Bench and answers 200 with forwarded true, direction send, and result {ok:true, status:202, via:"app", body:{accepted:true, event}}; the event has systemId "apidesk", systemName "GARVIQ API Desk", channel "event", direction "testhub-to-app", the tag in payload and in headers. GET {{apiPortal}}/app/ledger?q=<tag> then has, as its newest row with the tag, a send whose result.status is 202 (the send is repeated for up to 15 s when the desk's 2.5 s wait for the application runs out, and every attempt is recorded) (server.mjs /app/send and sendToApp; liveConsole.ts POST ${INBOUND}).`,
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application and the API desk are running, and the desk is set up to reach the application (its status shows the application as up).',
    steps: [
      { ...deskSendStep(tagOf('SEND'), { headers: { 'x-sandbench-message-id': tagOf('SEND') } }),
        expected_status: 200, poll: SEND_RETRY,
        expect_json: [
          { path: 'forwarded', equals: true },
          { path: 'direction', equals: 'send' },
          { path: 'path', equals: INBOUND },
          { path: 'result.ok', equals: true },
          { path: 'result.status', equals: 202 },
          { path: 'result.via', equals: 'app' },
          { path: 'result.body.accepted', equals: true },
          { path: 'result.body.event.systemId', equals: 'apidesk' },
          { path: 'result.body.event.systemName', equals: 'GARVIQ API Desk' },
          { path: 'result.body.event.channel', equals: 'event' },
          { path: 'result.body.event.direction', equals: 'testhub-to-app' },
          { path: 'result.body.event.payload.apideskTag', equals: tagOf('SEND') },
          { path: 'result.body.event.headers.x-sandbench-message-id', equals: tagOf('SEND') },
        ],
        description: 'desk send: forwarded, and Sand Bench accepted it as coming from the API desk',
        text: 'Ask the API desk to send one message, carrying a tag unique to this run, to the application\'s inbound address',
        expected: 'The desk reports the message was passed on; the application\'s answer says it was accepted, names the API desk as the sender and repeats the content and the message reference unchanged.',
        testData: 'One small payment-like message whose reference and content carry a tag unique to this run.' },
      deskRecordHasOne(tagOf('SEND'), INBOUND, 202, 'The newest entry with the tag is a send to the application\'s inbound address, with the application\'s acceptance stored next to it.'),
    ],
    atomicityNote: DESK_RECORD_STAYS,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'portal', 'api-desk'],
    dataProfile: { profile: 'synthetic', data: 'One small message with a tag unique to this run.', source: 'generated at run time' },
    expected: 'Sand Bench accepts the message from the API desk unchanged, and the desk records the send with that acceptance.',
    commonFailureCauses: 'The API desk is pointed at the wrong application address (its status shows the application as down), or the application refuses messages that come without a user because it is not running as a test deployment.',
  },
  {
    key: 'SB-NEW-INT-APIDESK-SEND-STANDARD-HEADERS',
    name: 'When no headers are given, the API desk sends its standard set and Sand Bench receives them',
    objective: 'Send a message from the API desk without giving any headers and confirm the desk fills in its standard set of sender details, which Sand Bench receives: who sent it, from what kind of client, for which purpose, from which country and when.',
    description: `POST {{apiPortal}}/app/send {path:"${INBOUND}", payload:{MsgId:<tag>, apideskTag:<tag>}} with no headers: the desk uses API_HEADER_CATALOG (headers.mjs). Empty values are left out (x-forwarded-for) and x-sandbench-sent-at is filled with the current time. The answer (200, forwarded true) shows result.body.event.headers from Sand Bench with x-sandbench-origin "api", x-sandbench-actor "apidesk", x-sandbench-device-type "http-client", x-sandbench-context "apidesk-send", x-sandbench-geo-country "AU", x-sandbench-message-id "API-001", user-agent "GARVIQ-API-Desk/1.0", x-sandbench-sent-at present, x-forwarded-for absent. The newest row with the tag in the desk's record is that send (repeated for up to 15 s if the desk's 2.5 s wait runs out).`,
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application and the API desk are running, and the desk is set up to reach the application.',
    steps: [
      { ...deskSendStep(tagOf('HDR')),
        expected_status: 200, poll: SEND_RETRY,
        expect_json: [
          { path: 'forwarded', equals: true },
          { path: 'result.status', equals: 202 },
          { path: 'result.body.event.payload.apideskTag', equals: tagOf('HDR') },
          { path: 'result.body.event.headers.x-sandbench-origin', equals: 'api' },
          { path: 'result.body.event.headers.x-sandbench-actor', equals: 'apidesk' },
          { path: 'result.body.event.headers.x-sandbench-device-type', equals: 'http-client' },
          { path: 'result.body.event.headers.x-sandbench-context', equals: 'apidesk-send' },
          { path: 'result.body.event.headers.x-sandbench-geo-country', equals: 'AU' },
          { path: 'result.body.event.headers.x-sandbench-message-id', equals: 'API-001' },
          { path: 'result.body.event.headers.user-agent', equals: 'GARVIQ-API-Desk/1.0' },
          { path: 'result.body.event.headers.x-sandbench-sent-at', exists: true },
          { path: 'result.body.event.headers.x-forwarded-for', exists: false },
        ],
        description: 'desk send without headers: Sand Bench receives the desk\'s standard header set',
        text: 'Ask the API desk to send one message to the application without giving any headers',
        expected: 'The application receives the desk\'s standard sender details: the API as origin, the desk as sender, a program as the kind of client, the desk\'s send screen as purpose, Australia as country, a default message reference and the desk\'s name as client, with the sending time filled in and the empty "original address" detail left out.',
        testData: 'One small message with a tag unique to this run; no headers.' },
      deskRecordHasOne(tagOf('HDR'), INBOUND, 202, 'The newest entry with the tag is this run\'s message, with the application\'s acceptance.'),
    ],
    atomicityNote: DESK_RECORD_STAYS,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'portal', 'api-desk', 'headers'],
    dataProfile: { profile: 'synthetic', data: 'One small message with a tag unique to this run; no headers.', source: 'generated at run time' },
    expected: 'The standard sender details arrive at Sand Bench; empty ones are left out and the time is filled in.',
    commonFailureCauses: 'The API desk is pointed at the wrong application address, or its standard header list was changed.',
  },
  {
    key: 'SB-NEW-INT-APIDESK-SEND-TEST-MESSAGE-KIND',
    name: 'A test message chosen on the API desk reaches Sand Bench as a test message',
    objective: 'Choose "Test message" as the kind on the API desk, send, and confirm Sand Bench files what it received as a test message rather than as an ordinary event, so the choice a person makes on the desk is kept.',
    description: `POST {{apiPortal}}/app/send {kind:"test-message", path:"${INBOUND}", headers:{"x-sandbench-message-id":<tag>}, payload:{MsgId:<tag>, apideskTag:<tag>}}. The desk sends channel = kind (index.html select #kind offers "event" and "test-message"), so Sand Bench's event in result.body.event has channel "test-message" and systemId "apidesk". The newest row with the tag in the desk's record is that send (repeated for up to 15 s if the desk's 2.5 s wait runs out).`,
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application and the API desk are running, and the desk is set up to reach the application.',
    steps: [
      { ...deskSendStep(tagOf('KIND'), { kind: 'test-message', headers: { 'x-sandbench-message-id': tagOf('KIND') } }),
        expected_status: 200, poll: SEND_RETRY,
        expect_json: [
          { path: 'forwarded', equals: true },
          { path: 'result.status', equals: 202 },
          { path: 'result.body.accepted', equals: true },
          { path: 'result.body.event.channel', equals: 'test-message' },
          { path: 'result.body.event.systemId', equals: 'apidesk' },
          { path: 'result.body.event.payload.apideskTag', equals: tagOf('KIND') },
        ],
        description: 'desk send of kind test-message: Sand Bench files it as a test message',
        text: 'On the API desk, choose the kind "Test message" and send one message to the application',
        expected: 'The application accepts it and files it as a test message from the API desk.',
        testData: 'One small message with a tag unique to this run; kind "Test message".' },
      deskRecordHasOne(tagOf('KIND'), INBOUND, 202, 'The newest entry with the tag is this run\'s message.'),
    ],
    atomicityNote: DESK_RECORD_STAYS,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'portal', 'api-desk'],
    dataProfile: { profile: 'synthetic', data: 'One small message with a tag unique to this run.', source: 'generated at run time' },
    expected: 'Sand Bench files the message as a test message from the API desk.',
    commonFailureCauses: 'The API desk is pointed at the wrong application address.',
  },
  {
    key: 'SB-NEW-INT-APIDESK-SEND-REFUSED-WITHOUT-KEY',
    name: 'A call from the API desk to a protected Sand Bench address is refused and the desk records the refusal',
    objective: 'Use the API desk to call an address of Sand Bench that needs a signed-in user or an API key, without either, and confirm Sand Bench refuses it, the desk says the message was not passed on, and the desk still records the attempt with the refusal.',
    description: 'POST {{apiPortal}}/app/send {path:"/api/v1/api-keys", headers:{"x-sandbench-message-id":<tag>}, payload:{…tag}} with no session and no key. Sand Bench\'s deny-by-default check (app.ts preHandler) answers 401 {error:{code:"unauthorized", message:"Authentication required"}} before the route runs, so no key is created. The desk answers 202 with forwarded false and result {ok:false, status:401, body:<that error>} and records the row anyway (server.mjs /app/send). GET {{apiPortal}}/app/ledger?q=<tag> has, as its newest row with the tag, a send with result.status 401 (repeated for up to 15 s if the desk\'s 2.5 s wait runs out).',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application and the API desk are running, and the desk is set up to reach the application.',
    steps: [
      { ...deskSendStep(tagOf('NOKEY'), { path: '/api/v1/api-keys', headers: { 'x-sandbench-message-id': tagOf('NOKEY') } }),
        expected_status: 202, poll: SEND_RETRY,
        expect_json: [
          { path: 'forwarded', equals: false },
          { path: 'direction', equals: 'send' },
          { path: 'path', equals: '/api/v1/api-keys' },
          { path: 'result.ok', equals: false },
          { path: 'result.status', equals: 401 },
          { path: 'result.body.error.code', equals: 'unauthorized' },
          { path: 'result.body.error.message', equals: 'Authentication required' },
        ],
        expected_body_not_contains: '"secret"',
        description: 'desk send to the API key address without a key: refused, not forwarded',
        text: 'Ask the API desk to send a request to the application\'s API key address, without signing in and without a key',
        expected: 'The desk reports the request was not passed on: the application refused it because nobody signed in, and no key secret appears in the answer.',
        testData: 'One small message with a tag unique to this run; no session, no key.' },
      deskRecordHasOne(tagOf('NOKEY'), '/api/v1/api-keys', 401, 'The newest entry with the tag is the attempt, with the application\'s refusal stored next to it.'),
    ],
    atomicityNote: DESK_RECORD_STAYS,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'portal', 'api-desk', 'negative', 'api-keys'],
    dataProfile: { profile: 'synthetic', data: 'One small message with a tag unique to this run.', source: 'generated at run time' },
    expected: 'Sand Bench refuses the unauthenticated call, the desk reports it was not passed on and records the attempt with the refusal.',
    commonFailureCauses: 'The API desk cannot reach the application at all (the answer then has no status from the application), or the application lets anonymous callers reach the API key address.',
  },

  /* ----------------------------------------------------------------------- */
  /* The desk's own records and saved requests                                */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-NEW-INT-APIDESK-SEND-AGAIN-AND-COPY',
    name: 'An earlier send on the API desk can be offered again and copied into a new draft',
    objective: 'Send one message from the API desk, then ask the desk to offer that same send again and to copy it into a new draft, and confirm both give back the same address, content and message reference, so a person can repeat or adjust an earlier call.',
    description: `POST {{apiPortal}}/app/send (tagged, path ${INBOUND}) answers 200 (forwarded) or 202 (the application did not answer in time) with the stored row either way; its id (ROW-…) is kept. POST {{apiPortal}}/app/retry {id} answers 200 {replay:true, row} with the same id, path and payload; POST {{apiPortal}}/app/duplicate {id} answers 200 {draft:{payload, headers, path}} with the same content (desk-kernel.mjs handleEnterprise). Neither sends anything.`,
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application and the API desk are running, and the desk is set up to reach the application.',
    steps: [
      { ...deskSendStep(tagOf('AGAIN'), { headers: { 'x-sandbench-message-id': tagOf('AGAIN') } }),
        expected_status: [200, 202],
        expect_json: [{ path: 'id', matches: '^ROW-' }, { path: 'direction', equals: 'send' }, { path: 'path', equals: INBOUND }, { path: 'payload.apideskTag', equals: tagOf('AGAIN') }],
        save: { desk_row_id: 'id' },
        description: 'desk send: the stored entry and its identity',
        text: 'Ask the API desk to send one message, carrying a tag unique to this run, to the application',
        expected: 'The desk shows the entry it stored for this send (whether or not the application answered in time).',
        testData: 'One small message with a tag unique to this run.' },
      { action: 'request', method: 'POST', url: '{{apiPortal}}/app/retry', body: { id: '{{desk_row_id}}' }, expected_status: 200,
        expect_json: [
          { path: 'replay', equals: true },
          { path: 'row.id', equals: '{{desk_row_id}}' },
          { path: 'row.path', equals: INBOUND },
          { path: 'row.payload.apideskTag', equals: tagOf('AGAIN') },
        ],
        description: 'desk retry: the earlier send is found and offered again',
        text: 'Ask the desk to offer that send again',
        expected: 'The desk finds the earlier send and offers it with the same address and content.' },
      { action: 'request', method: 'POST', url: '{{apiPortal}}/app/duplicate', body: { id: '{{desk_row_id}}' }, expected_status: 200,
        expect_json: [
          { path: 'draft.path', equals: INBOUND },
          { path: 'draft.payload.apideskTag', equals: tagOf('AGAIN') },
          { path: 'draft.headers.x-sandbench-message-id', equals: tagOf('AGAIN') },
        ],
        description: 'desk duplicate: a new draft with the same address, content and reference',
        text: 'Ask the desk to copy that send into a new draft',
        expected: 'The draft has the same address, content and message reference as the earlier send.' },
    ],
    atomicityNote: DESK_RECORD_STAYS,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'portal', 'api-desk', 'replay'],
    dataProfile: { profile: 'synthetic', data: 'One small message with a tag unique to this run.', source: 'generated at run time' },
    expected: 'The earlier send is offered again and copied into a draft, both unchanged.',
    commonFailureCauses: 'The API desk was restarted between the send and the request to repeat it (the desk keeps entry identities in memory).',
  },
  {
    key: 'SB-NEW-INT-APIDESK-SEND-AGAIN-UNKNOWN-REFUSED',
    name: 'The API desk refuses to repeat or copy a send it never made',
    objective: 'Ask the API desk to repeat, and to copy, a send under a reference it has never seen, and confirm it says plainly that there is no such entry instead of making something up.',
    description: 'POST {{apiPortal}}/app/retry {id:<an id unique to this run>} and POST {{apiPortal}}/app/duplicate {id:<the same>} each answer 404 {error:"row not found"} (desk-kernel.mjs handleEnterprise). Nothing is sent or stored.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'The API desk is running.',
    steps: [
      { action: 'request', method: 'POST', url: '{{apiPortal}}/app/retry', body: { id: tagOf('NO-ENTRY') }, expected_status: 404,
        expect_json: [{ path: 'error', equals: 'row not found' }, { path: 'replay', exists: false }],
        description: 'desk retry of an unknown entry: refused',
        text: 'Ask the API desk to repeat a send under a reference it has never seen',
        expected: 'The desk reports that there is no such entry.',
        testData: 'A reference unique to this run that the desk has never stored.' },
      { action: 'request', method: 'POST', url: '{{apiPortal}}/app/duplicate', body: { id: tagOf('NO-ENTRY') }, expected_status: 404,
        expect_json: [{ path: 'error', equals: 'row not found' }, { path: 'draft', exists: false }],
        description: 'desk duplicate of an unknown entry: refused',
        text: 'Ask the desk to copy a send under the same unknown reference',
        expected: 'The desk reports that there is no such entry and gives no draft.' },
    ],
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'portal', 'api-desk', 'negative'],
    dataProfile: { profile: 'synthetic', data: 'A reference unique to this run that matches nothing.', source: 'generated at run time' },
    expected: 'Both requests are refused with "row not found".',
  },
  {
    key: 'SB-NEW-INT-APIDESK-SAVED-REQUEST-LISTED',
    name: 'A request saved on the API desk is listed with its name and headers',
    objective: 'Save a request on the API desk under a name unique to this run, with one header, and confirm the desk lists it among its saved requests with that name and header, so a person can reuse it later.',
    description: 'POST {{apiPortal}}/app/templates {name:<tag>, headers:[{name:"x-sandbench-message-id", value:<tag>}]} answers 201 {id:"TPL-…", name, headers}; GET {{apiPortal}}/app/templates lists an entry with that id and name (desk-kernel.mjs handleEnterprise). The desk has no delete operation for saved requests, so the entry stays in the desk\'s memory until it restarts.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The API desk is running.',
    steps: [
      { action: 'request', method: 'POST', url: '{{apiPortal}}/app/templates',
        body: { name: tagOf('SAVED'), headers: [{ name: 'x-sandbench-message-id', value: tagOf('SAVED') }] },
        expected_status: 201,
        expect_json: [
          { path: 'id', matches: '^TPL-' },
          { path: 'name', equals: tagOf('SAVED') },
          { path: 'headers', min_length: 1, max_length: 1 },
          { path: 'headers.0.value', equals: tagOf('SAVED') },
        ],
        save: { desk_template_id: 'id' },
        description: 'desk saves the request under its name',
        text: 'Save a request on the API desk under a name unique to this run, with one header',
        expected: 'The desk saves it and gives it an identity.',
        testData: 'A saved-request name unique to this run and one message-reference header.' },
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/templates', expected_status: 200,
        expect_json: [{ path: 'data', some: { id: '{{desk_template_id}}', name: tagOf('SAVED') } }],
        expected_body_contains: tagOf('SAVED'),
        description: 'desk lists the saved request',
        text: 'Open the list of saved requests on the desk',
        expected: 'The list holds the request just saved, under its name.' },
    ],
    atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'The API desk offers no way to delete a saved request; the entry carries a name unique to the run and lives in the desk\'s memory only, until the desk restarts.' },
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'portal', 'api-desk', 'saved-requests'],
    dataProfile: { profile: 'synthetic', data: 'One saved request with a name unique to this run.', source: 'generated at run time' },
    expected: 'The saved request is listed with its name.',
  },
  {
    key: 'SB-NEW-INT-APIDESK-DESK-DESCRIBES-ITSELF',
    name: 'The API desk publishes a short description of its own addresses',
    objective: 'Read the API desk\'s own published description and confirm it names the desk and lists its health check, its address for receiving messages and its address for sending one, so another tool can learn how to talk to it.',
    description: 'GET {{apiPortal}}/app/openapi.json answers 200 with openapi "3.0.3", info.title "GARVIQ API Desk", info.version "1.1.0", and paths /health (get, "Liveness"), /hook (post, "Inbound capture") and /app/send (post, "Send a message") (desk-kernel.mjs openApiSnippet).',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'The API desk is running.',
    steps: [
      { action: 'request', method: 'GET', url: '{{apiPortal}}/app/openapi.json', expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        expect_json: [
          { path: 'openapi', equals: '3.0.3' },
          { path: 'info.title', equals: 'GARVIQ API Desk' },
          { path: 'info.version', equals: '1.1.0' },
          { path: 'paths./health.get.summary', equals: 'Liveness' },
          { path: 'paths./hook.post.summary', equals: 'Inbound capture' },
          { path: 'paths./app/send.post.summary', equals: 'Send a message' },
        ],
        description: 'desk description: names the desk and its three addresses',
        text: 'Open the API desk\'s published description of itself',
        expected: 'It names the API desk and describes its health check, its receiving address and its sending address.' },
    ],
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API desk', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'portal', 'api-desk', 'api-description'],
    dataProfile: { profile: 'none (read-only)', data: 'No input data.', source: 'n/a' },
    expected: 'The description names the desk and its health, receive and send addresses.',
  },

  /* ----------------------------------------------------------------------- */
  /* Sand Bench's published API description                                   */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-NEW-INT-APIDESK-PUBLISHED-DESCRIPTION-API-KEYS',
    name: 'Sand Bench\'s published API description explains API keys and says the secret is shown once',
    objective: 'Without signing in, read the API description Sand Bench publishes for other systems and confirm it describes creating, listing and updating API keys, and tells the reader that a new key\'s secret is shown only once.',
    description: 'GET {{api}}/api/v1/openapi.json with no session (PUBLIC_API_ROUTES) answers 200 with docs/api/sand-bench-identity-access-admin-api.openapi.json: openapi "3.1.0", info.title "Sand Bench Identity, Access and Admin API", servers.0.url "/api/v1", paths./api-keys.get.operationId "listApiKeys", paths./api-keys.post.operationId "createApiKey" whose 201 description contains "shown once", paths./api-keys/{id}.patch.operationId "updateApiKey", components.securitySchemes.sessionCookie.in "cookie".',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application is running. No sign-in is needed: the description is public.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/openapi.json', expected_status: 200,
        expect_json: [
          { path: 'openapi', equals: '3.1.0' },
          { path: 'info.title', equals: 'Sand Bench Identity, Access and Admin API' },
          { path: 'servers.0.url', equals: '/api/v1' },
          { path: 'paths./api-keys.get.operationId', equals: 'listApiKeys' },
          { path: 'paths./api-keys.post.operationId', equals: 'createApiKey' },
          { path: 'paths./api-keys.post.responses.201.description', contains: 'shown once' },
          { path: 'paths./api-keys/{id}.patch.operationId', equals: 'updateApiKey' },
          { path: 'components.securitySchemes.sessionCookie.in', equals: 'cookie' },
        ],
        description: 'published description: the API key operations, and the secret is shown once',
        text: 'Without signing in, open the API description the application publishes',
        expected: 'It describes listing, creating and updating API keys, and says a new key\'s secret is shown once.' },
    ],
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API description', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'api-description', 'api-keys'],
    dataProfile: { profile: 'none (read-only)', data: 'No input data; read without signing in.', source: 'n/a' },
    expected: 'The public description covers the API key operations and the one-time secret.',
  },

  /* ----------------------------------------------------------------------- */
  /* Sand Bench API keys                                                      */
  /* ----------------------------------------------------------------------- */
  {
    key: 'SB-NEW-INT-APIDESK-KEY-SECRET-SHOWN-ONCE',
    name: 'A new API key\'s secret is shown when it is created and never shown back afterwards',
    objective: 'Create an API key and confirm its secret is shown in the answer to the creation, then confirm that neither the list of keys nor the key\'s history ever shows that secret again, only the key\'s name and a short start of it.',
    description: 'As the operator: POST {{api}}/api/v1/api-keys {name:<tag>, notes} answers 201 {data:{id:"key_…", name, secret:"sb_"+48 hex}}. GET /api/v1/api-keys lists an entry with that id and name and a key_prefix, and its text contains neither the secret nor the stored fingerprint field (key_hash). GET /api/v1/api-keys/{id}/history holds an api_key.create entry and does not contain the secret (apiKeys.ts listApiKeys columns, API_KEY_HISTORY_DETAIL_FIELDS allow-list). Clean-up revokes the key and checks a second revoke reports it already revoked.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'critical', priority: 'p1',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      API_LOGIN,
      createKeyStep(tagOf('ONCE')),
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/api-keys', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', some: { id: '{{key_id}}', name: tagOf('ONCE') } }],
        expected_body_not_contains: '{{key_secret}}',
        description: 'key list: the new key is listed, its secret is not',
        text: 'Open the list of API keys',
        expected: 'The new key is listed by name, and its secret does not appear anywhere in the list.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/api-keys', headers: BEARER, expected_status: 200,
        expected_body_contains: '"key_prefix"',
        expected_body_not_contains: '"key_hash"',
        description: 'key list: only a short start of each key, never its stored fingerprint',
        text: 'Look at what the list shows about each key',
        expected: 'Each key is shown by a short start of its secret only; the stored fingerprint of the secret is not shown.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/api-keys/{{key_id}}/history', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', some: { action: 'api_key.create' } }],
        expected_body_not_contains: '{{key_secret}}',
        description: 'key history: the creation is recorded, the secret is not',
        text: 'Open the history of the new key',
        expected: 'The history records that the key was created, and the secret does not appear in it.' },
    ],
    cleanupSteps: REVOKE_KEY_CLEANUP,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API keys', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'api-keys', 'auth-required', 'secrets'],
    dataProfile: KEY_DATA,
    expected: 'The secret appears once, at creation, and never in the list or the history.',
    commonFailureCauses: 'The application has no database attached (API keys then cannot be created).',
  },
  {
    key: 'SB-NEW-INT-APIDESK-KEY-WORKS-UNTIL-REVOKED',
    name: 'An API key lets a program in until it is revoked, and is refused at once afterwards',
    objective: 'Create an API key, confirm a program presenting it is let in without any sign-in, then revoke the key and confirm the very next call with it is refused, so a revoked key stops working at once.',
    description: 'As the operator: POST /api/v1/api-keys answers 201 with the secret. GET {{api}}/api/v1/api-keys with only the header X-Api-Key: <secret> (no session) answers 200 and lists the key itself (an unscoped key acts as its owner). DELETE /api/v1/api-keys/{id} with the session answers 200 {data:{revoked:true}}. The same GET with the key then answers 401 {error:{code:"unauthorized", message:"Authentication required"}} (verifyApiKey ignores revoked keys; deny-by-default). Clean-up re-revokes (already revoked is fine) and checks the second revoke is reported as already revoked.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'critical', priority: 'p1',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      API_LOGIN,
      createKeyStep(tagOf('REVOKE')),
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/api-keys', headers: { 'x-api-key': '{{key_secret}}' }, expected_status: 200,
        expect_json: [{ path: 'data', some: { id: '{{key_id}}', name: tagOf('REVOKE') } }],
        description: 'call with the key only: let in, as the key\'s owner',
        text: 'Call the application presenting only the new key, without signing in',
        expected: 'The call is let in and lists the key itself, as its owner would see it.' },
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/api-keys/{{key_id}}', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data.revoked', equals: true }],
        description: 'revoke the key',
        text: 'Revoke the key',
        expected: 'The application confirms the key is revoked.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/api-keys', headers: { 'x-api-key': '{{key_secret}}' }, expected_status: 401,
        expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'data', exists: false }],
        description: 'the same call with the revoked key: refused',
        text: 'Make the same call with the revoked key',
        expected: 'The call is refused because nobody is signed in, and no keys are listed.' },
    ],
    cleanupSteps: REVOKE_KEY_CLEANUP,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API keys', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'api-keys', 'auth-required', 'negative'],
    dataProfile: KEY_DATA,
    expected: 'The key works before it is revoked and is refused straight after.',
    commonFailureCauses: 'The application has no database attached, or the operator\'s membership is not active (a key then never lets anyone in).',
  },
  {
    key: 'SB-NEW-INT-APIDESK-KEY-ROTATE-OLD-SECRET-STOPS',
    name: 'Rotating an API key gives a new secret and the old secret stops working',
    objective: 'Create an API key, rotate it (swap its secret for a new one while keeping the key), and confirm a new secret is shown once, the old secret is refused straight away, the new one is let in, and the key\'s history records the rotation without showing either secret.',
    description: 'As the operator: POST /api/v1/api-keys (201, secret A). POST /api/v1/api-keys/{id}/rotate answers 200 {data:{id, secret B "sb_"+48 hex}}. GET /api/v1/api-keys with X-Api-Key A answers 401 unauthorized; with X-Api-Key B answers 200 and lists the key. GET /api/v1/api-keys/{id}/history holds api_key.rotate and contains neither secret (apiKeys.ts rotateApiKey). Clean-up revokes the key.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      API_LOGIN,
      createKeyStep(tagOf('ROTATE')),
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/api-keys/{{key_id}}/rotate', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data.id', equals: '{{key_id}}' }, { path: 'data.name', equals: tagOf('ROTATE') }, { path: 'data.secret', matches: '^sb_[0-9a-f]{48}$' }],
        expected_body_not_contains: '{{key_secret}}',
        save: { new_key_secret: 'data.secret' },
        description: 'rotate the key: a new secret, shown once',
        text: 'Rotate the key',
        expected: 'The same key gets a new secret, shown in this answer, which is not the old one.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/api-keys', headers: { 'x-api-key': '{{key_secret}}' }, expected_status: 401,
        expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'data', exists: false }],
        description: 'the old secret: refused',
        text: 'Call the application with the old secret',
        expected: 'The call is refused.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/api-keys', headers: { 'x-api-key': '{{new_key_secret}}' }, expected_status: 200,
        expect_json: [{ path: 'data', some: { id: '{{key_id}}' } }],
        description: 'the new secret: let in',
        text: 'Call the application with the new secret',
        expected: 'The call is let in and lists the key.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/api-keys/{{key_id}}/history', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', some: { action: 'api_key.rotate' } }, { path: 'data', some: { action: 'api_key.create' } }],
        expected_body_not_contains: '{{new_key_secret}}',
        description: 'key history: creation and rotation recorded, no secret',
        text: 'Open the history of the key',
        expected: 'The history records the creation and the rotation, and does not show the new secret.' },
    ],
    cleanupSteps: REVOKE_KEY_CLEANUP,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API keys', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'api-keys', 'auth-required', 'negative'],
    dataProfile: KEY_DATA,
    expected: 'After rotation only the new secret works, and neither secret appears in the history.',
    commonFailureCauses: 'The application has no database attached.',
  },
  {
    key: 'SB-NEW-INT-APIDESK-KEY-RENAME-KEEPS-SECRET',
    name: 'An API key can be renamed without changing its secret, and an empty name is refused',
    objective: 'Rename an API key and confirm the new name is kept and the same secret still works, and that a blank name, or a change that changes nothing, is refused with a clear message.',
    description: 'As the operator: POST /api/v1/api-keys (201). PATCH /api/v1/api-keys/{id} {name:<tag>-RENAMED} answers 200 {data:{id, name}}. PATCH {name:"   "} answers 422 validation_failed "Name cannot be empty"; PATCH {} answers 422 "No fields to update" (apiKeys.ts updateApiKey). GET /api/v1/api-keys with X-Api-Key <the original secret> answers 200 and lists the key under its new name. Clean-up revokes the key.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      API_LOGIN,
      createKeyStep(tagOf('RENAME')),
      { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/api-keys/{{key_id}}', headers: BEARER, body: { name: `${tagOf('RENAME')}-RENAMED` }, expected_status: 200,
        expect_json: [{ path: 'data.id', equals: '{{key_id}}' }, { path: 'data.name', equals: `${tagOf('RENAME')}-RENAMED` }],
        expected_body_not_contains: '"secret"',
        description: 'rename the key: new name kept, no secret in the answer',
        text: 'Give the key a new name',
        expected: 'The key carries the new name, and the answer shows no secret.',
        testData: 'The run\'s key name with "-RENAMED" added.' },
      { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/api-keys/{{key_id}}', headers: BEARER, body: { name: '   ' }, expected_status: 422,
        expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'Name cannot be empty' }],
        description: 'a blank name: refused',
        text: 'Try to give the key a name made only of spaces',
        expected: 'The change is refused with the message "Name cannot be empty".',
        testData: 'A name of three spaces.' },
      { action: 'request', method: 'PATCH', url: '{{api}}/api/v1/api-keys/{{key_id}}', headers: BEARER, body: {}, expected_status: 422,
        expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'No fields to update' }],
        description: 'a change with nothing in it: refused',
        text: 'Send a change that contains nothing to change',
        expected: 'The change is refused with the message "No fields to update".',
        testData: 'An empty change.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/api-keys', headers: { 'x-api-key': '{{key_secret}}' }, expected_status: 200,
        expect_json: [{ path: 'data', some: { id: '{{key_id}}', name: `${tagOf('RENAME')}-RENAMED` } }],
        description: 'the original secret still works, and the key has the new name',
        text: 'Call the application with the key\'s original secret',
        expected: 'The call is let in, and the key is listed under its new name.' },
    ],
    cleanupSteps: REVOKE_KEY_CLEANUP,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API keys', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'api-keys', 'auth-required', 'negative', 'validation'],
    dataProfile: KEY_DATA,
    expected: 'The rename is kept, the secret is unchanged, and blank or empty changes are refused with clear messages.',
    commonFailureCauses: 'The application has no database attached.',
  },
  {
    key: 'SB-NEW-INT-APIDESK-KEY-LIMITED-CANNOT-MAKE-KEYS',
    name: 'A limited API key cannot be used to make a new API key',
    objective: 'Create an API key that may only read results, then try to use it to make another key, and confirm Sand Bench refuses with a clear message, so a limited key can never hand out a broader one.',
    description: 'As the operator: POST /api/v1/api-keys {name:<tag>, scopes:["results:read"]} answers 201 with data.scopes ["results:read"]. POST {{api}}/api/v1/api-keys {name:<tag>-CHILD} with only X-Api-Key: <that secret> passes the scope check of the deny-by-default hook (a resource:action scope), then answers 403 {error:{code:"forbidden", message:"A scoped API key cannot create or rotate API keys; use a session or an unscoped key"}} (apiKeyScopes.ts assertApiKeyManagement, KAN-2350). The session\'s key list then holds no key named <tag>-CHILD. Clean-up revokes the first key.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'critical', priority: 'p1',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      API_LOGIN,
      createKeyStep(tagOf('LIMITED'), ['results:read']),
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/api-keys', headers: { 'x-api-key': '{{key_secret}}' }, body: { name: `${tagOf('LIMITED')}-CHILD` }, expected_status: 403,
        expect_json: [
          { path: 'error.code', equals: 'forbidden' },
          { path: 'error.message', equals: 'A scoped API key cannot create or rotate API keys; use a session or an unscoped key' },
          { path: 'data', exists: false },
        ],
        description: 'a limited key tries to make a key: refused',
        text: 'Presenting only the limited key, try to create another API key',
        expected: 'The application refuses and says a limited key cannot create or rotate keys.',
        testData: 'A second key name: the run\'s key name with "-CHILD" added.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/api-keys', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', some: { id: '{{key_id}}' } }],
        expected_body_not_contains: `${tagOf('LIMITED')}-CHILD`,
        description: 'no second key was made',
        text: 'As the signed-in operator, open the list of API keys',
        expected: 'The limited key is listed, and no key with the second name exists.' },
    ],
    cleanupSteps: REVOKE_KEY_CLEANUP,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API keys', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'api-keys', 'auth-required', 'negative', 'security'],
    dataProfile: { profile: 'synthetic', data: 'One API key limited to reading results, with a name unique to this run; it is revoked before the case ends.', source: 'generated at run time' },
    expected: 'The limited key is refused when it tries to make a key, and no key is made.',
    commonFailureCauses: 'The application has no database attached.',
  },
  {
    key: 'SB-NEW-INT-APIDESK-KEY-READ-ONLY-REFUSES-WRITE',
    name: 'A read-only API key can read but is refused when it tries to send something in',
    objective: 'Create an API key that may only read, confirm a program presenting it can read the list of messages Sand Bench has received, and confirm that the same key is refused when it tries to send a message in, and that nothing was stored.',
    description: `As the operator: POST /api/v1/api-keys {name:<tag>, scopes:["read"]} (201). GET {{api}}${INBOUND} with only X-Api-Key answers 200 {data:[…]}. POST {{api}}${INBOUND} {channel:"api", systemId, payload:{tag}} with the same key answers 403 {error:{code:"forbidden", message:"API key lacks a scope for this request"}} (app.ts deny-by-default hook, apiKeyScopes.ts isApiKeyRequestAllowed). GET ${INBOUND} with the session then does not contain the tag. Clean-up revokes the key.`,
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      API_LOGIN,
      createKeyStep(tagOf('READONLY'), ['read']),
      { action: 'request', method: 'GET', url: `{{api}}${INBOUND}`, headers: { 'x-api-key': '{{key_secret}}' }, expected_status: 200,
        expect_json: [{ path: 'data', exists: true }, { path: 'error', exists: false }],
        description: 'read with the read-only key: let in',
        text: 'Presenting only the read-only key, read the list of messages the application has received',
        expected: 'The list is returned.' },
      { action: 'request', method: 'POST', url: `{{api}}${INBOUND}`, headers: { 'x-api-key': '{{key_secret}}' },
        body: { channel: 'api', systemId: 'sb_int_apidesk', systemName: 'SB INT API desk check', payload: { apideskTag: tagOf('READONLY') } },
        expected_status: 403,
        expect_json: [{ path: 'error.code', equals: 'forbidden' }, { path: 'error.message', equals: 'API key lacks a scope for this request' }, { path: 'accepted', exists: false }],
        description: 'send in with the read-only key: refused',
        text: 'With the same key, try to send one message in',
        expected: 'The application refuses because the key may only read.',
        testData: 'One small message with a tag unique to this run.' },
      { action: 'request', method: 'GET', url: `{{api}}${INBOUND}`, headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', exists: true }],
        expected_body_not_contains: tagOf('READONLY'),
        description: 'nothing was stored by the refused send',
        text: 'As the signed-in operator, read the list of received messages',
        expected: 'The refused message is not in the list.' },
    ],
    cleanupSteps: REVOKE_KEY_CLEANUP,
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API keys', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'api-keys', 'auth-required', 'negative', 'security'],
    dataProfile: { profile: 'synthetic', data: 'One read-only API key with a name unique to this run, revoked before the case ends; one small message that is refused.', source: 'generated at run time' },
    expected: 'The read-only key reads but cannot send anything in, and nothing is stored.',
    commonFailureCauses: 'The application has no database attached.',
  },
  {
    key: 'SB-NEW-INT-APIDESK-KEY-MADE-UP-REFUSED',
    name: 'A made-up API key is refused and lists nothing',
    objective: 'Call Sand Bench with an API key that looks real but was never issued, and with a value that is not a key at all, and confirm both are refused without listing any keys, while the same request from a signed-in operator works.',
    description: 'GET {{api}}/api/v1/api-keys with X-Api-Key "sb_" + 48 zeros (well formed, never issued) answers 401 {error:{code:"unauthorized", message:"Authentication required"}}; with X-Api-Key "not-a-key" (no sb_ start, ignored by verifyApiKey) also 401. With the operator\'s session the same request answers 200 with a data list. Two refused calls in total, well under the per-minute limit of refused calls.',
    suiteKey: SUITE, testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running and the operator can sign in.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/api-keys', headers: { 'x-api-key': 'sb_000000000000000000000000000000000000000000000000' }, expected_status: 401,
        expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'data', exists: false }],
        description: 'a well-formed key that was never issued: refused',
        text: 'Call the application\'s API key list presenting a key that looks real but was never issued',
        expected: 'The call is refused and no keys are listed.',
        testData: 'A made-up key: the key start followed by zeros.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/api-keys', headers: { 'x-api-key': 'not-a-key' }, expected_status: 401,
        expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'data', exists: false }],
        description: 'a value that is not a key: refused',
        text: 'Make the same call presenting a value that is not a key at all',
        expected: 'The call is refused and no keys are listed.',
        testData: 'The text "not-a-key".' },
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/api-keys', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', exists: true }, { path: 'error', exists: false }],
        description: 'the same request as the signed-in operator: answered',
        text: 'Make the same call as the signed-in operator',
        expected: 'The list of the operator\'s keys is returned, so the refusals were about the key, not the address.' },
    ],
    timeoutSeconds: 30,
    owner: 'Sand Bench team', component: 'API keys', estimatedDuration: 'Under 1m',
    tags: ['integration', 'sand-bench', 'api', 'api-keys', 'auth-required', 'negative', 'security'],
    dataProfile: { profile: 'synthetic', data: 'Two made-up key values; nothing is created.', source: 'written in the case' },
    expected: 'Made-up keys are refused; the signed-in operator gets the list.',
  },
];

export const SB_NEW_INT_APIDESK_CASES: CaseDef[] = tagSource('sandbench-new-int-apidesk-cases.ts', C);
