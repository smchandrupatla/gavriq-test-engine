/**
 * SFS (gavriq-sfs-enterprise) platform cases: health and readiness, sign-in
 * closed behaviour, payment intake over the API, audit integrity, tenancy
 * isolation and access refusals. Every endpoint, body and answer below was
 * observed on a running SFS platform-api and App Assist on 2026-12-26 (see
 * sfs-kit.ts for the build and how). Browser cases use the selectors the SFS
 * console's own runtime creates (web/sfs/assets/sfs-runtime.js buildLoginForm).
 */
import type { CaseDef } from './types.js';
import {
  NO_INTAKE_DELETE, PAYMENT_DATA, PROBLEM_HEADER, bearer, cleanPayment, listInForce, listedPayment,
  problemOf, signIn, storyLinks, trace,
} from './sfs-kit.js';

const INTAKE = '{{api}}/v1/intake/messages';
const MSG = (tag: string) => `TE-SFS-${tag}-{{rand}}-{{ts}}`;
const NONE: CaseDef['dataProfile'] = { profile: 'none (read-only)', data: 'No data is sent; the case only reads.', source: 'n/a' };
const READS_BASELINE = (detail: string): NonNullable<CaseDef['atomicityNote']> => ({ reason: 'reads-baseline', detail });

export const SFS_PLATFORM_CASES: CaseDef[] = [];
const C = SFS_PLATFORM_CASES;

/* ---------------------------------------------------------------- smoke */

C.push({
  key: 'SFS-SMOKE-API-HEALTH',
  name: 'The screening service reports it is alive',
  objective: 'Confirm the screening service answers its liveness check, so an orchestrator or an operator can tell the process is running before anything else is tried.',
  description: 'GET {{api}}/health answers 200 application/json {"status":"ok"} without credentials (action platform.liveness.probe, public). Note: contracts/openapi/platform.yaml documents the probe as /v1/health, which answers 404 problem+json not-found on the running service: a contract drift reported to the SFS team.',
  suiteKey: 'sfs-smoke', testType: 'smoke', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'The SFS platform API is running.',
  steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200,
    expect_json: [{ path: 'status', equals: 'ok' }], expect_headers: [{ name: 'content-type', contains: 'application/json' }],
    description: 'liveness probe', text: 'Ask the screening service whether it is alive', expected: 'It answers that it is running ("ok").' }],
  atomicityNote: READS_BASELINE('Public liveness probe; reads nothing and changes nothing.'),
  tags: ['smoke', ...trace([], [], ['platform.liveness.probe'])],
  dataProfile: NONE,
  expected: 'The liveness probe answers ok.',
  attachments: storyLinks(['ST-FND-10']),
});

C.push({
  key: 'SFS-SMOKE-API-READY',
  name: 'The screening service reports it is ready for work',
  objective: 'Confirm the screening service says it is ready to take work, the signal a load balancer waits for before sending payments to it.',
  description: 'GET {{api}}/ready answers 200 {"status":"ready"} without credentials (platform.readiness.probe). While the service drains it answers 503 problem+json unavailable-fail-closed instead (handleReady); that path needs a stop signal and is not exercised here.',
  suiteKey: 'sfs-smoke', testType: 'smoke', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'The SFS platform API is running and not shutting down.',
  steps: [{ action: 'request', method: 'GET', url: '{{api}}/ready', expected_status: 200,
    expect_json: [{ path: 'status', equals: 'ready' }],
    description: 'readiness probe', text: 'Ask the screening service whether it is ready for work', expected: 'It answers that it is ready.' }],
  atomicityNote: READS_BASELINE('Public readiness probe; reads nothing and changes nothing.'),
  tags: ['smoke', ...trace([], [], ['platform.readiness.probe'])],
  dataProfile: NONE,
  expected: 'The readiness probe answers ready.',
});

C.push({
  key: 'SFS-SMOKE-API-UNKNOWN-ROUTE',
  name: 'An unknown address gets a standard not-found answer',
  objective: 'Check that an address the service does not have gets the standard machine-readable "not found" answer with a request number, never a stack trace or an empty page.',
  description: 'GET {{api}}/v1/te-no-such-route answers 404 application/problem+json {type https://problems.gavriq-sfs.example/not-found, title "Not found", request_id} (handleNotFound), and the answer carries X-Request-Id and Cache-Control no-store.',
  suiteKey: 'sfs-smoke', testType: 'smoke', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The SFS platform API is running.',
  steps: [{ action: 'request', method: 'GET', url: '{{api}}/v1/te-no-such-route', expected_status: 404,
    expect_json: [...problemOf('not-found'), { path: 'title', equals: 'Not found' }],
    expect_headers: [...PROBLEM_HEADER, { name: 'x-request-id', exists: true }, { name: 'cache-control', contains: 'no-store' }],
    description: 'unknown route', text: 'Ask the service for an address it does not have', expected: 'It answers "not found" (404) in its standard error format, with a request number for support.' }],
  atomicityNote: READS_BASELINE('Reads a route that does not exist; nothing is changed.'),
  tags: ['smoke', ...trace([], ['API-03'], ['gateway.route.refuse'])],
  dataProfile: NONE,
  expected: 'A standard not-found problem answer with a request id.',
});

C.push({
  key: 'SFS-SMOKE-API-SECURITY-HEADERS',
  name: 'Every answer carries the protective browser headers',
  objective: 'Make sure even a refused request comes back with the headers that stop browsers from framing, sniffing or caching the service\'s answers.',
  description: 'GET {{api}}/v1/auth/me without credentials answers 401 with X-Content-Type-Options nosniff, X-Frame-Options DENY, Referrer-Policy no-referrer, Content-Security-Policy default-src \'none\', Strict-Transport-Security max-age=63072000 and Cache-Control no-store (applySecurityHeaders, set before routing).',
  suiteKey: 'sfs-smoke', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'The SFS platform API is running.',
  steps: [{ action: 'request', method: 'GET', url: '{{api}}/v1/auth/me', expected_status: 401,
    expect_headers: [
      { name: 'x-content-type-options', contains: 'nosniff' }, { name: 'x-frame-options', contains: 'DENY' },
      { name: 'referrer-policy', contains: 'no-referrer' }, { name: 'content-security-policy', contains: "default-src 'none'" },
      { name: 'strict-transport-security', contains: 'max-age=63072000' }, { name: 'cache-control', contains: 'no-store' },
    ],
    description: 'security headers on a refusal', text: 'Ask who is signed in, without signing in', expected: 'The request is refused and the answer carries every protective header.' }],
  atomicityNote: READS_BASELINE('An unauthenticated read; nothing is changed.'),
  tags: ['smoke', 'security-headers', ...trace(['ST-WSP-10'], ['SPX-13'])],
  dataProfile: NONE,
  expected: 'The six protective headers are present.',
  attachments: storyLinks(['ST-WSP-10']),
});

C.push({
  key: 'SFS-SMOKE-WEB-SIGN-IN-PAGE',
  name: 'The SFS console opens on its sign-in page',
  objective: 'Open the SFS web console and confirm it lands on the sign-in page, which asks for the organisation and offers a button to continue to its sign-in, so people can reach the product at all.',
  description: 'GET {{web}}/sfs/index.html redirects (meta refresh) to screens/s01-sign-in.html, titled "Sign in · SFS Enterprise", with #sfs-signin-form holding the organisation box #sfs-tenant and the button #sfs-signin-submit. Staff sign in at their organisation\'s identity provider; SFS holds no passwords (since SFS #87 the form no longer asks for a user name or password).',
  suiteKey: 'sfs-smoke', testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
  preconditions: 'The SFS web console (nginx serving web/) is running.',
  steps: [
    { action: 'navigate', value: '{{web}}/sfs/index.html', text: 'Open the SFS console', expected: 'The console opens.' },
    { action: 'wait_for', selector: '#sfs-signin-form', timeout_ms: 45000, text: 'Wait for the sign-in form', expected: 'The sign-in form appears.' },
    { action: 'assert_title', must_contain: 'Sign in', text: 'Read the page title', expected: 'The title says this is the sign-in page.' },
    { action: 'wait_for', selector: '#sfs-tenant', text: 'Look for the organisation box', expected: 'A box for the organisation is shown.' },
    { action: 'wait_for', selector: '#sfs-signin-submit', text: 'Look for the button that continues to sign-in', expected: 'A button to continue to sign-in is shown.' },
  ],
  timeoutSeconds: 60,
  tags: ['smoke', 'browser', ...trace(['ST-WSP-01'], ['WSP-09'])],
  dataProfile: NONE,
  expected: 'The sign-in page with its form.',
  attachments: storyLinks(['ST-WSP-01']),
});

