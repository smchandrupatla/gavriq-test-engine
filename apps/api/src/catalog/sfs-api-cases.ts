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
].map(stories));
