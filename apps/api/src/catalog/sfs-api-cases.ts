/**
 * SFS smoke, contract and persona cases, generated from sfs-contract-baseline.json (scripts/sfs-contract-baseline.mts).
 *
 *   SFS-SMK-NNN                 the stack answers where it should (S-H1 GSFSE-1740): API, console, App Assist, sign-in
 *   SFS-API-<OPERATIONID>       one case per operation of contracts/platform-api.openapi.json (S-D6 GSFSE-1863)
 *                                 reads run on the standing stack; writes run only on the throwaway sfs-sandbox API
 *   SFS-AUTHZ-<OP>-<PERSONA>    every protected read as each of the six dev personas (S-D7 GSFSE-1878): a persona
 *                                 whose roles hold the action gets an answer, every other persona is refused
 *   SFS-AUTHZ-<OP>-NOAUTH       the same read without signing in is refused as unauthenticated
 *
 * What each persona gets comes from SFS's own policy decision (services/authz and its Cedar bundle, run by the baseline
 * script) and how the handler authorizes, read into the baseline, never from what a deployment answered.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tagSource, type CaseDef, type SuiteDef } from './types.js';
import { BEARER, JIRA, PERSONA_LABEL, READS_BASELINE, READ_ONLY_DATA, READ_POLL, SANDBOX_DATA, caseDefaults, devLogin, tagsFor } from './sfs-case-kit.js';

interface Op {
  operationId: string; method: string; path: string; security: 'public' | 'intake' | 'user'; action: string | null; allowedPersonas: string[];
  authorize: 'plain' | 'record' | null; resourceTenant: 'none' | 'own' | 'path'; personaStatus: Record<string, number>;
}
interface Persona { username: string; roles: string[] }
const BASELINE_FILE = fileURLToPath(new URL('./sfs-contract-baseline.json', import.meta.url));
const BASELINE: { source?: { commit?: string }; operations: Op[]; personas: Persona[] } = existsSync(BASELINE_FILE)
  ? JSON.parse(readFileSync(BASELINE_FILE, 'utf8'))
  : { operations: [], personas: [] };

export const SFS_BASELINE_COMMIT = BASELINE.source?.commit || '';

export const SFS_SMOKE_SUITE: SuiteDef = { key: 'sfs-platform-smoke', name: 'SFS platform smoke', description: 'The SFS API, console and App Assist answer at the addresses the environment names, and a dev persona can sign in.', typeKey: 'smoke', category: 'qa' };
export const SFS_CONTRACT_SUITE: SuiteDef = { key: 'sfs-api-contract', name: 'SFS API contract', description: 'One case per operation of the SFS platform API contract: reads answer as documented, writes refuse an unsigned caller and never fail with a server error.', typeKey: 'api', category: 'qa' };
export const SFS_AUTHZ_SUITE: SuiteDef = { key: 'sfs-authz-matrix', name: 'SFS access by persona', description: 'Every protected read as each of the six dev personas and without signing in: who may read gets an answer, everyone else is refused.', typeKey: 'penTesting', category: 'qc' };

const FILE = 'apps/api/src/catalog/sfs-api-cases.ts';
const NO_ID = 'TE-DOES-NOT-EXIST';
// Reading these writes an insights.read audit event on the tenant's metrics (routes_screen_reads.go): never on a standing
// stack. Record reads (history, notes, attachments, access reviews) audit a read event like every other record read.
const AUDITED_READS = new Set(['getInsightsSummary', 'getExecutivePack']);
// Writes whose refusals are checked per persona: every persona whose roles lack the action, and someone not signed in.
// A POST is a write to the engine's guard (run-guards.ts writesData), so they run only on the throwaway API.
const REFUSED_WRITES = new Set(['createAccessReview', 'recordAccessReviewDecision']);
// The stories each operation's cases trace to, beyond the contract and authorization matrix.
const STORIES = (o: Op): string[] =>
  o.path.startsWith('/v1/admin/access-reviews') ? ['jira:GSFSE-2141', 'jira:GSFSE-1902']
    : o.action === 'record.history.read' ? ['jira:GSFSE-1715', 'jira:GSFSE-1782'] : [];
// SFS answers these 503 "Sign-in is not configured." before any other check on a stack with no sign-in provider
// (sfs-local has none), so they run only on an environment that sets sign_in_provider; elsewhere the worker skips them.
const NEEDS_SIGN_IN_PROVIDER = new Set(['authorize', 'readAuthorizationServerKeys', 'readAuthorizationServerMetadata', 'readOpenIDConfiguration', 'readAuthSession', 'signInStart', 'signInCallback', 'listSessions']);
const SIGN_IN_PROVIDER_NOTE = ' The environment must have a sign-in provider configured (setting sign_in_provider); on any other environment the case is skipped before it sends anything.';
const signInProvider = (o: Op): Partial<CaseDef> => (NEEDS_SIGN_IN_PROVIDER.has(o.operationId) ? { validationRules: { requires_vars: ['sign_in_provider'] } } : {});
const needsNote = (o: Op) => (NEEDS_SIGN_IN_PROVIDER.has(o.operationId) ? SIGN_IN_PROVIDER_NOTE : '');
/**
 * Public identity routes whose bare read is not a 200: the request sent and the answer contracts/platform-api.openapi.json
 * documents for it (checked live on sfs-local 2026-12-29). Redirects are not followed, so no step ever goes to the sign-in
 * provider (a host port a containerized worker cannot reach).
 */
const IDENTITY_PROBES: Record<string, { query: string; status: number; does: string; says: string }> = {
  signInStart: { query: '?tenant=northbridge-uk', status: 302, does: 'for the dev tenant northbridge-uk', says: 'SFS sends the browser on to the sign-in provider.' },
  signInCallback: { query: '', status: 303, does: 'with no sign-in state or code', says: 'SFS sends the browser back to the sign-in page instead of signing anyone in.' },
  authorize: { query: '', status: 400, does: 'that was not pushed first', says: 'SFS refuses an authorization request it was not given first.' },
  readAuthSession: { query: '', status: 401, does: 'with no session', says: 'SFS says nobody is signed in.' },
};