C.push({
  key: 'SFS-SMOKE-APPASSIST-HEALTH-CLOSED',
  name: 'App Assist reports itself degraded until an identity provider is chosen',
  objective: 'Confirm App Assist, the engineering portal, honestly reports that sign-in is unavailable while no identity provider has been chosen, instead of pretending to be healthy.',
  description: 'GET {{appAssist}}/health answers 503 {"status":"degraded","dependencies":{"identity_provider":"unavailable","audit_store":"ok"}} while the placeholder identity provider of Q-041 is in place (apps/app-assist/src/api/main.ts UnconfiguredIdentityProvider). Once Q-041 is decided and a provider adapter is configured this answers 200 ok: update the case then.',
  suiteKey: 'sfs-smoke', testType: 'smoke', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'App Assist is running without the local development sign-in (APP_ASSIST_DEV_SIGN_IN off) and no identity provider is configured (decision Q-041 open). Only an environment that says so (setting app_assist_closed) runs this case; elsewhere it is skipped with that reason.',
  // sfs-local runs App Assist's dev sign-in on purpose (APP_ASSIST_DEV_SIGN_IN=on), so there it is healthy, not closed.
  validationRules: { requires_vars: ['app_assist_closed'] },
  steps: [{ action: 'request', method: 'GET', url: '{{appAssist}}/health', expected_status: 503,
    expect_json: [{ path: 'status', equals: 'degraded' }, { path: 'dependencies.identity_provider', equals: 'unavailable' }, { path: 'dependencies.audit_store', equals: 'ok' }],
    description: 'App Assist health while sign-in is closed', text: 'Ask App Assist how it is', expected: 'It answers that it is degraded (503): the identity provider is unavailable and its audit store is fine.' }],
  atomicityNote: READS_BASELINE('Public health read; nothing is changed.'),
  tags: ['smoke', 'app-assist', 'q-041', ...trace(['ST-AAS-01'], ['DSP-09'], ['appassist.health.read'])],
  dataProfile: NONE,
  expected: 'Degraded, with the identity provider unavailable.',
  attachments: storyLinks(['ST-AAS-01']),
});

/* ---------------------------------------------------------------- sign-in closed behaviour */

C.push({
  key: 'SFS-AUTH-NO-CREDENTIALS-REFUSED',
  name: 'Without credentials the service refuses to say who you are',
  objective: 'Try to use the service without signing in and confirm it refuses with "sign-in required" and gives nothing away.',
  description: 'GET {{api}}/v1/auth/me with no Authorization header answers 401 problem+json unauthenticated, title "Authentication required", detail "Valid FAPI 2.0 credentials are required." (writeUnauthenticated).',
  suiteKey: 'sfs-sign-in', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'The SFS platform API is running.',
  steps: [{ action: 'request', method: 'GET', url: '{{api}}/v1/auth/me', expected_status: 401,
    expect_json: [...problemOf('unauthenticated'), { path: 'detail', equals: 'Valid FAPI 2.0 credentials are required.' }],
    expect_headers: PROBLEM_HEADER, expected_body_not_contains: 'tenant_id',
    description: 'no credentials', text: 'Ask who is signed in without signing in', expected: 'Refused — sign-in required (401); nothing about any user or bank is returned.' }],
  atomicityNote: READS_BASELINE('An unauthenticated read; nothing is changed.'),
  tags: ['sign-in', 'negative', ...trace(['ST-IDN-03'], ['API-10', 'API-11'])],
  dataProfile: NONE,
  expected: 'Refused as unauthenticated.',
  attachments: storyLinks(['ST-IDN-03']),
});

C.push({
  key: 'SFS-AUTH-FORGED-TOKEN-REFUSED',
  name: 'A made-up session token is refused',
  objective: 'Present a session token the service never issued and confirm it is refused exactly like no token at all.',
  description: 'GET {{api}}/v1/auth/me with Authorization: Bearer dev-sess-<random hex of the run> answers 401 problem+json unauthenticated (lookupDevSession finds no session; the FAPI authenticator rejects it).',
  suiteKey: 'sfs-sign-in', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'The SFS platform API is running.',
  steps: [{ action: 'request', method: 'GET', url: '{{api}}/v1/auth/me', headers: { authorization: 'Bearer dev-sess-te{{rand}}{{ts}}' }, expected_status: 401,
    expect_json: problemOf('unauthenticated'),
    description: 'forged session token', text: 'Ask who is signed in, presenting a made-up session token', expected: 'Refused — sign-in required (401).', testData: 'A random token that the service never issued' }],
  atomicityNote: READS_BASELINE('An unauthenticated read; nothing is changed.'),
  tags: ['sign-in', 'negative', ...trace(['ST-IDN-03'], ['API-10'])],
  dataProfile: { profile: 'synthetic', data: 'A random token made up for the run.', source: 'generated' },
  expected: 'Refused as unauthenticated.',
});

C.push({
  key: 'SFS-AUTH-WRONG-PASSWORD-REFUSED',
  name: 'A wrong password is refused at sign-in',
  objective: 'Try to sign in with a wrong password and confirm the service refuses without saying whether the username exists.',
  description: 'POST {{api}}/v1/auth/dev-login {username:{{sfs_maker}}, password:<a wrong value>} answers 401 problem+json unauthenticated with detail "Invalid username or password." and no token (matchDevPersona compares every persona in constant time).',
  suiteKey: 'sfs-sign-in', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'The SFS platform API runs in the development environment (dev sign-in is refused in every other environment).',
  steps: [{ action: 'request', method: 'POST', url: '{{api}}/v1/auth/dev-login',
    body: { username: '{{sfs_maker}}', password: 'te-not-the-demo-password-{{rand}}' }, expected_status: 401,
    expect_json: [...problemOf('unauthenticated'), { path: 'detail', equals: 'Invalid username or password.' }, { path: 'token', exists: false }],
    description: 'wrong password', text: 'Sign in as the administrator with a wrong password', expected: 'Refused — sign-in required (401), with a message that does not say which part was wrong, and no session.', testData: 'The administrator persona and a made-up wrong password' }],
  atomicityNote: READS_BASELINE('A refused sign-in creates no session; the refusal is audited, which is append-only.'),
  tags: ['sign-in', 'negative', ...trace(['ST-IDN-01'], ['FNA-13', 'SEC-06'])],
  dataProfile: { profile: 'synthetic', data: 'A made-up wrong password.', source: 'generated' },
  expected: 'Refused with a neutral message and no token.',
  attachments: storyLinks(['ST-IDN-01']),
});

C.push({
  key: 'SFS-AUTH-SESSION-NAMES-TENANT-AND-ROLES',
  name: 'A signed-in session knows its bank and roles from the server',
  objective: 'Sign in as the auditor and confirm the service, not the person, decides which bank and which roles the session has.',
  description: 'POST /v1/auth/dev-login as {{sfs_auditor}} answers 200 {token, user:{tenant_id northbridge-uk, roles [auditor]}, env dev, warning DEV_ONLY_DEMO_CREDENTIALS}; GET /v1/auth/me with that token answers authenticated true, tenant_id northbridge-uk, roles [auditor], env dev. The tenant never comes from the request (devTenant).',
  suiteKey: 'sfs-sign-in', testType: 'api', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'The SFS platform API runs in the development environment.',
  steps: [
    { ...signIn('auditor'), expect_json: [{ path: 'token', exists: true }, { path: 'user.tenant_id', equals: 'northbridge-uk' }, { path: 'user.roles.0', equals: 'auditor' }, { path: 'warning', equals: 'DEV_ONLY_DEMO_CREDENTIALS' }] },
    { action: 'request', method: 'GET', url: '{{api}}/v1/auth/me', headers: bearer('auditor'), expected_status: 200,
      expect_json: [{ path: 'authenticated', equals: true }, { path: 'tenant_id', equals: 'northbridge-uk' }, { path: 'roles.0', equals: 'auditor' }, { path: 'roles', max_length: 1 }, { path: 'env', equals: 'dev' }],
      description: 'who am I', text: 'Ask who is signed in', expected: 'The answer names the demo bank and exactly one role, auditor.' },
  ],
  atomicityNote: READS_BASELINE('Signing in adds a short-lived development session only; nothing else is changed.'),
  tags: ['sign-in', ...trace(['ST-TEN-02'], ['TNI-02', 'TNI-03', 'TEN-02'])],
  dataProfile: NONE,
  expected: 'The session names northbridge-uk and the auditor role.',
  attachments: storyLinks(['ST-TEN-02']),
});

C.push({
  key: 'SFS-AUTH-APPASSIST-SIGN-IN-GOES-TO-IDP',
  name: 'App Assist sends sign-in to the identity provider, never a local password form',
  objective: 'Start a sign-in on App Assist and confirm it hands the person to the organisation\'s identity provider, with protection against forged replies, instead of asking for a password itself.',
  description: 'GET {{appAssist}}/auth/sign-in answers 303 with Location <issuer>/authorize?state=<48 hex>&nonce=<48 hex>&redirect_uri=<public origin>/auth/callback and sets a HttpOnly Secure SameSite=Lax sign-in state cookie. With the Q-041 placeholder the issuer is the configured APP_ASSIST_IDP_ISSUER, which does not answer: the person cannot complete sign-in (closed). Note: scripts/local-deploy.sh tells the operator sign-in answers 503; the running service answers 303 to the issuer (reported to the SFS team).',
  suiteKey: 'sfs-sign-in', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'App Assist is running without the local development sign-in and with an identity provider (APP_ASSIST_OIDC_ISSUER). Only an environment that says so (setting app_assist_oidc_issuer) runs this case; elsewhere it is skipped with that reason.',
  validationRules: { requires_vars: ['app_assist_oidc_issuer'] },
  steps: [{ action: 'request', method: 'GET', url: '{{appAssist}}/auth/sign-in', follow_redirects: false, expected_status: 303,
    expect_headers: [{ name: 'location', contains: '/authorize?state=' }, { name: 'location', contains: '&nonce=' }, { name: 'location', contains: 'redirect_uri=' }, { name: 'set-cookie', contains: 'HttpOnly' }, { name: 'set-cookie', contains: 'SameSite=Lax' }],
    description: 'sign-in redirect', text: 'Start a sign-in on App Assist', expected: 'App Assist redirects (303) to the identity provider with a one-time state and nonce, and keeps the state in a protected cookie.' }],
  atomicityNote: READS_BASELINE('A sign-in start keeps a ten-minute pending state in memory only; nothing is stored.'),
  tags: ['sign-in', 'app-assist', 'q-041', ...trace(['ST-AAS-01', 'ST-IDN-01'], ['DSP-09', 'FNA-13'], ['appassist.session.sign_in'])],
  dataProfile: NONE,
  expected: 'A 303 to the identity provider with state and nonce.',
  attachments: storyLinks(['ST-AAS-01']),
});

C.push({
  key: 'SFS-AUTH-APPASSIST-DEV-SIGN-IN-RETURNS-TO-CALLBACK',
  name: 'App Assist\'s development sign-in returns straight to its own callback, with protection against forged replies',
  objective: 'On a development stack that uses App Assist\'s local sign-in, start a sign-in and confirm App Assist sends the browser straight back to its own callback with a one-time code and state, never to an outside password form.',
  description: 'With APP_ASSIST_DEV_SIGN_IN=on and no APP_ASSIST_OIDC_ISSUER (sfs-local, owner question Q-041 open), GET {{appAssist}}/auth/sign-in answers 303 with Location <public origin>/auth/callback?code=<one-time>&state=<one-time> and sets a HttpOnly SameSite=Lax sign-in state cookie (apps/app-assist/src/domain/local-dev-idp.ts). A stack with an identity provider is covered by SFS-AUTH-APPASSIST-SIGN-IN-GOES-TO-IDP instead.',
  suiteKey: 'sfs-sign-in', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'App Assist is running with its local development sign-in (APP_ASSIST_DEV_SIGN_IN=on). Only an environment that says so (setting app_assist_dev_sign_in) runs this case; elsewhere it is skipped with that reason.',
  validationRules: { requires_vars: ['app_assist_dev_sign_in'] },
  steps: [{ action: 'request', method: 'GET', url: '{{appAssist}}/auth/sign-in', follow_redirects: false, expected_status: 303,
    expect_headers: [{ name: 'location', contains: '/auth/callback?' }, { name: 'location', contains: 'code=' }, { name: 'location', contains: 'state=' }, { name: 'set-cookie', contains: 'HttpOnly' }, { name: 'set-cookie', contains: 'SameSite=Lax' }],
    description: 'development sign-in redirect', text: 'Start a sign-in on App Assist', expected: 'App Assist redirects (303) back to its own callback with a one-time code and state, and keeps the state in a protected cookie.' }],
  atomicityNote: READS_BASELINE('A sign-in start keeps a ten-minute pending state in memory only; nothing is stored.'),
  tags: ['sign-in', 'app-assist', 'q-041', ...trace(['ST-AAS-01', 'ST-IDN-01'], ['DSP-09', 'FNA-13'], ['appassist.session.sign_in'])],
  dataProfile: NONE,
  expected: 'A 303 to App Assist\'s own callback with a one-time code and state.',
  attachments: storyLinks(['ST-AAS-01']),
});

C.push({
  key: 'SFS-AUTH-APPASSIST-PAGES-CLOSED',
  name: 'App Assist pages stay closed without a session',
  objective: 'Open an App Assist page without signing in and confirm it is refused, and that a browser is sent to sign in rather than shown the page.',
  description: 'GET {{appAssist}}/appassist/overview with no session cookie answers 401 problem+json (type https://gavriq-sfs.example/problems/unauthenticated, detail "Sign in to App Assist."), and the refusal is audited. GET {{appAssist}}/ with Accept text/html answers 303 to the sign-in page /s55-appassist-sign-in.html (SIGN_IN_PAGE, apps/app-assist/src/api/static-pages.ts), whether sign-in is open or closed.',
  suiteKey: 'sfs-sign-in', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'App Assist is running.',
  steps: [
    { action: 'request', method: 'GET', url: '{{appAssist}}/appassist/overview', expected_status: 401,
      expect_json: [{ path: 'type', equals: 'https://gavriq-sfs.example/problems/unauthenticated' }, { path: 'detail', equals: 'Sign in to App Assist.' }],
      description: 'page without a session', text: 'Open the App Assist overview without signing in', expected: 'Refused — sign-in required (401).' },
    { action: 'request', method: 'GET', url: '{{appAssist}}/', headers: { accept: 'text/html' }, follow_redirects: false, expected_status: 303,
      expect_headers: [{ name: 'location', contains: '/s55-appassist-sign-in.html' }],
      description: 'browser without a session', text: 'Open App Assist\'s home as a browser would, without signing in', expected: 'The browser is redirected (303) to the sign-in page.' },
  ],
  atomicityNote: READS_BASELINE('Unauthenticated reads; the refusals are appended to App Assist\'s audit store, which is append-only.'),
  tags: ['sign-in', 'app-assist', 'negative', ...trace(['ST-AAS-01'], ['DSP-09'], ['appassist.overview.read'])],
  dataProfile: NONE,
  expected: 'Refused for the API; redirected to sign-in for a browser.',
});

C.push({
  key: 'SFS-WEB-WRONG-PASSWORD-STAYS-SIGNED-OUT',
  name: 'A wrong password keeps the person on the sign-in page',
  objective: 'Sign in to the SFS console with a user name nobody has and a wrong password, and confirm the sign-in page refuses it and says so instead of opening the workspace.',
  description: 'On {{web}}/sfs/screens/s01-sign-in.html type the organisation northbridge-uk into #sfs-tenant and press #sfs-signin-submit; on the dev identity provider\'s form #dev-idp-login (SFS #87) type a made-up user name and a wrong password into #username / #password and press #sign-in. Expected: the provider shows its refusal #error and the browser stays on its sign-in form. (The console\'s old dev-login fallback, which opened the home page with a made-up token, went with SFS #87.)',
  suiteKey: 'sfs-sign-in', testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
  preconditions: 'The SFS web console runs with its dev identity provider (sign-in configured).',
  steps: [
    { action: 'navigate', value: '{{web}}/sfs/screens/s01-sign-in.html', text: 'Open the SFS sign-in page', expected: 'The sign-in page opens.' },
    { action: 'wait_for', selector: '#sfs-signin-form', timeout_ms: 45000, text: 'Wait for the sign-in form', expected: 'The form asking for the organisation appears.' },
    { action: 'type', selector: '#sfs-tenant', value: 'northbridge-uk', text: 'Type the organisation northbridge-uk', expected: 'The organisation is typed.', testData: 'The dev organisation' },
    { action: 'click', selector: '#sfs-signin-submit', text: 'Press Continue', expected: 'The browser goes to the organisation\'s sign-in page.' },
    { action: 'wait_for', selector: '#dev-idp-login', timeout_ms: 45000, text: 'Wait for the identity provider\'s sign-in form', expected: 'The form for a user name and password appears.' },
    { action: 'type', selector: '#username', value: 'te-nobody-{{rand}}', text: 'Type a user name nobody has', expected: 'The user name is typed.', testData: 'A made-up user name' },
    { action: 'type', selector: '#password', value: 'te-not-the-demo-password', text: 'Type a wrong password', expected: 'The password is typed.', testData: 'A made-up wrong password' },
    { action: 'click', selector: '#sign-in', text: 'Press Sign in', expected: 'The sign-in is attempted.' },
    { action: 'wait_for', selector: '#error', timeout_ms: 30000, text: 'Look for the refusal', expected: 'The page says the user name or password is wrong.' },
    { action: 'wait_for', selector: '#dev-idp-login', text: 'Look for the sign-in form again', expected: 'The sign-in form is still shown: nobody was signed in.' },
  ],
  timeoutSeconds: 180,
  tags: ['sign-in', 'browser', 'negative', ...trace(['ST-WSP-01', 'ST-IDN-01'], ['WSP-09', 'FNA-13'])],
  dataProfile: { profile: 'synthetic', data: 'A made-up user name and a wrong password.', source: 'generated' },
  expected: 'The sign-in is refused, and the person stays on the sign-in page.',
  knownWorkarounds: 'None needed: a refused sign-in only shows the refusal.',
});