const upper = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '-');
const probePath = (p: string) => p.replace(/\{[^}]+\}/g, NO_ID);
const hasId = (p: string) => p.includes('{');
/** The persona a read is made as: the administrator when it may, otherwise the first persona SFS's policy allows. */
const readerFor = (o: Op) => (!o.action || o.allowedPersonas.includes('admin') ? 'admin' : o.allowedPersonas[0] || 'admin');
const words = (id: string) => id.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/\bV1\b/, 'version one').toLowerCase();

// ---- smoke --------------------------------------------------------------------------------------------------------

const smoke = (n: number, name: string, objective: string, description: string, steps: unknown[], expected: string, extra: Partial<CaseDef> = {}): CaseDef => caseDefaults({
  key: `SFS-SMK-${String(n).padStart(3, '0')}`, name, objective, description, suiteKey: SFS_SMOKE_SUITE.key,
  testType: 'smoke', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'The SFS stack named by the environment is running.', steps, timeoutSeconds: 60,
  tags: tagsFor(JIRA.app, 'read-only', 'smoke', 'layer:smoke'), dataProfile: READ_ONLY_DATA, expected,
  atomicityNote: READS_BASELINE, ...extra,
});

const SMOKE: CaseDef[] = [
  smoke(1, 'SFS API reports it is alive', 'Confirm the SFS platform API answers its health check, so every other SFS case talks to a running service.',
    'GET {{api}}/health answers 200 with status ok. Replaces the five Sand Bench SIT records that probed the Sand Bench web address instead of SFS.',
    [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }], description: 'API health' }],
    'The API answers that it is up.'),
  smoke(2, 'SFS API reports it is ready to serve', 'Confirm the SFS platform API says it is ready, which it only does once its stores and identity checks are reachable.',
    'GET {{api}}/ready answers 200 with status ready (the check can take about ten seconds while the API checks its dependencies).',
    [{ action: 'request', method: 'GET', url: '{{api}}/ready', expected_status: 200, expect_json: [{ path: 'status', equals: 'ready' }], description: 'API readiness' }],
    'The API answers that it is ready.'),
  smoke(3, 'SFS console serves its sign-in page', 'Confirm the SFS console is published and its sign-in page loads, so a person can reach the product at all.',
    'GET {{web}}/sfs/screens/s01-sign-in.html answers 200 and the page names itself Sign in.',
    [{ action: 'request', method: 'GET', url: '{{web}}/sfs/screens/s01-sign-in.html', expected_status: 200, expected_body_contains: 'Sign in', description: 'console sign-in page' }],
    'The sign-in page is served.'),
  smoke(4, 'SFS App Assist reports it is alive', 'Confirm the SFS App Assist portal answers its health check and that its own dependencies are reachable.',
    'GET {{appAssist}}/health answers 200 with status ok.',
    [{ action: 'request', method: 'GET', url: '{{appAssist}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }], description: 'App Assist health' }],
    'App Assist answers that it is up.', { severity: 'high', priority: 'p1' }),
  smoke(5, 'A dev persona can sign in to SFS and SFS knows who it is', 'Confirm a published dev persona can sign in to SFS and that SFS then recognises the session, which every signed-in case relies on.',
    'POST {{api}}/v1/auth/dev-login as auditor answers a token; GET {{api}}/v1/auth/me with it answers 200 naming auditor in tenant northbridge-uk.',
    [devLogin('auditor'),
      { action: 'request', method: 'GET', url: '{{api}}/v1/auth/me', headers: BEARER, expected_status: 200, poll: READ_POLL, expect_json: [{ path: 'username', equals: 'auditor' }, { path: 'tenant_id', equals: 'northbridge-uk' }], description: 'who am I' }],
    'SFS signs the auditor in and names them back.'),
  smoke(6, 'SFS lists its intake channels', 'Check that SFS reports the channels payments can arrive on, so a person can see whether each connector is connected.',
    'Signed in as admin, GET {{api}}/v1/intake/channels answers 200 with a list of channels.',
    [devLogin('admin'),
      { action: 'request', method: 'GET', url: '{{api}}/v1/intake/channels', headers: BEARER, expected_status: 200, poll: READ_POLL, description: 'intake channels' }],
    'SFS lists its intake channels.', { severity: 'high', priority: 'p1' }),
];

// ---- contract -----------------------------------------------------------------------------------------------------

function contractCase(o: Op): CaseDef {
  const key = `SFS-API-${upper(o.operationId)}`;
  const label = words(o.operationId);
  const route = `${o.method} ${o.path}`;
  const base = { key, suiteKey: SFS_CONTRACT_SUITE.key, testType: 'api', method: 'http' as const, timeoutSeconds: 60, automationLink: `${FILE}#${key} (http runner, contracts/platform-api.openapi.json ${o.operationId})` };
  const jira = JIRA.contract;

  const probe = IDENTITY_PROBES[o.operationId];
  if (o.method === 'GET' && probe) {
    return caseDefaults({
      ...base,
      name: `SFS ${label}: a request ${probe.does} gets the documented answer`,
      objective: `Check that SFS answers a ${label} request ${probe.does} the way its contract documents, so sign-in can neither be skipped nor broken by a bad request.`,
      description: `${route}${probe.query} (${o.operationId}) without signing in, redirects not followed: expect ${probe.status}, one of the answers the contract documents for it.${needsNote(o)}`,
      severity: 'critical', priority: 'p0',
      preconditions: `The SFS API is running with a sign-in provider configured.${needsNote(o)}`,
      steps: [{ action: 'request', method: 'GET', url: `{{api}}${o.path}${probe.query}`, follow_redirects: false, expected_status: probe.status, poll: READ_POLL, description: `${route} ${probe.does}`, text: `Send the ${label} request ${probe.does}`, expected_text: probe.says }],
      tags: tagsFor(jira, 'read-only', 'layer:api', 'contract', `op:${o.operationId}`),
      dataProfile: READ_ONLY_DATA,
      expected: probe.says,
      atomicityNote: READS_BASELINE,
      ...signInProvider(o),
    });
  }

  if (o.method === 'GET' && !AUDITED_READS.has(o.operationId)) {
    const signedIn = o.security !== 'public';
    const persona = readerFor(o);
    const url = `{{api}}${probePath(o.path)}`;
    // No dev persona's roles hold the action (scimGetUser: SCIM clients, which are services, not people), so a person
    // signed in is refused with what SFS's policy decides for them, read from the baseline.
    const refused = signedIn && !!o.action && o.allowedPersonas.length === 0;
    const step = refused
      ? { action: 'request', method: 'GET', url, headers: BEARER, expected_status: o.personaStatus[persona] ?? 403, poll: READ_POLL, expect_headers: [{ name: 'content-type', contains: 'problem+json' }], description: `${route} as a person, which the policy refuses` }
      : hasId(o.path)
        ? { action: 'request', method: 'GET', url, ...(signedIn ? { headers: BEARER } : {}), expected_status: 404, poll: READ_POLL, expect_headers: [{ name: 'content-type', contains: 'problem+json' }], description: `${route} with an unknown reference` }
        : { action: 'request', method: 'GET', url, ...(signedIn ? { headers: BEARER } : {}), expected_status: 200, poll: READ_POLL, expect_headers: [{ name: 'content-type', contains: 'json' }], description: route };
    return caseDefaults({
      ...base,
      name: `SFS ${label}: ${refused ? 'a signed-in person is refused' : hasId(o.path) ? 'an unknown reference is reported as not found' : 'answers as documented'}`,
      objective: refused
        ? `Check that a person signed in to SFS cannot ${label}, because only a service account may, so this data stays out of people's hands.`
        : hasId(o.path)
          ? `Check that asking SFS to ${label} for something that does not exist is answered with a clear not-found explanation, never an error or another record.`
          : `Check that SFS answers the ${label} request as its contract documents, so a screen or client that relies on it gets data it can read.`,
      description: `${route} (${o.operationId})${signedIn ? `, signed in as ${persona}${o.action ? (refused ? `, whose roles do not hold ${o.action} (no dev persona's do)` : ` whose roles hold ${o.action}`) : ''}` : ' without signing in (a public operation)'}: expect ${refused ? `${o.personaStatus[persona] ?? 403} application/problem+json, the refusal SFS's policy gives ${persona}` : hasId(o.path) ? `404 application/problem+json for the reference ${NO_ID}` : '200 with a JSON body'}.${needsNote(o)}`,
      severity: o.security === 'public' ? 'critical' : 'medium', priority: o.security === 'public' ? 'p0' : 'p2',
      preconditions: (signedIn ? `The SFS API runs with the dev environment setting so the dev persona ${persona} exists.` : 'The SFS API is running.') + needsNote(o),
      steps: signedIn ? [devLogin(persona), step] : [step],
      tags: tagsFor(jira, 'read-only', 'layer:api', 'contract', `op:${o.operationId}`, ...(o.action ? [`action:${o.action}`] : [])),
      dataProfile: READ_ONLY_DATA,
      expected: refused ? 'SFS refuses the person.' : hasId(o.path) ? 'SFS says the record does not exist.' : 'SFS answers with the documented data.',
      atomicityNote: READS_BASELINE,
      ...signInProvider(o),
    });
  }

  if (o.operationId === 'devLogin') {
    return caseDefaults({
      ...base,
      name: 'SFS dev sign-in accepts a persona and refuses a wrong password',
      objective: 'Confirm the dev sign-in lets a published dev persona in and turns away a wrong password, so no one signs in to a development stack by guessing.',
      description: 'POST {{api}}/v1/auth/dev-login as analyst with the dev password answers 200 with a token and env dev; the same with a wrong password answers 401.',
      severity: 'critical', priority: 'p0',
      preconditions: 'The SFS API runs with the dev environment setting.',
      steps: [devLogin('analyst'),
        { action: 'request', method: 'POST', url: '{{api}}/v1/auth/dev-login', body: { username: 'analyst', password: 'not-the-password' }, expected_status: 401, description: 'wrong password', text: 'Try to sign in as the analyst with a wrong password', expected_text: 'SFS refuses the sign-in.' }],
      tags: tagsFor(jira, 'read-only', 'layer:api', 'contract', 'op:devLogin'),
      dataProfile: READ_ONLY_DATA, expected: 'The right password signs in; a wrong one is refused.', atomicityNote: READS_BASELINE,
    });
  }

  // A write, or the audited read: only ever against the throwaway SFS API.
  const sandboxUrl = `{{sandbox_api}}${probePath(o.path)}`;
  const isRead = o.method === 'GET';
  const steps: unknown[] = [
    { action: 'request', method: o.method, url: sandboxUrl, ...(isRead ? {} : { body: {} }), expected_status: 401, description: `${route} without signing in`, text: `Send the ${label} request to the throwaway SFS without signing in`, expected_text: 'SFS refuses: sign-in required.' },
    devLogin('admin', '{{sandbox_api}}'),
    isRead
      ? { action: 'request', method: 'GET', url: sandboxUrl, headers: BEARER, expected_status: 200, poll: READ_POLL, description: `${route} signed in` }
      : { action: 'request', method: o.method, url: sandboxUrl, headers: BEARER, body: {}, expected_status: [200, 201, 202, 204, 400, 403, 404, 409, 412, 422], description: `${route} signed in with an empty request`, text: `Send the ${label} request signed in as the administrator with nothing filled in`, expected_text: 'SFS either does it or explains what is missing; it never fails with a server error and never asks to sign in again.' },
  ];
  return caseDefaults({
    ...base,
    name: `SFS ${label}: refuses an unsigned caller and never fails with a server error`,
    objective: `Confirm that the ${label} request is refused to someone who has not signed in, and that a signed-in request with nothing filled in is either done or explained, never a server failure.`,
    description: `${route} (${o.operationId}) against {{sandbox_api}} only (a throwaway SFS API started for the run, environment sfs-sandbox): without a token expect exactly 401; signed in as admin${isRead ? ' expect 200' : ' with an empty JSON body expect a documented answer (2xx or 4xx), never 5xx and never 401'}.${AUDITED_READS.has(o.operationId) ? ' Reading it writes an audit event, so it never runs on a standing stack.' : ''}`,
    severity: 'high', priority: 'p1',
    preconditions: 'A throwaway SFS API started for this run with the dev environment setting (environment sfs-sandbox). On any other environment the case stops before sending anything.',
    steps,
    tags: tagsFor(jira, 'sandbox-only', 'layer:api', 'contract', `op:${o.operationId}`, ...(o.action ? [`action:${o.action}`] : [])),
    dataProfile: SANDBOX_DATA,
    environment: 'sfs-sandbox',
    // Elsewhere {{sandbox_api}} is unset: the worker skips the case with that reason instead of failing it.
    validationRules: { requires_vars: ['sandbox_api'] },
    expected: 'An unsigned request is refused; a signed-in empty request gets a documented answer.',
  });
}

// ---- persona matrix -----------------------------------------------------------------------------------------------

function personaCase(o: Op, p: Persona): CaseDef {
  const key = `SFS-AUTHZ-${upper(o.operationId)}-${upper(p.username)}`;
  const allowed = o.allowedPersonas.includes(p.username);
  const want = o.personaStatus[p.username]!;
  const label = words(o.operationId);
  const who = PERSONA_LABEL[p.username] || p.username;
  // Why a refusal answers what it does: SFS hides a refused record read as not found, and the cross-tenant rule refuses
  // a reference to another tenant even to a persona whose roles hold the action.
  const why = allowed ? (hasId(o.path) ? ` (allowed, and the reference ${NO_ID} does not exist)` : '')
    : o.authorize === 'record' && want === 404 ? ' (refused, and SFS answers a refused record read as not found so the reference gives nothing away)'
      : o.resourceTenant === 'path' ? ` (refused: the reference ${NO_ID} names another tenant, and only a platform operator acts across tenants)` : '';
  return caseDefaults({
    key, suiteKey: SFS_AUTHZ_SUITE.key, testType: 'security', method: 'http', timeoutSeconds: 60,
    name: `SFS ${label} as ${p.username}: ${allowed ? 'allowed' : 'refused'}`,
    objective: allowed
      ? `Confirm ${who} may ${label}, because their roles hold the permission, so the work they are given is not blocked.`
      : `Confirm ${who} is refused when they ${label}, because none of their roles holds the permission, so data stays with the people allowed to see it.`,
    description: `${o.method} ${o.path} (${o.operationId}, action ${o.action}) as dev persona ${p.username} (roles ${p.roles.join(', ')}). SFS's policy allows ${o.allowedPersonas.join(', ') || 'none of the personas'} for this request; expect ${want}${why}.`,
    severity: allowed ? 'medium' : 'high', priority: allowed ? 'p2' : 'p1',
    preconditions: `${isWrite(o) ? 'A throwaway SFS API started for this run (environment sfs-sandbox) runs' : 'The SFS API runs'} with the dev environment setting so the dev persona ${p.username} exists.${isWrite(o) ? ' On any other environment the case stops before sending anything.' : ''}${needsNote(o)}`,
    steps: [devLogin(p.username, apiOf(o)), { action: 'request', method: o.method, url: `${apiOf(o)}${probePath(o.path)}`, headers: BEARER, ...writeBody(o), expected_status: want, poll: READ_POLL, description: `${o.method} ${o.path} as ${p.username}` }],
    tags: tagsFor(JIRA.authz, safetyOf(o), 'layer:authz', 'cat:authz', `op:${o.operationId}`, `persona:${p.username}`, `action:${o.action}`, allowed ? 'allowed' : 'refused'),
    ...writeOnly(o),
    expected: allowed ? `${who} gets an answer.` : `${who} is refused.`,
    ...signInProvider(o),
  });
}

// A refused write is sent only to the throwaway SFS API, with an empty request: a person refused there has nothing done.
const isWrite = (o: Op) => o.method !== 'GET';
const apiOf = (o: Op) => (isWrite(o) ? '{{sandbox_api}}' : '{{api}}');
const writeBody = (o: Op) => (isWrite(o) ? { body: {} } : {});
const safetyOf = (o: Op) => (isWrite(o) ? 'sandbox-only' as const : 'read-only' as const);
const writeOnly = (o: Op): Pick<CaseDef, 'dataProfile'> & Partial<CaseDef> => (isWrite(o)
  ? { dataProfile: SANDBOX_DATA, environment: 'sfs-sandbox', validationRules: { requires_vars: ['sandbox_api'] } }
  : { dataProfile: READ_ONLY_DATA, atomicityNote: READS_BASELINE });

function anonymousCase(o: Op): CaseDef {
  const key = `SFS-AUTHZ-${upper(o.operationId)}-NOAUTH`;
  const label = words(o.operationId);
  return caseDefaults({
    key, suiteKey: SFS_AUTHZ_SUITE.key, testType: 'security', method: 'http', timeoutSeconds: 30,
    name: `SFS ${label} without signing in: refused`,
    objective: `Confirm that someone who has not signed in cannot ${label}, so nothing in SFS can be ${isWrite(o) ? 'changed' : 'read'} anonymously.`,
    description: `${o.method} ${o.path} (${o.operationId}) without a token answers exactly 401 application/problem+json.`,
    severity: 'critical', priority: 'p0',
    preconditions: `${isWrite(o) ? 'A throwaway SFS API started for this run (environment sfs-sandbox) is running. On any other environment the case stops before sending anything.' : 'The SFS API is running.'}${needsNote(o)}`,
    steps: [{ action: 'request', method: o.method, url: `${apiOf(o)}${probePath(o.path)}`, ...writeBody(o), expected_status: 401, expect_headers: [{ name: 'content-type', contains: 'problem+json' }], description: `${o.method} ${o.path} without signing in` }],
    tags: tagsFor(JIRA.authz, safetyOf(o), 'layer:authz', 'cat:authz', `op:${o.operationId}`, 'auth-boundary'),
    ...writeOnly(o), expected: 'SFS asks the caller to sign in.',
    ...signInProvider(o),
  });
}

const PROTECTED_READS = BASELINE.operations.filter((o) => o.method === 'GET' && o.security !== 'public' && !AUDITED_READS.has(o.operationId));

const REFUSALS = BASELINE.operations.filter((o) => REFUSED_WRITES.has(o.operationId));

// The history of a record that exists: the contract case only asks for an unknown one. Alert ids are made per stack, so
// the case reads the first alert the analyst can see and asks for its history.
const HISTORY_OF_A_SEEDED_ALERT: CaseDef = caseDefaults({
  key: 'SFS-HISTORY-ALERT-SEEDED-RECORD', suiteKey: SFS_CONTRACT_SUITE.key, testType: 'api', method: 'http', timeoutSeconds: 60,
  name: 'SFS alert history: an existing alert\'s history is listed, newest first',
  objective: 'Confirm the analyst can read the history of an alert that exists, so a reviewer can see who did what to it and when.',
  description: 'Signed in as analyst, GET {{api}}/v1/alerts?limit=1 gives the first alert the analyst can see; GET {{api}}/v1/alerts/{id}/history (listAlertHistory, action record.history.read) answers 200 with the list envelope: items and total.',
  severity: 'high', priority: 'p1',
  preconditions: 'The SFS API runs with the dev environment setting, and the stack holds at least one alert (the seeded demo alerts).',
  steps: [devLogin('analyst'),
    { action: 'request', method: 'GET', url: '{{api}}/v1/alerts?limit=1', headers: BEARER, expected_status: 200, poll: READ_POLL, expect_json: [{ path: 'items.0.alert_id', exists: true }], save: { alert_id: 'items.0.alert_id' }, description: 'the first alert', text: 'List the alerts the analyst can see', expected_text: 'At least one alert is listed.' },
    { action: 'request', method: 'GET', url: '{{api}}/v1/alerts/{{alert_id}}/history', headers: BEARER, expected_status: 200, poll: READ_POLL, expect_headers: [{ name: 'content-type', contains: 'json' }], expect_json: [{ path: 'items', exists: true }, { path: 'total', exists: true }], description: 'the alert\'s history', text: 'Ask for the history of that alert', expected_text: 'Its history is listed: the entries and how many there are.' }],
  tags: tagsFor(JIRA.contract, 'read-only', 'layer:api', 'contract', 'op:listAlertHistory', 'action:record.history.read', 'jira:GSFSE-1715', 'jira:GSFSE-1782'),
  dataProfile: READ_ONLY_DATA, expected: 'The alert\'s history is listed.', atomicityNote: READS_BASELINE,
});

// ---- stories the generated contract cases do not reach (the SFS session's requests of 2026-12-30) -------------------

const read = (key: string, name: string, objective: string, description: string, steps: any[], tags: string[], expected: string, priority: 'p1' | 'p2' = 'p2'): CaseDef => caseDefaults({
  key, suiteKey: SFS_CONTRACT_SUITE.key, testType: 'api', method: 'http', timeoutSeconds: 60, name, objective, description,
  severity: priority === 'p1' ? 'high' : 'medium', priority,
  preconditions: 'The SFS API runs with the dev environment setting, so the dev personas exist.',
  steps, tags: tagsFor(JIRA.contract, 'read-only', 'layer:api', 'contract', ...tags), dataProfile: READ_ONLY_DATA, expected, atomicityNote: READS_BASELINE,
});
const onSandbox = (key: string, name: string, objective: string, description: string, steps: any[], tags: string[], expected: string): CaseDef => caseDefaults({
  key, suiteKey: SFS_CONTRACT_SUITE.key, testType: 'api', method: 'http', timeoutSeconds: 120, name, objective, description,
  severity: 'medium', priority: 'p2',
  preconditions: 'A throwaway SFS API started for this run (environment sfs-sandbox) runs with the dev environment setting. On any other environment the case stops before sending anything.',
  steps, tags: tagsFor(JIRA.contract, 'sandbox-only', 'layer:api', 'contract', ...tags), dataProfile: SANDBOX_DATA,
  environment: 'sfs-sandbox', validationRules: { requires_vars: ['sandbox_api'] }, expected,
});
const counters = (save?: Record<string, string>, min?: string) => ({
  action: 'request', method: 'GET', url: '{{api}}/v1/monitoring/alerts', headers: BEARER, expected_status: 200, poll: READ_POLL,
  expect_json: [{ path: 'request_counters.requests', ...(min ? { min } : { exists: true }) }, { path: 'request_counters.errors', exists: true }],
  ...(save ? { save } : {}),
  description: min ? 'the counters after' : 'the counters before',
  text: min ? 'Read the monitoring alerts again' : 'Read the monitoring alerts and note the request count',
  expected_text: min ? 'The request count went up by at least the three reads.' : 'The answer carries the bank\'s request and error counts.',
});
const ALERTS_READ = { action: 'request', method: 'GET', url: '{{api}}/v1/alerts?limit=1', headers: BEARER, expected_status: 200, poll: READ_POLL, description: 'one read', text: 'Read the alert list', expected_text: 'The alert list answers.' };
const DELIVERIES = '{{sandbox_api}}/v1/webhooks/wh-te-{{rand}}/deliveries';

const STORY_CASES: CaseDef[] = [
  // GSFSE-1800 AC-3. Every dev persona is in northbridge-uk, so the other-tenant half of the story has no persona to run as.
  read('SFS-MONITORING-REQUEST-COUNTERS-RISE', 'SFS monitoring: the bank\'s request count goes up with its reads',
    'Confirm the monitoring alerts carry the bank\'s own request and error counts, and that the request count goes up when the bank reads, so an operator can see how busy the bank\'s API is.',
    'Signed in as admin, GET {{api}}/v1/monitoring/alerts carries request_counters {requests, errors} for the caller\'s tenant; after three more authenticated reads (GET {{api}}/v1/alerts?limit=1) the same read shows requests at least the first count plus 3 (other traffic of the tenant may add more). The story\'s other half, a persona of another tenant seeing only its own count, is not run: every dev persona belongs to northbridge-uk.',
    [devLogin('admin'), counters({ before: 'request_counters.requests' }), ALERTS_READ, ALERTS_READ, ALERTS_READ, counters(undefined, '{{before}}+3')],
    ['op:getMonitoringAlerts', 'jira:GSFSE-1800'], 'The request count goes up by at least the three reads.', 'p1'),
  read('SFS-USERS-SORT-BY-EMAIL-REFUSED', 'SFS users list: sorting by email address is refused',
    'Confirm the users list refuses to sort by email address, so a list of people cannot be ordered by a personal detail.',
    'Signed in as admin, GET {{api}}/v1/admin/users?sort=email answers 400 with code invalid_sort (the sortable fields are username, status and updated_at).',
    [devLogin('admin'), { action: 'request', method: 'GET', url: '{{api}}/v1/admin/users?sort=email', headers: BEARER, expected_status: 400, poll: READ_POLL, expect_json: [{ path: 'code', equals: 'invalid_sort' }], description: 'sort by email', text: 'Ask for the users sorted by email address', expected_text: 'SFS refuses: email is not a column the list can be sorted by.' }],
    ['op:listAdminUsers', 'jira:GSFSE-2132'], 'SFS refuses to sort the users by email address.'),
  // GSFSE-1964 / ST-SFS-G2-list-prefs. auditor: a persona nobody uses in the console, so it keeps the defaults.
  read('SFS-LISTPREFS-KNOWN-LIST-DEFAULTS', 'SFS list preferences: a list nobody has set up answers its defaults',
    'Confirm a person who has never changed how a list looks gets its default layout back, so the list opens the standard way.',
    'Signed in as auditor, GET {{api}}/v1/me/list-prefs/alerts answers 200 with list_key alerts and the defaults: columns, page_size and updated_at null, sort empty, filters {}.',
    [devLogin('auditor'), { action: 'request', method: 'GET', url: '{{api}}/v1/me/list-prefs/alerts', headers: BEARER, expected_status: 200, poll: READ_POLL, expect_json: [{ path: 'list_key', equals: 'alerts' }, { path: 'sort', equals: '' }, { path: 'filters', exists: true }, { path: 'columns', exists: false }, { path: 'page_size', exists: false }, { path: 'updated_at', exists: false }], description: 'the alert list\'s preferences', text: 'Ask for the auditor\'s choices for the alert list', expected_text: 'SFS answers with the default layout: no columns chosen, no sort, no filters, no page size.' }],
    ['op:getListPrefs', 'jira:GSFSE-1964'], 'The alert list answers its default layout.'),
  read('SFS-LISTPREFS-UNKNOWN-LIST-404', 'SFS list preferences: a list that does not exist is not found',
    'Confirm asking for the preferences of a list that does not exist is answered as not found, so a mistyped list name is noticed.',
    'Signed in as auditor, GET {{api}}/v1/me/list-prefs/no-such-list answers 404 "No list has this key."',
    [devLogin('auditor'), { action: 'request', method: 'GET', url: '{{api}}/v1/me/list-prefs/no-such-list', headers: BEARER, expected_status: 404, poll: READ_POLL, expect_headers: [{ name: 'content-type', contains: 'problem+json' }], description: 'an unknown list', text: 'Ask for the choices of a list that does not exist', expected_text: 'SFS says there is no such list.' }],
    ['op:getListPrefs', 'jira:GSFSE-1964'], 'SFS says there is no such list.'),
  read('SFS-LISTPREFS-NO-TOKEN-401', 'SFS list preferences: nobody signed in is refused',
    'Confirm list preferences are only given to a person who is signed in, so nobody else can see how someone set up their lists.',
    'GET {{api}}/v1/me/list-prefs/alerts without signing in answers 401.',
    [{ action: 'request', method: 'GET', url: '{{api}}/v1/me/list-prefs/alerts', expected_status: 401, expect_headers: [{ name: 'content-type', contains: 'problem+json' }], description: 'without signing in', text: 'Ask for list preferences without signing in', expected_text: 'SFS refuses: sign-in required.' }],
    ['op:getListPrefs', 'jira:GSFSE-1964'], 'SFS refuses: sign-in required.'),
  onSandbox('SFS-LISTPREFS-SAVE-THEN-READ', 'SFS list preferences: a saved layout is read back as saved',
    'Confirm a person\'s chosen layout for a list is kept and given back exactly, so the list opens the way they left it.',
    'On the throwaway API, signed in as admin, PUT {{sandbox_api}}/v1/me/list-prefs/alerts with columns [alert_id, status], sort created_at, filters {status: [open]} and page_size 25 answers 200 or 201; GET of the same list then answers those values and an updated_at.',
    [devLogin('admin', '{{sandbox_api}}'),
      { action: 'request', method: 'PUT', url: '{{sandbox_api}}/v1/me/list-prefs/alerts', headers: BEARER, body: { columns: ['alert_id', 'status'], sort: 'created_at', filters: { status: ['open'] }, page_size: 25 }, expected_status: [200, 201], description: 'save a layout', text: 'Save a layout for the alert list: two columns, sorted by date, open alerts only, 25 a page', expected_text: 'SFS keeps the layout.' },
      { action: 'request', method: 'GET', url: '{{sandbox_api}}/v1/me/list-prefs/alerts', headers: BEARER, expected_status: 200, expect_json: [{ path: 'columns', contains: 'alert_id' }, { path: 'columns', contains: 'status' }, { path: 'sort', equals: 'created_at' }, { path: 'filters.status', contains: 'open' }, { path: 'page_size', equals: 25 }, { path: 'updated_at', exists: true }], description: 'read it back', text: 'Read the alert list\'s layout back', expected_text: 'The same columns, sort, filter and page size come back, with the time they were saved.' }],
    ['op:putListPrefs', 'op:getListPrefs', 'jira:GSFSE-1964'], 'The saved layout is read back as saved.'),
  // GSFSE-2132. 203.0.113.10 is a documentation address (TEST-NET-3): the delivery fails without reaching anyone.
  onSandbox('SFS-WEBHOOK-DELIVERIES-FAILED-AND-STAGE', 'SFS webhook deliveries: a delivery that cannot arrive is failed, with its stage',
    'Confirm a webhook delivery that cannot arrive is shown as failed with the stage it reached, and that the delivery list is filtered by that stage and no longer by the old statuses, so an operator can find deliveries that are still being retried or have given up.',
    'On the throwaway API, signed in as admin: POST {{sandbox_api}}/v1/webhooks (id wh-te-<rand>, url https://203.0.113.10/hook, a made-up secret) and POST .../dispatch queue one delivery that cannot arrive. GET .../deliveries?status=failed then lists it with status failed and a failure_stage; ?status=retrying answers 422; ?failure_stage=retrying answers 200; ?failure_stage=dead_letter lists it once its attempts run out (about 20 seconds).',
    [devLogin('admin', '{{sandbox_api}}'),
      { action: 'request', method: 'POST', url: '{{sandbox_api}}/v1/webhooks', headers: BEARER, body: { id: 'wh-te-{{rand}}', url: 'https://203.0.113.10/hook', secret: 'te-throwaway-signing-secret-0123456789' }, expected_status: 201, description: 'a webhook to nowhere', text: 'Register a webhook to an address that never answers', expected_text: 'SFS registers the webhook.' },
      { action: 'request', method: 'POST', url: '{{sandbox_api}}/v1/webhooks/wh-te-{{rand}}/dispatch', headers: BEARER, body: { event_type: 'te.probe', payload: { n: 1 } }, expected_status: 201, description: 'queue a delivery', text: 'Send one event to it', expected_text: 'SFS queues the delivery.' },
      { action: 'request', method: 'GET', url: `${DELIVERIES}?status=failed`, headers: BEARER, expected_status: 200, poll: { timeout_ms: 60000, interval_ms: 2000 }, expect_json: [{ path: 'items', some: { status: 'failed' } }, { path: 'items.0.failure_stage', matches: '^(retrying|dead_letter)$' }], description: 'failed, with its stage', text: 'List the failed deliveries', expected_text: 'The delivery is listed as failed, with the stage it reached.' },
      { action: 'request', method: 'GET', url: `${DELIVERIES}?status=retrying`, headers: BEARER, expected_status: 422, description: 'the old status is refused', text: 'Filter by the old status "retrying"', expected_text: 'SFS refuses: retrying is no longer a status.' },
      { action: 'request', method: 'GET', url: `${DELIVERIES}?failure_stage=retrying`, headers: BEARER, expected_status: 200, expect_json: [{ path: 'items', exists: true }], description: 'the stage filter is accepted', text: 'Filter by the stage "retrying"', expected_text: 'SFS accepts the stage filter.' },
      { action: 'request', method: 'GET', url: `${DELIVERIES}?failure_stage=dead_letter`, headers: BEARER, expected_status: 200, poll: { timeout_ms: 90000, interval_ms: 3000 }, expect_json: [{ path: 'items', some: { status: 'failed', failure_stage: 'dead_letter' } }], description: 'given up', text: 'Filter by the stage "dead_letter"', expected_text: 'Once its attempts run out the delivery is listed as given up.' }],
    ['op:createWebhook', 'op:dispatchWebhook', 'op:listWebhookDeliveries', 'jira:GSFSE-2132'], 'The undeliverable delivery is failed, with its stage; the old status filter is refused.'),
];

// ---- GSFSE-1862: the five governed routes, by persona, and step-up on the e-filing dispatch (platform-api 6fb29b1) ----
// Each call is a POST that writes at least an audit event, so every case runs on the throwaway API (owner decision D2).
// The dev personas that hold one story role are analyst (l1_analyst), investigator, mlro and auditor; auditsec holds
// audit_security_officer alone, and checker holds rule_approver and tenant_admin (with mlro and investigator). The story's
// l2_analyst, rule_author, security_admin, platform_operator and workload have no dev persona, so they are not run.

const GOVERNED = [
  { path: '/v1/screening/ownership', op: 'screeningOwnership', what: 'the ownership test (is a company owned by blocked people)', allowed: ['investigator', 'mlro', 'checker'],
    body: { target_entity_id: 'ent_1', jurisdiction: 'OFAC', entities: { ent_1: { id: 'ent_1', name: 'Company A', is_sanctioned_direct: false }, p1: { id: 'p1', name: 'Blocked One', is_sanctioned_direct: true }, p2: { id: 'p2', name: 'Blocked Two', is_sanctioned_direct: true } }, links: [{ parent_id: 'p1', child_id: 'ent_1', percentage: 25 }, { parent_id: 'p2', child_id: 'ent_1', percentage: 25 }] } },
  { path: '/v1/filings/validate', op: 'filingsValidate', what: 'the check of a report before it is filed', allowed: ['investigator', 'mlro', 'checker'],
    body: { type: 'FinCEN_SAR', payload: { subject_name: 'John Doe', suspicious_activity_narrative: 'Detailed suspicious activity report narrative explaining the layering transaction.', activity_date: '2026-12-20' } } },
  { path: '/v1/rails/screen-mt', op: 'railsScreenMT', what: 'the check of a translated payment message', allowed: ['analyst', 'investigator', 'mlro', 'checker'],
    body: { source_rail: 'MT103', raw_source: ':50K:Alice\n:70:Payment\n:72:Info', target_rail: 'ISO20022', translated_output: 'Translated message' } },
  { path: '/v1/rules/simulate', op: 'rulesSimulate', what: 'the trial run of a draft rule', allowed: ['checker'],
    body: { rule_id: 'rule_1', version: 1, condition: { field: 'amount', operator: '>', value: 500 }, action: 'review', fixtures: [{ payload: { amount: 1000 } }] } },
  // No filing has this id: a persona whose role may dispatch gets 404, so nothing can be sent.
  { path: '/v1/filings/efiling-dispatch', op: 'efilingDispatch', what: 'sending a filing to the authority', allowed: ['mlro', 'checker'], body: { filing_id: NO_ID } },
];
const DISPATCH = '{{sandbox_api}}/v1/filings/efiling-dispatch';
const keyed = (n: string, token = 'sfsToken') => ({ authorization: `Bearer {{${token}}}`, 'idempotency-key': `te-1862-{{rand}}-${n}` });
const refused = (slug: string) => [{ path: 'type', matches: `/${slug}$` }];

function governedCase(persona: string): CaseDef {
  const who = PERSONA_LABEL[persona];
  const steps = GOVERNED.map((g, i) => {
    const ok = g.allowed.includes(persona);
    const dispatch = g.op === 'efilingDispatch';
    return {
      action: 'request', method: 'POST', url: `{{sandbox_api}}${g.path}`, headers: keyed(String(i + 1)), body: g.body,
      expected_status: ok ? (dispatch ? 404 : 200) : 403, ...(ok && !dispatch ? {} : { expect_json: refused(ok ? 'not-found' : 'forbidden') }),
      description: `${g.op} as ${persona}`, text: `Ask for ${g.what}`,
      expected_text: !ok ? 'SFS refuses: this role may not do it.' : dispatch ? 'The role may send filings; SFS finds no such filing, so nothing is sent.' : 'SFS answers with the result.',
    };
  });
  return onSandbox(`SFS-GOVERNED-ROUTES-AS-${persona.toUpperCase()}`, `SFS governed calculations: what ${who} may run`,
    `Confirm ${who} may run only the calculations their role allows and is refused the rest, so nobody can use a check or send a filing their job does not cover.`,
    `On the throwaway API, signed in as ${persona}, one keyed POST to each of the five governed routes. Allowed: ${GOVERNED.filter((g) => g.allowed.includes(persona)).map((g) => g.path).join(', ') || 'none'} (200; the dispatch answers 404 for a filing that does not exist). Everything else answers 403 forbidden.`,
    [devLogin(persona, '{{sandbox_api}}'), ...steps], ['jira:GSFSE-1862', ...GOVERNED.map((g) => `op:${g.op}`)],
    `${who} gets answers where the role allows and is refused everywhere else.`);
}

const FILING = '{{sandbox_api}}/v1/filings/te-1862-{{rand}}';
const STEP_UP: CaseDef = {
  ...onSandbox('SFS-EFILING-DISPATCH-NEEDS-STEP-UP', 'SFS e-filing: a report is not sent once the officer\'s sign-in is too old',
    'Confirm a report to the authority is only sent by a money laundering reporting officer who signed in recently, so a session left open cannot be used to send a report, and that nothing is sent when it is refused.',
    'On the throwaway API: mlro drafts a UK SAR (POST {{sandbox_api}}/v1/filings, id te-1862-<rand>) and asks for approval; checker approves it. The freshly signed-in mlro\'s dispatch (POST .../efiling-dispatch) passes step-up and answers 503 unavailable-fail-closed, because no deployed SFS configures a submission channel. GET {{sandbox_api}}/v1/auth/access-profile is read every 30 seconds until step_up.verified is false (the step-up window is 15 minutes). A second dispatch then answers 403 gate-required with gate step_up, and the filing is still approved, so nothing was sent.',
    [devLogin('mlro', '{{sandbox_api}}'),
      { action: 'request', method: 'POST', url: '{{sandbox_api}}/v1/filings', headers: keyed('draft'), body: { filing_id: 'te-1862-{{rand}}', type: 'UK_NCA_SAR', payload: '{"disclosed_party":"Corvane Textiles Ltd","grounds_for_suspicion":"Rapid pass-through of funds to unrelated accounts."}' }, expected_status: 201, expect_json: [{ path: 'state', equals: 'draft' }], description: 'draft a report', text: 'Draft a made-up suspicious activity report', expected_text: 'SFS keeps the draft.' },
      { action: 'request', method: 'POST', url: `${FILING}/request-approval`, headers: keyed('ask'), expected_status: 200, expect_json: [{ path: 'state', equals: 'pending_approval' }], description: 'ask for approval', text: 'Ask for the report to be approved', expected_text: 'The report waits for a second person.' },
      { ...devLogin('checker', '{{sandbox_api}}'), save: { checkerToken: 'token' } },
      { action: 'request', method: 'POST', url: `${FILING}/approve`, headers: keyed('approve', 'checkerToken'), expected_status: 200, expect_json: [{ path: 'state', equals: 'approved' }], description: 'a second person approves', text: 'As the checker, approve the report', expected_text: 'The report is approved.' },
      { action: 'request', method: 'POST', url: DISPATCH, headers: keyed('send-1'), body: { filing_id: 'te-1862-{{rand}}' }, expected_status: 503, expect_json: refused('unavailable-fail-closed'), description: 'send while recently signed in', text: 'As the officer, send the report straight away', expected_text: 'The sign-in is recent enough; SFS has no channel to the authority here, so it refuses and sends nothing.' },
      { action: 'request', method: 'GET', url: '{{sandbox_api}}/v1/auth/access-profile', headers: BEARER, expected_status: 200, poll: { timeout_ms: 1020000, interval_ms: 30000 }, expect_json: [{ path: 'step_up.verified', equals: false }, { path: 'step_up.max_age_seconds', equals: 900 }], description: 'wait out the step-up window', text: 'Wait until the officer\'s sign-in is older than 15 minutes', expected_text: 'SFS says the sign-in is no longer recent enough.' },
      { action: 'request', method: 'POST', url: DISPATCH, headers: keyed('send-2'), body: { filing_id: 'te-1862-{{rand}}' }, expected_status: 403, expect_json: [...refused('gate-required'), { path: 'gate', equals: 'step_up' }], description: 'send with an old sign-in', text: 'Send the report again', expected_text: 'SFS refuses: the officer must sign in again first.' },
      { action: 'request', method: 'GET', url: FILING, headers: BEARER, expected_status: 200, expect_json: [{ path: 'filing.state', equals: 'approved' }], description: 'still not sent', text: 'Look at the report', expected_text: 'It is still approved: nothing was sent.' }],
    ['jira:GSFSE-1862', 'op:createFiling', 'op:requestFilingApproval', 'op:approveFiling', 'op:efilingDispatch', 'op:getAccessProfile', 'op:getFiling'],
    'Once the officer\'s sign-in is older than 15 minutes, the report is refused and not sent.'),
  timeoutSeconds: 1200,
};

const GOVERNED_CASES: CaseDef[] = [...['analyst', 'investigator', 'mlro', 'auditor', 'auditsec', 'checker'].map(governedCase), STEP_UP];

const stories = (c: CaseDef): CaseDef => {
  const op = BASELINE.operations.find((o) => c.tags.includes(`op:${o.operationId}`));
  const more = op ? STORIES(op).filter((t) => !c.tags.includes(t)) : [];
  return more.length ? { ...c, tags: [...c.tags, ...more] } : c;
};

export const SFS_API_SUITES: SuiteDef[] = [SFS_SMOKE_SUITE, SFS_CONTRACT_SUITE, SFS_AUTHZ_SUITE];
export const SFS_API_CASES: CaseDef[] = tagSource(FILE.split('/').pop()!, [
  ...SMOKE,
  ...BASELINE.operations.map(contractCase),
  ...PROTECTED_READS.filter((o) => o.action).flatMap((o) => BASELINE.personas.map((p) => personaCase(o, p))),
  ...PROTECTED_READS.map(anonymousCase),
  ...REFUSALS.flatMap((o) => BASELINE.personas.filter((p) => !o.allowedPersonas.includes(p.username)).map((p) => personaCase(o, p))),
  ...REFUSALS.map(anonymousCase),
  HISTORY_OF_A_SEEDED_ALERT,
  ...STORY_CASES,
  ...GOVERNED_CASES,
].map(stories));