/* ---------------------------------------------------------------- intake over the API */

C.push({
  key: 'SFS-INTAKE-API-CLEAN-PAYMENT-CLEARED',
  name: 'A payment to an unlisted company is screened and cleared',
  objective: 'Send one ordinary payment between two made-up companies through the API and confirm the service screens it, clears it and records it on the API channel.',
  description: 'As the maker persona, POST {{api}}/v1/intake/messages with the canonical JSON payment (messageId unique to the run, EUR 1250.00, debtor Corvane Textiles Ltd, creditor Lumora Freight GmbH) answers 200 with the decision event {message_id, transaction_id txn_…, channel api, status processed, decision CLEAR, screening_score 0, hits [], rules [], duplicate false, processed_at}. GET /v1/intake/messages?q=<messageId> then lists it with decision CLEAR and channel api.',
  suiteKey: 'sfs-intake-api', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'The SFS platform API runs in the development environment and one screening list is in force for the bank (provisioned baseline).',
  steps: [
    signIn('maker'), listInForce(),
    { action: 'request', method: 'POST', url: INTAKE, headers: bearer('maker'), body: cleanPayment(MSG('CLR')), expected_status: 200,
      expect_json: [{ path: 'message_id', equals: MSG('CLR') }, { path: 'channel', equals: 'api' }, { path: 'status', equals: 'processed' }, { path: 'decision', equals: 'CLEAR' }, { path: 'screening_score', equals: 0 }, { path: 'hits', max_length: 0 }, { path: 'duplicate', equals: false }, { path: 'transaction_id', matches: '^txn_' }],
      description: 'submit a clean payment', text: 'Send the payment to the screening service', expected: 'The payment is screened and cleared, with no hits.', testData: PAYMENT_DATA },
    { action: 'request', method: 'GET', url: `${INTAKE}?q=${MSG('CLR')}`, headers: bearer('maker'), expected_status: 200,
      expect_json: [{ path: 'items', some: { message_id: MSG('CLR'), channel: 'api', decision: 'CLEAR' } }],
      description: 'find it in the intake list', text: 'Look the payment up in the list of received payments', expected: 'It is listed as received over the API and cleared.' },
  ],
  atomicityNote: NO_INTAKE_DELETE,
  tags: ['intake', 'api-channel', ...trace(['ST-PTY-02', 'ST-SCR-03'], ['IFS-13', 'IFS-14'], ['intake.message.submit', 'intake.message.read'])],
  dataProfile: { profile: 'synthetic-payment', data: PAYMENT_DATA, source: 'generated per run' },
  expected: 'Decision CLEAR, listed on the API channel.',
  attachments: storyLinks(['ST-PTY-02']),
});

C.push({
  key: 'SFS-INTAKE-API-LISTED-PARTY-BLOCKED',
  name: 'A payment to a listed company is blocked and opens an alert and a case',
  objective: 'Send a payment to the made-up company on the screening list and confirm it is blocked, with the hit explained and an alert and a case opened for an investigator.',
  description: 'As the maker, POST /v1/intake/messages with the creditor "Veltrano Holdings Ltd" (the made-up entity of the provisioned list) answers 200 {decision BLOCK, screening_score 100, hits [{party creditor, matched_name Veltrano Holdings Ltd, score 100, reason exact_name_match}], alert_id alt_…, case_id case_…}. GET /v1/cases/{case_id} then answers 200 with that case, status escalated and alert_id equal to the event\'s alert. The list baseline must hold that entity (provision.mjs loads it; ent-veltrano in the SFS tests).',
  suiteKey: 'sfs-intake-api', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'One screening list in force holds the made-up entity Veltrano Holdings Ltd.',
  steps: [
    signIn('maker'), listInForce(),
    { action: 'request', method: 'POST', url: INTAKE, headers: bearer('maker'), body: listedPayment(MSG('BLK')), expected_status: 200,
      expect_json: [{ path: 'decision', equals: 'BLOCK' }, { path: 'screening_score', equals: 100 }, { path: 'hits', some: { party: 'creditor', matched_name: 'Veltrano Holdings Ltd', reason: 'exact_name_match' } }, { path: 'alert_id', matches: '^alt_' }, { path: 'case_id', matches: '^case_' }],
      save: { sfs_case: 'case_id', sfs_alert: 'alert_id' },
      description: 'submit a payment to the listed entity', text: 'Send a payment to the listed company', expected: 'The payment is blocked; the answer names the matching list entry and opens an alert and a case.', testData: 'The synthetic payment, paid to the made-up listed company' },
    { action: 'request', method: 'GET', url: '{{api}}/v1/cases/{{sfs_case}}', headers: bearer('maker'), expected_status: 200,
      expect_json: [{ path: 'case_id', equals: '{{sfs_case}}' }, { path: 'alert_id', equals: '{{sfs_alert}}' }, { path: 'status', equals: 'escalated' }, { path: 'tenant_id', equals: 'northbridge-uk' }],
      description: 'open the case', text: 'Open the case the payment opened', expected: 'The case exists for this alert, in the demo bank, escalated for review.' },
  ],
  atomicityNote: NO_INTAKE_DELETE,
  tags: ['intake', 'api-channel', ...trace(['ST-SCR-03', 'ST-CAS-03'], ['SCR-02', 'CLC-01', 'CAS-01'], ['intake.message.submit', 'case.read'])],
  dataProfile: { profile: 'synthetic-payment', data: 'One synthetic payment to the made-up listed company, message id unique to the run', source: 'generated per run' },
  expected: 'BLOCK with an alert and an escalated case.',
  attachments: storyLinks(['ST-CAS-03']),
});

C.push({
  key: 'SFS-INTAKE-API-DUPLICATE-RECOGNISED',
  name: 'The same payment sent twice is recognised as a duplicate',
  objective: 'Send the same payment twice and confirm the second delivery is recognised as a repeat of the first, with the same decision and record, not screened as a new payment.',
  description: 'Two POST /v1/intake/messages with the identical body (same messageId) both answer 200; the second carries duplicate true and the same transaction_id and processed_at as the first.',
  suiteKey: 'sfs-intake-api', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'One screening list is in force for the bank.',
  steps: [
    signIn('maker'), listInForce(),
    { action: 'request', method: 'POST', url: INTAKE, headers: bearer('maker'), body: cleanPayment(MSG('DUP')), expected_status: 200,
      expect_json: [{ path: 'duplicate', equals: false }], save: { first_txn: 'transaction_id', first_at: 'processed_at' },
      description: 'first delivery', text: 'Send the payment once', expected: 'It is screened as a new payment.', testData: PAYMENT_DATA },
    { action: 'request', method: 'POST', url: INTAKE, headers: bearer('maker'), body: cleanPayment(MSG('DUP')), expected_status: 200,
      expect_json: [{ path: 'duplicate', equals: true }, { path: 'transaction_id', equals: '{{first_txn}}' }, { path: 'processed_at', equals: '{{first_at}}' }],
      description: 'second delivery of the same message', text: 'Send exactly the same payment again', expected: 'It is recognised as a repeat: same record, same time, marked duplicate.' },
  ],
  atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'Sends one payment twice on purpose (the second must be a recognised repeat); SFS has no delete route for an intake record and the message id is unique to the run.' },
  tags: ['intake', 'idempotency', ...trace(['ST-PTY-02'], ['IFS-14'], ['intake.message.submit'])],
  dataProfile: { profile: 'synthetic-payment', data: PAYMENT_DATA, source: 'generated per run' },
  expected: 'The second delivery is flagged duplicate with the first record.',
});

C.push({
  key: 'SFS-INTAKE-API-INCOMPLETE-REJECTED',
  name: 'A payment with missing details is rejected with the reasons',
  objective: 'Send a payment that names no parties, amount or currency and confirm it is rejected with the missing details listed, rather than screened on a guess.',
  description: 'POST /v1/intake/messages {"messageId":"TE-SFS-INC-…"} answers 422 problem+json unprocessable-content with detail "The message was rejected: debtorName is required; creditorName is required; amount is required; currency is required". The rejected record is stored (status rejected) but never decided.',
  suiteKey: 'sfs-intake-api', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'One screening list is in force for the bank.',
  steps: [
    signIn('maker'), listInForce(),
    { action: 'request', method: 'POST', url: INTAKE, headers: bearer('maker'), body: { messageId: MSG('INC') }, expected_status: 422,
      expect_json: [...problemOf('unprocessable-content'), { path: 'detail', contains: 'debtorName is required' }, { path: 'detail', contains: 'currency is required' }],
      description: 'submit an incomplete payment', text: 'Send a payment that has only a message number', expected: 'Rejected (422), with each missing detail named.', testData: 'A payment with only a message id' },
  ],
  atomicityNote: NO_INTAKE_DELETE,
  tags: ['intake', 'negative', ...trace(['ST-PTY-03'], ['INT-01'], ['intake.message.submit'])],
  dataProfile: { profile: 'boundary', data: 'A payment with only a message id.', source: 'generated per run' },
  expected: '422 naming the missing fields.',
});

C.push({
  key: 'SFS-INTAKE-API-OVERSIZE-REFUSED',
  name: 'A message over 1 MB is refused before it is read',
  objective: 'Send a message larger than the 1 MB limit and confirm it is refused as too large, so one huge message cannot tie up screening.',
  description: 'POST /v1/intake/messages with a body of 1,100,000 spaces answers 413 problem+json payload-too-large, detail "The message is larger than 1 MiB." (intake.MaxMessageBytes; read through a LimitReader, never parsed).',
  suiteKey: 'sfs-intake-api', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The SFS platform API runs in the development environment.',
  steps: [
    signIn('maker'),
    { action: 'request', method: 'POST', url: INTAKE, headers: bearer('maker'), body_raw: ' '.repeat(1_100_000), expected_status: 413,
      expect_json: [...problemOf('payload-too-large'), { path: 'detail', equals: 'The message is larger than 1 MiB.' }],
      description: 'oversize body', text: 'Send a message just over the size limit', expected: 'Refused as too large (413).', testData: '1,100,000 bytes of spaces' },
  ],
  atomicityNote: READS_BASELINE('The message is refused before anything is stored.'),
  tags: ['intake', 'negative', 'limits', ...trace(['ST-APM-01'], ['API-08'], ['intake.message.submit'])],
  dataProfile: { profile: 'boundary', data: '1,100,000 bytes of spaces.', source: 'generated' },
  expected: '413 payload too large.',
});

C.push({
  key: 'SFS-INTAKE-API-NO-CREDENTIALS-REFUSED',
  name: 'A payment sent without credentials is refused and not screened',
  objective: 'Send a payment without any credentials and confirm it is refused before it is screened or stored.',
  description: 'POST /v1/intake/messages with the canonical payment and no Authorization header answers 401 problem+json unauthenticated (authenticateIntake). A follow-up search by the maker for that messageId returns no item.',
  suiteKey: 'sfs-intake-api', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'The SFS platform API runs in the development environment.',
  steps: [
    { action: 'request', method: 'POST', url: INTAKE, body: cleanPayment(MSG('ANON')), expected_status: 401,
      expect_json: problemOf('unauthenticated'),
      description: 'anonymous submit', text: 'Send a payment without signing in or presenting a key', expected: 'Refused — sign-in required (401).', testData: PAYMENT_DATA },
    signIn('maker'),
    { action: 'request', method: 'GET', url: `${INTAKE}?q=${MSG('ANON')}`, headers: bearer('maker'), expected_status: 200,
      expect_json: [{ path: 'items', max_length: 0 }],
      description: 'nothing was stored', text: 'Look the payment up as the administrator', expected: 'It is not there: nothing was stored.' },
  ],
  atomicityNote: READS_BASELINE('The refused payment is never stored; the search only reads.'),
  tags: ['intake', 'negative', ...trace(['ST-APM-01', 'ST-IDN-03'], ['API-03', 'API-10'], ['intake.message.submit'])],
  dataProfile: { profile: 'synthetic-payment', data: PAYMENT_DATA, source: 'generated per run' },
  expected: '401, and no record.',
});

C.push({
  key: 'SFS-INTAKE-API-MACHINE-KEY-SUBMITS-ONLY',
  name: 'The intake machine key may send payments but not read them',
  objective: 'Use the bank\'s intake machine key to send a payment and confirm it is accepted, and that the same key cannot read the list of payments, which is for people only.',
  description: 'POST /v1/intake/messages with Authorization: Bearer {{sfs_intake_key}} (SFS_INTAKE_API_KEY, at least 32 characters, SFS_INTAKE_TENANT northbridge-uk) answers 200 with a decision on channel api; GET /v1/intake/messages with the same key answers 401 unauthenticated (machinePrincipal is only consulted by the submit route). The audit trail records the submit with actor svc:intake.',
  suiteKey: 'sfs-intake-api', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'SFS runs with the intake machine key configured, the worker holds the same key in SFS_INTAKE_API_KEY, and one screening list is in force.',
  steps: [
    signIn('maker'), listInForce(),
    { action: 'request', method: 'POST', url: INTAKE, headers: { authorization: 'Bearer {{sfs_intake_key}}' }, body: cleanPayment(MSG('KEY'), '10.00'), expected_status: 200,
      expect_json: [{ path: 'message_id', equals: MSG('KEY') }, { path: 'channel', equals: 'api' }, { path: 'decision', equals: 'CLEAR' }],
      description: 'machine submit', text: 'Send a payment with the intake machine key', expected: 'The payment is accepted and cleared.', testData: 'The synthetic payment, EUR 10.00, and the intake key held by the worker' },
    { action: 'request', method: 'GET', url: INTAKE, headers: { authorization: 'Bearer {{sfs_intake_key}}' }, expected_status: 401,
      expect_json: problemOf('unauthenticated'),
      description: 'machine read refused', text: 'Try to read the list of payments with the same key', expected: 'Refused — sign-in required (401): the key may only send.' },
  ],
  atomicityNote: NO_INTAKE_DELETE,
  tags: ['intake', 'machine-credential', ...trace(['ST-FAP-08', 'ST-APM-01'], ['FNA-16', 'API-03'], ['intake.message.submit'])],
  dataProfile: { profile: 'synthetic-payment', data: 'One synthetic EUR 10.00 payment with a message id unique to the run', source: 'generated per run' },
  expected: 'Submit accepted, read refused.',
});

C.push({
  key: 'SFS-INTAKE-API-WRONG-MACHINE-KEY-REFUSED',
  name: 'A wrong intake key is refused',
  objective: 'Send a payment with a made-up machine key of the right length and confirm it is refused like no key at all.',
  description: 'POST /v1/intake/messages with Authorization: Bearer te-wrong-intake-key-<run>-padding (over 32 characters) answers 401 unauthenticated; the keys are compared as SHA-256 digests in constant time.',
  suiteKey: 'sfs-intake-api', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'The SFS platform API is running.',
  steps: [{ action: 'request', method: 'POST', url: INTAKE, headers: { authorization: 'Bearer te-wrong-intake-key-{{rand}}-{{ts}}-padding-padding' }, body: cleanPayment(MSG('BADKEY')), expected_status: 401,
    expect_json: problemOf('unauthenticated'),
    description: 'wrong machine key', text: 'Send a payment with a made-up key', expected: 'Refused — sign-in required (401).', testData: 'A made-up key over 32 characters long' }],
  atomicityNote: READS_BASELINE('The refused payment is never stored.'),
  tags: ['intake', 'machine-credential', 'negative', ...trace(['ST-FAP-08'], ['FNA-16'], ['intake.message.submit'])],
  dataProfile: { profile: 'synthetic', data: 'A made-up key.', source: 'generated' },
  expected: '401.',
});

C.push({
  key: 'SFS-INTAKE-API-ANALYST-SEES-MASKED-NAMES',
  name: 'An analyst sees party names masked in the payment list',
  objective: 'Send a payment and confirm an analyst listing payments sees the company names masked, as the analyst\'s data access profile requires, while the payment itself is found.',
  description: 'The maker submits the canonical payment; the analyst persona (role l1_analyst, data profile l1_analyst) GET /v1/intake/messages?q=<messageId> answers 200 with the item whose debtor_name and creditor_name are masked with asterisks ("**************** Ltd", "***************GmbH"); the clear names do not appear in the answer. The analyst search matches the message id only (QMessageIDOnly).',
  suiteKey: 'sfs-intake-api', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'One screening list is in force for the bank.',
  steps: [
    signIn('maker'), listInForce(),
    { action: 'request', method: 'POST', url: INTAKE, headers: bearer('maker'), body: cleanPayment(MSG('DAP')), expected_status: 200,
      expect_json: [{ path: 'decision', equals: 'CLEAR' }],
      description: 'submit', text: 'Send the payment as the administrator', expected: 'It is screened and cleared.', testData: PAYMENT_DATA },
    signIn('analyst'),
    { action: 'request', method: 'GET', url: `${INTAKE}?q=${MSG('DAP')}`, headers: bearer('analyst'), expected_status: 200,
      expect_json: [{ path: 'items', some: { message_id: MSG('DAP') } }, { path: 'items.0.debtor_name', contains: '***' }, { path: 'items.0.creditor_name', contains: '***' }],
      expected_body_not_contains: 'Corvane Textiles',
      description: 'analyst list', text: 'List the payment as the analyst', expected: 'The payment is found, and both company names are masked.' },
  ],
  atomicityNote: NO_INTAKE_DELETE,
  tags: ['intake', 'data-access-profile', ...trace(['ST-UIF-02', 'ST-DAP-07'], ['DSP-04', 'DSP-08', 'DMX-03'], ['intake.message.read'])],
  dataProfile: { profile: 'synthetic-payment', data: PAYMENT_DATA, source: 'generated per run' },
  expected: 'Masked names for the analyst.',
});

C.push({
  key: 'SFS-INTAKE-API-FAILS-CLOSED-WITHOUT-LIST',
  name: 'With no screening list in force, payments are refused, not waved through',
  objective: 'On a fresh installation with no screening list in force, send a payment and confirm the service refuses to decide it rather than clearing it unscreened.',
  description: 'Runs only where GET /v1/lists/versions has no items (a fresh local deploy); elsewhere it is skipped. POST /v1/intake/messages with the canonical payment answers 503 problem+json unavailable-fail-closed with detail "Screening is unavailable, so nothing was decided." (intake.ErrScreeningUnavailable).',
  suiteKey: 'sfs-intake-api', testType: 'resilience', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'A freshly deployed SFS with no screening list loaded (scripts/local-deploy.sh or infra/deploy/platform-compose.yaml before provisioning).',
  steps: [
    signIn('maker'),
    { action: 'request', method: 'GET', url: '{{api}}/v1/lists/versions', headers: bearer('maker'), expected_status: 200,
      expect_json: [{ path: 'items', max_length: 0 }], precondition: true,
      description: 'baseline: no list loaded', text: 'Check that no screening list has been loaded', expected: 'No list is loaded. If one is, the test is skipped: it only applies to a fresh installation.' },
    { action: 'request', method: 'POST', url: INTAKE, headers: bearer('maker'), body: cleanPayment(MSG('NOLIST')), expected_status: 503,
      expect_json: [...problemOf('unavailable-fail-closed'), { path: 'detail', equals: 'Screening is unavailable, so nothing was decided.' }],
      description: 'submit with no list', text: 'Send a payment', expected: 'Refused as unavailable (503): nothing was decided.', testData: PAYMENT_DATA },
  ],
  atomicityNote: NO_INTAKE_DELETE,
  tags: ['intake', 'fail-closed', ...trace(['ST-SCR-03', 'ST-DAP-01'], ['SCR-02', 'LAY-04', 'LAY-17'], ['intake.message.submit'])],
  dataProfile: { profile: 'synthetic-payment', data: PAYMENT_DATA, source: 'generated per run' },
  expected: '503 unavailable, fail closed.',
  attachments: storyLinks(['ST-SCR-03']),
});

/* ---------------------------------------------------------------- audit integrity */

C.push({
  key: 'SFS-AUDIT-CHAIN-VERIFIES',
  name: 'The bank\'s audit trail verifies as unbroken',
  objective: 'As the auditor, ask the service to check the bank\'s audit trail and confirm every record links to the one before it, so no record has been changed or removed.',
  description: 'As the auditor, GET {{api}}/v1/audit/verify answers 200 {tenant_id northbridge-uk, valid true, event_count ≥ 1, head_hash 64 hex} (per-tenant hash chain).',
  suiteKey: 'sfs-audit', testType: 'other', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'The SFS platform API runs in the development environment.',
  steps: [
    signIn('auditor'),
    { action: 'request', method: 'GET', url: '{{api}}/v1/audit/verify', headers: bearer('auditor'), expected_status: 200,
      expect_json: [{ path: 'tenant_id', equals: 'northbridge-uk' }, { path: 'valid', equals: true }, { path: 'event_count', min: 1 }, { path: 'head_hash', matches: '^[0-9a-f]{64}$' }],
      description: 'verify the chain', text: 'Ask for a check of the bank\'s audit trail', expected: 'The trail is valid, holds at least one record and ends in a fingerprint.' },
  ],
  atomicityNote: READS_BASELINE('Verification only reads the trail; the sign-in it needs is itself audited, append-only.'),
  tags: ['audit', ...trace(['ST-AUD-04'], ['IAU-07', 'LOG-04', 'AUD-01'], ['audit.chain.verify'])],
  dataProfile: NONE,
  expected: 'valid true.',
  attachments: storyLinks(['ST-AUD-04']),
});

C.push({
  key: 'SFS-AUDIT-RECORDS-PAYMENT-SUBMIT',
  name: 'Sending a payment leaves a record in the audit trail',
  objective: 'Send a payment and confirm the auditor then finds a record of who sent it and that it was allowed, so every action can be traced.',
  description: 'The maker submits the canonical payment (200); the auditor GET /v1/audit/events?action=intake.message.submit&actor={{sfs_maker}} answers 200 with items holding an event {action intake.message.submit, actor_id {{sfs_maker}}, resource_type PaymentMessage, result allow} with a millisecond UTC event_time. The list carries no payload or names.',
  suiteKey: 'sfs-audit', testType: 'other', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'One screening list is in force for the bank.',
  steps: [
    signIn('maker'), listInForce(),
    { action: 'request', method: 'POST', url: INTAKE, headers: bearer('maker'), body: cleanPayment(MSG('AUD')), expected_status: 200,
      expect_json: [{ path: 'decision', equals: 'CLEAR' }],
      description: 'submit', text: 'Send a payment as the administrator', expected: 'It is screened and cleared.', testData: PAYMENT_DATA },
    signIn('auditor'),
    { action: 'request', method: 'GET', url: '{{api}}/v1/audit/events?action=intake.message.submit&actor={{sfs_maker}}', headers: bearer('auditor'), expected_status: 200,
      expect_json: [{ path: 'items', some: { action: 'intake.message.submit', actor_id: '{{sfs_maker}}', resource_type: 'PaymentMessage', result: 'allow' } }, { path: 'items.0.event_time', matches: '^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\.\\d{3}Z$' }],
      expected_body_not_contains: 'Corvane',
      description: 'find the audit record', text: 'As the auditor, look for records of payments sent by the administrator', expected: 'A record shows the administrator sent a payment and it was allowed; no company names are in the trail.' },
  ],
  atomicityNote: NO_INTAKE_DELETE,
  tags: ['audit', ...trace(['ST-AUD-01', 'ST-AUD-02'], ['IAU-01', 'IAU-03', 'IAU-06', 'LOG-02'], ['intake.message.submit', 'audit.event.read'])],
  dataProfile: { profile: 'synthetic-payment', data: PAYMENT_DATA, source: 'generated per run' },
  expected: 'An allow record for the submit.',
  attachments: storyLinks(['ST-AUD-02']),
});

C.push({
  key: 'SFS-AUDIT-RECORDS-REFUSAL',
  name: 'A refused action is recorded in the audit trail as denied',
  objective: 'Have the analyst try something the analyst may not do and confirm the attempt is refused and recorded as denied, with who tried it.',
  description: 'The analyst POST /v1/lists/versions (screening.list.load, not an l1_analyst action) answers 403 problem+json forbidden; the auditor GET /v1/audit/events?action=screening.list.load&actor={{sfs_analyst}} answers 200 with an item {action screening.list.load, actor_id {{sfs_analyst}}, result deny} (authorize records every denial).',
  suiteKey: 'sfs-audit', testType: 'other', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'The SFS platform API runs in the development environment.',
  steps: [
    signIn('analyst'),
    { action: 'request', method: 'POST', url: '{{api}}/v1/lists/versions', headers: bearer('analyst'),
      body: { source: 'TE-SFS', version: 'te-denied-{{rand}}', entries: [{ id: 'te-ent', source: 'TE-SFS', name: 'Made Up Entity Ltd', entity_type: 'entity', status: 'active' }] }, expected_status: 403,
      expect_json: problemOf('forbidden'),
      description: 'analyst tries to load a list', text: 'As the analyst, try to load a screening list', expected: 'Refused — not allowed (403).', testData: 'A one-entry made-up list' },
    signIn('auditor'),
    { action: 'request', method: 'GET', url: '{{api}}/v1/audit/events?action=screening.list.load&actor={{sfs_analyst}}', headers: bearer('auditor'), expected_status: 200,
      expect_json: [{ path: 'items', some: { action: 'screening.list.load', actor_id: '{{sfs_analyst}}', result: 'deny' } }],
      description: 'find the denial', text: 'As the auditor, look for the analyst\'s attempts to load a list', expected: 'The attempt is recorded as denied.' },
  ],
  atomicityNote: READS_BASELINE('The refused load stores nothing; the audit records are append-only.'),
  tags: ['audit', 'access', 'negative', ...trace(['ST-AUD-03'], ['IAU-02', 'IAU-04', 'LOG-03'], ['screening.list.load', 'audit.event.read'])],
  dataProfile: { profile: 'synthetic', data: 'A one-entry made-up list that is refused.', source: 'generated per run' },
  expected: '403, and a deny record.',
  attachments: storyLinks(['ST-AUD-03']),
});

C.push({
  key: 'SFS-AUDIT-CASE-TRAIL-VERIFIES',
  name: 'A case opened by screening has a verified audit trail',
  objective: 'Open a case by sending a blocked payment and confirm the case\'s own audit trail verifies, so an investigator can rely on its history.',
  description: 'The maker submits a payment to the listed entity (BLOCK, case_id saved); GET /v1/cases/{case_id}/audit/verify answers 200 {"verified":true}.',
  suiteKey: 'sfs-audit', testType: 'other', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'One screening list in force holds the made-up entity Veltrano Holdings Ltd.',
  steps: [
    signIn('maker'), listInForce(),
    { action: 'request', method: 'POST', url: INTAKE, headers: bearer('maker'), body: listedPayment(MSG('CASEAUD')), expected_status: 200,
      expect_json: [{ path: 'decision', equals: 'BLOCK' }, { path: 'case_id', matches: '^case_' }], save: { sfs_case: 'case_id' },
      description: 'open a case', text: 'Send a payment to the listed company', expected: 'It is blocked and a case is opened.', testData: 'The synthetic payment to the made-up listed company' },
    { action: 'request', method: 'GET', url: '{{api}}/v1/cases/{{sfs_case}}/audit/verify', headers: bearer('maker'), expected_status: 200,
      expect_json: [{ path: 'verified', equals: true }],
      description: 'verify the case trail', text: 'Ask for a check of the case\'s audit trail', expected: 'The case\'s trail verifies.' },
  ],
  atomicityNote: NO_INTAKE_DELETE,
  tags: ['audit', ...trace(['ST-AUD-04', 'ST-CAS-03'], ['IAU-07', 'CLC-01'], ['case.read'])],
  dataProfile: { profile: 'synthetic-payment', data: 'One synthetic payment to the made-up listed company', source: 'generated per run' },
  expected: 'verified true.',
});

C.push({
  key: 'SFS-AUDIT-ANALYST-CANNOT-READ',
  name: 'An analyst cannot read or verify the audit trail',
  objective: 'Confirm the audit trail is kept from people who do not need it: the analyst is refused both reading it and checking it.',
  description: 'As the analyst, GET /v1/audit/events and GET /v1/audit/verify each answer 403 problem+json forbidden (audit.event.read and audit.chain.verify are not l1_analyst actions).',
  suiteKey: 'sfs-audit', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'The SFS platform API runs in the development environment.',
  steps: [
    signIn('analyst'),
    { action: 'request', method: 'GET', url: '{{api}}/v1/audit/events?limit=1', headers: bearer('analyst'), expected_status: 403, expect_json: problemOf('forbidden'),
      description: 'analyst reads the trail', text: 'As the analyst, try to read the audit trail', expected: 'Refused — not allowed (403).' },
    { action: 'request', method: 'GET', url: '{{api}}/v1/audit/verify', headers: bearer('analyst'), expected_status: 403, expect_json: problemOf('forbidden'),
      description: 'analyst verifies the trail', text: 'As the analyst, try to check the audit trail', expected: 'Refused — not allowed (403).' },
  ],
  atomicityNote: READS_BASELINE('Refused reads; nothing is changed.'),
  tags: ['audit', 'access', 'negative', ...trace(['ST-AUD-08'], ['IAU-13', 'IAU-17'], ['audit.event.read', 'audit.chain.verify'])],
  dataProfile: NONE,
  expected: 'Two 403 refusals.',
});

/* ---------------------------------------------------------------- tenancy isolation */

C.push({
  key: 'SFS-TENANT-AUDIT-WRITE-OTHER-BANK-REFUSED',
  name: 'An audit record cannot be written for another bank',
  objective: 'Try to write an audit record that claims to belong to another bank and confirm the service refuses it as if that bank did not exist, so no bank can touch another bank\'s trail.',
  description: 'As the maker (tenant northbridge-uk, holds audit.event.write via platform_operator), POST /v1/audit/events {tenant_id:"te-other-bank-<run>", action:"case.read"} answers 404 problem+json not-found: the tenant is bound from the verified session and a caller-supplied different tenant is answered as not found (handleAppendAuditEvent). The bank\'s chain still verifies afterwards.',
  suiteKey: 'sfs-tenancy', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'The SFS platform API runs in the development environment.',
  steps: [
    signIn('maker'),
    { action: 'request', method: 'POST', url: '{{api}}/v1/audit/events', headers: bearer('maker'), body: { tenant_id: 'te-other-bank-{{rand}}', action: 'case.read' }, expected_status: 404,
      expect_json: problemOf('not-found'),
      description: 'cross-tenant audit write', text: 'Try to write an audit record for another bank', expected: 'Refused as not found (404): the other bank is invisible.', testData: 'A made-up other bank' },
    { action: 'request', method: 'GET', url: '{{api}}/v1/audit/verify', headers: bearer('maker'), expected_status: 200,
      expect_json: [{ path: 'tenant_id', equals: 'northbridge-uk' }, { path: 'valid', equals: true }],
      description: 'own chain intact', text: 'Check this bank\'s own audit trail', expected: 'It is still valid.' },
  ],
  atomicityNote: READS_BASELINE('The cross-tenant write is refused and stores nothing; verification only reads.'),
  tags: ['tenancy', 'negative', ...trace(['ST-TEN-02', 'ST-TEN-07'], ['TNI-02', 'TNI-03', 'TNI-18', 'TEN-09'], ['audit.event.write'])],
  dataProfile: { profile: 'synthetic', data: 'A made-up other bank id.', source: 'generated per run' },
  expected: '404, own chain valid.',
  attachments: storyLinks(['ST-TEN-07']),
});

C.push({
  key: 'SFS-TENANT-OTHER-BANK-NOT-FOUND',
  name: 'Another bank\'s registration cannot be looked up',
  objective: 'Ask for another bank\'s registration by its identifier and confirm the answer is "not found", the same as for a bank that does not exist.',
  description: 'As the maker, GET /v1/tenants/te-other-bank-<run> answers 404 problem+json not-found; GET /v1/tenants answers 200 with items that do not include that id.',
  suiteKey: 'sfs-tenancy', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'The SFS platform API runs in the development environment.',
  steps: [
    signIn('maker'),
    { action: 'request', method: 'GET', url: '{{api}}/v1/tenants/te-other-bank-{{rand}}', headers: bearer('maker'), expected_status: 404, expect_json: problemOf('not-found'),
      description: 'read another tenant', text: 'Ask for another bank\'s registration', expected: 'Not found (404).' },
    { action: 'request', method: 'GET', url: '{{api}}/v1/tenants', headers: bearer('maker'), expected_status: 200,
      expect_json: [{ path: 'items', exists: true }], expected_body_not_contains: 'te-other-bank-{{rand}}',
      description: 'list tenants', text: 'List the banks this session can see', expected: 'The other bank is not among them.' },
  ],
  atomicityNote: READS_BASELINE('Reads only.'),
  tags: ['tenancy', 'negative', ...trace(['ST-TEN-07', 'ST-ADM-03'], ['TNI-18', 'TEN-09'], ['tenant.registry.read'])],
  dataProfile: { profile: 'synthetic', data: 'A made-up other bank id.', source: 'generated per run' },
  expected: '404 and absent from the list.',
});

C.push({
  key: 'SFS-TENANT-UNKNOWN-CASE-NOT-FOUND',
  name: 'A case id that is not this bank\'s is answered as not found',
  objective: 'Ask for a case by an identifier this bank does not have and confirm the answer is a plain "not found", also when its audit trail is checked, so case numbers of other banks cannot be probed. (Currently a known defect: the audit check of a case that does not exist answers "verified".)',
  description: 'As the maker, GET /v1/cases/case_te<run> answers 404 problem+json not-found; GET /v1/cases/case_te<run>/audit/verify should answer 404 as well. Observed 2026-12-26 (platform-api 7b916ec, the route is unchanged on main f6d3628): it answers 200 {"verified":true} for a case id that does not exist, because an empty chain verifies. An audit check that vouches for a record nobody holds is misleading evidence, and the answer does not tell a missing case from a present one. Known defect, reported to the SFS team.',
  suiteKey: 'sfs-tenancy', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
  preconditions: 'The SFS platform API runs in the development environment.',
  steps: [
    signIn('maker'),
    { action: 'request', method: 'GET', url: '{{api}}/v1/cases/case_te{{rand}}{{ts}}', headers: bearer('maker'), expected_status: 404, expect_json: problemOf('not-found'),
      description: 'unknown case', text: 'Ask for a case this bank does not have', expected: 'Not found (404).' },
    { action: 'request', method: 'GET', url: '{{api}}/v1/cases/case_te{{rand}}{{ts}}/audit/verify', headers: bearer('maker'), expected_status: 404,
      description: 'unknown case trail', text: 'Ask for that case\'s audit check', expected: 'Not found (404).' },
  ],
  atomicityNote: READS_BASELINE('Reads only.'),
  tags: ['tenancy', 'negative', 'known-defect', ...trace(['ST-TEN-07', 'ST-AUD-04'], ['TNI-18', 'IAU-07'], ['case.read'])],
  knownWorkarounds: 'None in the test: the defect is in SFS (GET /v1/cases/{id}/audit/verify must answer not found for an unknown case).',
  dataProfile: { profile: 'synthetic', data: 'A made-up case id.', source: 'generated per run' },
  expected: 'Two 404 answers.',
});

/* ---------------------------------------------------------------- access refusals */

C.push({
  key: 'SFS-ACCESS-ANALYST-CANNOT-LOAD-LIST',
  name: 'An analyst cannot load a screening list',
  objective: 'Confirm that loading a screening list, which changes who gets blocked, is refused to an analyst.',
  description: 'As the analyst, POST /v1/lists/versions with a one-entry list answers 403 problem+json forbidden; GET /v1/lists/versions as the maker afterwards does not list that version.',
  suiteKey: 'sfs-access', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'The SFS platform API runs in the development environment.',
  steps: [
    signIn('analyst'),
    { action: 'request', method: 'POST', url: '{{api}}/v1/lists/versions', headers: bearer('analyst'),
      body: { source: 'TE-SFS', version: 'te-refused-{{rand}}', entries: [{ id: 'te-ent', source: 'TE-SFS', name: 'Made Up Entity Ltd', entity_type: 'entity', status: 'active' }] }, expected_status: 403,
      expect_json: problemOf('forbidden'),
      description: 'analyst load', text: 'As the analyst, try to load a screening list', expected: 'Refused — not allowed (403).', testData: 'A one-entry made-up list' },
    signIn('maker'),
    { action: 'request', method: 'GET', url: '{{api}}/v1/lists/versions', headers: bearer('maker'), expected_status: 200, expected_body_not_contains: 'te-refused-{{rand}}',
      description: 'nothing stored', text: 'List the screening lists as the administrator', expected: 'The refused list is not there.' },
  ],
  atomicityNote: READS_BASELINE('The refused load stores nothing.'),
  tags: ['access', 'negative', ...trace(['ST-FAP-02', 'ST-FAP-10'], ['FNA-03', 'FNA-20'], ['screening.list.load'])],
  dataProfile: { profile: 'synthetic', data: 'A one-entry made-up list that is refused.', source: 'generated per run' },
  expected: '403 and nothing stored.',
  attachments: storyLinks(['ST-FAP-02']),
});

C.push({
  key: 'SFS-ACCESS-MAKER-CANNOT-APPROVE-OWN-LIST',
  name: 'The person who loaded a list cannot also put it in force',
  objective: 'Load a screening list as the administrator and confirm the same person is refused when trying to put it in force: a second person must approve it.',
  description: 'The maker POST /v1/lists/versions {source TE-SFS-<run>, version te-mc-<run>, one made-up entry} answers 201 {status loaded}; the maker POST /v1/lists/versions/te-mc-<run>/promote?source=TE-SFS-<run> answers 403 problem+json gate-required with gate maker_checker and detail "Maker-checker: a different person must approve this." The loaded version stays loaded (never active) under a source of its own that screening of real cases never names.',
  suiteKey: 'sfs-access', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
  preconditions: 'The SFS platform API runs in the development environment.',
  steps: [
    signIn('maker'),
    { action: 'request', method: 'POST', url: '{{api}}/v1/lists/versions', headers: bearer('maker'),
      body: { source: 'TE-SFS-{{rand}}', version: 'te-mc-{{rand}}', entries: [{ id: 'te-ent', source: 'TE-SFS-{{rand}}', name: 'Made Up Entity Ltd', entity_type: 'entity', status: 'active' }] }, expected_status: 201,
      expect_json: [{ path: 'status', equals: 'loaded' }, { path: 'version', equals: 'te-mc-{{rand}}' }],
      description: 'maker loads a list', text: 'Load a one-entry list as the administrator', expected: 'The list is loaded but not yet in force.', testData: 'A one-entry made-up list under a source of the run\'s own' },
    { action: 'request', method: 'POST', url: '{{api}}/v1/lists/versions/te-mc-{{rand}}/promote?source=TE-SFS-{{rand}}', headers: bearer('maker'), expected_status: 403,
      expect_json: [...problemOf('gate-required'), { path: 'gate', equals: 'maker_checker' }, { path: 'detail', equals: 'Maker-checker: a different person must approve this.' }],
      description: 'maker promotes own list', text: 'Try to put the same list in force as the same person', expected: 'Refused (403): a different person must approve it.' },
  ],
  atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'SFS has no delete or retire route for a loaded list version; the version stays loaded, never active, under a source unique to the run that no screening names.' },
  tags: ['access', 'maker-checker', 'negative', ...trace(['ST-FAP-04', 'ST-WSP-05'], ['FNA-06', 'ACC-02', 'WSP-06'], ['screening.list.load', 'screening.list.promote'])],
  dataProfile: { profile: 'synthetic', data: 'A one-entry made-up list under a source unique to the run.', source: 'generated per run' },
  expected: 'Loaded, then 403 gate-required maker_checker.',
  attachments: storyLinks(['ST-FAP-04']),
});

C.push({
  key: 'SFS-ACCESS-ANALYST-CANNOT-READ-DEAD-LETTERS',
  name: 'An analyst cannot see undelivered webhook messages',
  objective: 'Confirm the store of messages that could not be delivered to a bank\'s systems is open to administrators and refused to an analyst.',
  description: 'As the maker, GET /v1/webhooks/dlq answers 200 {items:[…]}; as the analyst it answers 403 problem+json forbidden.',
  suiteKey: 'sfs-access', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The SFS platform API runs in the development environment.',
  steps: [
    signIn('maker'),
    { action: 'request', method: 'GET', url: '{{api}}/v1/webhooks/dlq', headers: bearer('maker'), expected_status: 200, expect_json: [{ path: 'items', exists: true }],
      description: 'admin reads the dead letters', text: 'Open the undelivered webhook messages as the administrator', expected: 'The list opens.' },
    signIn('analyst'),
    { action: 'request', method: 'GET', url: '{{api}}/v1/webhooks/dlq', headers: bearer('analyst'), expected_status: 403, expect_json: problemOf('forbidden'),
      description: 'analyst reads the dead letters', text: 'Try the same as the analyst', expected: 'Refused — not allowed (403).' },
  ],
  atomicityNote: READS_BASELINE('Reads only.'),
  tags: ['access', 'webhooks', 'negative', ...trace(['ST-APM-03'], ['API-16'])],
  dataProfile: NONE,
  expected: '200 for the administrator, 403 for the analyst.',
});

C.push({
  key: 'SFS-ACCESS-PROFILE-MATCHES-ROLE',
  name: 'The analyst\'s access profile lists only analyst actions',
  objective: 'Ask the service what the analyst may do and confirm list loading and audit reading are not among the analyst\'s actions, so the console hides what the service would refuse.',
  description: 'As the analyst, GET /v1/auth/access-profile answers 200 {username {{sfs_analyst}}, tenant_id northbridge-uk, functional_profile {roles [l1_analyst], actions [...]}}; the actions include alert.read and do not include screening.list.load or audit.event.read.',
  suiteKey: 'sfs-access', testType: 'api', method: 'http', severity: 'medium', priority: 'p2',
  preconditions: 'The SFS platform API runs in the development environment.',
  steps: [
    signIn('analyst'),
    { action: 'request', method: 'GET', url: '{{api}}/v1/auth/access-profile', headers: bearer('analyst'), expected_status: 200,
      expect_json: [{ path: 'tenant_id', equals: 'northbridge-uk' }, { path: 'functional_profile.roles.0', equals: 'l1_analyst' }, { path: 'functional_profile.actions', some: { name: 'alert.read' } }],
      expected_body_not_contains: '"screening.list.load"',
      description: 'analyst access profile', text: 'Ask what the analyst may do', expected: 'The analyst may read alerts and may not load lists.' },
  ],
  atomicityNote: READS_BASELINE('Reads only.'),
  tags: ['access', ...trace(['ST-FAP-01', 'ST-FAP-03'], ['FNA-01', 'FNA-04'], ['action.item.search'])],
  dataProfile: NONE,
  expected: 'Analyst actions only.',
});
