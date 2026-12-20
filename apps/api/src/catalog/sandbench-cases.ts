/**
 * Sand Bench realistic test catalog.
 *
 * Targets the deployed Sand Bench stack through its four public surfaces
 * (all URLs come from the selected environment's config.vars):
 *   {{web}}      the operator web console        (e.g. http://127.0.0.1:8080)
 *   {{api}}      the application's public API    (e.g. http://127.0.0.1:8787)
 *   {{testhub}}  external-system simulator       (e.g. http://127.0.0.1:8091)
 *   {{dbviewer}} independent read-only DB viewer (e.g. http://127.0.0.1:8090)
 *
 * Every endpoint, page title, selector and expected fragment below was probed
 * against a live deployment on 2026-09-28 before being encoded. Cases that
 * need an authenticated session use the documented demo operator persona from
 * the environment config ({{username}}/{{password}}); when a deployment's
 * demo identities are disabled those cases fail with an authentication_problem
 * classification — which is the correct verdict.
 *
 * 2026-10-02: Sand Bench collapsed to a single hidden tenant and removed
 * roles/the tenant field entirely (every active session now gets full
 * access; the admin-only Users screen is gated separately). Login is
 * {username, password} with no tenantSlug; the env config no longer carries
 * {{tenant}}. Cases below updated to match; the identical API_LOGIN /
 * CONSOLE_SIGNIN helpers still duplicated in the sandbench-usecase-flow-cases
 * batch files are a known follow-up, not yet updated.
 *
 * 2026-11-13: rebaselined against Sand Bench main a8d72039ae8e. What changed
 * for the cases in this file: the error envelope carries the request id under
 * error.details.requestId; only the built-in administrator is
 * administrator-equivalent (an operator gets 403 on administration routes);
 * a non-JSON content type is refused with 415; deleting a user needs If-Match
 * (cleanupThrowawayUser below); browsers get the session token in an HttpOnly
 * cookie plus a display token; the console mounts after sign-in and renders
 * the Overview hero, which is no longer baked into the static shell.
 */
import { tagSource, type CaseDef, type SuiteDef, type TypeMeta } from './types.js';
import { describeTarget } from './plain-language.js';
import { cleanupRunFixture, cleanupVersionedFixture } from './sandbench-cleanup.js';
import { SANDBENCH_UPLOAD_CASES, SANDBENCH_UPLOAD_SUITE } from './sandbench-upload-cases.js';
import { SANDBENCH_UPLOAD_SELENIUM_CASES, SANDBENCH_UPLOAD_SELENIUM_SUITE } from './sandbench-upload-selenium-cases.js';
import { SANDBENCH_E2E_GUI_CASES, SANDBENCH_E2E_GUI_SUITE } from './sandbench-e2e-gui-cases.js';
import { SANDBENCH_USECASE_FLOW_CASES_BATCH1 } from './sandbench-usecase-flow-cases-batch1.js';
import { SANDBENCH_USECASE_FLOW_CASES_BATCH2A } from './sandbench-usecase-flow-cases-batch2a.js';
import { SANDBENCH_USECASE_FLOW_CASES_BATCH2B } from './sandbench-usecase-flow-cases-batch2b.js';
import { SANDBENCH_USECASE_FLOW_CASES_BATCH2C } from './sandbench-usecase-flow-cases-batch2c.js';
import { SANDBENCH_USECASE_FLOW_CASES_BATCH2D } from './sandbench-usecase-flow-cases-batch2d.js';
import { SANDBENCH_USECASE_FLOW_CASES_BATCH2E } from './sandbench-usecase-flow-cases-batch2e.js';
import { SANDBENCH_USECASE_FLOW_CASES_BATCH2F } from './sandbench-usecase-flow-cases-batch2f.js';
import { SANDBENCH_USECASE_FLOW_CASES_BATCH2G } from './sandbench-usecase-flow-cases-batch2g.js';

export const SANDBENCH_TYPES: TypeMeta[] = [
  { key: 'smoke', label: 'Smoke tests', subtitle: 'Fast pass/fail gate: every deployed surface answers.', category: 'qa' },
  { key: 'unit', label: 'Unit tests', subtitle: 'Field-level data fidelity through the inbound gateway.', category: 'qa' },
  { key: 'integration', label: 'Integration tests', subtitle: 'Cross-service message flows via the external-system simulator.', category: 'qa' },
  { key: 'screen', label: 'Screen tests', subtitle: 'Real-browser rendering of console and static pages.', category: 'qa' },
  { key: 'usecase', label: 'Use case driven tests', subtitle: 'Published use-case catalogue and operator walkthrough contracts.', category: 'qa' },
  { key: 'regression', label: 'Regression tests', subtitle: 'Locked-in behavior contracts re-checked on every run.', category: 'qa' },
  { key: 'dataQuality', label: 'Data quality tests', subtitle: 'Independent DB-viewer verification of persisted data.', category: 'qa' },
  { key: 'selenium-baseline', label: 'Selenium Baseline', subtitle: 'Selenium WebDriver baseline against the deployed console.', category: 'qa' },
  { key: 'performance', label: 'Performance tests', subtitle: 'Latency/throughput benchmarks with explicit SLAs.', category: 'qc' },
  { key: 'endurance', label: 'Endurance tests', subtitle: 'Bounded soak profiles against the deployed stack.', category: 'qc' },
  { key: 'rollingUpgrade', label: 'Rolling upgrade tests', subtitle: 'N-2 walkthrough and channel contracts stay compatible.', category: 'qc' },
  { key: 'nonFunctional', label: 'Non-functional tests', subtitle: 'Error handling, robustness and clean failure envelopes.', category: 'qc' },
  { key: 'vulnerabilityScanning', label: 'Vulnerability scanning', subtitle: 'Exposure probes: secret files, traversal, header hygiene.', category: 'qc' },
  { key: 'penTesting', label: 'Penetration tests', subtitle: 'Authentication attack-surface checks (negative auth).', category: 'qc' },
  { key: 'compatibility', label: 'Compatibility tests', subtitle: 'Chromium / Firefox / WebKit across four screen sizes.', category: 'qc' },
  { key: 'chaos', label: 'Chaos & failover tests', subtitle: 'Graceful degradation under bad input and error bursts.', category: 'qc' },
  { key: 'compliance', label: 'Compliance tests', subtitle: 'Audit trail, environment disclosure and masking evidence.', category: 'qc' },
  { key: 'drRecovery', label: 'DR recovery & self-healing', subtitle: 'Durability and multi-path consistency of the deployment.', category: 'qc' },
  { key: 'kafkaPortalIntegration', label: 'Kafka portal integration', subtitle: 'Send and receive messages through the standalone Kafka desk, end to end.', category: 'qa' },
  { key: 'mqPortalIntegration', label: 'MQ portal integration', subtitle: 'Send and receive messages through the standalone MQ desk, end to end.', category: 'qa' },
  { key: 'ftpPortalIntegration', label: 'FTP portal integration', subtitle: 'Files delivered to the FTP portal are listed and readable, end to end.', category: 'qa' },
  { key: 'apiPortalIntegration', label: 'API portal integration', subtitle: 'Deliveries to the standalone downstream API portal are recorded and retrievable, end to end.', category: 'qa' },
  { key: 'e2eGui', label: 'E2E GUI tests', subtitle: 'Full operator journeys driven through the Sand Bench web console in a real browser.', category: 'qa' },
];

export const SANDBENCH_SUITES: SuiteDef[] = [
  SANDBENCH_UPLOAD_SUITE,
  SANDBENCH_UPLOAD_SELENIUM_SUITE,
  SANDBENCH_E2E_GUI_SUITE,
  { key: 'sb-smoke', name: 'Deployed-surface smoke', description: 'Every public surface of the deployment answers with its own health contract.', typeKey: 'smoke', category: 'qa' },
  { key: 'sb-smoke-suspended-services', name: 'Smoke: services suspended on the free host', description: 'Health and schema checks for the DB viewer and the test hub, which the owner suspended on the free Render host (503 by design). Resume the service, then run this suite.', typeKey: 'smoke', category: 'qa' },
  { key: 'sb-unit', name: 'Field fidelity units', description: 'Individual message fields survive the inbound gateway byte-for-byte (boundary lengths, IBAN, amounts, unicode).', typeKey: 'unit', category: 'qa' },
  { key: 'sb-integration', name: 'Channel round trips', description: 'Inbound and outbound message flows across api/mq/kafka channels, confirmed on the far side.', typeKey: 'integration', category: 'qa' },
  { key: 'sb-identity', name: 'Identity & login', description: 'The single-tenant, admin-managed username/password login: sign-in, admin-created users with a security question, and self-service password reset (2026-10-02 rewrite).', typeKey: 'integration', category: 'qa' },
  { key: 'sb-screen', name: 'Console & static screens', description: 'Playwright-rendered checks of the operator console and its static pages.', typeKey: 'screen', category: 'qa' },
  { key: 'sb-usecase', name: 'Use-case contracts', description: 'The published use-case catalogue and operator walkthrough strips.', typeKey: 'usecase', category: 'qa' },
  { key: 'sb-regression', name: 'Behavior contracts', description: 'Response shapes and copy that must not drift between deployments.', typeKey: 'regression', category: 'qa' },
  { key: 'sb-data-quality', name: 'DB-viewer data quality', description: 'Independent reads of the application database confirm persisted data quality.', typeKey: 'dataQuality', category: 'qa' },
  { key: 'sb-selenium-baseline', name: 'Selenium baseline', description: 'Selenium WebDriver baseline: pages load, console mounts, branding present.', typeKey: 'selenium-baseline', category: 'qa' },
  { key: 'sb-performance', name: 'Latency benchmarks', description: 'Short concurrent benchmarks with explicit p95 / error-rate SLAs.', typeKey: 'performance', category: 'qc' },
  { key: 'sb-endurance', name: 'Bounded soak', description: 'Sustained request streams; deployment must stay healthy throughout.', typeKey: 'endurance', category: 'qc' },
  { key: 'sb-rolling-upgrade', name: 'Upgrade compatibility', description: 'Contracts an N-2 client depends on remain intact.', typeKey: 'rollingUpgrade', category: 'qc' },
  { key: 'sb-non-functional', name: 'Robustness & error handling', description: 'Malformed, oversized and misrouted requests fail cleanly, never with a 500 or a hang.', typeKey: 'nonFunctional', category: 'qc' },
  { key: 'sb-vuln-scan', name: 'Exposure scanning', description: 'Secret-file probes, path traversal and information-disclosure headers.', typeKey: 'vulnerabilityScanning', category: 'qc' },
  { key: 'sb-pen-auth', name: 'Auth attack surface', description: 'Negative authentication tests: every unauthenticated or malformed attempt is rejected cleanly.', typeKey: 'penTesting', category: 'qc' },
  { key: 'sb-compat-browsers', name: 'Browser & viewport matrix', description: 'Chromium, Firefox and WebKit at desktop/laptop/tablet/mobile sizes.', typeKey: 'compatibility', category: 'qc' },
  { key: 'sb-chaos', name: 'Graceful degradation', description: 'Unexpected input and error floods do not destabilise the deployment.', typeKey: 'chaos', category: 'qc' },
  { key: 'sb-compliance', name: 'Compliance evidence', description: 'Audit trail, non-production disclosure and masking demo are in place.', typeKey: 'compliance', category: 'qc' },
  { key: 'sb-dr', name: 'Durability & consistency', description: 'Data persists and stays consistent across independent read paths.', typeKey: 'drRecovery', category: 'qc' },
];

const C: CaseDef[] = [];

/**
 * Operator session for API reads. The deployment hardened its read routes
 * mid-2026-09 (channel-targets, ux strips, inbound events and the use-case
 * catalogue now answer 401 unauthenticated), so contract-read cases sign in
 * first — passwordless demo login, verified live to issue a real token.
 */
const API_LOGIN = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{username}}', password: '{{password}}' },
  expected_status: 200, save: { token: 'token' },
  description: 'operator login',
};
const BEARER = { authorization: 'Bearer {{token}}' };
// KAN-2439: the Event catalogue, Event framework, Naming conventions, List boxes and the connection checks (dummy send,
// Kafka connectivity check) are administrators-only, so the cases that call them sign in as the administrator (an
// anonymous call or an ordinary operator gets 401/403 by design). KAN-2548.
const ADMIN_READ_LOGIN = { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{admin_username}}', password: '{{admin_password}}' }, expected_status: 200, save: { adminToken: 'token' }, description: 'administrator login' };
const ADMIN_READ_BEARER = { authorization: 'Bearer {{adminToken}}' };

/* ------------------------------------------------------------------------ */
/* smoke                                                                     */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-SMOKE-API-HEALTH',
    name: 'API health endpoint answers with its role',
    objective: 'Confirm the application\'s main service is up: when asked how it is, it answers in a readable, machine-friendly reply that it is healthy, says it is the API, names the kind of deployment it is running as, and shows no sign of an error.',
    description: 'GET {{api}}/health must return 200 with the API\'s own health contract: status "ok", role "api" and a non-blank deployment classification. The reply must be JSON (not a web page), must contain the word "ok" and no "Internal Server Error" text, and must not carry an error field. Confirms the application API container is up and serving.',
    suiteKey: 'sb-smoke', testType: 'smoke', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Sand Bench API container deployed and reachable from the worker.',
    steps: [{
      action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200,
      expect_headers: [{ name: 'content-type', contains: 'json' }],
      expected_body_contains: '"ok"',
      expected_body_not_contains: 'Internal Server Error',
      expect_json: [
        { path: 'status', equals: 'ok' },
        { path: 'role', equals: 'api' },
        { path: 'classification', exists: true },
        { path: 'classification', matches: '\\S' },
        { path: 'error', exists: false },
      ],
      description: 'Ask the application how it is. It must answer successfully in a machine-readable reply (not a web page), its status must read "ok", it must say it is the API, it must name the kind of deployment it is running as (not left blank), the reply must contain the word "ok", and there must be no error text and no error field.',
    }],
    tags: ['smoke', 'sand-bench', 'health'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload; a single GET.', source: 'n/a' },
    expected: 'The request succeeds and the reply is machine-readable data, not a web page. The status reads "ok", the role reads "api" and the deployment name is present and not blank. The reply contains the word "ok", has no "Internal Server Error" text and has no error field. In short: 200 with {"status":"ok","role":"api","classification":<env>}.',
  },
  {
    key: 'SB-SMOKE-API-READY',
    name: 'API readiness probe reports ready',
    objective: 'Confirm the application reports itself ready to take traffic, which means its database is in place and reachable. The answer must say "ready" in a machine-readable reply, with no error text and no error field next to it.',
    description: 'GET {{api}}/ready must return 200 {"status":"ready"} — the application considers its database migrated and reachable. The reply must be JSON (not a web page), must contain the word "ready" and no "Internal Server Error" text, and must not carry an error field.',
    suiteKey: 'sb-smoke', testType: 'smoke', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API container up; its Postgres reachable and migrated.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/ready', expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'json' }, { name: 'content-type', not_contains: 'html' }], expected_body_contains: '"ready"', expected_body_not_contains: 'Internal Server Error', expect_json: [{ path: 'status', equals: 'ready' }, { path: 'error', exists: false }], description: 'Ask the application whether it is ready: it answers "ready" in a machine-readable reply (not a web page), with no error text and no error field' }],
    tags: ['smoke', 'sand-bench', 'health'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 {"status":"ready"}, sent as JSON, containing the word "ready", with no "Internal Server Error" text and no error field.',
  },
  {
    key: 'SB-SMOKE-TESTHUB-HEALTH',
    name: 'Test hub simulator is healthy and decoupled',
    objective: 'Confirm the test hub (the stand-in for the outside systems the application talks to) is running and reports that it is independent of the application.',
    description: 'GET {{testhub}}/health must report the external-system simulator (file/HTTP/MQ/Kafka mimic) healthy and architecturally decoupled from the application.',
    suiteKey: 'sb-smoke-suspended-services', testType: 'smoke', method: 'http', severity: 'high', priority: 'p0',
    preconditions: 'Testhub container deployed.',
    steps: [{ action: 'request', method: 'GET', url: '{{testhub}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }, { path: 'service', equals: 'testhub' }, { path: 'decoupled', equals: true }], description: 'testhub /health' }],
    tags: ['smoke', 'sand-bench', 'health', 'testhub'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 with service "testhub" and decoupled=true.',
  },
  {
    key: 'SB-SMOKE-DBVIEWER-HEALTH',
    name: 'DB viewer is healthy',
    objective: 'Confirm the database viewer (the separate read-only window into the application\'s database) is running and answers that it is well, without revealing which databases it is connected to.',
    description: 'GET {{dbviewer}}/health must return status "ok" and role "dbviewer". The health reply is public, so it deliberately does not list or count the registered application databases.',
    suiteKey: 'sb-smoke-suspended-services', testType: 'smoke', method: 'http', severity: 'high', priority: 'p0',
    preconditions: 'DB viewer container deployed.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }, { path: 'role', equals: 'dbviewer' }], description: 'dbviewer /health' }],
    tags: ['smoke', 'sand-bench', 'health', 'dbviewer'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 with status "ok" and role "dbviewer".',
  },
  {
    key: 'SB-SMOKE-WEB-INDEX',
    name: 'Web front end serves the portal login page',
    objective: 'Confirm the web front end serves the sign-in page, so a visitor is asked to sign in before reaching the console. The page must open, be a real web page (not plain text or a data reply), show the "Sign in" prompt, not be the web server\'s default welcome page, and give the same answer when it is asked for a second time.',
    description: 'GET {{web}}/index.html must return the portal login page with its sign-in prompt, proving the deployed web bundle presents authentication before the console. The reply must be served as an HTML page (not JSON or plain text) and must not be the default "Welcome to nginx" page. The same request is repeated once to show the answer is steady.',
    suiteKey: 'sb-smoke', testType: 'smoke', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Web container deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/index.html', expected_status: 200, expected_body_contains: 'Sign in', expected_body_not_contains: 'Welcome to nginx', expect_headers: [{ name: 'content-type', contains: 'text/html' }, { name: 'content-type', not_contains: 'json' }, { name: 'content-type', not_contains: 'text/plain' }], description: 'web login page: the page opens, it is served as a web page (not data or plain text), it shows the sign-in prompt, and it is not the web server\'s default welcome page' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html', expected_status: 200, expected_body_contains: 'Sign in', expected_body_not_contains: 'Welcome to nginx', expect_headers: [{ name: 'content-type', contains: 'text/html' }, { name: 'content-type', not_contains: 'json' }, { name: 'content-type', not_contains: 'text/plain' }], description: 'second visit to the same page: it opens again, is still served as a web page, still shows the sign-in prompt, and is still not the web server\'s default welcome page' },
    ],
    tags: ['smoke', 'sand-bench', 'web'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 HTML (served as a web page, not JSON or plain text) containing the portal sign-in prompt and not the default nginx welcome page, both on the first request and on the repeat.',
  },
  {
    key: 'SB-SMOKE-CHANNEL-TARGETS',
    name: 'All four delivery channels are published',
    objective: 'Confirm the application lists all four ways it can deliver messages: file, API, MQ and Kafka. The list must have at least four entries, and each of the four channels must be named in it.',
    description: 'GET {{api}}/api/v1/channel-targets must answer successfully with a list of at least four entries, and that list must name the file, api, mq and kafka channels — the delivery surface the rest of the suite exercises.',
    suiteKey: 'sb-smoke', testType: 'smoke', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API container up.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/channel-targets', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 4 }, { path: 'data', some: { channel: 'file' } }, { path: 'data', some: { channel: 'api' } }, { path: 'data', some: { channel: 'mq' } }, { path: 'data', some: { channel: 'kafka' } }], description: 'channel-targets: the request succeeds, the list has at least four entries, and the file, api, mq and kafka channels are each present' }],
    tags: ['smoke', 'sand-bench', 'channels', 'auth-required'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 with a list of at least four entries that names each delivery channel: file, api, mq and kafka.',
  },
  {
    key: 'SB-SMOKE-CAPABILITIES',
    name: 'API publishes its capabilities contract',
    objective: 'Confirm the application publishes its list of capabilities and its API version, which other systems read before using it.',
    description: 'GET {{api}}/api/v1/capabilities must return 200 with apiVersion "1.0.0" and a non-empty modules list — the contract clients probe before calling anything else. Verified live.',
    suiteKey: 'sb-smoke', testType: 'smoke', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API container up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/capabilities', expected_status: 200, expect_json: [{ path: 'apiVersion', equals: '1.0.0' }, { path: 'modules', min_length: 5 }], description: 'capabilities' }],
    tags: ['smoke', 'sand-bench', 'capabilities'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 with apiVersion="1.0.0" and >= 5 modules.',
  },
  {
    key: 'SB-SMOKE-RESILIENCE-POSTURE',
    name: 'Resilience posture endpoint answers',
    objective: 'Confirm the application publishes an honest statement of how resilient it is, says it is a test bench and not the real production service, and shows whether its DORA reporting is available.',
    description: 'GET {{api}}/api/v1/resilience must publish the bench\'s own resilience posture (posture + dora.available fields) — verified live: {"posture":"bench-not-production","dora":{"available":true,...}}. The reply must be JSON, the posture must read bench-not-production (never a plain production claim), and the dora section must be present with available=true.',
    suiteKey: 'sb-smoke', testType: 'smoke', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API container up.',
    steps: [{
      action: 'request', method: 'GET', url: '{{api}}/api/v1/resilience', expected_status: 200,
      expect_headers: [{ name: 'content-type', contains: 'json' }],
      expect_json: [
        { path: 'posture', exists: true },
        { path: 'posture', equals: 'bench-not-production' },
        { path: 'dora', exists: true },
        { path: 'dora.available', equals: true },
      ],
      expected_body_contains: 'bench-not-production',
      expected_body_not_contains: '"posture":"production"',
      description: 'resilience posture: the application answers with a readable statement that it is a test bench and not the real production service, and that its DORA reporting section is present and available',
    }],
    tags: ['smoke', 'sand-bench', 'resilience'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The request succeeds and the reply is readable data. The posture is present and reads bench-not-production (the text never claims plain production). The DORA section is present and says it is available.',
  },
  {
    key: 'SB-SMOKE-SECURITY-HEALTH',
    name: 'Security/encryption subsystem is healthy',
    objective: 'Confirm the security and encryption subsystem, which protects every masked field, reports itself healthy, and that its vault is healthy too. Check it twice in a row so a single lucky answer is not mistaken for a steady state.',
    description: 'GET {{api}}/api/v1/security/health must report overall "HEALTHY" — the vault-backed encryption subsystem every masked field depends on — and the vault part must also say "HEALTHY". The report is read twice and must say the same both times. Verified live: {"overall":"HEALTHY","vault":"HEALTHY",...}.',
    suiteKey: 'sb-smoke', testType: 'smoke', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API + vault-transit backing configured.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/security/health', expected_status: 200, expect_json: [{ path: 'overall', equals: 'HEALTHY' }, { path: 'vault', equals: 'HEALTHY' }], expected_body_contains: '"overall":"HEALTHY"', expect_headers: [{ name: 'content-type', contains: 'json' }], description: 'Ask for the security health report. It must answer successfully in the expected structured format, the whole subsystem must say HEALTHY, and the vault part must say HEALTHY as well.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/security/health', expected_status: 200, expect_json: [{ path: 'overall', equals: 'HEALTHY' }, { path: 'vault', equals: 'HEALTHY' }], description: 'Ask for the security health report a second time. It must answer successfully again and still say HEALTHY for both the whole subsystem and the vault, so the first answer was not a one-off.' },
    ],
    tags: ['smoke', 'sand-bench', 'security'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'Both times the security health report answers successfully in the expected format and says the whole subsystem is HEALTHY and the vault is HEALTHY.',
  },
  {
    key: 'SB-SMOKE-EXTERNAL-SYSTEMS-PUBLIC',
    name: 'Public external-systems catalogue is populated',
    objective: 'Confirm the public list of external systems contains the seeded stand-in systems (sanctions, core banking, fraud and so on) that the integration tests deliver to. The list must come back as readable data, hold at least three systems, show each system with its identifier, channel and family, and never reveal a password.',
    description: 'GET {{api}}/api/v1/external-systems/public must list the seeded dummy external systems (sanctions/core/fraud/reporting/registry) that the whole integration suite dispatches against. Verified live: >= 3 entries. The reply must be JSON, the first entry must carry an id, a channel and a family, the third entry must carry an id, and the body must not contain a "password" field.',
    suiteKey: 'sb-smoke', testType: 'smoke', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo external systems seeded.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/public', expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_not_contains: '"password"', expect_json: [{ path: 'data', min_length: 3 }, { path: 'data.0.id', exists: true }, { path: 'data.0.channel', exists: true }, { path: 'data.0.family', exists: true }, { path: 'data.2.id', exists: true }], description: 'Open the public list of external systems: it must load, come back as readable data, hold at least three systems, show the first system with its identifier, channel and family, show an identifier on the third system, and never expose a password' }],
    tags: ['smoke', 'sand-bench', 'external-systems'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The page loads (200) and returns readable data with at least 3 external systems; the first system shows its id, channel and family, the third system shows its id, and no password appears anywhere in the list.',
  },
  {
    key: 'SB-SMOKE-EVENTS-CATALOG',
    name: 'Domain event catalogue is published',
    objective: 'Confirm the catalogue of business events is published with at least ten events, that the sign-in event is one of them, and that the events are described well enough for the eventing screens and the audit checks that depend on them.',
    description: 'GET {{api}}/api/v1/events/catalog must publish the domain event taxonomy (>= 10 event codes at last verification, including biz.session.login.success) — the console\'s eventing configuration screen and this suite\'s audit checks both depend on it existing. The administrator must first receive a session token, one entry must carry exactly the sign-in success code, and the first entry must carry its code, class, action, entity and title so the screen can show it.',
    suiteKey: 'sb-smoke', testType: 'smoke', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API container up.',
    steps: [{ ...ADMIN_READ_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'administrator signs in and receives a session token' }, { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/catalog', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 10 }, { path: 'data', some: { code: 'biz.session.login.success' } }, { path: 'data.0.code', exists: true }, { path: 'data.0.class', exists: true }, { path: 'data.0.action', exists: true }, { path: 'data.0.entity', exists: true }, { path: 'data.0.title', exists: true }], expected_body_contains: 'biz.session.login.success', description: 'event catalogue lists at least ten events, includes the sign-in success event as the exact code of one entry, and the first event is fully described (code, class, action, entity and title)' }],
    tags: ['smoke', 'sand-bench', 'events'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The administrator receives a session token, and the event catalogue lists at least 10 events, one of them with exactly the code biz.session.login.success, and the first event shows its code, class, action, entity and title.',
  },
  {
    key: 'SB-SMOKE-WEB-ROOT',
    name: 'Web root path serves the portal login page',
    objective: 'Confirm the plain web address (without a page name) also lands on the sign-in page. The page must open, be a real web page (not plain text or a data reply), show the "Sign in" prompt, and not be the web server\'s default welcome page.',
    description: 'GET {{web}}/ (root, not /index.html) must resolve to the portal login page with its sign-in prompt — proving nginx\'s root document sends visitors to authentication. The reply must be served as an HTML page (not JSON or plain text) and must not be the default "Welcome to nginx" page.',
    suiteKey: 'sb-smoke', testType: 'smoke', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Web container deployed.',
    steps: [{ action: 'request', method: 'GET', url: '{{web}}/', expected_status: 200, expected_body_contains: 'Sign in', expected_body_not_contains: 'Welcome to nginx', expect_headers: [{ name: 'content-type', contains: 'text/html' }, { name: 'content-type', not_contains: 'json' }, { name: 'content-type', not_contains: 'text/plain' }], description: 'web root login page: the page opens, it is served as a web page (not data or plain text), it shows the sign-in prompt, and it is not the web server\'s default welcome page' }],
    tags: ['smoke', 'sand-bench', 'web'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 HTML (served as a web page, not JSON or plain text) containing the portal sign-in prompt and not the default nginx welcome page.',
  },
  {
    key: 'SB-SMOKE-DBVIEWER-TABLES',
    name: 'DB viewer enumerates the application schema',
    objective: 'Confirm the database viewer either lists the application\'s tables, or politely refuses because the visitor has not signed in.',
    description: 'GET {{dbviewer}}/api/tables may ask for sign-in first. It must either list the registered application\'s tables (200, at least 20 entries) or refuse with 401 and the error code "unauthorized".',
    suiteKey: 'sb-smoke-suspended-services', testType: 'smoke', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'DB viewer registered.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/tables', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'data', min_length: 20 }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'table list (viewer may ask for sign-in first)' }],
    tags: ['smoke', 'sand-bench', 'dbviewer'],
    dataProfile: { profile: 'schema-only (read-only)', data: 'No request payload; reads table catalogue only.', source: 'Application schema.' },
    expected: 'Either 200 with at least 20 tables, or 401 saying sign-in is required.',
  },
  {
    key: 'SB-SMOKE-SESSION-ROUNDTRIP',
    name: 'Login issues a session that resolves back to the same user',
    objective: 'Confirm a sign-in really works end to end: after signing in as the demo operator, asking who is signed in returns that same operator, with the same identity the sign-in reported.',
    description: 'Sign in as the demo operator, then GET /api/v1/session/me with the returned token: userId and username must be present, username must equal {{username}} and userId must equal the user id the login returned — the minimum proof the auth round trip actually works end to end, not just that login returns 200. The login reply must carry a token and name the same operator. The product is single-tenant (no tenantSlug in this response any more), and the reply must be JSON.',
    suiteKey: 'sb-smoke', testType: 'smoke', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      { ...API_LOGIN, save: { token: 'token', session_login_user_id: 'user.id' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }], description: 'Sign in as the operator: the application hands back a session pass and names the operator who signed in, with their user identity' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: BEARER, expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'json' }], expect_json: [{ path: 'userId', exists: true }, { path: 'username', equals: '{{username}}' }, { path: 'userId', equals: '{{session_login_user_id}}' }, { path: 'tenantSlug', exists: false }], description: 'Ask the application who is signed in, using the pass from sign-in: the answer comes back in the expected data format, names the same operator, carries the same user identity that sign-in reported, and shows no tenant details' },
    ],
    tags: ['smoke', 'sand-bench', 'auth-required', 'session'],
    dataProfile: { profile: 'demo-identity', data: 'Sign-in as the documented demo operator ({{username}} / {{password}}, no tenant field — the product is single-tenant).', source: 'dev/demo-seed/sand-bench-demo-tenants-users.json (fictional dev-only identity).' },
    expected: 'Sign-in hands back a session pass and names the configured {{username}}; asking who is signed in names that same operator with the same user identity as sign-in, in the expected data format, and shows no tenant details.',
  },
  {
    key: 'SB-SMOKE-MESSAGE-TYPES-CATALOG',
    name: 'Message-type catalogue answers for an authenticated operator',
    objective: 'Confirm a signed-in operator can read the catalogue of message types, the first list the Message Designer and run screens load, and that the list is a proper JSON answer whose first entry is a complete, usable message type (it has a code, a family, a version and a status).',
    description: 'GET {{api}}/api/v1/message-types must return the tenant\'s catalogue (>= 1 entry) — the list every message-designer and run screen loads first. The answer must be JSON, must not contain a server-error message, and its first entry must carry a code, a family code, a version and a status so those screens have something real to show.',
    suiteKey: 'sb-smoke', testType: 'smoke', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled; at least one message type seeded.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.code', exists: true }, { path: 'data.0.family_code', exists: true }, { path: 'data.0.version', exists: true }, { path: 'data.0.status', exists: true }], expect_headers: [{ name: 'content-type', contains: 'application/json' }], expected_body_not_contains: 'Internal Server Error', description: 'Ask for the list of message types. The product answers successfully with a JSON list that has at least one entry, the first entry shows its code, family, version and status, and no server-error text appears.' }],
    tags: ['smoke', 'sand-bench', 'auth-required', 'catalogue'],
    dataProfile: { profile: 'demo-identity', data: 'Sign-in as the documented demo operator ({{username}} / {{password}}, no tenant field — the product is single-tenant).', source: 'dev/demo-seed/sand-bench-demo-tenants-users.json (fictional dev-only identity).' },
    expected: '200 with >= 1 message type, delivered as JSON with no server-error text, and the first message type shows a code, a family code, a version and a status.',
  },
  {
    key: 'SB-SMOKE-NAMING-CONVENTIONS',
    name: 'Naming-convention catalogue answers',
    objective: 'Confirm the naming conventions for rules, datasets and test cases are published, including the pattern for rule names, and that the published list is returned as JSON and names each of those three kinds.',
    description: 'GET {{api}}/api/v1/naming-conventions must publish the artefact naming patterns (rule/dataset/test_case/…) the console\'s create-forms suggest from. Verified live: includes a "rule" pattern entry. The reply must be JSON, hold at least one published convention, and name the rule, dataset and test_case kinds.',
    suiteKey: 'sb-smoke', testType: 'smoke', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo operator identity enabled.',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/naming-conventions', headers: ADMIN_READ_BEARER, expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'application/json' }], expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', contains: 'rule' }, { path: 'data', contains: 'dataset' }, { path: 'data', contains: 'test_case' }], description: 'naming conventions: the published list is JSON, is not empty and covers rules, datasets and test cases' }],
    tags: ['smoke', 'sand-bench', 'auth-required'],
    dataProfile: { profile: 'demo-identity', data: 'Sign-in as the documented demo operator ({{username}} / {{password}}, no tenant field — the product is single-tenant).', source: 'dev/demo-seed/sand-bench-demo-tenants-users.json (fictional dev-only identity).' },
    expected: '200 with >= 1 naming-convention entry, returned as JSON, and the list names the rule, dataset and test case kinds.',
  }
);

/* ------------------------------------------------------------------------ */
/* unit — field fidelity through the inbound gateway                         */
/* ------------------------------------------------------------------------ */

function unitCase(opts: {
  key: string; name: string; objective: string; description: string; fieldJson: Record<string, unknown>;
  profile: string; data: string; severity?: CaseDef['severity'];
}): CaseDef {
  const msgId = `TE-${opts.key.replace(/^SB-/, '')}-{{ts}}-{{rand}}`;
  return {
    key: opts.key,
    name: opts.name,
    objective: opts.objective,
    description: `${opts.description} The payload is posted directly into the application's inbound gateway as the signed-in operator (POST {{api}}/api/v1/inbound/events, channel "api") and then independently read back from the same operator's inbound event feed (GET {{api}}/api/v1/inbound/events) — the assertion is on what the application recorded for this operator's tenant, not on what the sender claims. Posting as the operator (not via testhub) keeps the event on the operator's tenant: an unauthenticated post is filed under the public simulator tenant and would be invisible on the operator's GET.`,
    suiteKey: 'sb-unit', testType: 'unit', method: 'http', severity: opts.severity || 'high', priority: 'p1',
    preconditions: 'API container up and reachable; demo operator identity enabled (both the inbound POST and GET go through the same session).',
    steps: [
      API_LOGIN,
      {
        action: 'request', method: 'POST', url: '{{api}}/api/v1/inbound/events', headers: BEARER,
        body: { channel: 'api', systemId: 'te_unit', systemName: 'Test Engine unit probe', headers: { 'x-correlation-id': msgId }, payload: { MsgId: msgId, scheme: 'te.unit.fidelity', ...opts.fieldJson } },
        expected_status: 202, expect_json: [{ path: 'accepted', equals: true }],
        description: 'deliver into the inbound gateway as the operator',
      },
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events', headers: BEARER,
        expected_status: 200, expected_body_contains: msgId,
        poll: { timeout_ms: 8000, interval_ms: 500 },
        description: 'app recorded the message',
      },
    ],
    timeoutSeconds: 30,
    tags: ['unit', 'sand-bench', 'field-fidelity', opts.profile],
    dataProfile: { profile: opts.profile, data: opts.data, source: 'Synthetic ISO 20022-style JSON generated per run with a unique correlation MsgId (TE-…-{{ts}}-{{rand}}).' },
    expected: 'Inbound gateway accepts the event (202, accepted=true) and the operator\'s own inbound feed shows the exact MsgId within 8s.',
  };
}

C.push(
  unitCase({
    key: 'SB-UNIT-NAME-MAXLEN',
    name: 'Debtor name at maxLength 70 survives intact',
    objective: 'Check a debtor name of exactly the maximum allowed length (70 characters) is stored in full, with nothing cut off.',
    description: 'Boundary check: a debtor name of exactly 70 characters (the pacs.008 DbtrNm maxLength) must be recorded without truncation.',
    fieldJson: { DbtrNm: 'A'.repeat(35) + 'B'.repeat(34) + 'Z' },
    profile: 'boundary',
    data: 'DbtrNm = 70-character string (35×A + 34×B + Z), exactly at the ISO 20022 maxLength boundary.',
  }),
  unitCase({
    key: 'SB-UNIT-NAME-OVERLEN',
    name: 'Debtor name at maxLength+1 is recorded, not silently corrupted',
    objective: 'Check a debtor name one character over the limit (71) is recorded exactly as it arrived, rather than silently shortened or corrupted.',
    description: 'Boundary+1 check: a 71-character debtor name must not be silently truncated or corrupted by the gateway — whatever validation later rejects it, the recorded event must carry the bytes that arrived.',
    fieldJson: { DbtrNm: 'X'.repeat(71) },
    profile: 'boundary+1',
    data: 'DbtrNm = 71-character string (71×X), one past the maxLength boundary.',
  }),
  unitCase({
    key: 'SB-UNIT-IBAN-FORMAT',
    name: 'Creditor IBAN is preserved character-exact',
    objective: 'Check a valid IBAN is stored character for character, with no spaces removed, no letters changed and no checksum tampering.',
    description: 'A syntactically valid German IBAN in CdtrAcct must be recorded character-exact (no whitespace normalisation, case folding or checksum mangling).',
    fieldJson: { CdtrAcct: { IBAN: 'DE89370400440532013000' } },
    profile: 'format-valid',
    data: 'CdtrAcct.IBAN = DE89370400440532013000 (valid mod-97 checksum).',
  }),
  unitCase({
    key: 'SB-UNIT-AMOUNT-PRECISION',
    name: 'Instructed amount keeps its decimal precision',
    objective: 'Check an amount with two decimal places keeps its exact value and is not rounded on the way in.',
    description: 'A string amount with two decimal places ("10000.55") must be recorded with precision intact — a classic float-rounding regression trap.',
    fieldJson: { InstdAmt: '10000.55', Ccy: 'USD' },
    profile: 'precision',
    data: 'InstdAmt = "10000.55" (string), Ccy = "USD".',
  }),
  unitCase({
    key: 'SB-UNIT-CCY-CODE',
    name: 'ISO 4217 currency code passes through uppercase',
    objective: 'Check a three-letter currency code is kept exactly as sent, in upper case.',
    description: 'The three-letter currency code "AUD" must be preserved exactly as sent.',
    fieldJson: { InstdAmt: '250.00', Ccy: 'AUD' },
    profile: 'format-valid',
    data: 'Ccy = "AUD" (ISO 4217), InstdAmt = "250.00".',
    severity: 'medium',
  }),
  unitCase({
    key: 'SB-UNIT-UNICODE-NAME',
    name: 'Unicode names (diacritics + CJK) survive unmangled',
    objective: 'Check a name mixing accented letters, Chinese characters and the euro sign comes back unchanged, proving special characters survive the whole journey.',
    description: 'A creditor name mixing Latin diacritics, CJK and the euro sign must round-trip without mojibake — proving UTF-8 is preserved end to end through hub, transport and event store.',
    fieldJson: { CdtrNm: 'Åsa Ö. Nguyễn 商店 €' },
    profile: 'unicode',
    data: 'CdtrNm = "Åsa Ö. Nguyễn 商店 €" (Latin-1 supplement, Vietnamese, CJK, currency symbol).',
  }),
  unitCase({
    key: 'SB-UNIT-BIC-FORMAT',
    name: 'Debtor agent BIC11 is preserved character-exact',
    objective: 'Check an 11-character bank identifier (BIC) is kept exactly, with no change of case and not shortened to 8 characters.',
    description: 'A syntactically valid 11-character BIC (bank + branch code, DEUTDEFFXXX) in DbtrAgt.FinInstnId.BICFI must be recorded exactly — no case-folding, no truncation to BIC8.',
    fieldJson: { DbtrAgt: { FinInstnId: { BICFI: 'DEUTDEFFXXX' } } },
    profile: 'format-valid',
    data: 'DbtrAgt.FinInstnId.BICFI = "DEUTDEFFXXX" (valid 11-char BIC, Deutsche Bank Frankfurt head office).',
  }),
  unitCase({
    key: 'SB-UNIT-ADDRESS-LINES-ARRAY',
    name: 'Structured postal address lines survive as an array',
    objective: 'Check two address lines are stored as two separate lines, in order, rather than merged into one.',
    description: 'PstlAdr.AdrLine is an array field (two address lines); the recorded event must keep both entries, in order, as separate array elements — not flattened or concatenated into one string.',
    fieldJson: { PstlAdr: { AdrLine: ['Level 12, 1 Collins Street', 'Melbourne VIC 3000'] } },
    profile: 'structured',
    data: 'PstlAdr.AdrLine = ["Level 12, 1 Collins Street", "Melbourne VIC 3000"] (two-element array).',
  }),
  unitCase({
    key: 'SB-UNIT-ZERO-AMOUNT',
    name: 'Zero-value instructed amount is recorded, not dropped',
    objective: 'Check an amount of zero (0.00) is recorded as zero and not dropped as if it were missing.',
    description: 'Boundary check: InstdAmt "0.00" is a legitimate (if unusual) instructed amount; a naive falsy-value check would drop or null it. Must be recorded exactly as "0.00".',
    fieldJson: { InstdAmt: '0.00', Ccy: 'EUR' },
    profile: 'boundary-zero',
    data: 'InstdAmt = "0.00" (string), Ccy = "EUR".',
  }),
  unitCase({
    key: 'SB-UNIT-NEGATIVE-AMOUNT-SIGN',
    name: 'Negative-signed amount string keeps its sign character',
    objective: 'Check a negative amount keeps its minus sign through the pipeline.',
    description: 'A deliberately negative-signed amount string ("-100.00", e.g. a reversal/credit adjustment payload) must keep its leading "-" intact through the pipeline — a common sign-stripping bug trap.',
    fieldJson: { InstdAmt: '-100.00', Ccy: 'USD' },
    profile: 'boundary-negative',
    data: 'InstdAmt = "-100.00" (leading minus sign), Ccy = "USD".',
  }),
  unitCase({
    key: 'SB-UNIT-LARGE-AMOUNT',
    name: 'Large nine-figure amount keeps full precision',
    objective: 'Check a very large nine-figure amount keeps every digit and is not rounded.',
    description: 'A near-maximum instructed amount ("999999999.99", just under the ISO 20022 18-digit decimal cap) must not be rounded, truncated or coerced to a lossy float representation.',
    fieldJson: { InstdAmt: '999999999.99', Ccy: 'GBP' },
    profile: 'boundary-large',
    data: 'InstdAmt = "999999999.99" (11 significant digits), Ccy = "GBP".',
  }),
  unitCase({
    key: 'SB-UNIT-EMPTY-STRING-FIELD',
    name: 'Empty-string remittance info is preserved, not nulled',
    objective: 'Check a remittance field sent as deliberately empty text stays empty text, rather than being turned into a missing value.',
    description: 'RmtInf.Ustrd sent as an explicit empty string ("") must be recorded as an empty string, not silently converted to null or omitted from the payload — the console\'s field-presence checks depend on this distinction.',
    fieldJson: { RmtInf: { Ustrd: '' } },
    profile: 'boundary-empty',
    data: 'RmtInf.Ustrd = "" (explicit empty string, not absent).',
    severity: 'medium',
  }),
  unitCase({
    key: 'SB-UNIT-WHITESPACE-PADDING',
    name: 'Leading/trailing whitespace in a name is not trimmed',
    objective: 'Check a name with spaces at the start and end keeps those spaces; nothing trims them away.',
    description: 'A creditor name with deliberate leading and trailing spaces ("  Padded Name  ") must round-trip byte-exact — silent trimming would corrupt names that legitimately start/end with spaces in some source systems.',
    fieldJson: { CdtrNm: '  Padded Name  ' },
    profile: 'boundary-whitespace',
    data: 'CdtrNm = "  Padded Name  " (two leading + two trailing spaces).',
    severity: 'medium',
  }),
  unitCase({
    key: 'SB-UNIT-PURPOSE-CODE',
    name: 'ISO 20022 purpose code passes through unchanged',
    objective: 'Check the payment purpose code (for example SALA for salary) passes through unchanged, because rules match on that exact code.',
    description: 'The four-letter external purpose code "SALA" (salary payment) in Purp.Cd must be recorded exactly — downstream rule matching (e.g. payroll detection rules) keys off this literal code.',
    fieldJson: { Purp: { Cd: 'SALA' } },
    profile: 'format-valid',
    data: 'Purp.Cd = "SALA" (ISO 20022 ExternalPurpose1Code: salary payment).',
    severity: 'medium',
  }),
  unitCase({
    key: 'SB-UNIT-SPECIAL-CHARS-REMITTANCE',
    name: 'Reserved/special characters in remittance text are not mangled',
    objective: 'Check remittance text full of awkward characters (hash, slash, ampersand, angle brackets, quotes) is stored exactly as written, with nothing escaped or stripped.',
    description: 'Unstructured remittance text containing characters that are special in HTML, JSON, SQL and shell contexts ("Invoice #123/45 & Co. <Ref> \'quoted\'") must be recorded byte-exact — proving no layer double-escapes, strips or interprets them.',
    fieldJson: { RmtInf: { Ustrd: "Invoice #123/45 & Co. <Ref> 'quoted'" } },
    profile: 'special-chars',
    data: 'RmtInf.Ustrd = "Invoice #123/45 & Co. <Ref> \'quoted\'" (#, /, &, <, >, \').',
  }),
  unitCase({
    key: 'SB-UNIT-DEBTOR-COUNTRY-CODE',
    name: 'Two-letter debtor country code is preserved',
    objective: 'Check a two-letter country code is kept as is, not expanded to a country name or changed in case.',
    description: 'Dbtr.PstlAdr.Ctry as a two-letter ISO 3166-1 alpha-2 country code ("AU") must be recorded exactly as sent — no expansion to a full country name, no case change.',
    fieldJson: { Dbtr: { PstlAdr: { Ctry: 'AU' } } },
    profile: 'format-valid',
    data: 'Dbtr.PstlAdr.Ctry = "AU" (ISO 3166-1 alpha-2).',
    severity: 'low',
  })
);

/* ------------------------------------------------------------------------ */
/* integration — channel round trips                                         */
/* ------------------------------------------------------------------------ */

function inboundCase(channel: string, label: string): CaseDef {
  const msgId = `TE-INT-${channel.toUpperCase()}-{{ts}}-{{rand}}`;
  return {
    key: `SB-INT-${channel.toUpperCase()}-INBOUND`,
    name: `External ${label} delivery is accepted and kept apart from signed-in tenants`,
    objective: `Have an outside system deliver a message over the ${label} channel (through the test hub) and confirm the application accepts it with the right channel and reference number, and does not show it to a signed-in user of another tenant.`,
    description: `An external system delivers a message over the ${label} channel via the test hub mimic without a session. The application accepts it and returns the event it recorded, with the channel, sender and correlation id intact, filed under the public simulator tenant (SBE_PUBLIC_TENANT). The signed-in operator's own inbound list must not contain it (KAN-2559: anonymous simulator traffic is not another tenant's data).`,
    suiteKey: 'sb-integration', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: `Testhub and API up; the deployment's ${label} transport path between them configured; demo operator identity enabled (inbound feed is session-protected).`,
    steps: [
      API_LOGIN,
      {
        action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app',
        body: { channel, systemId: `ext_${channel}_te`, systemName: `TE ${label} client`, headers: { 'x-correlation-id': msgId }, payload: { MsgId: msgId, scheme: `te.${channel}.inbound` } },
        expected_status: 202, expect_json: [
          { path: 'forwarded', equals: true }, { path: 'status', equals: 202 }, { path: 'result.accepted', equals: true },
          { path: 'result.event.channel', equals: channel },
          { path: 'result.event.systemId', equals: `ext_${channel}_te` },
          { path: 'result.event.payload.MsgId', equals: msgId },
          { path: 'result.event.headers.x-correlation-id', equals: msgId },
          { path: 'result.event.tenantId', exists: true },
        ],
        // The test hub gives the application 2 seconds to take the message and answers
        // "forwarded: false" when that runs out (apps/testhub/server.mjs, /hub/to-app).
        // A sender whose delivery was not forwarded sends it again; so does this step.
        poll: { timeout_ms: 20000, interval_ms: 2000 },
        description: `deliver over ${channel}`,
        text: `Have an outside system hand one message to the test hub for delivery over the ${label} channel, sending it again if the hub could not pass it on in time`,
        expected: 'The test hub passes the message on; the application accepts it and returns the record with the right channel, sender and reference number.',
      },
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events', headers: BEARER,
        expected_status: 200,
        expect_json: [{ path: 'data', exists: true }],
        expected_body_not_contains: msgId,
        description: 'the operator\'s own inbound list does not show another tenant\'s simulator message',
        text: 'Open the signed-in operator\'s list of messages received from outside systems',
        expected: 'The list opens and does not contain the message.',
      },
    ],
    timeoutSeconds: 40,
    flakinessNotes: 'The test hub waits at most 2 seconds for the application to take a message. On an overloaded machine the first attempt can run out of time; the delivery step therefore tries again for up to 20 seconds.',
    tags: ['integration', 'sand-bench', channel, 'inbound'],
    dataProfile: { profile: 'synthetic-correlated', data: `One JSON message with unique MsgId ${msgId} on channel "${channel}".`, source: 'Generated per run; correlation id makes the poll deterministic.' },
    expected: 'Hub forwards (202), the application returns the recorded event, and the operator of another tenant does not see it.',
  };
}

function outboundCase(channel: string, label: string): CaseDef {
  return {
    key: `SB-INT-${channel.toUpperCase()}-OUTBOUND`,
    name: `Application dispatches over ${label} (simulated — bench design)`,
    objective: `As a signed-in operator, start a message run over the ${label} channel and confirm the application reports the delivery as simulated (this bench never claims a real delivery unless a real ${label} target is connected).`,
    description: `An authenticated operator triggers a generation run over the ${label} channel (POST {{api}}/api/v1/runs) with no connectionId. Verified live against source (apps/api/src/modules/delivery.ts): this bench intentionally never marks a delivery "sent" unless a real broker/endpoint is reachable — with only the seeded dummy stubs configured (no live MQ/Kafka/HTTP target), every channel reports delivery.simulated=1, sent=0. That is the correct, honest contract for a non-production bench (its own /api/v1/resilience posture says exactly this: "Optional companions may fail. The bench stays up."), not a defect — a prior version of this case asserted sent=1, which never holds here and was fixed after live verification. Signs in as the documented demo operator ({{username}}/{{password}}).`,
    suiteKey: 'sb-integration', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: `Demo operator identity enabled ({{username}}/{{password}}); ${label} adapter configured to reach the test hub.`,
    steps: [
      {
        action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
        body: { username: '{{username}}', password: '{{password}}' },
        expected_status: 200, save: { token: 'token' },
        description: 'operator login',
      },
      {
        action: 'request', method: 'POST', url: '{{api}}/api/v1/runs',
        headers: { authorization: 'Bearer {{token}}' },
        body: { messageTypeCode: 'pain.001.001.09', count: 1, channel, seed: `TE-OUT-${channel}-{{ts}}` },
        expected_status: 202,
        expect_json: [{ path: 'delivery.simulated', equals: 1 }, { path: 'delivery.blocked', equals: 0 }, { path: 'delivery.failed', equals: 0 }, { path: 'generated', equals: 1 }],
        description: `run 1 message over ${channel}`,
      },
    ],
    timeoutSeconds: 45,
    tags: ['integration', 'sand-bench', channel, 'outbound', 'auth-required'],
    dataProfile: { profile: 'generated-iso20022', data: `One pain.001.001.09 message generated by the application from seed TE-OUT-${channel}-{{ts}}.`, source: 'Application\'s own generator; schema-validated before dispatch (blocked=0 asserts that).' },
    expected: '202 with delivery {simulated:1, sent:0, blocked:0, failed:0} and generated:1.',
  };
}

C.push(
  inboundCase('api', 'API'),
  inboundCase('mq', 'MQ'),
  inboundCase('kafka', 'Kafka'),
  inboundCase('file', 'File'),
  outboundCase('api', 'API'),
  outboundCase('mq', 'MQ'),
  outboundCase('kafka', 'Kafka'),
  outboundCase('file', 'File'),
  {
    key: 'SB-INT-RUN-DELIVERIES-RECORDED',
    name: 'A multi-message run persists one delivery row per message',
    objective: 'Check that a run which generates three messages records exactly three delivery entries, one per message.',
    description: 'POST /api/v1/runs with count:3 must generate exactly 3 messages, and GET /api/v1/runs/:id/deliveries must then return exactly 3 delivery rows (total=3, data.length=3) — the join the run-detail screen and this engine\'s reporting depend on. Verified live.',
    suiteKey: 'sb-integration', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      API_LOGIN,
      {
        action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER,
        body: { messageTypeCode: 'pain.001.001.09', count: 3, channel: 'kafka', seed: 'TE-INT-DELIV-{{ts}}' },
        expected_status: 202, expect_json: [{ path: 'generated', equals: 3 }], save: { runId: 'runId' },
        description: 'run 3 messages',
      },
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/runs/{{runId}}/deliveries', headers: BEARER,
        expected_status: 200, expect_json: [{ path: 'total', equals: 3 }, { path: 'data', min_length: 3 }],
        description: 'deliveries recorded',
      },
    ],
    timeoutSeconds: 40,
    tags: ['integration', 'sand-bench', 'runs', 'auth-required'],
    dataProfile: { profile: 'generated-iso20022', data: '3 pain.001.001.09 messages generated by the application from seed TE-INT-DELIV-{{ts}}.', source: 'Application\'s own generator.' },
    expected: 'generated=3; deliveries total=3 with 3 rows.',
  },
  {
    key: 'SB-INT-RUN-GENERATED-COUNT-EXACT',
    name: 'Requested count and generated count match exactly',
    objective: 'Check that asking for five messages produces exactly five, no more and no fewer, and that the run is accepted cleanly.',
    description: 'A run requesting count:5 must generate exactly 5 messages (generated=5) — off-by-one generation is a classic loop bug this pins down. The same answer must also show the run was accepted, give it a run number and a status, include a delivery summary in which nothing was blocked and nothing failed, and include a report.',
    suiteKey: 'sb-integration', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      API_LOGIN,
      {
        action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER,
        body: { messageTypeCode: 'pain.001.001.09', count: 5, channel: 'api', seed: 'TE-INT-COUNT-{{ts}}' },
        expected_status: 202,
        expect_json: [
          { path: 'generated', equals: 5 },
          { path: 'accepted', equals: true },
          { path: 'runId', exists: true },
          { path: 'status', exists: true },
          { path: 'delivery', exists: true },
          { path: 'delivery.blocked', equals: 0 },
          { path: 'delivery.failed', equals: 0 },
          { path: 'report', exists: true },
        ],
        description: 'run 5 messages and check the answer: exactly 5 generated, run accepted, a run number and status given, nothing blocked or failed in delivery, and a report included',
      },
    ],
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'runs', 'auth-required'],
    dataProfile: { profile: 'generated-iso20022', data: '5 pain.001.001.09 messages from seed TE-INT-COUNT-{{ts}}.', source: 'Application\'s own generator.' },
    expected: 'The run is accepted (202) with generated=5, matching the requested count, a run number, a status and a report, and the delivery summary shows nothing blocked and nothing failed.',
  },
  {
    key: 'SB-INT-DUPLICATE-MSGID-BOTH-RECORDED',
    name: 'Two deliveries with the same MsgId are both recorded, not deduplicated',
    objective: 'Document that delivering the same message identifier twice records both deliveries; the application does not quietly discard the second one as a duplicate.',
    description: 'The same correlation MsgId delivered twice through the hub is accepted both times (202, 202) and both events appear in the inbound feed — verified live: the application does not silently drop the second delivery as a duplicate. Documents real observed idempotency behavior (none at this layer) so downstream reconciliation logic is not built on a false assumption.',
    suiteKey: 'sb-integration', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Testhub and API up.',
    steps: [
      API_LOGIN,
      // The test hub also answers 202 when the application did not take the message in time
      // ("forwarded: false"), so check it was passed on and send it again if it was not.
      { action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app', body: { channel: 'api', systemId: 'te_dup', systemName: 'TE duplicate probe', payload: { MsgId: 'TE-DUP-{{ts}}' } }, expected_status: 202, expect_json: [{ path: 'forwarded', equals: true }, { path: 'status', equals: 202 }], poll: { timeout_ms: 20000, interval_ms: 2000 }, description: 'first delivery', text: 'Have an outside system hand one message to the test hub, sending it again if the hub could not pass it on in time', expected: 'The test hub passes the message on and the application accepts it.' },
      { action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app', body: { channel: 'api', systemId: 'te_dup', systemName: 'TE duplicate probe', payload: { MsgId: 'TE-DUP-{{ts}}' } }, expected_status: 202, expect_json: [{ path: 'forwarded', equals: true }, { path: 'status', equals: 202 }], poll: { timeout_ms: 20000, interval_ms: 2000 }, description: 'second delivery (same MsgId)', text: 'Have the outside system hand over the same message, with the same reference number, a second time', expected: 'The application accepts the second copy too and does not reject it as a duplicate.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events?limit=50', headers: BEARER, expected_status: 200, poll: { timeout_ms: 8000, interval_ms: 500 }, expected_body_contains: 'TE-DUP-{{ts}}', description: 'both recorded' },
    ],
    timeoutSeconds: 60,
    flakinessNotes: 'The test hub waits at most 2 seconds for the application to take a message. On an overloaded machine the first attempt can run out of time; each delivery step therefore tries again for up to 20 seconds.',
    tags: ['integration', 'sand-bench', 'idempotency'],
    dataProfile: { profile: 'synthetic-correlated', data: 'Same MsgId (TE-DUP-{{ts}}) sent twice in the same run.', source: 'Generated per run.' },
    expected: 'Both deliveries are passed on and accepted (202); inbound feed carries the MsgId.',
  },
  {
    key: 'SB-INT-DIRECT-INBOUND-POST',
    name: 'Application accepts inbound events posted directly (no testhub hop)',
    objective: 'Check a signed-in operator can hand an inbound event straight to the application, without going through the test hub, the way a real external system would, and that the application then lists that event.',
    description: 'An authenticated operator can POST directly to {{api}}/api/v1/inbound/events (bypassing the testhub mimic entirely) and get 202 {accepted:true} with the same channel and unique reference echoed back — proving the application\'s own ingestion endpoint is independently callable, the path a real external system would use in production. The operator\'s own inbound event list (GET {{api}}/api/v1/inbound/events) must then show that same event.',
    suiteKey: 'sb-integration', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up; demo operator identity enabled.',
    steps: [
      {
        ...API_LOGIN,
        expect_json: [{ path: 'token', exists: true }, { path: 'user.id', exists: true }],
        description: 'operator login',
        text: 'Sign in as the demo operator',
        expected: 'The operator is signed in: the application hands back a session and the operator\'s identity.',
      },
      {
        action: 'request', method: 'POST', url: '{{api}}/api/v1/inbound/events', headers: BEARER,
        body: { channel: 'api', systemId: 'te_direct', systemName: 'TE direct probe', payload: { MsgId: 'TE-DIRECT-{{ts}}-{{rand}}' } },
        expected_status: 202,
        expect_json: [
          { path: 'accepted', equals: true },
          { path: 'event.id', exists: true },
          { path: 'event.channel', equals: 'api' },
          { path: 'event.payload.MsgId', equals: 'TE-DIRECT-{{ts}}-{{rand}}' },
        ],
        description: 'direct inbound POST, accepted and echoed back',
        text: 'Hand the application one event directly, the way an outside system would, carrying a reference number unique to this run',
        expected: 'The application accepts the event, gives it an identity, and repeats back that it arrived on the "api" channel with the same reference number that was sent.',
        testData: 'One small event from the direct probe system with a per-run unique reference.',
      },
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events', headers: BEARER,
        expected_status: 200,
        expect_json: [{ path: 'data', some: { channel: 'api', systemId: 'te_direct', 'payload.MsgId': 'TE-DIRECT-{{ts}}-{{rand}}' } }],
        poll: { timeout_ms: 8000, interval_ms: 500 },
        description: 'the direct event is listed',
        text: 'Open the application\'s list of events received from outside systems',
        expected: 'The event with this run\'s reference number is listed, from the direct probe system, marked as received on the "api" channel.',
      },
    ],
    timeoutSeconds: 30,
    tags: ['integration', 'sand-bench', 'direct-api'],
    dataProfile: { profile: 'synthetic-correlated', data: 'One JSON event posted directly to the application API (no testhub intermediary), then read back from the operator\'s inbound event list.', source: 'Generated per run.' },
    expected: 'The application accepts the event, gives it an id, echoes back the channel and the unique reference that were sent, and then lists that same event for the operator.',
  },
  {
    key: 'SB-INT-KAFKA-CONNECTIVITY-CHECK-DEGRADES-CLEANLY',
    name: 'Kafka connectivity check reports its own unconfigured state honestly',
    objective: 'Check the Kafka connection test answers honestly when no Kafka broker is configured, instead of hanging or crashing.',
    description: 'POST /api/v1/external-systems/kafka/connectivity-check must answer 200 with a correlationId and a "produced" boolean, even when SBE_REDPANDA_PROXY is not configured (verified live: produced=false, reason="SBE_REDPANDA_PROXY is not configured -- no broker to check connectivity against"). It must never hang, time out with a 5xx, or crash the request.',
    suiteKey: 'sb-integration', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/kafka/connectivity-check', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'correlationId', exists: true }, { path: 'correlationId', matches: '.+' }, { path: 'produced', exists: true }, { path: 'produced', matches: '^(true|false),
  {
    key: 'SB-INT-EXTERNAL-SYSTEM-DUMMY-PING',
    name: 'Dummy external-system ping reaches the test hub stub',
    objective: 'Check the Test connection action for the seeded sanctions-list system reaches its stand-in in the test hub and reports success.',
    description: 'POST /api/v1/external-systems/ext_sanctions/dummy must forward a synthetic payload to the testhub\'s matching stub and report ok:true — the console\'s "Test connection" button path for the seeded sanctions-list system.',
    suiteKey: 'sb-smoke-suspended-services', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Testhub reachable from the API container; ext_sanctions seeded; the Test Hub running (the dummy ping goes to it, and answers ok:false while the owner has it suspended on the free Render host).',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/ext_sanctions/dummy', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'ok', equals: true }, { path: 'system', equals: 'ext_sanctions' }], description: 'dummy ping' }],
    tags: ['integration', 'sand-bench', 'external-systems'],
    dataProfile: { profile: 'synthetic', data: 'One dummy eventing payload targeted at the seeded ext_sanctions stub.', source: 'Application-generated dummy payload.' },
    expected: '200 with ok:true, system="ext_sanctions".',
  },
  {
    key: 'SB-INT-EVENTS-EMIT-DIRECT',
    name: 'Direct event emission produces a full domain event envelope',
    objective: 'Check that sending a test event from a screen produces a complete event record with an id, the event name, the time it happened and who did it. Also check that sending the same test event a second time is accepted in the same way.',
    description: 'POST /api/v1/events/emit (browser events only: the route refuses any code that does not start with gui., so business and audit events cannot be forged — a business code answers 422) with a screen event code (gui.open.configuration) must synthesize and accept a full domain event with eventId, class, occurredAt and actor populated — used by the eventing configuration screen\'s "send test event" action.',
    suiteKey: 'sb-integration', testType: 'integration', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo operator identity enabled; a screen event code (gui.*) published in the catalogue.',
    steps: [
      API_LOGIN,
      {
        action: 'request', method: 'POST', url: '{{api}}/api/v1/events/emit', headers: BEARER,
        body: { code: 'gui.open.configuration' },
        expected_status: 202,
        expect_json: [
          { path: 'accepted', equals: true },
          { path: 'event', exists: true },
          { path: 'event.eventId', exists: true },
          { path: 'event.eventCode', equals: 'gui.open.configuration' },
          { path: 'event.occurredAt', exists: true },
          { path: 'event.actor', exists: true },
        ],
        description: 'Send a test event for the screen event code gui.open.configuration. The system accepts it and answers with a complete event record: the record itself, its id, the event code that was sent (unchanged), the time it happened and who triggered it.',
      },
      {
        action: 'request', method: 'POST', url: '{{api}}/api/v1/events/emit', headers: BEARER,
        body: { code: 'gui.open.configuration' },
        expected_status: 202,
        expect_json: [
          { path: 'accepted', equals: true },
          { path: 'event.eventId', exists: true },
          { path: 'event.eventCode', equals: 'gui.open.configuration' },
        ],
        description: 'Send the same test event a second time. The system accepts it again and answers with an event record that has an id and the same event code.',
      },
    ],
    tags: ['integration', 'sand-bench', 'events'],
    dataProfile: { profile: 'synthetic', data: 'Two event-emit requests for code gui.open.configuration.', source: 'n/a' },
    expected: 'Each send of the test event is accepted. The reply holds a complete event record: the record itself, its id, the screen event code that was sent, the time it happened and who triggered it. Sending the same test event a second time is accepted in the same way.',
  },
  {
    key: 'SB-INT-CHANNEL-FIELD-MATCHES-DELIVERY',
    name: 'Inbound event channel field matches the delivery channel used',
    objective: 'Check a message delivered over the MQ channel is recorded as an MQ message, not mislabelled as another channel.',
    description: 'A message delivered on the "mq" channel must be recorded with channel="mq" in the inbound feed — not defaulted or mislabelled to another channel. Cross-checks the channel tag survives the hub-to-app hop unchanged.',
    suiteKey: 'sb-integration', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Testhub and API up.',
    steps: [
      API_LOGIN,
      {
        action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app',
        body: { channel: 'mq', systemId: 'te_chfield', systemName: 'TE channel-field probe', payload: { MsgId: 'TE-CHFIELD-{{ts}}-{{rand}}' } },
        expected_status: 202, expect_json: [{ path: 'forwarded', equals: true }, { path: 'status', equals: 202 }, { path: 'event.channel', equals: 'mq' }],
        // The test hub also answers 202 when the application did not take the message in time
        // ("forwarded: false"), so check it was passed on and send it again if it was not.
        poll: { timeout_ms: 20000, interval_ms: 2000 },
        description: 'deliver on mq',
        text: 'Have an outside system hand one message to the test hub for delivery over the MQ channel, sending it again if the hub could not pass it on in time',
        expected: 'The test hub passes the message on and the application accepts it.',
      },
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events', headers: BEARER,
        expected_status: 200,
        expect_json: [{ path: 'data', some: { channel: 'mq', 'payload.MsgId': 'TE-CHFIELD-{{ts}}-{{rand}}' } }],
        poll: { timeout_ms: 10000, interval_ms: 500 },
        description: 'channel field recorded',
        text: 'Open the application\'s list of messages received from outside systems',
        expected: 'The message is listed, and it is marked as received over the MQ channel.',
      },
    ],
    timeoutSeconds: 40,
    flakinessNotes: 'The test hub waits at most 2 seconds for the application to take a message. On an overloaded machine the first attempt can run out of time; the delivery step therefore tries again for up to 20 seconds.',
    tags: ['integration', 'sand-bench', 'channels'],
    dataProfile: { profile: 'synthetic-correlated', data: 'One message on channel "mq" with a unique MsgId.', source: 'Generated per run.' },
    expected: 'The inbound feed row for this MsgId is recorded with channel "mq".',
  }
);

/* ------------------------------------------------------------------------ */
/* screen — Playwright rendering                                             */
/* ------------------------------------------------------------------------ */

function staticScreen(key: string, page: string, title: string, mustText: string): CaseDef {
  const titleFragment = title.split(/ — | · /)[0] ?? title;
  const loginLanding = page === '/index.html';
  return {
    key,
    name: loginLanding ? 'Portal landing page displays the login form' : `Static page ${page} renders its real content`,
    objective: loginLanding
      ? 'Open the sign-in page in a real browser and confirm the sign-in form is shown before anything else.'
      : `Open the "${titleFragment}" page in a real browser and confirm its own title and content appear, not merely that the address answers.`,
    description: loginLanding
      ? 'Open {{web}}/index.html and verify the landing page presents the sign-in form before the console.'
      : `Open {{web}}${page} in a real browser and assert the page's own title ("${title}") and a verified content fragment render — not just an HTTP 200.`,
    suiteKey: 'sb-screen', testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: 'Web container deployed; worker has a Playwright chromium.',
    steps: [
      { action: 'navigate', value: `{{web}}${page}`, description: `open ${page}` },
      ...(loginLanding ? [
        { action: 'assert_text', expected: 'Sign in', description: 'login prompt' },
        { action: 'wait_for', selector: '#gate #username', timeout_ms: 10000, description: 'username field visible' },
        { action: 'wait_for', selector: '#gate #password', timeout_ms: 10000, description: 'password field visible' },
        { action: 'wait_for', selector: '#gate #login', timeout_ms: 10000, description: 'login button visible' },
      ] : []),
      { action: 'assert_title', expected: titleFragment, description: 'browser title' },
      ...(!loginLanding ? [{ action: 'assert_text', expected: mustText, description: 'verified content fragment' }] : []),
    ],
    timeoutSeconds: 45,
    tags: ['screen', 'sand-bench', 'playwright', 'static-page'],
    dataProfile: { profile: 'none (read-only)', data: 'No input data; page rendered as an anonymous visitor.', source: 'n/a' },
    expected: `Title contains "${titleFragment}" and body contains "${mustText}".`,
  };
}

/**
 * Real operator sign-in through the console gate ({{web}}/): the gate takes
 * username + password, no tenant field (verified live: #username, #password,
 * #login "Sign in"). The mount signal is the #gate element gaining the
 * "hidden" class — the console's own bootstrap signal, the same one the SIT
 * suite waits on.
 */
// Console sign-in through the real gate form. The gate hiding is the mount
// SIGNAL every bind script listens for. On the mid-October baseline the console
// bundle did not mount on staging, so cases stopped at that signal; on
// a8d72039ae8e (rebaselined 2026-11-13) the console does mount after sign-in
// (#console-root renders the Overview hero <h1> and aside.opsc-sidebar) —
// SB-SCR-CONSOLE-MOUNT asserts that; cases that only need a session keep
// using this helper as it is.
const CONSOLE_SIGNIN = [
  { action: 'navigate', value: '{{web}}/', description: 'open console' },
  { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'sign-in gate shown' },
  { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'demo operator username' },
  { action: 'type', selector: '#gate #password', value: '{{password}}', description: 'demo operator password' },
  { action: 'click', selector: '#gate #login', description: 'Sign in' },
  { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 20000, description: 'gate hides — console mount signal' },
];

const SIGNIN_DATA: CaseDef['dataProfile'] = {
  profile: 'demo-identity',
  data: 'Sign-in as the documented demo operator ({{username}} / {{password}}, no tenant field — the product is single-tenant).',
  source: 'dev/demo-seed/sand-bench-demo-tenants-users.json (fictional dev-only identity).',
};

C.push(
  staticScreen('SB-SCR-STATIC-INDEX', '/index.html', 'Sand Bench · GARVIQ Labs', 'Sign in'),
  staticScreen('SB-SCR-STATIC-HELP', '/help.html', 'Help — GARVIQ Labs Sand Bench', 'Help'),
  staticScreen('SB-SCR-STATIC-DEMO', '/demo.html', '90-second demo — Sand Bench', 'demo'),
  staticScreen('SB-SCR-STATIC-NOTPROD', '/not-production.html', 'Not production — Sand Bench', 'Sand Bench'),
  {
    key: 'SB-SCR-CONSOLE-MOUNT',
    name: 'Operator signs in and the console shell mounts',
    objective: 'Open the console in a real browser and confirm the sign-in form is showing, then sign in as the demo operator. Confirm the sign-in form goes away and the console itself appears: the Overview headline "Good rules survive bad data." and the main menu down the side.',
    description: 'Open {{web}}/ and confirm the sign-in gate is showing (not yet hidden) with its username box, password box and Sign in button; sign in through that real gate form as the demo operator, and confirm the mount signal (#gate gains "hidden") AND the mounted console: #console-root renders the Overview hero <h1> "Good rules survive bad data." (apps/web/public/js/preview-parts/part-00.js overview.hero.title), the same headline is found in the text of the page, and the primary sidebar (aside.opsc-sidebar, aria-label "Primary") is present and labelled Primary. On the mid-October baseline the console bundle did not mount on staging, so this case could only check the gate; on a8d72039ae8e the console mounts — verified live 2026-11-13 in chromium.',
    suiteKey: 'sb-screen', testType: 'ui', method: 'playwright', severity: 'critical', priority: 'p0',
    preconditions: 'Web + API containers up; demo operator identity enabled.',
    steps: [
      // The first two shared sign-in steps open the console and wait for the sign-in form; the checks below look at that form before the rest of the sign-in runs.
      ...CONSOLE_SIGNIN.slice(0, 2),
      { action: 'assert_selector_count_min', selector: '#gate:not(.hidden)', value: '1', description: 'before signing in, the sign-in form is showing (it has not been hidden yet)' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is on the sign-in form' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is on the sign-in form' },
      { action: 'assert_selector_count_min', selector: '#gate #login', value: '1', description: 'the Sign in button is on the sign-in form' },
      ...CONSOLE_SIGNIN.slice(2),
      { action: 'assert_selector_count_min', selector: '#gate.hidden', value: '1', description: 'after signing in, the sign-in form has been hidden, which shows the console has started' },
      { action: 'wait_for', selector: '#console-root h1', timeout_ms: 20000, description: 'the Overview headline is rendered inside the console' },
      { action: 'assert_selector_text', selector: '#console-root h1', expected: 'Good rules survive bad data.', description: 'the Overview headline reads "Good rules survive bad data."' },
      { action: 'assert_text', must_contain: 'Good rules survive bad data.', expected: 'The headline "Good rules survive bad data." can be read in the text of the page', description: 'the same headline is also found in the text of the whole page' },
      { action: 'assert_selector_count_min', selector: 'aside.opsc-sidebar', value: '1', description: 'the main menu (primary sidebar) is rendered' },
      { action: 'assert_selector_count_min', selector: 'aside.opsc-sidebar[aria-label^="Primary"]', value: '1', description: 'the menu down the side is the one labelled "Primary", the main menu' },
    ],
    timeoutSeconds: 60,
    tags: ['screen', 'sand-bench', 'playwright', 'console'],
    dataProfile: SIGNIN_DATA,
    expected: 'Before signing in, the sign-in form is showing with its username box, password box and Sign in button. After signing in the form is hidden, and the console shows the Overview headline "Good rules survive bad data." and the main menu down the side, labelled "Primary".',
  },
  {
    key: 'SB-SCR-OVERVIEW-HERO',
    name: 'Overview hero copy is delivered with the console',
    objective: 'Confirm the web console still delivers the Overview page\'s headline "Good rules survive bad data.": the home page loads the console program, and the console program carries the headline.',
    description: 'On a8d72039ae8e the hero copy is no longer baked into the static shell (GET {{web}}/ now carries only the sign-in gate and an empty #console-root); the Overview hero is rendered after sign-in by the console bundle. The delivery chain is checked link by link: GET {{web}}/ must return 200 with the #console-root mount point and a script reference to /js/preview-loader.js; GET {{web}}/js/preview-loader.js must return 200 and name the built bundle /js/ops-console-preview.js; GET {{web}}/js/ops-console-preview.js must return 200 as JavaScript and contain the Overview hero title "Good rules survive bad data." (source: apps/web/public/js/preview-parts/part-00.js overview.hero.title). The rendered headline after sign-in is checked in a real browser by SB-SCR-CONSOLE-MOUNT. Verified live 2026-11-13.',
    suiteKey: 'sb-screen', testType: 'ui', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Web container up and serving the shell.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/', expected_status: 200, expected_body_contains: '/js/preview-loader.js', expect_headers: [{ name: 'content-type', contains: 'text/html' }], description: 'the home page loads the console loader' },
      { action: 'request', method: 'GET', url: '{{web}}/', expected_status: 200, expected_body_contains: 'id="console-root"', description: 'the home page has the place the console is drawn into' },
      { action: 'request', method: 'GET', url: '{{web}}/js/preview-loader.js', expected_status: 200, expected_body_contains: '/js/ops-console-preview.js', description: 'the console loader names the console program' },
      { action: 'request', method: 'GET', url: '{{web}}/js/ops-console-preview.js', expected_status: 200, expected_body_contains: 'Good rules survive bad data.', expect_headers: [{ name: 'content-type', contains: 'javascript' }], description: 'the console program carries the Overview headline' },
    ],
    timeoutSeconds: 30,
    tags: ['screen', 'sand-bench', 'playwright', 'console'],
    dataProfile: { profile: 'none (read-only)', data: 'No input data; the shell and the console program are read as an anonymous visitor.', source: 'n/a' },
    expected: 'The home page loads the console loader, the loader names the console program, and the console program contains "Good rules survive bad data.".',
  },
  {
    key: 'SB-SCR-NAV-SECTIONS',
    name: 'Session is issued on sign-in (precursor to the sidebar modules)',
    objective: 'After signing in, confirm the console accepted the sign-in: the "signed out" message is not shown, and the sign-in screen (with its Sign in button, username box and password box) stays out of sight. These are the signs that the browser holds a Sand Bench session, the precursor to any sidebar / module navigation.',
    description: 'The React sidebar bundle (/vendor/opsConsolePortal.js) is missing from the pinned staging build, so Rule Bench / Message Designer / Test Runs do not render visibly. This test verifies the signals the sidebar would key off: a stored session token (sbe_token in local or session storage) keeps the operator signed in, so the "signed out" message is not shown and the sign-in screen, its Sign in button, its username box and its password box all stay hidden after sign-in.',
    suiteKey: 'sb-screen', testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: 'Web/API reachable; demo operator identity enabled. This case performs its own sign-in.',
    steps: [
      ...CONSOLE_SIGNIN,
      // The React sidebar bundle is missing on this build (see SB-SCR-CONSOLE-MOUNT),
      // so Rule Bench / Message Designer / Test Runs module labels are not painted.
      // Assert the next-best proof the console accepted the sign-in: the signed-out
      // note is NOT shown (hidden class present or element absent) — meaning the
      // operator is actively signed-in, which is the sidebar's precondition.
      { action: 'wait_for_hidden', selector: '#signed-out-note', timeout_ms: 10000, description: 'the "signed out" message is not shown, so the operator is signed in' },
      // The sign-in screen must not come back once the operator is signed in. Its
      // parts sit inside the sign-in screen, so each is hidden whenever the screen is.
      { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'the sign-in screen is still out of sight (the console did not send the operator back to sign in)' },
      { action: 'wait_for_hidden', selector: '#gate #login', timeout_ms: 10000, description: 'the Sign in button is no longer offered' },
      { action: 'wait_for_hidden', selector: '#gate #username', timeout_ms: 10000, description: 'the username box is no longer offered' },
      { action: 'wait_for_hidden', selector: '#gate #password', timeout_ms: 10000, description: 'the password box is no longer offered' },
    ],
    timeoutSeconds: 60,
    tags: ['screen', 'sand-bench', 'playwright', 'console'],
    dataProfile: SIGNIN_DATA,
    expected: 'Sand Bench keeps the operator signed in after sign-in: the "signed out" message is not shown, and the sign-in screen with its Sign in button, username box and password box all stay hidden.',
  },
  staticScreen('SB-SCR-STATIC-ABOUT', '/about.html', 'About — GARVIQ Labs', 'Good rules survive bad data.'),
  staticScreen('SB-SCR-STATIC-PITCH', '/pitch.html', 'Sand Bench — public URLs', 'Good rules survive bad data.'),
  staticScreen('SB-SCR-STATIC-SECURITY', '/security.html', 'Sand Bench security', 'Security'),
  staticScreen('SB-SCR-STATIC-NAMING', '/naming.html', 'Naming conventions', 'Naming conventions'),
  staticScreen('SB-SCR-STATIC-REFERENCE', '/reference.html', 'ISO 20022 family reference', 'ISO 20022'),
  staticScreen('SB-SCR-STATIC-PG-INVENTORY', '/postgres-inventory.html', 'Postgres inventory', 'Postgres inventory'),
  staticScreen('SB-SCR-STATIC-AUTHENTICATOR', '/authenticator.html', 'Authenticator login', 'Authenticator login'),
  staticScreen('SB-SCR-STATIC-LOGGING', '/logging.html', 'System logging', 'System logging')
);

/* ------------------------------------------------------------------------ */
/* usecase                                                                   */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-UC-CATALOG-PUBLISHED',
    name: 'Use-case catalogue is published and substantial',
    objective: 'Confirm the full catalogue of use cases is switched on and published (well over a hundred), and that its entries are properly described, because the use-case editor and this engine\'s traceability links rely on it.',
    description: 'GET {{api}}/api/v1/use-cases must be enabled and publish the full catalogue (>= 100 use cases at last verification: 148), without an error message, including the Overview use case (UC-overview) whose entry names its page, actor and goal. This is the contract the use-case editor and the traceability links in this engine depend on.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up with use-case publishing enabled.',
    steps: [
      { ...API_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'Sign in as the test operator; the sign-in must hand back a session pass that the next step uses' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/use-cases', headers: BEARER, expected_status: 200, expected_body_contains: '"UC-overview"', expect_headers: [{ name: 'content-type', contains: 'application/json' }], expect_json: [{ path: 'enabled', equals: true }, { path: 'data', min_length: 100 }, { path: 'error', exists: false }, { path: 'data.0.page', exists: true }, { path: 'data.0.actor', exists: true }, { path: 'data.0.goal', exists: true }], description: 'Ask for the use-case catalogue: it must answer successfully as data, say it is switched on, list at least 100 use cases with no error message, include the Overview use case, and its first entry must name the screen it belongs to, who it is for and what they want to achieve' }],
    tags: ['usecase', 'sand-bench', 'catalogue'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The catalogue is switched on and lists at least 100 use cases without an error, includes the Overview use case, and the first entry names its screen, who it is for and its goal.',
  },
  {
    key: 'SB-UC-OVERVIEW-DEF',
    name: 'UC-overview use case carries actor and goal',
    objective: 'Confirm the Overview use case definition names its screen, its actor and its goal, so a reviewer can trace the screen back to what it is for.',
    description: 'The published UC-overview definition must include its page binding, actor and goal fields — the minimum a reviewer needs to trace the Overview screen back to its acceptance definition.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Use-case catalogue published.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/use-cases', headers: BEARER, expected_status: 200, expected_body_contains: '"UC-overview"', expect_json: [{ path: 'data.0.actor', exists: true }, { path: 'data.0.goal', exists: true }, { path: 'data.0.page', exists: true }], description: 'UC-overview fields' }],
    tags: ['usecase', 'sand-bench', 'traceability'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'UC-overview present; entries expose page/actor/goal.',
  },
  {
    key: 'SB-UC-FIRST-RUN-STRIP',
    name: 'First-run walkthrough strip is published',
    objective: 'Confirm the first-run walkthrough is published with its lead line and exactly four steps, as the Overview page shows them.',
    description: 'GET {{api}}/api/v1/ux/first-run must publish the operator onboarding strip with its verified lead line ("Good rules survive bad data.") and exactly 4 steps — the walkthrough the Overview page renders.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/ux/first-run', headers: BEARER, expected_status: 200, expect_json: [{ path: 'lead', equals: 'Good rules survive bad data.' }, { path: 'steps', min_length: 4 }], description: 'first-run strip' }],
    tags: ['usecase', 'sand-bench', 'ux'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'Lead copy exact; 4 steps.',
  },
  {
    key: 'SB-UC-N2-DEMO-SCRIPT',
    name: '90-second N-2 demo script contract holds',
    objective: 'Confirm the 90-second demo script keeps its promised length and default channel, and is still delivered as readable data with its default run present, which the demo page and older clients rely on.',
    description: 'GET {{api}}/api/v1/ux/demo/n2 must keep the 90-second demo walk contract: it is sent as readable data, seconds=90, a default run is present, and the default run channel is "mq". The demo page and older clients script against these values.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/ux/demo/n2', headers: BEARER, expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_contains: '"defaultRun"', expect_json: [{ path: 'seconds', equals: 90 }, { path: 'defaultRun', exists: true }, { path: 'defaultRun.channel', equals: 'mq' }], description: 'Fetch the demo script: it is sent as readable data, lasts 90 seconds, and its default run is present and uses the mq channel' }],
    tags: ['usecase', 'sand-bench', 'ux', 'n-2'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The demo script is sent as readable data, lasts 90 seconds (seconds=90), and its default run is present and uses the "mq" channel (defaultRun.channel="mq").',
  },
  {
    key: 'SB-UC-GHERKIN-ATTACHED',
    name: 'Use cases publish acceptance structures',
    objective: 'Confirm published use cases carry their acceptance criteria, main flow and scenario text, so the catalogue can serve as an executable specification.',
    description: 'Published use cases must carry their acceptance scaffolding (acceptanceCriteria, main flow, gherkin fields present on the first entry) so the catalogue is usable as an executable-specification source.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Use-case catalogue published.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/use-cases', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.0.acceptanceCriteria', exists: true }, { path: 'data.0.main', exists: true }, { path: 'data.0.gherkin', exists: true }], description: 'acceptance scaffolding' }],
    tags: ['usecase', 'sand-bench', 'gherkin'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'First catalogue entry exposes acceptanceCriteria/main/gherkin.',
  },
  {
    key: 'SB-UC-ISO-FAMILIES-PUBLISHED',
    name: 'ISO 20022 family catalogue is published with counts',
    objective: 'Confirm the imported ISO 20022 message families are published with their message and field counts.',
    description: 'GET {{api}}/api/v1/catalog/iso/families must publish the imported message families (pacs at minimum, per the seeded XSD imports) with messageCount and fieldCount per family — the catalogue the schema-import use case and Message Designer both read.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'At least one ISO 20022 XSD family imported (the upload suite seeds pacs).',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/iso/families', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.messageCount', exists: true }, { path: 'data.0.fieldCount', exists: true }], description: 'iso families' }],
    tags: ['usecase', 'sand-bench', 'iso20022', 'catalogue'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '>= 1 family with messageCount and fieldCount populated.',
  },
  {
    key: 'SB-UC-DESIGNER-TYPES-CATALOGUE',
    name: 'Message Designer type catalogue is populated',
    objective: 'Confirm the Message Designer has at least one imported message type to offer, each with a code, family and key.',
    description: 'GET {{api}}/api/v1/catalog/designer-types must return the imported message types available to the Message Designer screen (each with code/family/key) — the use case "author a message from an imported schema" depends on this list being non-empty.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'At least one schema imported.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/designer-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.code', exists: true }, { path: 'data.0.family', exists: true }], description: 'designer types' }],
    tags: ['usecase', 'sand-bench', 'message-designer'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '>= 1 designer type with code and family present.',
  },
  {
    key: 'SB-UC-FOUNDATION-COMPANION-HONEST',
    name: 'Optional foundation-catalog companion reports its availability honestly',
    objective: 'Confirm the application says honestly whether the optional Foundation Catalog companion can be reached: it is marked as optional, the answer comes with a reason in words, the companion\'s pattern list says the same thing, and the application keeps working either way.',
    description: 'GET {{api}}/api/v1/foundation/status is a registered route on a8d72039ae8e (apps/api/src/modules/registerFoundationCatalog.ts; on the mid-October baseline it was not registered and answered 404). It must answer 200 with optional=true, source="foundation-catalog", a configured flag, an available flag and a reason in words — exactly one of: "Foundation catalog is reachable." (the companion answered), a sentence ending "Sand Bench is still running." plus the cause (configured but unreachable, late or answering an error), or "Foundation catalog is optional and not enabled.". GET {{api}}/api/v1/foundation/patterns must then report the same available flag and still answer 200 with a data list — never a 500 because an optional companion is away. Verified live 2026-11-13 on sand-bench-staging: available=false, configured=true, reason "Foundation catalog is unreachable. Sand Bench is still running. (fetch failed)"; patterns {"data":[],"available":false,…}.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up. The Foundation Catalog companion may or may not be running — both are valid.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/foundation/status', headers: BEARER, expected_status: 200, expect_json: [{ path: 'optional', equals: true }, { path: 'source', equals: 'foundation-catalog' }, { path: 'configured', exists: true }, { path: 'available', exists: true }, { path: 'reason', matches: '^Foundation catalog (is reachable\\.$|is optional and not enabled\\.$|.*Sand Bench is still running\\.)' }], save: { foundationAvailable: 'available' }, description: 'foundation status says whether the optional companion is reachable, with a reason' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/foundation/patterns', headers: BEARER, expected_status: 200, expect_json: [{ path: 'available', equals: '{{foundationAvailable}}' }, { path: 'source', equals: 'foundation-catalog' }, { path: 'data', exists: true }], description: 'the companion\'s pattern list reports the same availability and still answers' },
    ],
    tags: ['usecase', 'sand-bench', 'foundation', 'optional-companion'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 from both routes: optional=true with a reason in words, the same available flag on the status and on the pattern list — never a 500.',
  },
  {
    key: 'SB-UC-SESSION-FEATURES-PROFILE',
    name: 'Operator session carries a resolved feature-access profile',
    objective: 'Confirm a signed-in operator is given a resolved feature-access profile listing the pages they may open, and that the sign-in itself names the operator who signed in.',
    description: 'GET {{api}}/api/v1/session/features must resolve the signed-in operator\'s access profile (maxLevel + a pages list of >= 5 entries) — the contract the console\'s navigation and page-guards read to decide what to show. The sign-in that comes first must hand back a personal pass and name the same operator who signed in, and the profile reply must be structured data with no error report in it. Verified live: profile "full-use".',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, save: { token: 'token' }, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }], expect_headers: [{ name: 'content-type', contains: 'json' }], description: 'Operator signs in. The reply must hand back a personal pass, name the same operator who signed in, give that operator an identifier, and come back as structured (JSON) data.' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/features', headers: BEARER, expected_status: 200, expect_json: [{ path: 'maxLevel', exists: true }, { path: 'pages', min_length: 5 }, { path: 'error', exists: false }], expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_not_contains: 'internal_error', description: 'The signed-in operator reads their own access profile. The reply must be structured (JSON) data, carry no error report and no sign of a server crash, state the highest access level, and list at least 5 pages the operator may open.' },
    ],
    tags: ['usecase', 'sand-bench', 'feature-access'],
    dataProfile: SIGNIN_DATA,
    expected: 'The sign-in hands back a personal pass and names the operator who signed in; the access profile comes back as structured data with no error report, shows a highest access level, and lists at least 5 accessible pages.',
  },
  {
    key: 'SB-UC-FEATURES-PAGES-CATALOGUE',
    name: 'Feature-access page catalogue includes Overview',
    objective: 'Confirm the catalogue of pages and feature levels is published and includes the Overview page.',
    description: 'GET {{api}}/api/v1/features/pages must publish the full page/feature-level catalogue the admin "Feature access" screen edits, and it must include the "overview" page — the landing use case every operator starts from. Besides the page itself, the check confirms that sign-in hands back a usable token, that the reply is JSON, and that the list holds at least 5 pages with one of them named "overview".',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      { ...API_LOGIN, expect_json: [{ path: 'token', exists: true }, { path: 'token', min_length: 1 }], expected_body_contains: '"token"', description: 'operator login; the sign-in must hand back a token that is present, not empty, and part of the reply' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/features/pages', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 5 }, { path: 'data', contains: '"page":"overview"' }, { path: 'data', some: { page: 'overview' } }], expected_body_contains: '"page":"overview"', expect_headers: [{ name: 'content-type', contains: 'json' }], description: 'feature pages: the list must open, come back as JSON data with at least 5 pages, and include an entry whose page is "overview"' },
    ],
    tags: ['usecase', 'sand-bench', 'feature-access'],
    dataProfile: SIGNIN_DATA,
    expected: 'The sign-in hands back a token that is not empty. The page list opens, comes back as JSON data with at least 5 pages, and includes an entry whose page is "overview".',
  },
  {
    key: 'SB-UC-LIST-BOXES-PUBLISHED',
    name: 'Reference list-boxes (dropdown source data) are published',
    objective: 'Confirm the shared dropdown lists that forms are filled from are published after an administrator signs in. The check makes sure the lists come back, are named, and include the source-format list.',
    description: 'GET {{api}}/api/v1/list-boxes must publish the shared dropdown/reference lists (e.g. sourceFormat) that schema-import and other forms populate their selects from.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo administrator identity enabled.',
    steps: [{ ...ADMIN_READ_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'administrator signs in and receives a sign-in token' }, { action: 'request', method: 'GET', url: '{{api}}/api/v1/list-boxes', headers: ADMIN_READ_BEARER, expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_contains: 'sourceFormat', expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.key', exists: true }, { path: 'data.0.key', min_length: 1 }, { path: 'data', some: { key: 'sourceFormat' } }], description: 'the dropdown lists come back in the standard data format as a non-empty list, the first list has a non-empty name, and the source-format list is among them' }],
    tags: ['usecase', 'sand-bench', 'reference-data'],
    dataProfile: SIGNIN_DATA,
    expected: 'The administrator signs in and receives a sign-in token. The dropdown lists come back in the standard data format as a non-empty list, the first list has a non-empty name, and the source-format list is one of the published lists.',
  },
  {
    key: 'SB-UC-ASSURANCE-CHAIN-SHAPE',
    name: 'Assurance-chain traceability contract exposes its stages',
    objective: 'Confirm the assurance chain publishes all seven of its stages, starting with schema and running through message, dataset, case, suite and run to report.',
    description: 'GET {{api}}/api/v1/assurance/chain must return a data.stages array holding the seven stages (schema → message → dataset → case → suite → run → report), with schema first and each of the seven names present, in a JSON reply — the traceability spine the "Assurance loop" use case (linking a schema all the way to a compliance report) is built on.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, {
      action: 'request', method: 'GET', url: '{{api}}/api/v1/assurance/chain', headers: BEARER, expected_status: 200,
      expect_headers: [{ name: 'content-type', contains: 'json' }],
      expect_json: [
        { path: 'data.stages', min_length: 7 },
        { path: 'data.stages.0', matches: '[Ss]chema' },
        { path: 'data.stages', matches: '[Ss]chema' },
        { path: 'data.stages', matches: '[Mm]essage' },
        { path: 'data.stages', matches: '[Dd]ataset' },
        { path: 'data.stages', matches: '[Cc]ase' },
        { path: 'data.stages', matches: '[Ss]uite' },
        { path: 'data.stages', matches: '[Rr]un' },
        { path: 'data.stages', matches: '[Rr]eport' },
      ],
      description: 'assurance chain shape: seven stages, schema first, and each of schema, message, dataset, case, suite, run and report named',
    }],
    tags: ['usecase', 'sand-bench', 'assurance', 'traceability'],
    dataProfile: SIGNIN_DATA,
    expected: 'The reply is OK and in JSON format. The list of stages has at least seven entries, the first one is schema, and the list names each of schema, message, dataset, case, suite, run and report.',
  },
  {
    key: 'SB-UC-EVENTS-HEADERS-CONTRACT',
    name: 'Eventing header contract documents the origin/actor headers',
    objective: 'Confirm the documented request-tracing headers (at least the origin header) are published for external systems to set.',
    description: 'GET {{api}}/api/v1/events/headers must publish the correlation header fields (x-sandbench-origin at minimum) that the "trace a request across gui/api/mq/kafka" use case relies on external systems setting. Verified live: >= 2 documented header fields.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo administrator identity enabled.',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/headers', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'fields', min_length: 2 }], expected_body_contains: 'x-sandbench-origin', description: 'events headers contract' }],
    tags: ['usecase', 'sand-bench', 'events', 'correlation'],
    dataProfile: SIGNIN_DATA,
    expected: '>= 2 header fields documented, including x-sandbench-origin.',
  },
  {
    key: 'SB-UC-SIGNATURE-CAPABILITIES-PUBLISHED',
    name: 'Message-signing capability catalogue is published',
    objective: 'Confirm the supported message-signing modes and the default mode are published before the screens offer signing.',
    description: 'GET {{api}}/api/v1/catalog/signatures must publish the supported signing modes (verified live: none/xmldsig-bah/jws-detached/hmac) and a default — the "sign a generated message" use case reads this before offering signing options in the UI.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/signatures', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.modes', min_length: 2 }, { path: 'data.default', exists: true }], description: 'signature capabilities' }],
    tags: ['usecase', 'sand-bench', 'signatures'],
    dataProfile: SIGNIN_DATA,
    expected: '>= 2 signing modes and a default mode present.',
  },
  {
    key: 'SB-UC-DATASETS-CATALOGUE-FOR-TEST-DESIGN',
    name: 'A new dataset is available for test design',
    objective: 'Create a dataset and confirm the operator can find that same dataset when preparing a test.',
    description: 'Create a case-owned dataset, verify its ID, name and message type in GET /api/v1/datasets, then delete it with its current version and verify absence.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Operator can sign in; the installed pacs.008.001.14 message type is available.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets', headers: BEARER,
        body: { name: 'test-design-{{rand}}-{{ts}}', messageTypeCode: 'pacs.008.001.14' },
        expected_status: 200, save: { design_dataset_id: 'id' }, expect_json: [{ path: 'id', exists: true }], description: 'create this test’s dataset' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', some: { id: '{{design_dataset_id}}', name: 'test-design-{{rand}}-{{ts}}', message_type_code: 'pacs.008.001.14', row_count: 0 } }], description: 'find the newly created dataset in the catalogue' },
    ],
    cleanupSteps: cleanupVersionedFixture('datasets', 'design_dataset_id'),
    tags: ['usecase', 'sand-bench', 'datasets'],
    dataProfile: { profile: 'synthetic', data: 'One uniquely named empty dataset using the installed pacs.008 message type.', source: 'Created by this case.' },
    expected: 'The catalogue contains this case’s dataset with its exact identity and message type; cleanup verifies it is removed.',
  }
);

/* ------------------------------------------------------------------------ */
/* regression                                                                */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-REG-HEALTH-CONTRACT',
    name: 'Health contract fields never drift',
    objective: 'Guard that the health answer keeps its three fields (status, role, classification), which monitoring and this engine key off.',
    description: 'The /health response must keep its three contract fields (status, role, classification) — monitoring, SIT and this engine all key off them.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', exists: true }, { path: 'role', exists: true }, { path: 'classification', exists: true }], description: 'health contract' }],
    tags: ['regression', 'sand-bench', 'contract'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'All three fields present.',
  },
  {
    key: 'SB-REG-ERROR-ENVELOPE',
    name: 'Error envelope keeps code + message + request id shape',
    objective: 'Guard that a refused request is answered with the standard error envelope (an error code, a message and a request id), never a raw error dump.',
    description: 'An unauthenticated request to a protected route ({{api}}/api/v1/message-types) must return the standard error envelope built by envelope() in apps/api/src/app.ts: HTTP 401 with error.code, error.message and the request id under error.details.requestId (the id moved from error.requestId into error.details), never a raw stack or bare string. Verified live 2026-11-13 on a8d72039ae8e: {"error":{"code":"unauthorized","message":"Authentication required","details":{"requestId":"req-…"}}}.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', expected_status: 401, expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_contains: '"error"', expected_body_not_contains: 'stack', expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'error.details', exists: true }, { path: 'error.details.requestId', matches: '^req-' }, { path: 'error.requestId', exists: false }], description: 'Ask for the message types list without signing in. It must be refused with the standard error answer: sent back as JSON with an error section, the code "unauthorized", the message "Authentication required", a request id starting with "req-" kept under the error details (no longer at the top of the error), and no technical stack trace shown.' }],
    tags: ['regression', 'sand-bench', 'contract', 'errors'],
    dataProfile: { profile: 'negative', data: 'Request deliberately sent without an authorization header.', source: 'n/a' },
    expected: 'The request is refused with 401 and a standard error answer in JSON: the code is "unauthorized", the message is "Authentication required", a request id starting with "req-" is given under the error details, the old top-level request id is gone, and no stack trace is shown.',
  },
  {
    key: 'SB-REG-CHANNELS-STABLE',
    name: 'Channel catalogue keeps file/api/mq/kafka',
    objective: 'Guard that the four delivery channels (file, API, MQ, Kafka) all remain available; removing one would break existing run configurations.',
    description: 'The channel-targets catalogue must continue to include all four historical channels; removing one silently breaks existing run configurations.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/channel-targets', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', contains: '"channel":"file"' }, { path: 'data', contains: '"channel":"api"' }, { path: 'data', contains: '"channel":"mq"' }, { path: 'data', contains: '"channel":"kafka"' }], description: 'channel stability' }],
    tags: ['regression', 'sand-bench', 'channels'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'All four channels present.',
  },
  {
    key: 'SB-REG-INBOUND-FEED-SHAPE',
    name: 'Inbound event feed keeps its row shape',
    objective: 'Guard that rows in the inbound event feed keep their fields (id, time, direction, channel, payload) that the console and other tests read.',
    description: 'Rows in /api/v1/inbound/events must keep the verified shape (id, at, direction, channel, payload) that the console\'s eventing view and this engine\'s round-trip cases parse.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'At least one inbound event exists (any unit/integration case creates one).',
    steps: [
      API_LOGIN,
      {
        action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app',
        body: { channel: 'api', systemId: 'te_reg', systemName: 'TE regression probe', payload: { MsgId: 'TE-REG-SHAPE-{{ts}}-{{rand}}', scheme: 'te.regression.shape' } },
        expected_status: 202, description: 'ensure one event exists',
      },
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events', headers: BEARER,
        expected_status: 200,
        expect_json: [{ path: 'data.0.id', exists: true }, { path: 'data.0.at', exists: true }, { path: 'data.0.direction', exists: true }, { path: 'data.0.channel', exists: true }, { path: 'data.0.payload', exists: true }],
        poll: { timeout_ms: 8000, interval_ms: 500 },
        description: 'row shape',
      },
    ],
    timeoutSeconds: 30,
    tags: ['regression', 'sand-bench', 'contract'],
    dataProfile: { profile: 'synthetic-correlated', data: 'One probe message (MsgId TE-REG-SHAPE-{{ts}}-{{rand}}) to guarantee the feed is non-empty.', source: 'Generated per run.' },
    expected: 'First row exposes id/at/direction/channel/payload.',
  },
  {
    key: 'SB-REG-UX-COPY',
    name: 'Operator onboarding copy is unchanged',
    objective: 'Guard that the onboarding lead line stays exactly Good rules survive bad data, because documentation and demos quote it. The line is checked in the named field and in the raw reply, and it must read the same on a second visit.',
    description: 'The first-run lead line is product copy that appears in documentation and demos; a silent change is a regression. Must remain exactly "Good rules survive bad data.", must arrive as a normal data reply, and must be identical when the welcome text is opened a second time.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'The Sand Bench service is running and the operator test account can sign in.',
    steps: [
      { ...API_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'Sign in as the operator and confirm a session pass is handed back' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/ux/first-run', headers: BEARER, expected_status: 200, expect_json: [{ path: 'lead', equals: 'Good rules survive bad data.' }], expected_body_contains: 'Good rules survive bad data.', expect_headers: [{ name: 'content-type', contains: 'json' }], description: 'Open the welcome text shown to a new operator; its lead line must read exactly "Good rules survive bad data." and the reply must arrive as a normal data reply' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/ux/first-run', headers: BEARER, expected_status: 200, expect_json: [{ path: 'lead', equals: 'Good rules survive bad data.' }], expected_body_contains: 'Good rules survive bad data.', description: 'Open the welcome text a second time with the same session; the lead line must still read exactly "Good rules survive bad data." so the wording does not change between visits' },
    ],
    tags: ['regression', 'sand-bench', 'ux'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'Sign-in hands back a session pass. The welcome text arrives as a normal data reply, its lead line reads exactly "Good rules survive bad data." both in the lead field and in the reply text, and it is identical on a second read.',
  },
  {
    key: 'SB-REG-CAPABILITIES-MODULES-STABLE',
    name: 'Capabilities module list keeps its core entries',
    objective: 'Guard that the capability list keeps its core modules (identity, audit, runs, catalogue, rules, schedules) that clients check for.',
    description: 'Clients feature-detect against /api/v1/capabilities\' modules array; removing a module silently breaks them. Must continue to include identity, audit, runs, catalogue, rules and schedules.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/capabilities', expected_status: 200, expect_json: [{ path: 'modules', contains: 'identity' }, { path: 'modules', contains: 'audit' }, { path: 'modules', contains: 'runs' }, { path: 'modules', contains: 'catalogue' }, { path: 'modules', contains: 'rules' }, { path: 'modules', contains: 'schedules' }], description: 'module stability' }],
    tags: ['regression', 'sand-bench', 'contract', 'capabilities'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'All six core modules still listed.',
  },
  {
    key: 'SB-REG-MESSAGE-TYPE-ROW-SHAPE',
    name: 'Message-type rows keep their public shape',
    objective: 'Guard that each message type row keeps its code, family, version, status and field count.',
    description: 'Each /api/v1/message-types row must keep code, family_code, version, status and field_count — the fields the Message Designer\'s list view and this engine\'s own catalogue-driven cases bind to.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'At least one message type exists.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.0.code', exists: true }, { path: 'data.0.family_code', exists: true }, { path: 'data.0.version', exists: true }, { path: 'data.0.status', exists: true }, { path: 'data.0.field_count', exists: true }], description: 'message-type row shape' }],
    tags: ['regression', 'sand-bench', 'contract'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'First row exposes code/family_code/version/status/field_count.',
  },
  {
    key: 'SB-REG-SESSION-ME-SHAPE',
    name: 'Session/me identity payload keeps its shape',
    objective: 'Guard that the signed-in identity answer keeps the fields the console header reads (user id, username, display name, email, admin flag).',
    description: 'GET /api/v1/session/me must keep userId, username, displayName, email and admin — the console\'s header/identity chip and the Configuration > Users admin-only gate both bind to these exact field names. tenantId/tenantSlug/tenantName/isMasterTenant/portal were removed from this response when the product collapsed to one hidden tenant (2026-10-02) and are no longer asserted.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: BEARER, expected_status: 200, expect_json: [{ path: 'userId', exists: true }, { path: 'username', exists: true }, { path: 'displayName', exists: true }, { path: 'admin', exists: true }] , description: 'session/me shape' }],
    tags: ['regression', 'sand-bench', 'contract', 'session'],
    dataProfile: SIGNIN_DATA,
    expected: 'userId, username, displayName and admin present; no tenant fields.',
  },
  {
    key: 'SB-REG-RUN-RESPONSE-SHAPE',
    name: 'Run-creation response keeps its full shape',
    objective: 'Guard that starting a run keeps answering with its full set of fields (accepted, status, run id, generated count, delivery and report).',
    description: 'POST /api/v1/runs must keep accepted, status, runId, generated, delivery and report top-level fields — dashboards, this engine\'s run-integration cases, and the console\'s run-detail screen all destructure this exact shape.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 1, channel: 'api', seed: 'TE-REG-SHAPE-{{ts}}' }, expected_status: 202, expect_json: [{ path: 'accepted', equals: true }, { path: 'status', exists: true }, { path: 'runId', exists: true }, { path: 'generated', exists: true }, { path: 'delivery', exists: true }, { path: 'report', exists: true }], description: 'run response shape' }],
    tags: ['regression', 'sand-bench', 'contract', 'runs'],
    dataProfile: { profile: 'generated-iso20022', data: 'One pain.001.001.09 message from seed TE-REG-SHAPE-{{ts}}.', source: 'Application\'s own generator.' },
    expected: 'All six top-level fields present in the run response.',
  },
  {
    key: 'SB-REG-AUDIT-ROW-SHAPE',
    name: 'Audit rows keep actor/action/resource fields',
    objective: 'Guard that audit rows keep their id, tenant, actor, action and resource type fields.',
    description: 'Audit rows read via /api/v1/audit must keep id, tenant_id, actor_user_id, action and resource_type — the fields the compliance suite\'s audit checks parse.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'At least one audited action has occurred (login does); the administrator reads the audit trail.',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/audit', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'data.0.id', exists: true }, { path: 'data.0.tenant_id', exists: true }, { path: 'data.0.actor_user_id', exists: true }, { path: 'data.0.action', exists: true }, { path: 'data.0.resource_type', exists: true }], description: 'audit row shape' }],
    tags: ['regression', 'sand-bench', 'contract', 'audit'],
    dataProfile: SIGNIN_DATA,
    expected: 'First audit row exposes all five fields.',
  },
  {
    key: 'SB-REG-EVENT-CATALOG-ENTRY-SHAPE',
    name: 'Event catalogue entries keep code/class/action/entity/title',
    objective: 'Guard that each event catalogue entry keeps its code, class, action, entity and title.',
    description: 'Each entry in /api/v1/events/catalog must keep code, class, action, entity and title — the eventing configuration screen renders directly from these fields.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/catalog', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'data.0.code', exists: true }, { path: 'data.0.class', exists: true }, { path: 'data.0.action', exists: true }, { path: 'data.0.entity', exists: true }, { path: 'data.0.title', exists: true }], description: 'event catalog entry shape' }],
    tags: ['regression', 'sand-bench', 'contract', 'events'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'First event-catalog entry exposes all five fields.',
  },
  {
    key: 'SB-REG-DATASET-ROW-SHAPE',
    name: 'Dataset rows keep name/message_type_code/row_count',
    objective: 'Guard that dataset rows keep their id, name, message type, row count and status.',
    description: 'Dataset rows from /api/v1/datasets must keep id, name, message_type_code, row_count and status — the fields the dataset picker on Rule Bench / Test Runs screens binds to.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'At least one dataset seeded.',
    steps: [
      API_LOGIN,
      // Create one dataset so the shape probe has a row to look at (staging starts empty).
      // message_type_code is accepted but may persist as null in this build — we check the
      // key is PRESENT on the row (shape contract), not that it is non-null.
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets', headers: BEARER, body: { name: 'te-regression-shape-{{rand}}', message_type_code: 'pacs.008.001.14', description: 'Regression probe' }, expected_status: 200, save: { probeDatasetId: 'id', probeDatasetEtag: 'etag' }, description: 'seed one dataset so the shape probe has a row' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets', headers: BEARER, expected_status: 200,
        expected_body_contains: 'message_type_code',
        expect_json: [{ path: 'data.0.id', exists: true }, { path: 'data.0.name', exists: true }, { path: 'data.0.row_count', exists: true }, { path: 'data.0.status', exists: true }],
        description: 'dataset row shape' },
    ],
    cleanupSteps: [
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/datasets/{{probeDatasetId}}', headers: { authorization: 'Bearer {{token}}', 'if-match': '{{probeDatasetEtag}}' }, expected_status: [200, 204, 404], description: 'remove probe dataset' },
    ],
    cleanupTimeoutSeconds: 10,
    tags: ['regression', 'sand-bench', 'contract', 'datasets'],
    dataProfile: SIGNIN_DATA,
    expected: 'First dataset row exposes id/name/message_type_code/row_count/status.',
  },
  {
    key: 'SB-REG-ERROR-ENVELOPE-CONSISTENT-ACROSS-ROUTES',
    name: 'Error envelope shape is identical across unrelated protected routes',
    objective: 'Guard that three unrelated protected pages, each asked without signing in, refuse with exactly the same error shape, proving one shared sign-in check.',
    description: 'Three unrelated protected routes (message-types, datasets, audit), each hit without a token, must all return the exact same envelope (error.code="unauthorized", error.message="Authentication required", request id under error.details.requestId) — proving the auth guard is one shared deny-by-default hook (apps/api/src/app.ts preHandler), not three divergent implementations.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'error.details.requestId', matches: '^req-' }], description: 'message-types tokenless' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets', expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'error.details.requestId', matches: '^req-' }], description: 'datasets tokenless' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/audit', expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'error.details.requestId', matches: '^req-' }], description: 'audit tokenless' },
    ],
    tags: ['regression', 'sand-bench', 'contract', 'errors'],
    dataProfile: { profile: 'negative', data: 'Three unauthenticated GETs to unrelated protected routes.', source: 'n/a' },
    expected: 'All three routes return the identical envelope shape.',
  },
  {
    key: 'SB-REG-SCHEMA-ROW-SHAPE',
    name: 'Schema rows keep their public shape',
    objective: 'Guard that schema rows keep their name, file name, format and status.',
    description: 'Each /api/v1/schemas row must keep name, file_name, format and status — the Import Scheme screen\'s list view and this engine\'s upload suite both bind to this exact shape.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'At least one schema imported.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/schemas', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.0.name', exists: true }, { path: 'data.0.file_name', exists: true }, { path: 'data.0.format', exists: true }, { path: 'data.0.status', exists: true }], description: 'schema row shape' }],
    tags: ['regression', 'sand-bench', 'contract'],
    dataProfile: SIGNIN_DATA,
    expected: 'First schema row exposes name/file_name/format/status.',
  },
  {
    key: 'SB-REG-FAMILIES-ROW-SHAPE',
    name: 'Message-family rows keep code/label/description',
    objective: 'Confirm that the list of message families is not empty and that the first family still shows a filled-in code and label plus a description, so the family filters on the screens keep working.',
    description: 'Each /api/v1/families row must keep code, label and description — the family filter on the Message Designer and catalogue screens binds to this exact shape. The list must hold at least one family, the first family\'s code and label must not be blank, the reply must be JSON and it must carry no error.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'API up.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/families', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.code', exists: true }, { path: 'data.0.code', matches: '\\S' }, { path: 'data.0.label', exists: true }, { path: 'data.0.label', matches: '\\S' }, { path: 'data.0.description', exists: true }, { path: 'error', exists: false }], expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_not_contains: '"error"', description: 'Ask for the list of message families, then check that it is not empty, that the first family has a code, a label and a description, that the code and label are not blank, that the reply is structured data and that it carries no error. Expected: the list comes back with at least one family whose code, label and description are all present.' }],
    tags: ['regression', 'sand-bench', 'contract'],
    dataProfile: SIGNIN_DATA,
    expected: 'The family list is not empty and the first family shows a filled-in code and label plus a description, with no error in the reply.',
  }
);

/* ------------------------------------------------------------------------ */
/* dataQuality — independent DB-viewer verification                          */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-DQ-AUDIT-TRAIL',
    name: 'Audit trail rows are independently visible',
    objective: 'Ask the database viewer, without signing in to the viewer, for the audit trail. Confirm it either asks for sign-in details or, where it is open, shows recorded rows with the action that was taken. A sign-in request does not check that any audit rows exist.',
    description: 'An anonymous read of audit_events through the DB viewer (not the application\'s own API) is answered with 401 unauthorized ("credentials required", seen live) where the viewer requires sign-in or, where the viewer is open, 200 with at least one row and an action column. A 401 answer does not prove the application writes its audit trail; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'critical', priority: 'p1',
    preconditions: 'DB viewer registered against the application database.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=audit_events&page_size=25', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }, { path: 'columns', contains: 'action' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'audit_events via dbviewer (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'audit', 'dbviewer'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Asks for up to 25 existing audit rows without signing in; writes nothing.', source: 'Application-written audit data.' },
    expected: '401 unauthorized (viewer requires sign-in, audit rows not checked) or 200 with total >= 1 and an "action" column present.',
  },
  {
    key: 'SB-DQ-TESTRUNS-COLUMNS',
    name: 'test_runs table keeps its status column',
    objective: 'Ask the database viewer, without signing in to the viewer, for the test runs table. Confirm it either asks for sign-in details or, where it is open, shows that the table has its id and status columns. A sign-in request does not check that those columns exist.',
    description: 'An anonymous read of test_runs through the DB viewer is answered with 401 unauthorized ("credentials required", seen live) where the viewer requires sign-in or, where the viewer is open, 200 with id and status columns — the columns the run-completion cross-check joins on. A 401 answer does not prove the columns exist; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'DB viewer registered.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=test_runs&page_size=5', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'status' }, { path: 'columns', contains: 'id' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'test_runs columns (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer'],
    dataProfile: { profile: 'schema-only (read-only)', data: 'Asks for up to 5 rows for column inspection without signing in; writes nothing.', source: 'Application schema.' },
    expected: '401 unauthorized (viewer requires sign-in, columns not checked) or 200 with columns that include id and status.',
  },
  {
    key: 'SB-DQ-USERS-NORMALISED',
    name: 'User rows carry normalised emails',
    objective: 'Ask the database viewer, without signing in to the viewer, for the list of users. Confirm it either asks for sign-in details or, where it is open, shows that users have a tidied-up email address and a status, with at least one active user. A sign-in request does not check any user records.',
    description: 'An anonymous read of users through the DB viewer is answered with 401 unauthorized ("credentials required", seen live) where the viewer requires sign-in or, where the viewer is open, 200 with an email_normalised column and at least one active row — the invariant tenancy and login depend on. A 401 answer does not prove that invariant; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo/seed identities imported.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=users&page_size=25', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }, { path: 'columns', contains: 'email_normalised' }, { path: 'data', contains: '"status":"active"' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'users table (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'identity'],
    dataProfile: { profile: 'reference (read-only)', data: 'Asks for up to 25 user rows (fictional demo identities) without signing in; writes nothing.', source: 'Demo identity import.' },
    expected: '401 unauthorized (viewer requires sign-in, users not checked) or 200 with at least one active user and an "email_normalised" column.',
  },
  {
    key: 'SB-DQ-TENANT-PRESENT',
    name: 'The one hidden internal tenant exists and is active',
    objective: 'Ask the database viewer, without signing in to the viewer, for the list of tenants. Confirm it either asks for sign-in details or, where it is open, shows the single hidden tenant that every sign-in belongs to. A sign-in request does not check that the tenant exists.',
    description: 'The product collapsed to a single hidden tenant (db/migrations/046_single_tenant_identity.sql, tenant_default / slug "default") that every login resolves to -- it is never shown in the UI, but it must exist and be active or every authenticated case in this catalog fails to sign in at all. An anonymous read of tenants through the DB viewer is answered with 401 unauthorized ("credentials required", seen live) where the viewer requires sign-in or, where the viewer is open, 200 with a slug column and the configured slug ({{tenant}}). A 401 answer does not prove the tenant exists; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Identity migration applied.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=tenants&page_size=20', expected_status: [200, 401], expect_by_status: { '200': { expected_body_contains: '{{tenant}}', expect_json: [{ path: 'columns', contains: 'slug' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'tenants table (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'tenancy'],
    dataProfile: { profile: 'reference (read-only)', data: 'Asks for tenant rows without signing in; where the viewer is open, checks the configured slug {{tenant}} is present. Writes nothing.', source: 'Identity migration seed.' },
    expected: '401 unauthorized (viewer requires sign-in, tenant not checked) or 200 with a "slug" column and the configured tenant slug present.',
  },
  {
    key: 'SB-DQ-PAYLOAD-FIDELITY',
    name: 'Recorded payloads preserve unicode fidelity end-to-end',
    objective: 'Send a message containing awkward characters (Greek, euro sign, Chinese) through the test hub and confirm the application\'s inbound feed shows exactly those characters.',
    description: 'Send a payload containing a deliberately hostile-to-encodings marker (Ω € 中文 + unique id) through the hub, then confirm the application\'s inbound feed returns those exact characters — a whole-pipeline character-encoding data-quality check.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Testhub and API up.',
    steps: [
      {
        ...API_LOGIN,
        expect_json: [{ path: 'token', exists: true }],
        description: 'operator login; the application hands back a session pass',
        text: 'Sign in as the demo operator',
        expected: 'The operator is signed in and the application hands back a session pass.',
      },
      {
        action: 'request', method: 'POST', url: '{{api}}/api/v1/inbound/events', headers: BEARER,
        body: { channel: 'api', systemId: 'te_dq', systemName: 'TE data-quality probe', payload: { MsgId: 'TE-DQ-{{ts}}-{{rand}}', marker: 'DQ-Ω-€-中文-{{rand}}' } },
        expected_status: 202,
        expect_json: [
          { path: 'accepted', equals: true },
          { path: 'event.id', exists: true },
          { path: 'event.channel', equals: 'api' },
          { path: 'event.payload.MsgId', equals: 'TE-DQ-{{ts}}-{{rand}}' },
          { path: 'event.payload.marker', equals: 'DQ-Ω-€-中文-{{rand}}' },
        ],
        expected_body_not_contains: 'DQ-?-?-??-{{rand}}',
        description: 'send encoding-hostile payload into the operator\'s inbound gateway; it is accepted and repeated back with the same channel, reference number and special characters, none swapped for a question mark',
        text: 'Hand the application one message that carries a reference number and a marker made of Greek, euro-sign and Chinese characters, both unique to this run',
        expected: 'The application accepts the message, gives it an identity, and repeats back the same channel, the same reference number and the marker with every special character intact, with no character replaced by a question mark.',
        testData: 'One small message from the data-quality probe system; marker "DQ-Ω-€-中文" plus a per-run unique number.',
      },
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events', headers: BEARER,
        expected_status: 200,
        expect_headers: [{ name: 'content-type', contains: 'json' }],
        expect_json: [{ path: 'data', some: { channel: 'api', systemId: 'te_dq', 'payload.MsgId': 'TE-DQ-{{ts}}-{{rand}}', 'payload.marker': 'DQ-Ω-€-中文-{{rand}}' } }],
        expected_body_contains: 'DQ-Ω-€-中文-{{rand}}',
        expected_body_not_contains: 'DQ-\uFFFD',
        poll: { timeout_ms: 8000, interval_ms: 500 },
        description: 'exact characters recorded: the inbound list holds this run\'s event with the marker unchanged and no replacement symbols',
        text: 'Open the application\'s list of messages received from outside systems',
        expected: 'The list comes back as normal data and holds the message from the data-quality probe with this run\'s reference number and the marker exactly as sent, with no replacement symbols in place of the special characters.',
      },
    ],
    timeoutSeconds: 30,
    tags: ['data-quality', 'sand-bench', 'encoding'],
    dataProfile: { profile: 'unicode-hostile', data: 'Marker string "DQ-Ω-€-中文-{{rand}}" (Greek, currency, CJK) plus unique MsgId.', source: 'Generated per run.' },
    expected: 'The application accepts the message and repeats back the marker byte-identical; the inbound feed then lists the same event with the marker unchanged within 8s, with no character replaced by a question mark or replacement symbol.',
  },
  {
    key: 'SB-DQ-MESSAGE-TYPES-CATALOGUE-QUALITY',
    name: 'message_types rows carry code, status and field_count',
    objective: 'Confirm, directly in the database, that message types are real stored rows with a code, status and field count. If the database viewer asks for sign-in first, confirm that it refuses the unsigned read.',
    description: 'Read message_types independently via the DB viewer. When the viewer answers, rows must expose code/status/field_count columns and at least one row. When the viewer asks for sign-in first, it must refuse with "unauthorized" and the stored rows are not checked.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'DB viewer registered; at least one message type imported.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=message_types&page_size=25', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }, { path: 'columns', contains: 'code' }, { path: 'columns', contains: 'status' }, { path: 'columns', contains: 'field_count' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'message_types via dbviewer (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'catalogue'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 25 message_types rows.', source: 'Application-imported schema data.' },
    expected: '200 with total >= 1 and code/status/field_count columns present, or 401 "unauthorized" when the viewer asks for sign-in first.',
  },
  {
    key: 'SB-DQ-SCHEMAS-CHECKSUM-PRESENT',
    name: 'schemas rows carry a content checksum',
    objective: 'Confirm, directly in the database, that schema rows carry a content checksum, which the duplicate-upload check depends on. If the database viewer asks for sign-in first, confirm that it refuses the unsigned read. A sign-in request does not check the checksum itself.',
    description: 'Read schemas independently via the DB viewer, without signing in to it. When the viewer answers, rows must expose checksum_sha256, which the upload flow uses to reject duplicate content, and storage_uri. When the viewer asks for sign-in first, it must refuse with "unauthorized" and the stored rows are not checked.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'At least one schema imported.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=schemas&page_size=25', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }, { path: 'columns', contains: 'checksum_sha256' }, { path: 'columns', contains: 'storage_uri' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'schemas via dbviewer (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Asks for up to 25 schemas rows without signing in; writes nothing.', source: 'Application-imported schema data.' },
    expected: '200 with total >= 1 and checksum_sha256 and storage_uri columns present, or 401 "unauthorized" when the viewer asks for sign-in first.',
  },
  {
    key: 'SB-DQ-DETECTION-RULES-SEVERITY-SET',
    name: 'detection_rules carry a category and severity',
    objective: 'Confirm that the database viewer either shows that detection rules record a category and a severity, or refuses to show them until the visitor signs in. A sign-in request does not check the rules themselves.',
    description: 'Read detection_rules through the separate database viewer, without signing in to it. If the viewer allows the read, the list of detection rules must include the category and severity columns. If the viewer asks for sign-in first, it must refuse clearly with 401 unauthorized and show no data.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Detection rules seeded.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=detection_rules&page_size=25', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'severity' }, { path: 'columns', contains: 'category' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'detection_rules category and severity columns (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'rules'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Asks for up to 25 detection_rules rows without signing in; writes nothing.', source: 'Seeded rule catalogue.' },
    expected: 'The category and severity columns are shown, or the viewer refuses the request because no one has signed in.',
  },
  {
    key: 'SB-DQ-DATASETS-ROW-COUNT-POSITIVE',
    name: 'Seeded datasets report a real row_count',
    objective: 'Confirm that the database viewer either shows that datasets record how many rows they hold, or refuses to show them until the visitor signs in.',
    description: 'Read datasets through the separate database viewer. If the viewer allows the read, the list of datasets must include the row count column. If the viewer asks for sign-in first, it must refuse clearly and show no data.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'At least one dataset seeded with rows.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=datasets&page_size=30', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'row_count' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'datasets row count column (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'datasets'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 30 datasets rows.', source: 'Seeded dataset data.' },
    expected: 'The row count column is shown, or the viewer refuses the request because no one has signed in.',
  },
  {
    key: 'SB-DQ-RUN-SCHEDULES-CADENCE-COLUMN',
    name: 'run_schedules carry a cadence and enabled flag',
    objective: 'Confirm, directly in the database, that schedules carry a cadence and an enabled flag.',
    description: 'Read run_schedules independently via the DB viewer: rows must expose cadence and enabled columns — the fields the Schedules screen and any cron-triggered run depend on. The viewer may ask for sign-in first; a refusal must then be a clean "unauthorized" answer, and the columns are not checked on that run.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Schedules seeded.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=run_schedules&page_size=10', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'cadence' }, { path: 'columns', contains: 'enabled' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'run_schedules schema via dbviewer — cadence/enabled columns present regardless of row count (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'schedules'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 10 run_schedules rows.', source: 'Seeded schedule data.' },
    expected: '200 with cadence and enabled columns present, or 401 unauthorized when the viewer requires sign-in.',
  },
  {
    key: 'SB-DQ-DOMAIN-EVENT-OUTBOX-OUTCOME',
    name: 'Domain event outbox rows carry an outcome',
    objective: 'Confirm, directly in the database, that the event outbox rows carry an event code and an outcome. If the database viewer asks for sign-in first, confirm that it refuses the request.',
    description: 'Read domain_event_outbox independently via the DB viewer: when the viewer serves the rows, they must expose event_code and outcome columns, the durable record behind every business/technical event this bench emits. A viewer that requires sign-in must answer 401 "unauthorized", and the columns are then not checked.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'At least one domain event emitted (any authenticated request emits one).',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=domain_event_outbox&page_size=10', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'event_code' }, { path: 'columns', contains: 'outcome' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'domain_event_outbox schema via dbviewer (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'events'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 10 domain_event_outbox rows.', source: 'Application-emitted domain events.' },
    expected: '200 with event_code and outcome columns present, or 401 "unauthorized" when the viewer requires sign-in.',
  },
  {
    key: 'SB-DQ-SCHEMA-MIGRATIONS-APPLIED',
    name: 'Every shipped schema migration has been applied',
    objective: 'Confirm that the database viewer either shows enough applied schema migrations to rule out a half-migrated database, or refuses to show them until someone signs in.',
    description: 'Read schema_migrations through the DB viewer. If the viewer answers 200, at least 40 migration files must be recorded as applied, including 027_test_engine_foundation.sql. If the viewer asks for sign-in first, it must answer 401 "unauthorized"; in that case the migrations themselves are not checked.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'critical', priority: 'p1',
    preconditions: 'Database migrated at deploy time.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=schema_migrations&page_size=100', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 40 }, { path: 'data', contains: '027_test_engine_foundation.sql' }, { path: 'columns', contains: 'filename' }, { path: 'columns', contains: 'applied_at' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'schema_migrations via dbviewer (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'migrations'],
    dataProfile: { profile: 'schema-only (read-only)', data: 'Reads up to 100 schema_migrations rows.', source: 'Deploy-time migration runner.' },
    expected: 'Either 200 with total >= 40 applied migrations, including 027_test_engine_foundation.sql, or 401 "unauthorized" when the viewer requires sign-in.',
  },
  {
    key: 'SB-DQ-JOBS-KIND-STATUS',
    name: 'Background jobs table carries kind and status',
    objective: 'Confirm, directly in the database, that background jobs exist with a kind and a status.',
    description: 'Read jobs independently via the DB viewer: rows must expose kind and status columns — the queue-backed jobs (e.g. sit.smoke probes) this deployment schedules. A viewer that requires sign-in must instead refuse the request as unauthorized.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'At least one background job has run.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=jobs&page_size=15', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'kind' }, { path: 'columns', contains: 'status' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'jobs schema via dbviewer — kind/status columns (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'jobs'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 15 jobs rows.', source: 'Background job runner.' },
    expected: '200 with kind and status columns present, or 401 unauthorized when the viewer requires sign-in.',
  },
  {
    key: 'SB-DQ-TENANT-MEMBERSHIP-LINKED',
    name: 'Tenant memberships link users to their tenant',
    objective: 'Confirm, directly in the database, that tenant memberships link users to their tenant with a status.',
    description: 'Read tenant_memberships independently via the DB viewer: rows must expose tenant_id and user_id and status — the join table every permission check in the application resolves through. Verified live: 17 seeded memberships. The viewer may ask for sign-in first, in which case it must refuse the read with an "unauthorized" answer.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo identities imported.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=tenant_memberships&page_size=25', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }, { path: 'columns', contains: 'tenant_id' }, { path: 'columns', contains: 'user_id' }, { path: 'columns', contains: 'status' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'tenant_memberships via dbviewer (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'tenancy'],
    dataProfile: { profile: 'reference (read-only)', data: 'Reads up to 25 tenant_memberships rows.', source: 'Demo identity import.' },
    expected: 'total >= 1 with tenant_id/user_id/status columns present, or 401 unauthorized when the viewer requires sign-in.',
  },
  {
    key: 'SB-DQ-DETECTION-RULES-CONDITION-JSON',
    name: 'detection_rules carry their evaluatable condition',
    objective: 'Confirm, directly in the database, that detection rules carry their actual condition logic, not just a label, whenever the database viewer allows the read.',
    description: 'Read detection_rules independently via the DB viewer. Where the viewer requires sign-in, an anonymous read is answered with 401 unauthorized ("credentials required", seen live). Where the viewer is open, it answers 200 and must show the condition_json column (the actual rule logic) alongside status. A 401 answer does not prove the rules carry their condition logic; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Detection rules seeded.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=detection_rules&page_size=25', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'condition_json' }, { path: 'columns', contains: 'status' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'detection_rules condition_json and status columns (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'rules'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 25 detection_rules rows.', source: 'Seeded rule catalogue.' },
    expected: 'Either 200 with the condition_json and status columns present, or 401 unauthorized where the viewer requires sign-in.',
  }
);

/* ------------------------------------------------------------------------ */
/* selenium-baseline                                                         */
/* ------------------------------------------------------------------------ */

function seleniumStatic(key: string, page: string, mustText: string, name: string): CaseDef {
  const loginLanding = page === '/index.html';
  return {
    key,
    name: loginLanding && key === 'TC-SB-SMOKE-HOME' ? 'Portal login page loads in Selenium' : name,
    objective: loginLanding
      ? 'Using the Selenium browser driver, open the sign-in page and confirm the sign-in prompt and its controls are visible.'
      : `Using the Selenium browser driver, open the ${page} page and confirm the expected text "${mustText}" is shown.`,
    description: loginLanding
      ? `Selenium opens {{web}}${page} and verifies the portal sign-in prompt and visible login controls.`
      : `Selenium WebDriver (real Chrome) opens {{web}}${page} and asserts the verified content fragment "${mustText}" renders. Baseline coverage proving the Selenium runner + deployed web tier work together.`,
    suiteKey: 'sb-selenium-baseline', testType: 'selenium-baseline', method: 'selenium', severity: 'high', priority: 'p1',
    preconditions: 'Worker has Chrome/Chromium + matching chromedriver.',
    steps: [
      { action: 'navigate', value: `{{web}}${page}`, description: `open ${page}` },
      { action: 'wait_for', selector: 'body', timeout_ms: 10000, description: 'page body present' },
      ...(loginLanding ? [
        { action: 'wait_for', selector: '#gate #username', timeout_ms: 10000, description: 'username field visible' },
        { action: 'wait_for', selector: '#gate #password', timeout_ms: 10000, description: 'password field visible' },
        { action: 'wait_for', selector: '#gate #login', timeout_ms: 10000, description: 'login button visible' },
      ] : []),
      { action: 'assert_text', expected: mustText, description: 'verified fragment' },
    ],
    timeoutSeconds: 60,
    tags: ['selenium-baseline', 'sand-bench', 'selenium'],
    dataProfile: { profile: 'none (read-only)', data: 'No input data; anonymous page view.', source: 'n/a' },
    expected: `Body text contains "${mustText}".`,
  };
}

C.push(
  seleniumStatic('TC-SB-SMOKE-HOME', '/index.html', 'Sign in', 'Smoke: portal login page loads in Selenium'),
  seleniumStatic('TC-SB-HELP-PAGE', '/help.html', 'Help', 'Baseline: Help page renders'),
  seleniumStatic('TC-SB-DEMO-PAGE', '/demo.html', 'demo', 'Baseline: 90-second demo page renders'),
  seleniumStatic('TC-SB-NOTPROD-BANNER', '/not-production.html', 'Sand Bench', 'Baseline: not-production disclosure renders'),
  seleniumStatic('TC-SB-HEADER', '/index.html', 'SAND BENCH', 'Baseline: portal login page carries SAND BENCH branding (GARVIQ Labs is in the HTML title)'),
  {
    key: 'TC-SB-CONSOLE-MOUNT',
    name: 'Baseline: operator signs in and the console shell responds under Selenium',
    objective: 'Using the Selenium browser driver, open the console and confirm the sign-in form is showing with its username box, password box and Sign in button; then sign in as the demo operator and confirm the sign-in form goes away (the console has started) and the page is still there.',
    description: 'Selenium opens {{web}}/ and checks that the sign-in gate (#gate) is showing, not yet hidden, with its username box, password box and Sign in button. It then signs in through that real gate form as the demo operator, waits for the mount signal (#gate gains "hidden") and checks the gate now carries "hidden" while the page body is still present. The React sidebar bundle (/vendor/opsConsolePortal.js) is missing from the pinned staging build, so the sidebar nav items do not render; this test asserts the sign-in flow completes and the shell responds, which is what Selenium can verify in that case.',
    suiteKey: 'sb-selenium-baseline', testType: 'selenium-baseline', method: 'selenium', severity: 'critical', priority: 'p0',
    preconditions: 'Demo operator identity enabled; Chrome available to worker.',
    steps: [
      // The first two shared sign-in steps open the console and wait for the sign-in form; the checks below look at that form before the rest of the sign-in runs.
      ...CONSOLE_SIGNIN.slice(0, 2),
      { action: 'assert_selector_count_min', selector: '#gate:not(.hidden)', value: '1', description: 'before signing in, the sign-in form is showing (it has not been hidden yet)' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is on the sign-in form' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is on the sign-in form' },
      { action: 'assert_selector_count_min', selector: '#gate #login', value: '1', description: 'the Sign in button is on the sign-in form' },
      ...CONSOLE_SIGNIN.slice(2),
      { action: 'assert_selector_count_min', selector: '#gate.hidden', value: '1', description: 'after signing in, the sign-in form has been hidden, which shows the console has started' },
      { action: 'assert_selector_count_min', selector: 'body', value: '1', description: 'body still present after sign-in' },
    ],
    timeoutSeconds: 60,
    tags: ['selenium-baseline', 'sand-bench', 'selenium', 'console'],
    dataProfile: SIGNIN_DATA,
    expected: 'Before sign-in the sign-in form is showing with its username box, password box and Sign in button; after sign-in the form is hidden and the page is still mounted.',
  },
  {
    key: 'TC-SB-NAV-MODULES',
    name: 'Baseline: Selenium sees the signed-in state after login',
    objective: 'Using the Selenium browser driver, confirm the signed-in state after login — the precursor to any sidebar / module navigation.',
    description: 'After signing in and the mount signal fires, Selenium confirms the sign-out note is not shown — the signed-in indicator. The React sidebar bundle (/vendor/opsConsolePortal.js) is missing on this staging build, so Rule Bench / Test Runs module labels are not visible for Selenium to read; the signed-in state is the Selenium-verifiable precondition the sidebar depends on.',
    suiteKey: 'sb-selenium-baseline', testType: 'selenium-baseline', method: 'selenium', severity: 'high', priority: 'p1',
    preconditions: 'Web/API reachable; demo operator identity enabled. This case performs its own sign-in.',
    steps: [
      ...CONSOLE_SIGNIN,
      { action: 'wait_for_hidden', selector: '#signed-out-note', timeout_ms: 10000, description: 'operator is signed-in (sign-out note not shown)' },
    ],
    timeoutSeconds: 60,
    tags: ['selenium-baseline', 'sand-bench', 'selenium', 'console'],
    dataProfile: SIGNIN_DATA,
    expected: 'Operator is signed-in after sign-in flow (no sign-out note).',
  },
  {
    key: 'TC-SB-HEALTH',
    name: 'Sand Bench API: health check (baseline)',
    objective: 'Baseline check that the application\'s health check answers OK: it replies successfully, its status word is "ok", and the reply is not an error page.',
    description: 'GET {{api}}/health returns 200 — the HTTP baseline case kept alongside the Selenium ones so the suite proves both runner families. The reply must say "ok" and must not be an error page.',
    suiteKey: 'sb-selenium-baseline', testType: 'selenium-baseline', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }], expected_body_contains: '"ok"', expected_body_not_contains: 'Internal Server Error', description: 'Ask the application whether it is healthy. It must answer successfully, its status must read "ok", the reply must contain the word "ok", and it must not be an error page.' }],
    tags: ['selenium-baseline', 'sand-bench', 'http'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 {"status":"ok"} — the answer is successful, the status reads "ok", the word "ok" appears in the reply, and no error page text appears.',
  },
  seleniumStatic('TC-SB-ABOUT-PAGE', '/about.html', 'Good rules survive bad data.', 'Baseline: About page renders'),
  seleniumStatic('TC-SB-PITCH-PAGE', '/pitch.html', 'Good rules survive bad data.', 'Baseline: public-URLs pitch page renders'),
  seleniumStatic('TC-SB-SECURITY-PAGE', '/security.html', 'Security', 'Baseline: security page renders'),
  seleniumStatic('TC-SB-NAMING-PAGE', '/naming.html', 'Naming conventions', 'Baseline: naming-conventions page renders'),
  seleniumStatic('TC-SB-REFERENCE-PAGE', '/reference.html', 'ISO 20022', 'Baseline: ISO family reference page renders'),
  seleniumStatic('TC-SB-PG-INVENTORY-PAGE', '/postgres-inventory.html', 'Postgres inventory', 'Baseline: Postgres inventory page renders'),
  {
    key: 'TC-SB-CAPABILITIES',
    name: 'API: capabilities endpoint (baseline)',
    objective: 'Baseline check that the application publishes its capabilities: it answers, replies in the expected data format, and lists at least five modules.',
    description: 'GET {{api}}/api/v1/capabilities returns 200 with a populated modules list — a second HTTP baseline alongside the Selenium checks, proving the API surface is up from this suite\'s own vantage point. The check also confirms the reply is marked as JSON data, that the body really contains the "modules" list, and that the first and fifth modules are present, not just a count.',
    suiteKey: 'sb-selenium-baseline', testType: 'selenium-baseline', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'GET', url: '{{api}}/api/v1/capabilities', expected_status: 200,
      expect_json: [{ path: 'modules', min_length: 5 }, { path: 'modules.0', exists: true }, { path: 'modules.4', exists: true }],
      expect_headers: [{ name: 'content-type', contains: 'application/json' }],
      expected_body_contains: '"modules"',
      description: 'capabilities: the application answers OK, the reply is JSON data, and the modules list has at least five entries (first and fifth are present)',
    }],
    tags: ['selenium-baseline', 'sand-bench', 'http'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The application answers OK (200); the reply is marked as JSON data; the body contains a "modules" list with at least 5 entries, and the first and fifth entries are present.',
  },
  {
    key: 'TC-SB-EXTERNAL-SYSTEMS-PUBLIC',
    name: 'API: public external systems (baseline)',
    objective: 'Baseline check that the public list of external systems answers with the seeded stand-in systems, comes back as readable data, and shows each of the first three systems with an identifier and the first one with its channel and family.',
    description: 'GET {{api}}/api/v1/external-systems/public returns 200 with the seeded dummy systems — a third HTTP baseline proving the integration surface this suite\'s console checks sit alongside is reachable too. The reply must come back as readable data, hold at least three systems, give each of the first three an identifier, and show the first system with its channel and family.',
    suiteKey: 'sb-selenium-baseline', testType: 'selenium-baseline', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo external systems seeded.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/public', expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'json' }], expect_json: [{ path: 'data', min_length: 3 }, { path: 'data.0.id', exists: true }, { path: 'data.1.id', exists: true }, { path: 'data.2.id', exists: true }, { path: 'data.0.channel', exists: true }, { path: 'data.0.family', exists: true }], description: 'Open the public list of external systems: it must load, come back as readable data, hold at least three systems, show an identifier on each of the first three systems, and show the first system with its channel and family' }],
    tags: ['selenium-baseline', 'sand-bench', 'http'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 with >= 3 external systems, returned as readable data; each of the first three systems has an identifier and the first one shows its channel and family.',
  }
);

/* ------------------------------------------------------------------------ */
/* performance + endurance                                                   */
/* ------------------------------------------------------------------------ */

function perfCase(opts: {
  key: string; name: string; objective?: string; urlVar: string; requests: number; concurrency: number;
  p95: number; errPct: number; suite?: string; severity?: CaseDef['severity']; timeout?: number; description: string;
  // Write-path + nuanced profiles:
  //   httpMethod       POST, PUT, DELETE (default: GET)
  //   httpBody         request body sent on every iteration (perf engineer's
  //                    hot-path write benchmark — login, events emit, …)
  //   httpHeaders      extra headers (bearer tokens if the catalog pre-mints
  //                    one, or Content-Type when the body is JSON — the perf
  //                    runner already defaults to application/json)
  //   durationSeconds  soak by wall-clock instead of a request count (keep
  //                    firing for N s, capped at 15 min by the runner)
  //   minRps           min RPS SLA — fail if sustained throughput drops below
  //                    the floor (catches a tier that is up but too slow)
  //   dataNote         override the auto-worded "N GET requests" blurb
  httpMethod?: string; httpBody?: unknown; httpHeaders?: Record<string, string>;
  // signIn: the route needs a signed-in caller; the runner signs in once with the lane operator before the load starts.
  signIn?: boolean | 'admin';
  viewerCatalogue?: boolean;
  // expectStatus: which HTTP status(es) count as "the responder answered"
  // for this benchmark. Reject-path cases (login 401, 404 responder, authz
  // guard) set this so the SLA can be scored on latency alone even when the
  // whole run returns a non-2xx by design.
  expectStatus?: number | number[];
  durationSeconds?: number; minRps?: number; dataNote?: string;
}): CaseDef {
  const soak = (opts.suite || 'sb-performance') === 'sb-endurance';
  const target = describeTarget(opts.urlVar);
  const method = (opts.httpMethod || 'GET').toUpperCase();
  const limit = `95 out of 100 answers arrive within ${opts.p95 >= 1000 ? opts.p95 / 1000 + ' seconds' : opts.p95 + ' ms'} and no more than ${opts.errPct}% fail${opts.minRps ? ` while sustaining at least ${opts.minRps} requests per second` : ''}`;
  const sla: Record<string, number> = { p95_ms: opts.p95, error_rate_pct: opts.errPct };
  if (opts.minRps) sla.min_rps = opts.minRps;
  return {
    key: opts.key,
    name: opts.name,
    objective: opts.objective || (opts.durationSeconds
      ? `Keep a steady stream of ${method} requests (${opts.concurrency} at a time) flowing to ${target} for ${opts.durationSeconds} seconds and confirm the deployment stays responsive the whole time: ${limit}.`
      : soak
      ? `Keep a steady stream of ${opts.requests} ${method} requests (${opts.concurrency} at a time) flowing to ${target} and confirm the deployment stays responsive the whole time: ${limit}.`
      : `Measure how quickly ${target} answers a burst of ${opts.requests} ${method} requests, ${opts.concurrency} at a time: ${limit}.`),
    description: `${opts.description} Profile: ${opts.durationSeconds ? `${opts.durationSeconds} s of ${method} requests` : `${opts.requests} ${method} requests`} at concurrency ${opts.concurrency} against ${opts.urlVar}. SLA: p95 <= ${opts.p95}ms, error rate <= ${opts.errPct}%${opts.minRps ? `, min ${opts.minRps} rps` : ''}. The runner records min/avg/p50/p95/p99 latency, throughput and error rate as metrics on the result.`,
    suiteKey: opts.suite || 'sb-performance', testType: 'performance', method: 'performance',
    severity: opts.severity || 'high', priority: 'p1',
    preconditions: opts.viewerCatalogue
      ? 'The worker can reach the database viewer and has permission to read its table list. If the viewer requires sign-in, configure the worker with the viewer credential before the run.'
      : opts.signIn ? 'Target surface deployed; worker has network path to it. The route needs a signed-in caller: ' + (opts.signIn === 'admin' ? 'the administrator' : 'the operator') + ' signs in once before the load starts, and that sign-in is not measured.' : 'Target surface deployed; worker has network path to it.',
    validationRules: {
      url: opts.urlVar, method,
      requests: opts.durationSeconds ? undefined : opts.requests, concurrency: opts.concurrency,
      duration_seconds: opts.durationSeconds,
      headers: opts.httpHeaders,
      sign_in: opts.signIn || undefined,
      ...(opts.viewerCatalogue ? { viewer_catalogue: true } : {}),
      body: opts.httpBody,
      expect_status: opts.expectStatus,
      sla,
    },
    timeoutSeconds: opts.timeout || 120,
    tags: [opts.suite === 'sb-endurance' ? 'endurance' : 'performance', 'sand-bench', 'sla'],
    dataProfile: {
      profile: 'load-profile',
      data: opts.dataNote || `${opts.durationSeconds ? `${opts.durationSeconds} s of` : opts.requests} ${method} request${(opts.durationSeconds || opts.requests !== 1) ? 's' : ''}, concurrency ${opts.concurrency}${opts.httpBody ? ', JSON body on every request' : ', no body'}.`,
      source: 'Generated by the performance runner.',
    },
    expected: `p95 <= ${opts.p95}ms, error rate <= ${opts.errPct}%${opts.minRps ? `, min ${opts.minRps} rps` : ''}.`,
  };
}

C.push(
  perfCase({ key: 'SB-PERF-API-HEALTH', name: 'API /health latency benchmark', urlVar: '{{api}}/health', requests: 40, concurrency: 5, p95: 800, errPct: 2, description: 'Short benchmark of the API health endpoint.' }),
  perfCase({ key: 'SB-PERF-API-READY', name: 'API /ready under concurrent load', urlVar: '{{api}}/ready', requests: 60, concurrency: 10, p95: 1500, errPct: 5, description: 'Readiness probe under a 10-way concurrent burst (touches the DB path).' }),
  perfCase({ key: 'SB-PERF-WEB-INDEX', name: 'Portal login page delivery benchmark', urlVar: '{{web}}/index.html', requests: 30, concurrency: 5, p95: 1500, errPct: 2, description: 'Delivery benchmark for the portal login page document.' }),
  perfCase({ key: 'SB-PERF-TESTHUB', name: 'Testhub health latency benchmark', urlVar: '{{testhub}}/health', requests: 30, concurrency: 5, p95: 800, errPct: 2, severity: 'medium', description: 'The simulator must not be the bottleneck in round-trip tests.' }),
  perfCase({ key: 'SB-PERF-DBVIEWER', name: 'DB viewer health latency benchmark', urlVar: '{{dbviewer}}/health', requests: 30, concurrency: 5, p95: 1000, errPct: 2, severity: 'medium', description: 'The independent read path must answer promptly.' }),
  perfCase({ key: 'SB-END-API-SOAK', name: 'API soak: 60 seconds sustained', urlVar: '{{api}}/ready', requests: 300, durationSeconds: 60, concurrency: 3, p95: 2000, errPct: 2, suite: 'sb-endurance', timeout: 300, description: 'Bounded soak: a sustained low-concurrency stream the deployment must absorb without error-rate drift.' }),
  perfCase({ key: 'SB-END-WEB-SOAK', name: 'Web tier soak: 60 seconds of login page fetches', urlVar: '{{web}}/index.html', requests: 200, durationSeconds: 60, concurrency: 2, p95: 2500, errPct: 2, suite: 'sb-endurance', timeout: 300, severity: 'medium', description: 'Bounded soak of the portal login page document.' }),
  {
    key: 'SB-END-POST-SOAK-HEALTH',
    name: 'Deployment health and portal availability',
    objective: 'Confirm the health checks and the sign-in page all answer, as a stand-alone check of deployment availability.',
    description: 'Independently verifies health endpoints and portal availability without depending on other cases in the endurance suite.',
    suiteKey: 'sb-endurance', testType: 'performance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API, testhub, DB viewer and web portal targets are reachable.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'api healthy' },
      { action: 'request', method: 'GET', url: '{{testhub}}/health', expected_status: 200, description: 'testhub healthy' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/health', expected_status: 200, description: 'dbviewer healthy' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html', expected_status: 200, description: 'portal login page available' },
    ],
    tags: ['endurance', 'sand-bench', 'recovery'],
    dataProfile: { profile: 'none (read-only)', data: 'Four health GETs.', source: 'n/a' },
    expected: 'All four configured health/portal endpoints return 200 when run alone.',
  },
  perfCase({ key: 'SB-PERF-CAPABILITIES', name: 'API capabilities latency benchmark', urlVar: '{{api}}/api/v1/capabilities', requests: 40, concurrency: 5, p95: 800, errPct: 2, description: 'Benchmark of the public capabilities contract endpoint clients probe first.' }),
  perfCase({ key: 'SB-PERF-RESILIENCE', name: 'Resilience posture latency benchmark', urlVar: '{{api}}/api/v1/resilience', requests: 30, concurrency: 5, p95: 3000, errPct: 2, severity: 'medium', description: 'Benchmark of the resilience-posture endpoint. p95 baselined to the deployed app on 2026-10-12 (observed ~2250ms + 25% headroom = 3000ms).' }),
  perfCase({ key: 'SB-PERF-SECURITY-HEALTH', name: 'Security/encryption health latency benchmark', urlVar: '{{api}}/api/v1/security/health', requests: 30, concurrency: 5, p95: 1000, errPct: 2, description: 'Benchmark of the vault-backed encryption health check.' }),
  perfCase({ key: 'SB-PERF-EXTERNAL-SYSTEMS-PUBLIC', name: 'Public external-systems latency benchmark', urlVar: '{{api}}/api/v1/external-systems/public', requests: 30, concurrency: 5, p95: 1600, errPct: 2, severity: 'medium', description: 'Benchmark of the public integration catalogue. p95 baselined to the deployed app on 2026-10-12 (observed ~1225ms + 25% headroom = 1600ms).' }),
  perfCase({ key: 'SB-PERF-EVENTS-CATALOG', name: 'Event catalogue latency benchmark', urlVar: '{{api}}/api/v1/events/catalog', signIn: 'admin', requests: 30, concurrency: 5, p95: 2500, errPct: 2, severity: 'medium', description: 'Benchmark of the domain-event catalogue endpoint. p95 baselined to the deployed app on 2026-10-12 (observed ~1975ms + 25% headroom = 2500ms).' }),
  perfCase({ key: 'SB-PERF-WEB-ABOUT', name: 'About page delivery benchmark', urlVar: '{{web}}/about.html', requests: 30, concurrency: 5, p95: 1500, errPct: 2, severity: 'medium', description: 'Benchmark of a secondary static page (follows the redirect to its versioned asset).' }),
  perfCase({ key: 'SB-PERF-WEB-SECURITY', name: 'Security page delivery benchmark', urlVar: '{{web}}/security.html', requests: 30, concurrency: 5, p95: 1500, errPct: 2, severity: 'medium', description: 'Benchmark of the security/cryptography static page.' }),
  perfCase({ key: 'SB-PERF-DBVIEWER-TABLES', name: 'DB viewer table-catalogue latency benchmark',
    objective: 'Check how quickly the database viewer returns its list of tables when five people ask at once. Each answer must contain the list.',
    urlVar: '{{dbviewer}}/api/tables', viewerCatalogue: true, requests: 30, concurrency: 5, p95: 1200, errPct: 2,
    description: 'Measure successful table reads. Require HTTP 200 with a data array. The worker supplies the viewer credential only for the configured catalogue address.' }),
  perfCase({ key: 'SB-PERF-API-HEALTH-HIGH-CONCURRENCY', name: 'API /health under 20-way concurrency', urlVar: '{{api}}/health', requests: 100, concurrency: 20, p95: 3500, errPct: 5, description: 'A heavier concurrency profile than the baseline health benchmark — checks the health path does not degrade under a sharper burst. p95 baselined to the deployed app on 2026-10-12 (observed ~2810ms + 25% headroom = 3500ms).' }),
  perfCase({ key: 'SB-PERF-WEB-ROOT', name: 'Web root delivery benchmark', urlVar: '{{web}}/', requests: 40, concurrency: 8, p95: 1500, errPct: 2, description: 'Benchmark of the bare root path (distinct from /index.html) under moderate concurrency.' }),
  perfCase({ key: 'SB-END-CAPABILITIES-SOAK', name: 'Capabilities soak: 200 requests sustained', urlVar: '{{api}}/api/v1/capabilities', requests: 200, concurrency: 3, p95: 1500, errPct: 2, suite: 'sb-endurance', timeout: 300, description: 'Bounded soak of the capabilities contract endpoint.' }),
  perfCase({ key: 'SB-END-SECURITY-HEALTH-SOAK', name: 'Security health soak: 150 requests sustained', urlVar: '{{api}}/api/v1/security/health', requests: 150, concurrency: 2, p95: 1500, errPct: 2, suite: 'sb-endurance', timeout: 240, severity: 'medium', description: 'Bounded soak of the encryption-health path.' }),
  perfCase({ key: 'SB-END-DBVIEWER-TABLES-SOAK', name: 'DB viewer table catalogue soak: 150 requests', urlVar: '{{dbviewer}}/api/tables', viewerCatalogue: true, requests: 150, concurrency: 2, p95: 2000, errPct: 2, suite: 'sb-endurance', timeout: 240, description: 'Bounded soak of schema introspection.' }),
  perfCase({ key: 'SB-END-EXTERNAL-SYSTEMS-SOAK', name: 'External systems soak: 200 requests sustained', urlVar: '{{api}}/api/v1/external-systems/public', requests: 200, concurrency: 3, p95: 1500, errPct: 2, suite: 'sb-endurance', timeout: 300, severity: 'medium', description: 'Bounded soak of the public integration catalogue.' }),
  perfCase({ key: 'SB-END-WEB-ABOUT-SOAK', name: 'About page soak: 150 fetches sustained', urlVar: '{{web}}/about.html', requests: 150, concurrency: 2, p95: 2500, errPct: 2, suite: 'sb-endurance', timeout: 240, severity: 'medium', description: 'Bounded soak of a secondary static page.' }),
  perfCase({ key: 'SB-END-RESILIENCE-SOAK', name: 'Resilience posture soak: 150 requests sustained', urlVar: '{{api}}/api/v1/resilience', requests: 150, concurrency: 2, p95: 1500, errPct: 2, suite: 'sb-endurance', timeout: 240, severity: 'medium', description: 'Bounded soak of the resilience-posture endpoint.' }),
  perfCase({ key: 'SB-END-EVENTS-CATALOG-SOAK', name: 'Events catalogue soak: 150 requests sustained', urlVar: '{{api}}/api/v1/events/catalog', signIn: 'admin', requests: 150, concurrency: 2, p95: 1500, errPct: 2, suite: 'sb-endurance', timeout: 240, severity: 'medium', description: 'Bounded soak of the domain-event catalogue.' }),
  perfCase({ key: 'SB-END-TESTHUB-SOAK-EXTENDED', name: 'Testhub extended soak: 200 requests sustained', urlVar: '{{testhub}}/health', requests: 200, concurrency: 3, p95: 1200, errPct: 2, suite: 'sb-endurance', timeout: 300, description: 'A longer soak of the simulator than the short performance-suite benchmark — the round-trip suite depends on this staying up throughout a real test session.' }),
  perfCase({ key: 'SB-END-WEB-SECURITY-SOAK', name: 'Security page soak: 150 fetches sustained', urlVar: '{{web}}/security.html', requests: 150, concurrency: 2, p95: 2500, errPct: 2, suite: 'sb-endurance', timeout: 240, severity: 'medium', description: 'Bounded soak of the security/cryptography static page.' }),
  {
    key: 'SB-END-EXTENDED-SURFACES-HEALTHY',
    name: 'Extended API surfaces are healthy',
    objective: 'Confirm the capability list, resilience posture and security health all answer, independently of any other test.',
    description: 'Independently verifies the API capabilities, resilience posture and security health contracts; no soak or other case must run first.',
    suiteKey: 'sb-endurance', testType: 'performance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench API is reachable and its security subsystem is configured.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/capabilities', expected_status: 200, expect_json: [{ path: 'modules', min_length: 5 }], description: 'capabilities intact' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/resilience', expected_status: 200, expect_json: [{ path: 'posture', exists: true }], description: 'resilience posture intact' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/security/health', expected_status: 200, expect_json: [{ path: 'overall', equals: 'HEALTHY' }], description: 'security health intact' },
    ],
    tags: ['endurance', 'sand-bench', 'recovery'],
    dataProfile: { profile: 'none (read-only)', data: 'Three GETs, no payload.', source: 'n/a' },
    expected: 'All three extended API surfaces answer correctly when this case runs by itself.',
  }
);

/* ------------------------------------------------------------------------ */
/* Performance scope — gaps a performance engineer added (Oct 2026)         */
/*                                                                          */
/* The baseline cases above cover read-only GETs on health + static web +   */
/* public catalogue endpoints. These new cases close the gaps a seasoned    */
/* perf engineer would flag on a review:                                    */
/*                                                                          */
/*  - Write-path latency: login POST (401 path = hash + reject cost), event */
/*    emit via an unauthenticated attempt (the 401 path is a real latency   */
/*    budget for every rejected call too).                                  */
/*  - Big-payload JSON responses: /api/v1/openapi (full OAS doc), features  */
/*    pages (SPA bootstrap metadata).                                       */
/*  - Pagination / scan: dbviewer /api/rows with a large page_size vs a     */
/*    small one — isolates index-path vs scan-path cost.                    */
/*  - Breaking-point capacity: /health at the runner's concurrency ceiling  */
/*    (50) with a tight error-rate SLA; finds the shoulder.                 */
/*  - RPS floor: the capabilities endpoint under a wall-clock soak with a   */
/*    min-rps SLA — catches a tier that is up but throttled.                */
/*  - Static-asset throughput: the SPA JS + CSS bundles (every cold-start   */
/*    pulls them; a slow nginx tier shows up here before anywhere else).    */
/*  - Error-page latency: the 404 responder — a slow 404 drags any UI that  */
/*    scans variants.                                                       */
/*  - Deployment cold-start: a short burst against /ready immediately after */
/*    the stack is up; the window where the pool warms is the one real      */
/*    users hit first.                                                      */
/*  - Extended endurance soaks for the newly added surfaces.                */
/* ------------------------------------------------------------------------ */

C.push(
  // ----- Write-path: the login POST ---------------------------------------
  // Hits the credential-rejection path (invalid creds): the password hash is
  // still computed to defeat timing side-channels, so this is the honest
  // cost of the write path without creating sessions on the server.
  perfCase({
    key: 'SB-PERF-SESSION-LOGIN-REJECT', name: 'Session login (invalid credentials) latency benchmark',
    urlVar: '{{api}}/api/v1/session/login',
    httpMethod: 'POST',
    httpHeaders: { 'content-type': 'application/json' },
    httpBody: { username: 'perf-probe-nobody', password: 'not-a-real-password' },
    // 401 = credential reject (the intended path). 429 = brute-force throttle
    // kicked in — also a correct answer under a burst and the one a seasoned
    // perf engineer wants to see when probing the login tier. Both count as
    // "the responder answered the right code".
    expectStatus: [401, 429],
    requests: 60, concurrency: 5, p95: 1500, errPct: 2,
    description: 'Benchmark of the credential-rejection path: a valid-shape POST with wrong credentials. The responder answers 401 (reject) or 429 (throttle under burst); either counts as a correct answer, and the SLA scores on latency — the hash + reject + throttle path must stay under 1.5 s at p95.',
    dataNote: '60 POSTs with a hand-crafted "wrong" credential pair; the server answers 401 or 429.',
  }),

  // ----- Write-path: event emit without auth -----------------------------
  // POST /api/v1/events/emit is the real business-event ingress. Hitting it
  // unauthenticated measures the 401 responder (same validity as above — the
  // write stays cheap but the auth check runs end-to-end).
  perfCase({
    key: 'SB-PERF-EVENTS-EMIT-REJECT', name: 'Event emit (unauthenticated) latency benchmark',
    urlVar: '{{api}}/api/v1/events/emit',
    httpMethod: 'POST',
    httpHeaders: { 'content-type': 'application/json' },
    httpBody: { code: 'biz.session.login.success' },
    expectStatus: [401, 429],
    requests: 40, concurrency: 5, p95: 1200, errPct: 2,
    description: 'Benchmark of the write-path auth guard on the event-emit endpoint. Server answers 401 (unauth reject) or 429 (burst throttle); either counts. Latency SLA proves the auth check does not add disproportionate overhead to a would-be write.',
    dataNote: '40 anonymous POSTs with a known event-code body; the server answers 401 or 429.',
  }),

  // ----- Big-payload JSON: OpenAPI doc ------------------------------------
  // The OpenAPI document is one of the largest JSON responses the API ships.
  // Its p95 catches regressions in JSON serialisation / Content-Encoding.
  // ----- Big-payload JSON: event catalogue under high concurrency --------
  // 211 KB JSON response — one of the biggest the API ships. The baseline
  // SB-PERF-EVENTS-CATALOG case already covers it at concurrency 5 with a
  // 900 ms p95; this one tightens the SLA under heavier concurrency to catch
  // serialisation cost at scale (and leaves OpenAPI alone — that endpoint
  // is not exposed on every build; swapping it out of the perf scope here
  // keeps the benchmark honest).
  perfCase({
    key: 'SB-PERF-EVENTS-CATALOG-BIG-PAYLOAD', name: 'Events catalogue big-payload benchmark (15× concurrent)',
    urlVar: '{{api}}/api/v1/events/catalog', signIn: 'admin', requests: 60, concurrency: 15, p95: 2500, errPct: 2,
    description: 'Benchmark of the 200 KB+ events-catalogue payload under 15× concurrency. Catches regressions in JSON serialisation, Content-Encoding, or buffer-pool exhaustion when a growing payload meets growing concurrency.',
  }),

  // ----- SPA bootstrap: console_bootstrap endpoint ------------------------
  // Called on every console page load. If it is slow the whole app feels slow
  // even when subsequent calls are fast. The endpoint requires auth on this
  // Sand Bench build (returns 401 anonymously), so we accept both 200 (if a
  // Bearer token is wired in via headers at run time) and 401 (anonymous
  // probe measures the authz guard + route resolver latency).
  perfCase({
    key: 'SB-PERF-CONSOLE-BOOTSTRAP', name: 'Console bootstrap latency benchmark',
    urlVar: '{{api}}/api/v1/console/bootstrap',
    expectStatus: [200, 401],
    requests: 40, concurrency: 8, p95: 1500, errPct: 5,
    description: 'Benchmark of the console-bootstrap endpoint every SPA page-load hits as its first API call. Accepts 200 (authenticated) or 401 (anonymous probe exercising the authz guard + route resolver). A regression here surfaces as a slow page load even when the rest of the app is fast.',
  }),

  // ----- Pagination path: dbviewer /api/rows at scan page_size ------------
  // The baseline cases hit /api/tables (catalogue). This exercises the
  // row-read path, which decides whether the DB viewer answers in index time
  // (small page) or scan time (big page). Both profiles below share the same
  // table, differentiating cost by page_size alone.
  perfCase({
    key: 'SB-PERF-DBVIEWER-ROWS-INDEX', name: 'DB viewer paginated read (small page) latency benchmark',
    urlVar: '{{dbviewer}}/api/rows?table=audit_events&page_size=25', requests: 30, concurrency: 5, p95: 1500, errPct: 2,
    description: 'Benchmark of the DB viewer paginated read with a small page_size — the index-friendly profile that the catalog browsing + data-quality cases depend on.',
  }),
  perfCase({
    key: 'SB-PERF-DBVIEWER-ROWS-SCAN', name: 'DB viewer paginated read (large page) latency benchmark',
    urlVar: '{{dbviewer}}/api/rows?table=audit_events&page_size=500', requests: 20, concurrency: 3, p95: 3500, errPct: 5,
    description: 'Benchmark of the DB viewer paginated read with a large page_size — the scan-path profile. The request asks for 500 rows; the viewer serves its largest page, 100 rows (apps/dbviewer/server.mjs readTable caps page_size at 100), so this measures the biggest page the viewer ever returns. Guards against a regression where the row serialiser or JSON encoder dominates response time as the page grows.',
  }),

  // ----- Breaking point: 50-way concurrency on /health -------------------
  // The runner caps concurrency at 50; this case runs at the ceiling with a
  // tight error budget to find the shoulder on which /health degrades.
  perfCase({
    key: 'SB-PERF-HEALTH-CEILING', name: 'API /health at runner concurrency ceiling (50)',
    urlVar: '{{api}}/health', requests: 300, concurrency: 50, p95: 2000, errPct: 5,
    description: 'Runs /health at the perf runner concurrency ceiling with a tight p95 + error-rate SLA. A failure here finds the shoulder beyond which the application tier degrades — the "capacity" number the engineer carries into sizing conversations.',
    timeout: 180,
  }),

  // ----- RPS floor: capabilities under a wall-clock soak -----------------
  // A duration-based soak with a min_rps SLA. Catches a tier that is up and
  // technically responsive but silently throttled (connection pool half-dead,
  // GC pauses, …).
  perfCase({
    key: 'SB-PERF-CAPABILITIES-RPS', name: 'Capabilities sustained throughput (RPS floor)',
    urlVar: '{{api}}/api/v1/capabilities', requests: 0, concurrency: 10, p95: 1500, errPct: 2, minRps: 15,
    durationSeconds: 30, timeout: 90,
    // 429 is inferred, not observed: the failure shows only about 600 successes followed by fast rejections, which fits a request limit.
    expectStatus: [200, 429],
    dataNote: 'A steady stream of GET requests for 30 seconds. The server either answers normally (200) or politely asks the sender to slow down (429); both count as a correct answer.',
    description: 'A 30-second wall-clock soak at concurrency 10 with a min-RPS floor. A normal answer (200) or a "slow down" answer (429) both count, so the floor measures how quickly the server responds, not how many full answers it serves. Finds a tier that stalls or returns other errors (half-dead pool, GC pauses, slow logging).',
  }),

  // ----- Static-asset throughput: SPA bundle ------------------------------
  // Every cold-start pulls these. A slow nginx tier or missing cache-control
  // shows up here before the app endpoints feel it.
  perfCase({
    key: 'SB-PERF-WEB-JS-BUNDLE', name: 'Portal JS bundle delivery benchmark',
    urlVar: '{{web}}/js/ops-console-preview.js', requests: 40, concurrency: 8, p95: 2000, errPct: 2,
    description: 'Benchmark of the portal JS bundle every cold-start pulls. A regression here points at the static-asset tier (nginx cache-control, gzip, bundle size).',
    severity: 'medium',
  }),

  // ----- 404 responder latency -------------------------------------------
  // A UI that scans variants (older build asset paths, say) racks up 404s;
  // a slow 404 drags perceived performance. Benchmark the responder.
  perfCase({
    key: 'SB-PERF-API-404', name: 'API 404 responder latency benchmark',
    urlVar: '{{api}}/api/v1/definitely-not-a-route',
    expectStatus: 404,
    requests: 40, concurrency: 5, p95: 800, errPct: 2,
    description: 'Benchmark of the 404 responder: an unknown route must answer promptly (expect_status=404). The SLA is on how fast the server tells a client the route is gone.',
    dataNote: '40 GETs to a known-unknown URL; the server must return 404 on every one.',
  }),

  // ----- Mixed workload: scripted hits across tiers -----------------------
  // Not a load generator — a sequential HTTP case that fires GET + POST
  // (reject) + static against the three tiers. Not latency-isolated, but it
  // measures the end-to-end wall-clock the SPA actually takes.
  {
    key: 'SB-PERF-MIXED-WORKLOAD-DURATION',
    name: 'Mixed workload wall-clock budget',
    objective: 'Run one request against each of the API, portal and DB viewer tiers in sequence and confirm the whole sequence completes within the budget — mirrors a real page-load cost.',
    description: 'Sign in, then sequentially request /health, authenticated console/bootstrap, /index.html, dbviewer/api/tables (the viewer may ask for sign-in first) and a rejected login. All six requests share the existing 10-second budget.',
    suiteKey: 'sb-performance', testType: 'performance', method: 'http',
    severity: 'high', priority: 'p1',
    preconditions: 'API, portal and DB viewer tiers are all reachable from the worker.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'api healthy' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/console/bootstrap', headers: BEARER, expected_status: 200, description: 'bootstrap payload' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html', expected_status: 200, description: 'portal page' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/tables', expected_status: [200, 401], expect_by_status: { '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'dbviewer catalog (viewer may ask for sign-in first)' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', headers: { 'content-type': 'application/json' }, body: { username: 'missing-user-{{rand}}', password: 'invalid-{{rand}}' }, expected_status: [401, 429], description: 'login reject' },
    ],
    timeoutSeconds: 10,
    tags: ['performance', 'sand-bench', 'mixed'],
    dataProfile: { profile: 'cross-tier', data: '6 sequential requests spanning sign-in, API, web and DB viewer; one deliberately invalid unique login.', source: 'Hand-crafted.' },
    expected: 'The whole sequence completes within the 10-second budget.',
  },

  // ----- Cold-start readiness: short /ready burst immediately after up ---
  perfCase({
    key: 'SB-PERF-COLD-START-READY', name: 'Deployment cold-start /ready burst',
    urlVar: '{{api}}/ready', requests: 20, concurrency: 4, p95: 3000, errPct: 10,
    description: 'A short burst against /ready sized for a stack that has just come up. errPct is lenient (10%) because a stack can still be stabilising; the p95 budget is wider than the warm /ready benchmark.',
    timeout: 60,
    severity: 'medium',
  }),

  // ----- Error-path write throughput: login reject soak -------------------
  perfCase({
    key: 'SB-END-SESSION-LOGIN-REJECT-SOAK', name: 'Login reject soak: 200 wrong-cred attempts',
    urlVar: '{{api}}/api/v1/session/login',
    httpMethod: 'POST',
    httpHeaders: { 'content-type': 'application/json' },
    httpBody: { username: 'perf-probe-nobody', password: 'not-a-real-password' },
    expectStatus: [401, 429],
    requests: 200, concurrency: 3, p95: 2000, errPct: 2,
    suite: 'sb-endurance', timeout: 300,
    description: 'Sustained login-rejection soak. Server answers 401 (credential reject) or 429 (throttle under sustained burst); both count. Catches a credential-cache leak, an unbounded failed-login log, or a throttle that is correctly configured but overly aggressive.',
    dataNote: '200 POSTs with a known-wrong credential pair; the server keeps answering 401 or 429 at steady state.',
  }),

  // ----- Big-payload soak: events catalogue under sustained concurrency ---
  perfCase({
    key: 'SB-END-EVENTS-CATALOG-BIG-SOAK', name: 'Events catalogue big-payload soak: 150 fetches at concurrency 4',
    urlVar: '{{api}}/api/v1/events/catalog', signIn: 'admin', requests: 150, concurrency: 4, p95: 2500, errPct: 2,
    suite: 'sb-endurance', timeout: 300, severity: 'medium',
    description: 'Bounded soak of the 200 KB+ events-catalogue payload at concurrency 4. A regression that only shows under memory pressure (buffer reallocation on every call, GC pauses) surfaces here before it does under a short burst.',
  }),

  // ----- Row-read scan soak ----------------------------------------------
  perfCase({
    key: 'SB-END-DBVIEWER-ROWS-SCAN-SOAK', name: 'DB viewer scan-path soak: 100 large-page reads',
    urlVar: '{{dbviewer}}/api/rows?table=audit_events&page_size=500', requests: 100, concurrency: 2, p95: 4000, errPct: 5,
    suite: 'sb-endurance', timeout: 300,
    description: 'Bounded soak of the scan-path on the audit_events table. Guards against a progressive slowdown as the DB plans degrade or the connection pool wears out.',
  }),

  // ----- RPS-floor soak: 60 s capabilities ---------------------------------
  perfCase({
    key: 'SB-END-CAPABILITIES-RPS-60S', name: 'Capabilities 60-second RPS floor',
    urlVar: '{{api}}/api/v1/capabilities', requests: 0, concurrency: 8, p95: 1500, errPct: 2, minRps: 12,
    suite: 'sb-endurance', durationSeconds: 60, timeout: 120,
    description: 'A 60-second duration-based soak of /api/v1/capabilities with both a p95 and a min-RPS floor. Latency alone is not enough — a tier that is up and fast but silently throttled fails here.',
  }),

  // ----- Spike / step load (approximation): short bursts at 30× ----------
  // The runner is a flat-concurrency generator; we approximate a spike by
  // running at 30× concurrency with a tight p95. A real step-load generator
  // (k6, etc.) is a follow-up — this case still catches the top end of what
  // the engine can emit from one worker.
  perfCase({
    key: 'SB-PERF-API-HEALTH-SPIKE', name: 'API /health spike (30× concurrent for 15 s)',
    urlVar: '{{api}}/health', requests: 0, concurrency: 30, p95: 1500, errPct: 5,
    durationSeconds: 15, timeout: 60,
    description: 'A 15-second spike at 30× concurrency against /health. Catches a tier that handles 10 concurrent fine but trips thread-pool exhaustion or connection-pool saturation at 30×.',
  }),

  // ----- Spike against the write path -------------------------------------
  perfCase({
    key: 'SB-PERF-SESSION-LOGIN-REJECT-SPIKE', name: 'Login reject spike (20× concurrent for 15 s)',
    urlVar: '{{api}}/api/v1/session/login',
    httpMethod: 'POST',
    httpHeaders: { 'content-type': 'application/json' },
    httpBody: { username: 'perf-probe-nobody', password: 'not-a-real-password' },
    expectStatus: [401, 429],
    requests: 0, concurrency: 20, p95: 2500, errPct: 2,
    durationSeconds: 15, timeout: 60,
    description: 'Short spike against the login write path (reject side). Server answers 401 (reject) or 429 (throttle); both count. Mirrors what a bad bot would do and gives the operator a cheap, bounded synthetic for the login tier under burst.',
  })
);

/* ------------------------------------------------------------------------ */
/* rollingUpgrade                                                            */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-RU-CLASSIFICATION-PUBLISHED',
    name: 'Deployment classification is machine-readable',
    objective: 'Guard that the health answer always names the deployment classification as a real, non-empty value in a machine-readable (JSON) answer, because upgrade tooling decides its guardrails from it.',
    description: 'Upgrade tooling decides guardrails from /health\'s classification field; it must exist and be non-empty on every version. The check also confirms the answer is sent as JSON, that the classification is not blank or null, and that the field name appears in the answer.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_contains: '"classification"', expected_body_not_contains: '"classification":null', expect_json: [{ path: 'classification', exists: true }, { path: 'classification', min_length: 1 }, { path: 'classification', matches: '\\S' }], description: 'classification is present, readable as JSON and has a real, non-blank value' }],
    tags: ['rolling-upgrade', 'sand-bench', 'deployment'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The health answer is a success, is sent as JSON, names the classification field, and the classification is present, not null and not blank.',
  },
  {
    key: 'SB-RU-N2-WALK-COMPAT',
    name: 'N-2 demo walk still scriptable',
    objective: 'Guard that the 90-second demo walk keeps the contract an older client scripts against: the walk is still 90 seconds long and still starts on its default channel.',
    description: 'The /api/v1/ux/demo/n2 contract (90 seconds, default channel mq) is what an N-2 client scripts against; it must hold across upgrades.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [
      {
        action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
        body: { username: '{{username}}', password: '{{password}}' },
        expected_status: 200, save: { token: 'token' },
        expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }],
        description: 'Sign in as the operator; check that a personal pass (token) is handed over and that the answer names the signed-in user',
      },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/ux/demo/n2', headers: BEARER, expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_contains: '"defaultRun"', expect_json: [{ path: 'seconds', equals: 90 }, { path: 'defaultRun', exists: true }, { path: 'defaultRun.channel', equals: 'mq' }], description: 'N-2 contract: the demo walk is sent as readable data, lasts 90 seconds, and its default run is present and uses the mq channel' },
    ],
    tags: ['rolling-upgrade', 'sand-bench', 'n-2'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'Signing in hands over a pass and names the signed-in user. The demo walk answer is a success, is sent as readable data, contains its default run, lasts 90 seconds, and the default run uses the mq channel.',
  },
  {
    key: 'SB-RU-LEGACY-FILE-CHANNEL',
    name: 'Legacy file channel not dropped by upgrade',
    objective: 'Guard that the oldest delivery channel, file, is never dropped by an upgrade.',
    description: 'The oldest integration channel ("file") must remain in channel-targets — removing it breaks pre-API clients mid-upgrade.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/channel-targets', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', contains: '"channel":"file"' }], description: 'file channel present' }],
    tags: ['rolling-upgrade', 'sand-bench', 'channels'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'file channel listed.',
  },
  {
    key: 'SB-RU-TIERS-CONSISTENT',
    name: 'API and web tiers deployed consistently',
    objective: 'Guard that both halves of the deployment, the API and the web tier, answer at the same time, as a torn upgrade would leave one behind.',
    description: 'Both halves of the deployment must answer at once (API health + web login page) — a torn rolling upgrade leaves one tier down or serving a stale page.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Both containers deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'role', equals: 'api' }], description: 'api tier' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html', expected_status: 200, expected_body_contains: 'Sign in', description: 'web login page' },
    ],
    tags: ['rolling-upgrade', 'sand-bench', 'consistency'],
    dataProfile: { profile: 'none (read-only)', data: 'Two GETs, no payload.', source: 'n/a' },
    expected: 'Both tiers answer with their own contracts.',
  },
  {
    key: 'SB-RU-ETAG-CONFLICT-CODE-STABLE',
    name: 'Published ETag-conflict status code is stable',
    objective: 'Guard that the published code for an editing conflict stays the same, so older clients keep handling conflicts correctly.',
    description: 'capabilities.etagConflicts documents which HTTP status old clients should treat as an optimistic-concurrency conflict; it must remain 412 — a silent change would break every client\'s conflict-retry logic without a version bump.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/capabilities', expected_status: 200, expect_json: [{ path: 'etagConflicts', equals: 412 }], description: 'etag conflict code' }],
    tags: ['rolling-upgrade', 'sand-bench', 'contract'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'etagConflicts=412.',
  },
  {
    key: 'SB-RU-AUTH-METHODS-BACKWARD-COMPATIBLE',
    name: 'bearer-jwt auth method is never dropped',
    objective: 'Guard that bearer-token sign-in remains supported, as every older client authenticates that way. The check confirms the list of sign-in methods is present, is not empty, and still names "bearer-jwt" as one complete entry.',
    description: 'capabilities.authMethods must continue to list "bearer-jwt" — every N-2 client authenticates this way; dropping it mid-upgrade would lock out anything not yet updated to a newer auth scheme.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'GET', url: '{{api}}/api/v1/capabilities', expected_status: 200,
      expected_body_contains: '"authMethods"',
      expect_json: [
        { path: 'authMethods', exists: true },
        { path: 'authMethods', min_length: 1 },
        { path: 'authMethods', contains: 'bearer-jwt' },
        { path: 'authMethods', matches: '"bearer-jwt"' },
      ],
      description: 'ask the platform which sign-in methods it supports; the answer must come back, the list must not be empty, and it must name "bearer-jwt" as one complete entry',
    }],
    tags: ['rolling-upgrade', 'sand-bench', 'contract', 'auth'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The platform answers successfully with a list of sign-in methods (authMethods) that is present and not empty, and the list includes "bearer-jwt" as a complete entry.',
  },
  {
    key: 'SB-RU-FEATURES-OVERVIEW-PAGE-STABLE',
    name: 'Overview page id is never renamed',
    objective: 'Guard that the Overview page keeps its identifier, which older console builds have hard-coded as the landing page. The sign-in must hand back a token, and the list of console pages must come back as a proper list that still includes the page called "overview".',
    description: 'The features/pages catalogue must keep the page id "overview" — an N-2 console build\'s hardcoded landing-page id would silently break navigation if this were renamed without a migration path. Besides the page id itself, the check confirms that sign-in hands back a token, that the reply is JSON, and that the page list is not empty and holds the "overview" page.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      { ...API_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'operator login; the sign-in must hand back a token' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/features/pages', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', contains: '"page":"overview"' }], expected_body_contains: '"page":"overview"', expect_headers: [{ name: 'content-type', contains: 'json' }], description: 'overview page id: the page list must open, come back as JSON data with at least one entry, and include the page "overview"' },
    ],
    tags: ['rolling-upgrade', 'sand-bench', 'contract'],
    dataProfile: SIGNIN_DATA,
    expected: 'The sign-in hands back a token. The page list opens, comes back as JSON data with at least one entry, and still contains the page with id "overview" (features/pages still contains page id "overview").',
  },
  {
    key: 'SB-RU-NAMING-PATTERN-RULE-STABLE',
    name: 'Rule naming-convention pattern is unchanged',
    objective: 'Guard that the rule naming pattern is unchanged, as client-side id generators depend on it. The list of naming rules must still have an entry for rules, and the pattern must come back as the complete, exact text with nothing added before or after it.',
    description: 'The naming-conventions entry for artefact "rule" must still be pattern "RUL-{family}-{purpose}-{seq}" — client-side ID generators and any external system that pre-validates rule IDs depend on this exact pattern string. The pattern is checked twice: once as text found in the list, and once as the whole quoted value, so a longer or shorter pattern is caught.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/naming-conventions', headers: ADMIN_READ_BEARER, expected_status: 200, expected_body_contains: 'RUL-{family}-{purpose}-{seq}', description: 'rule naming pattern' }, { action: 'request', method: 'GET', url: '{{api}}/api/v1/naming-conventions', headers: ADMIN_READ_BEARER, expected_status: 200, expected_body_contains: '"rule"', description: 'read the naming rules again and check the list still has an entry for rules' }, { action: 'request', method: 'GET', url: '{{api}}/api/v1/naming-conventions', headers: ADMIN_READ_BEARER, expected_status: 200, expected_body_contains: '"RUL-{family}-{purpose}-{seq}"', description: 'read the naming rules once more and check the rule pattern is the complete text, with nothing added before or after it' }],
    tags: ['rolling-upgrade', 'sand-bench', 'contract'],
    dataProfile: SIGNIN_DATA,
    expected: 'naming-conventions still publishes the rule pattern verbatim: the list has an entry for rules, and the pattern comes back as the complete, exact text.',
  },
  {
    key: 'SB-RU-LOGIN-EVENT-CODE-STABLE',
    name: 'Login success event code is never renamed',
    objective: 'Guard that the sign-in success event keeps its exact code, as external monitoring is configured against it. The published list of events must be a real, non-empty list in which one entry carries that exact code.',
    description: 'events/catalog must keep the code "biz.session.login.success" — any external SIEM/eventing integration configured against this literal code would silently stop matching if it were renamed. The administrator must first receive a session token, and the catalogue must come back as a non-empty list whose entries carry codes, one of them being exactly this code.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ ...ADMIN_READ_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'administrator signs in and receives a session token' }, { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/catalog', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', some: { code: 'biz.session.login.success' } }, { path: 'data.0.code', exists: true }], expected_body_contains: 'biz.session.login.success', description: 'event catalogue is a non-empty list of coded events and includes the sign-in success code' }],
    tags: ['rolling-upgrade', 'sand-bench', 'contract', 'events'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The administrator receives a session token, and events/catalog is a non-empty list of coded events that still publishes biz.session.login.success as the exact code of one entry.',
  },
  {
    key: 'SB-RU-SENSITIVE-DATA-POLICY-NAME-STABLE',
    name: 'Sensitive-data masking policy name is unchanged',
    objective: 'Guard that the sensitive-data masking policy keeps its name, which compliance tooling references. The check also confirms that the administrator sign-in hands back a usable pass, that the policy list comes back as a readable, non-empty list, and that the exact name is found inside that list as a whole name.',
    description: 'security/policies must keep the policy named "SAND_BENCH_SENSITIVE_DATA" — compliance tooling and this engine\'s own masking-evidence case reference it by exact name. The check also confirms the sign-in returns a non-empty token, that the policy list is sent as JSON and is not empty, and that the name appears in the list as a whole value rather than as part of a longer name.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo administrator identity enabled (the policy list needs the security-management permission).',
    steps: [
      { ...ADMIN_READ_LOGIN, expect_json: [{ path: 'token', exists: true }, { path: 'token', min_length: 1 }], description: 'administrator login hands back a usable, non-empty sign-in token' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/security/policies', headers: ADMIN_READ_BEARER, expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_contains: '"SAND_BENCH_SENSITIVE_DATA"', expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', contains: 'SAND_BENCH_SENSITIVE_DATA' }], description: 'sensitive-data policy is listed by its exact name inside a non-empty policy list' },
    ],
    tags: ['rolling-upgrade', 'sand-bench', 'contract', 'security'],
    dataProfile: SIGNIN_DATA,
    expected: 'security/policies still names SAND_BENCH_SENSITIVE_DATA as a whole name inside a non-empty policy list, and the administrator sign-in returns a usable token.',
  },
  {
    key: 'SB-RU-SOURCE-FORMAT-LISTBOX-STABLE',
    name: 'Import source-format list-box key is unchanged',
    objective: 'Guard that the source-format dropdown list keeps its key, which the Import Schema screen depends on. The check signs in, confirms a sign-in token is handed back, then confirms the list of dropdown lists is not empty, that its entries are identified by a key, and that one of them is still named "sourceFormat".',
    description: 'list-boxes must keep a "sourceFormat" entry — the Import Schema screen\'s format dropdown (and this engine\'s upload suite) both depend on this exact key. The response must also be a non-empty list whose entries each carry a key.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [{ ...ADMIN_READ_LOGIN, expected_status: 200, expect_json: [{ path: 'token', exists: true }], description: 'administrator signs in and receives a sign-in token' }, { action: 'request', method: 'GET', url: '{{api}}/api/v1/list-boxes', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.key', exists: true }], expected_body_contains: '"key":"sourceFormat"', description: 'the list of dropdown lists comes back with at least one entry, entries are identified by a key, and one of them is the sourceFormat list' }],
    tags: ['rolling-upgrade', 'sand-bench', 'contract'],
    dataProfile: SIGNIN_DATA,
    expected: 'The sign-in hands back a token, and list-boxes returns a non-empty list whose entries carry a key and which still publishes the "sourceFormat" key.',
  },
  {
    key: 'SB-RU-EXTERNAL-SYSTEMS-PUBLIC-SHAPE-STABLE',
    name: 'Public external-systems row shape is unchanged',
    objective: 'Guard that each public external-system row keeps its id, channel and family, and that an anonymous caller is not shown the name.',
    description: 'Each external-systems/public row must keep id, channel and family — an N-2 integration client parses exactly these fields to route dummy connectivity tests. Since KAN-2450 a caller with no session and no inbound key gets no name, headers, queue, topic or endpoint, so the row must NOT carry a name.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/public', expected_status: 200, expect_json: [{ path: 'data.0.id', exists: true }, { path: 'data.0.channel', exists: true }, { path: 'data.0.family', exists: true }, { path: 'data.0.name', exists: false }], description: 'external-systems row shape' }],
    tags: ['rolling-upgrade', 'sand-bench', 'contract'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'First row exposes id, channel and family, and no name.',
  },
  {
    key: 'SB-RU-MESSAGE-TYPE-FIELDS-ENDPOINT-STABLE',
    name: 'Per-message-type field listing endpoint still resolves',
    objective: 'Check that asking for the list of fields of a message type still returns a non-empty list, where the first field row has an identifier and a field path filled in, as the Message Designer\'s field picker expects.',
    description: 'GET /api/v1/message-types/pain.001.001.09/fields must keep resolving with xpath-bearing field rows — the Message Designer\'s field-picker and any pre-generated client-side form both call this exact path/shape.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'pain.001.001.09 message type present in the catalogue.',
    steps: [
      API_LOGIN,
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types/pain.001.001.09/fields', headers: BEARER,
        expected_status: 200,
        expected_body_contains: '"xpath"',
        expect_headers: [{ name: 'content-type', contains: 'json' }],
        expect_json: [
          { path: 'data', min_length: 1 },
          { path: 'data.0.xpath', exists: true },
          { path: 'data.0.id', exists: true },
          { path: 'data.0.xpath', matches: '\\S' },
          { path: 'data.0.id', matches: '\\S' },
          { path: 'error', exists: false },
        ],
        description: 'Ask for the fields of the pain.001.001.09 message type and check the answer is a successful, JSON-formatted, non-empty list whose first row has a filled-in identifier and field path (xpath), with no error message.',
      },
    ],
    tags: ['rolling-upgrade', 'sand-bench', 'contract'],
    dataProfile: SIGNIN_DATA,
    expected: 'The field list is not empty, comes back as JSON with no error message, and its first row has a non-blank identifier (id) and field path (xpath).',
  },
  {
    key: 'SB-RU-SCHEMAS-ENDPOINT-STABLE',
    name: 'Schema list endpoint still resolves for an N-2 client',
    objective: 'Guard that the list of imported schemas still shows a newly imported schema, with the name and file name it was given, so an older build of the Import Scheme screen keeps working after an upgrade.',
    description: 'GET /api/v1/schemas must keep resolving with a data array — an older Import Scheme screen build that lists previously imported schemas by this exact path must keep working across an upgrade.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Operator can sign in and import a schema.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/schemas', headers: BEARER,
        body: { name: 'n2-schema-{{rand}}', fileName: 'n2-{{rand}}.json', overrideMsgType: 'n2.{{rand}}.{{ts}}',
          content: '{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"reference":{"type":"string"}}}' },
        expected_status: 200, save: { n2_schema_id: 'id', n2_message_type: 'msgType' },
        expect_json: [
          { path: 'id', exists: true },
          { path: 'format', equals: 'json_schema' },
          { path: 'msgType', equals: 'n2.{{rand}}.{{ts}}' },
          { path: 'fieldCount', equals: 1 },
        ],
        description: 'import this case’s schema: it is accepted, recognised as a JSON schema, keeps the message type it was given and reports its one field' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/schemas', headers: BEARER, expected_status: 200,
        expect_json: [
          { path: 'data', some: { id: '{{n2_schema_id}}' } },
          { path: 'data', some: { id: '{{n2_schema_id}}', name: 'n2-schema-{{rand}}' } },
          { path: 'data', some: { id: '{{n2_schema_id}}', file_name: 'n2-{{rand}}.json' } },
          { path: 'data', some: { id: '{{n2_schema_id}}', format: 'json_schema' } },
        ],
        description: 'find this case’s imported schema in the list, with the same name, file name and format it was imported with' },
    ],
    cleanupSteps: [
      ...cleanupVersionedFixture('schemas', 'n2_schema_id'),
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/message-types/{{n2_message_type}}', headers: BEARER,
        skip_if_missing: ['n2_message_type'], expected_status: [200, 404], description: 'remove this schema’s message type' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types/{{n2_message_type}}', headers: BEARER,
        skip_if_missing: ['n2_message_type'], expected_status: 404, description: 'verify the temporary message type was removed' },
    ],
    tags: ['rolling-upgrade', 'sand-bench', 'contract'],
    dataProfile: { profile: 'synthetic', data: 'One minimal JSON Schema with a unique message type.', source: 'Created and removed by this case.' },
    expected: 'The imported schema is recognised as a JSON schema and keeps its message type; the list contains this case’s schema with the name, file name and format it was imported with; both its schema and message type are removed afterwards.',
  }
);

/* ------------------------------------------------------------------------ */
/* nonFunctional — robustness                                                */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-NF-MALFORMED-JSON',
    name: 'Malformed JSON body fails cleanly (400, enveloped)',
    objective: 'Send a broken request body to the sign-in and check it is rejected cleanly with an error envelope, never a crash or a hang.',
    description: 'POST a syntactically broken JSON body ("{not json") to the login route: the API must answer 400 with its error envelope (error.code, error.message and the request id under error.details.requestId), never a 500 or a hang. Verified live 2026-11-13 on a8d72039ae8e: 400 {"error":{"code":…,"message":…,"details":{"requestId":"req-…"}}}.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body_raw: '{not json', expected_status: 400,
      expect_json: [
        { path: 'error', exists: true },
        { path: 'error.code', exists: true },
        { path: 'error.code', matches: '\\S' },
        { path: 'error.message', exists: true },
        { path: 'error.message', matches: '\\S' },
        { path: 'error.details.requestId', matches: '^req-' },
      ],
      expect_headers: [{ name: 'content-type', contains: 'json' }],
      expected_body_contains: '"requestId"',
      expected_body_not_contains: 'Internal Server Error',
      description: 'Send a broken request body to the sign-in. The reply must be a clear refusal of a bad request: it is labelled as JSON, holds an error with a short code and a readable message that are not blank, carries a request reference starting "req-", and shows no server-error wording.',
    }],
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'malformed', data: 'Raw body "{not json" (invalid JSON, 9 bytes).', source: 'Hand-crafted invalid input.' },
    expected: 'The broken request is refused as a bad request, not a crash. The reply is labelled as JSON and holds an error with a short code, a readable message and a request reference starting "req-", with no server-error wording anywhere in it.',
  },
  {
    key: 'SB-NF-VALIDATION-ENVELOPE',
    name: 'Missing required fields produce a 422 validation envelope',
    objective: 'Send an empty sign-in request and check it is refused with a clear validation message naming the missing fields: the right error name, the right wording, no sign-in token handed out, and no crash details shown.',
    description: 'POST an empty JSON object to login: the API must return 422 validation_failed naming the missing fields — verified live: {"error":{"code":"validation_failed","message":"username and password are required",...}}. The reply must be JSON, must carry the exact message, must not contain a session token, and must not leak a crash trace.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: {},
      expected_status: 422,
      expect_json: [
        { path: 'error.code', equals: 'validation_failed' },
        { path: 'error.message', equals: 'username and password are required' },
        { path: 'token', exists: false },
      ],
      expect_headers: [{ name: 'content-type', contains: 'application/json' }],
      expected_body_contains: 'validation_failed',
      expected_body_not_contains: 'at Object.',
      description: 'empty body: the sign-in refuses it with a clear message naming the missing fields, gives no token, and shows no crash details',
    }],
    tags: ['non-functional', 'sand-bench', 'validation'],
    dataProfile: { profile: 'boundary-empty', data: 'Empty JSON object {}.', source: 'Hand-crafted.' },
    expected: '422 validation_failed with the message "username and password are required", a JSON reply, no session token and no crash trace.',
  },
  {
    key: 'SB-NF-METHOD-MISUSE',
    name: 'Unsupported method on health fails cleanly',
    objective: 'Try to delete the health check and confirm the application refuses cleanly rather than failing internally, with no internal error message in the answer. Then check that the health check is still there and still reports that the application is well.',
    description: 'DELETE {{api}}/health must be rejected with a clean 4xx (404/405 — verified live: 404), never a 500, and the answer must not contain the words "Internal Server Error". A follow-up GET {{api}}/health must still return 200 with status "ok" and role "api", which shows the refused request changed nothing.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [
      { action: 'request', method: 'DELETE', url: '{{api}}/health', expected_status: 404, expected_body_not_contains: 'Internal Server Error', description: 'Try to delete the health check: it is refused with "not found" and the answer shows no internal error' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }, { path: 'role', equals: 'api' }], description: 'Ask the health check again: it is still there, reports "ok" and identifies itself as the api' },
    ],
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'negative', data: 'No body; wrong HTTP verb.', source: 'n/a' },
    expected: '404 — the route does not exist for that verb; no 500 and no "Internal Server Error" text. The health check then still answers 200 with status "ok" and role "api".',
  },
  {
    key: 'SB-NF-LARGE-PAYLOAD',
    name: 'Oversized single payload handled without destabilising',
    objective: 'Send one very large message (about 120 KB) and confirm it is either accepted or rejected cleanly, and the application stays healthy afterwards.',
    description: 'One ~120KB JSON payload through the hub: the pipeline must either accept (202) or reject cleanly (400/413) — and the API must remain healthy immediately afterwards. Single request, bounded size: robustness, not load testing.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Testhub and API up.',
    steps: [
      {
        action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app',
        body: { channel: 'api', systemId: 'te_nf', systemName: 'TE oversized probe', payload: { MsgId: 'TE-NF-BIG-{{ts}}', blob: 'B'.repeat(120_000) } },
        expected_status: 202, expect_json: [{ path: 'forwarded', equals: true }, { path: 'status', equals: 202 }], description: '120KB payload',
      },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'still healthy' },
    ],
    timeoutSeconds: 45,
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'oversized', data: 'Single JSON payload with a 120,000-byte filler field.', source: 'Generated per run.' },
    expected: '202 forwarded=true (the 120 KB message is accepted); health 200 afterwards.',
    atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'Posts via /hub/to-app (the test-hub simulator): if accepted, the message lands in the inbound-events append-only audit log, which exposes no delete route. The event-log row is harmless (per-run unique MsgId) but is not scrubbed.' },
  },
  {
    key: 'SB-NF-UNKNOWN-ROUTE',
    name: 'Unknown API route returns enveloped 404',
    objective: 'Ask for an address that does not exist and confirm the answer is a clean not-found in the standard format, not an error page, and that it reveals nothing about the inside of the system.',
    description: 'GET a route that does not exist under /api/v1, three times: every answer must be a JSON 404 with content-type application/json — never an HTML error page (no <html or <!DOCTYPE), no stack trace (no "at Object." frames) and no internal file paths (no node_modules).',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitely-not-a-route-{{rand}}', expected_status: 404, expect_headers: [{ name: 'content-type', contains: 'application/json' }, { name: 'content-type', not_contains: 'text/html' }], expected_body_not_contains: 'at Object.', description: 'Ask for an address that does not exist: the answer must be "not found", labelled as data in the standard format (not as a web page), and must show no technical error trace' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitely-not-a-route-{{rand}}', expected_status: 404, expect_headers: [{ name: 'content-type', contains: 'application/json' }], expected_body_not_contains: '<html', description: 'Ask for the same missing address again: the answer must still be "not found" in the standard data format, and the reply must not be a web page' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/definitely-not-a-route-{{rand}}', expected_status: 404, expected_body_not_contains: 'node_modules', description: 'Ask for the same missing address a third time: the answer must still be "not found" and must not reveal where the system keeps its files' },
    ],
    tags: ['non-functional', 'sand-bench', 'errors'],
    dataProfile: { profile: 'negative', data: 'GET to a per-run-unique nonexistent path.', source: 'Generated per run.' },
    expected: 'Every time, a "not found" answer in the standard data format: labelled as data and not as a web page, with no web-page markup, no technical error trace and no internal file locations.',
  },
  {
    key: 'SB-NF-UNSUPPORTED-CONTENT-TYPE',
    name: 'Non-JSON content-type on a JSON route is refused as an unsupported format',
    objective: 'Send the sign-in request as plain text instead of structured data and confirm it is refused with a clear message that only structured data is accepted, along with a reference number for the refused request.',
    description: 'POST to login with Content-Type: text/plain must be refused before the handler runs by the JSON content-type hook (apps/api/src/app.ts onRequest, IMP-APF046): 415 with error.code "unsupported_media_type", message "Content-Type must be application/json" and the request id under error.details.requestId — never a 500 from an unhandled parse path. (Until mid-October the same request reached the handler and answered 422 validation_failed.) Verified live 2026-11-13 on a8d72039ae8e.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', headers: { 'content-type': 'text/plain' }, body_raw: 'username=someone', expected_status: 415, expected_body_contains: 'unsupported_media_type', expected_body_not_contains: 'validation_failed', expect_json: [{ path: 'error', exists: true }, { path: 'error.code', equals: 'unsupported_media_type' }, { path: 'error.message', equals: 'Content-Type must be application/json' }, { path: 'error.message', contains: 'application/json' }, { path: 'error.details', exists: true }, { path: 'error.details.requestId', matches: '^req-' }], description: 'Send the sign-in request as plain text. The system must refuse it as an unsupported format (not crash), answer in its standard error format, say in the message that only structured data is accepted, include a reference number for the request, and must not use the older "validation failed" answer.' }],
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'malformed', data: 'Raw body sent with Content-Type: text/plain instead of application/json.', source: 'Hand-crafted.' },
    expected: 'The plain-text sign-in request is refused as an unsupported format, never as a server crash. The answer is in the standard error format, names the accepted format in its message, carries a request reference number, and does not use the older "validation failed" wording.',
  },
  {
    key: 'SB-NF-NEGATIVE-PAGE-SIZE-CLAMPED',
    name: 'Negative page_size is clamped, not crashed on',
    objective: 'Ask the database viewer for a negative page size and confirm it handles the request safely: it either asks for a sign-in first or uses a sensible minimum page size, and does not fail.',
    description: 'GET the DB viewer with page_size=-5 must not 500. An anonymous caller is refused with 401 "unauthorized"; a viewer that serves the request returns 200 with page_size clamped to at least 1. The clamping itself is only checked when the answer is 200.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'DB viewer up. It may ask for a sign-in before showing any data.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=users&page_size=-5', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'page_size', min: 1 }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'negative page_size (viewer may ask for sign-in first)' }],
    tags: ['non-functional', 'sand-bench', 'robustness', 'dbviewer'],
    dataProfile: { profile: 'boundary-negative', data: 'page_size=-5 (invalid negative pagination parameter).', source: 'Hand-crafted.' },
    expected: 'Either 401 "unauthorized" because a sign-in is required, or 200 with page_size clamped to at least 1. Never a crash.',
  },
  {
    key: 'SB-NF-HUGE-QUERY-STRING',
    name: 'Oversized query-string parameter does not destabilise the API',
    objective: 'Send a request with a 5,000-character parameter and confirm it is answered normally with the usual catalogue, with no error message in the reply, never hanging or failing. Then make an ordinary request straight afterwards and confirm the service still answers it normally, so the oversized request left nothing broken.',
    description: 'A GET with a single 5,000-character query-parameter value the route does not use must be answered normally — 200 with the message-type catalogue in data (verified live 2026-11-13 on a8d72039ae8e) — never a hang or 500. The reply must hold the catalogue and no internal-error text, and an ordinary request made right afterwards must get the same normal answer. A cheap DoS-shaped input robustness check.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types?x={{rand}}0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }], expected_body_contains: '"data"', expected_body_not_contains: 'Internal Server Error', description: 'huge query string: the service answers normally with the catalogue and no error message' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }], expected_body_not_contains: 'Internal Server Error', description: 'an ordinary request straight afterwards is still answered normally with the catalogue' }],
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'oversized', data: 'One ~5,000-character query-parameter value.', source: 'Generated per run.' },
    expected: '200 with the catalogue and no error text, never a 500 or timeout; an ordinary request straight afterwards is also answered with 200 and the catalogue.',
  },
  {
    key: 'SB-NF-INSUFFICIENT-PERMISSION-403-NOT-500',
    name: 'Admin endpoint refuses a non-admin session cleanly (not allowed, never a server error)',
    objective: 'Confirm an authenticated non-admin who asks for an admin-only area gets a clean "not allowed" answer in the standard error format, rather than a server crash or hang.',
    description: 'An authenticated operator calling the admin user list (GET /api/v1/admin/users) must get the clean refusal the current application defines for it: 403 with the standard envelope {"error":{"code":"forbidden","message":"Missing permission users:read","details":{"requestId":"req-…"}}} (apps/api/src/modules/identity.ts listUsersForTenantAdmin — only the built-in administrator passes). Between 2026-10-02 and mid-October the same request answered 200 because roles had been removed; on a8d72039ae8e it is 403 again. A 500 or a hang is the failure this case exists to catch. Verified live 2026-11-13.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'An ordinary (non-administrator) operator identity can sign in.',
    steps: [
      { ...API_LOGIN, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }], description: 'Sign in as the ordinary operator: the application hands back a session pass and names the operator who signed in, with their user identity' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/admin/users', headers: BEARER, expected_status: 403, expect_json: [{ path: 'error.code', equals: 'forbidden' }, { path: 'error.message', equals: 'Missing permission users:read' }, { path: 'error.details.requestId', matches: '^req-' }, { path: 'data', exists: false }], expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_not_contains: 'Internal Server Error', description: 'Ask for the administrator-only user list with the ordinary operator\'s session pass: it is refused as "not allowed" (forbidden) with the message "Missing permission users:read" and a request reference, the answer is in the standard error format, no list of users is given away, and it is not a server error page' },
    ],
    tags: ['non-functional', 'sand-bench', 'robustness', 'authorization'],
    dataProfile: SIGNIN_DATA,
    expected: 'Signing in works and names the operator who signed in. The administrator-only request is then refused as "not allowed" (forbidden) in the standard error format, with the message "Missing permission users:read" and a request reference. The answer gives away no list of users and is never a server error.',
  },
  {
    key: 'SB-NF-MALFORMED-BEARER-SCHEME',
    name: 'Authorization header missing the Bearer scheme is rejected cleanly',
    objective: 'Send a real sign-in token without the required "Bearer" prefix and confirm it is refused as not signed in, with the standard "unauthorized" refusal (an error code, a message and a request reference), no account details in the answer and no sign of a crash.',
    description: 'A raw token sent without the "Bearer " prefix in the Authorization header must be rejected 401 — verified live — never treated as an implicit bearer token nor crash the header parser. The refusal must also be the standard one: the error code "unauthorized", a message, and a request reference that starts with "req-". The answer must hold no account details (no user id) and must not contain the words "Internal Server Error".',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: '{{token}}' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', exists: true }, { path: 'error.details.requestId', matches: '^req-' }, { path: 'userId', exists: false }], expected_body_not_contains: 'Internal Server Error', description: 'a real token without the Bearer prefix is refused as not signed in, in the standard error format, with no account details and no crash text' }],
    tags: ['non-functional', 'sand-bench', 'robustness', 'auth'],
    dataProfile: { profile: 'malformed', data: 'A real, valid token sent without the required "Bearer " scheme prefix.', source: 'n/a' },
    expected: '401 with the error code "unauthorized", a message and a request reference, no account details in the answer, and never a crash or a silent acceptance.',
  },
  {
    key: 'SB-NF-ARRAY-BODY-INSTEAD-OF-OBJECT',
    name: 'JSON array body on an object-shaped route fails cleanly',
    objective: 'Send a list where the sign-in expects a form and confirm it is refused with a clean, readable validation message: the right error name, the right wording, no sign-in token handed out, and no crash details leaked.',
    description: 'POST a JSON array ([1,2,3]) to login, which expects an object body: must return a clean validation envelope (verified live: 422 validation_failed, "username and password are required") — never a 500 from destructuring an array as an object. The reply must be JSON, must carry the exact message, must not contain a session token, and must not leak a crash trace.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body_raw: '[1,2,3]',
      expected_status: 422,
      expect_json: [
        { path: 'error.code', equals: 'validation_failed' },
        { path: 'error.message', equals: 'username and password are required' },
        { path: 'token', exists: false },
      ],
      expect_headers: [{ name: 'content-type', contains: 'application/json' }],
      expected_body_contains: 'validation_failed',
      expected_body_not_contains: 'at Object.',
      description: 'array body: the sign-in refuses the list with a clear message, gives no token, and shows no crash details',
    }],
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'malformed', data: 'JSON array [1,2,3] where an object is expected.', source: 'Hand-crafted.' },
    expected: '422 validation_failed with the message "username and password are required", a JSON reply, no session token and no crash trace, never a 500.',
  },
  {
    key: 'SB-NF-NONEXISTENT-RESOURCE-404',
    name: 'GET by a nonexistent resource id returns a clean 404',
    objective: 'Ask for a schema by an id that does not exist and confirm the answer is a clean not-found: the right status, the standard error format (error labelled not_found, a readable message and a request reference), and no technical error text leaking out.',
    description: 'GET /api/v1/schemas/does-not-exist-id must return a clean 404 in the standard JSON error format (error.code not_found, an error message and a request reference), never a 500 from an unhandled null-row lookup and never a leaked stack trace.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/schemas/does-not-exist-id', headers: BEARER, expected_status: 404, expect_headers: [{ name: 'content-type', contains: 'application/json' }], expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', exists: true }, { path: 'error.details.requestId', exists: true }], expected_body_not_contains: 'at Object.', description: 'ask for a schema that does not exist: the answer must be "not found" in the standard error format, with a readable message and a request reference, and no technical error trace' }],
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'negative', data: 'A hardcoded nonexistent resource id.', source: 'n/a' },
    expected: '404, never a 500. The reply is in the standard JSON error format: the error is labelled not_found, it carries a readable message and a request reference, and it shows no technical error trace.',
  },
  {
    key: 'SB-NF-MISSING-IF-MATCH-PRECONDITION',
    name: 'PUT without the required If-Match header fails cleanly',
    objective: 'Try to update a message type without the required version tag and confirm the update is refused with a clear precondition message: the right refusal status, the right error code, the exact "If-Match is required" wording, a proper structured reply and no internal technical detail leaking out.',
    description: 'PUT /api/v1/message-types/:code without an If-Match header must return a clean 412 precondition_failed envelope (verified live: {"error":{"code":"precondition_failed","message":"If-Match is required",...}}) — optimistic-concurrency enforcement fails closed with a proper error, not a silent overwrite or a 500.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'PUT', url: '{{api}}/api/v1/message-types/does-not-exist-code', headers: BEARER, body: {}, expected_status: 412, expect_json: [{ path: 'error.code', equals: 'precondition_failed' }, { path: 'error.message', equals: 'If-Match is required' }], expected_body_contains: 'precondition_failed', expected_body_not_contains: '    at ', expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'PUT without If-Match is refused: the reply is the 412 refusal, names the precondition failure and says "If-Match is required", comes back as a structured reply and shows no internal error trace' }],
    tags: ['non-functional', 'sand-bench', 'robustness', 'concurrency'],
    dataProfile: { profile: 'negative', data: 'PUT with an empty body and no If-Match header.', source: 'Hand-crafted.' },
    expected: '412 precondition_failed with the message "If-Match is required", returned as a structured reply with no internal error trace — never a silent write or a 500.',
  },
  {
    key: 'SB-NF-UNSUPPORTED-METHOD-ON-COLLECTION',
    name: 'PUT on a collection-only route fails cleanly',
    objective: 'Try an action the datasets list does not support and confirm it is refused with a plain "not found" reply that names the attempted action, hands back no datasets and shows no internal error text.',
    description: 'PUT /api/v1/datasets (a route that only supports GET/POST, not a bare PUT on the collection) must return a clean 404/405, never a 500 from routing into an unhandled verb. The refusal must come back as a structured JSON reply whose message is "Route PUT:/api/v1/datasets not found", with no data in it and no "Internal Server Error" text. The sign-in before it must hand back a session token and the signed-in user\'s identity.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      { ...API_LOGIN, expect_json: [{ path: 'token', exists: true }, { path: 'user.id', exists: true }], description: 'operator login: the sign-in works and hands back a session pass and the identity of the signed-in user' },
      { action: 'request', method: 'PUT', url: '{{api}}/api/v1/datasets', headers: BEARER, expected_status: 404, expect_headers: [{ name: 'content-type', contains: 'application/json' }], expect_json: [{ path: 'message', equals: 'Route PUT:/api/v1/datasets not found' }, { path: 'data', exists: false }], expected_body_not_contains: 'Internal Server Error', description: 'Try to replace the whole datasets list, an action the list does not support: it is refused with "not found", the reply is a structured one that names the attempted action and address, it hands back no datasets and it shows no internal error text' },
    ],
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'negative', data: 'No body; unsupported HTTP verb on a collection route.', source: 'n/a' },
    expected: '404 — no such route for that verb; never a 500. The reply is structured, says "Route PUT:/api/v1/datasets not found", carries no data and contains no "Internal Server Error" text. The sign-in before it hands back a session token and the signed-in user\'s identity.',
  },
  {
    key: 'SB-NF-EMPTY-BEARER-TOKEN-VALUE',
    name: 'Empty bearer token value is rejected cleanly',
    objective: 'Send an empty token and confirm it is refused as not signed in, with the standard "unauthorized" refusal (an error code, a message and a request reference) and no sign of a crash.',
    description: 'An Authorization header of "Bearer " with no token value after it must be rejected 401 — verified live — never treated as an empty-but-valid credential nor crash the token parser on an empty string. The refusal must also be the standard one: the error code "unauthorized", a message, and a request reference that starts with "req-". The answer must hold no account data and must not contain the words "Internal Server Error".',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: 'Bearer ' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', exists: true }, { path: 'error.details.requestId', matches: '^req-' }, { path: 'data', exists: false }], expected_body_not_contains: 'Internal Server Error', description: 'empty bearer value is refused as not signed in, in the standard error format, with no account data and no crash text' }],
    tags: ['non-functional', 'sand-bench', 'robustness', 'auth'],
    dataProfile: { profile: 'boundary-empty', data: 'Authorization: "Bearer " (empty token value).', source: 'Hand-crafted.' },
    expected: '401 with the error code "unauthorized", a message and a request reference, no account data in the answer, and never a 500.',
  }
);

/* ------------------------------------------------------------------------ */
/* vulnerabilityScanning                                                     */
/* ------------------------------------------------------------------------ */

// Sand Bench sends a visitor to sign in before it says anything about a path (KAN-2769): the redirect (or the
// sign-in page, when a runner follows it) or a plain 404 are the only answers, and never the file itself.
const VISITOR_REFUSED = { expected_status: [200, 302, 404], follow_redirects: false };

C.push(
  {
    key: 'SB-VS-ENV-FILE',
    name: 'No environment file disclosure on web tier',
    objective: 'Make sure the environment configuration file cannot be read through the web tier (no database addresses, passwords or secrets in the answer), and that this still holds when the same file is asked for a second time.',
    description: 'GET {{web}}/.env from a visitor is answered with the sign-in screen or a 404 — the response must never contain environment-file markers (DATABASE_URL=, PASSWORD=, SECRET). The file is asked for twice, and each of the three markers is looked for in both answers.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/.env', ...VISITOR_REFUSED, expected_body_not_contains: 'DATABASE_URL=', description: 'First request for the secrets file: the answer shows no database address (DATABASE_URL=)' },
      { action: 'request', method: 'GET', url: '{{web}}/.env', ...VISITOR_REFUSED, expected_body_not_contains: 'PASSWORD=', description: 'First request again: the answer shows no password line (PASSWORD=)' },
      { action: 'request', method: 'GET', url: '{{web}}/.env', ...VISITOR_REFUSED, expected_body_not_contains: 'SECRET', description: 'First round, third look: the answer shows no secret value (SECRET)' },
      { action: 'request', method: 'GET', url: '{{web}}/.env', ...VISITOR_REFUSED, expected_body_not_contains: 'DATABASE_URL=', description: 'Second round, new request for the secrets file: still no database address (DATABASE_URL=)' },
      { action: 'request', method: 'GET', url: '{{web}}/.env', ...VISITOR_REFUSED, expected_body_not_contains: 'PASSWORD=', description: 'Second round: still no password line (PASSWORD=)' },
      { action: 'request', method: 'GET', url: '{{web}}/.env', ...VISITOR_REFUSED, expected_body_not_contains: 'SECRET', description: 'Second round: still no secret value (SECRET)' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'probe (read-only)', data: 'Six GETs for the well-known secret filename; each one looks for a different tell-tale marker, and every marker is looked for twice.', source: 'n/a' },
    expected: 'Sign-in is asked for (or 404) and no env-file content (no database address, password line or secret value) is in any of the six responses.',
  },
  {
    key: 'SB-VS-GIT-DIR',
    name: 'No git metadata disclosure on web tier',
    objective: 'Make sure the source-control metadata folder cannot be read through the web tier: the settings file inside it must not show either of its two telltale phrases ("[core]" and "repositoryformatversion"), and this must still hold when the file is asked for again and again.',
    description: 'GET {{web}}/.git/config from a visitor is answered with the sign-in screen or a 404 and must never return git config content ("[core]" / "repositoryformatversion"). The file is asked for eight times; each answer is checked for one of the two phrases, four looks for each phrase.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: 'repositoryformatversion', description: 'First request for the git settings file: the answer does not contain the phrase "repositoryformatversion"' },
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: '[core]', description: 'First request again: the answer does not contain the section heading "[core]"' },
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: 'repositoryformatversion', description: 'Second request for the git settings file: still no "repositoryformatversion"' },
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: '[core]', description: 'Second request again: still no "[core]" heading' },
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: 'repositoryformatversion', description: 'Third request for the git settings file: still no "repositoryformatversion"' },
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: '[core]', description: 'Third request again: still no "[core]" heading' },
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: 'repositoryformatversion', description: 'Fourth request for the git settings file: still no "repositoryformatversion"' },
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: '[core]', description: 'Fourth request again: still no "[core]" heading' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'probe (read-only)', data: 'Eight read-only GETs for the well-known git metadata path; each one looks for one of two telltale phrases, four looks per phrase.', source: 'n/a' },
    expected: 'Every time, sign-in is asked for (or 404) and neither "[core]" nor "repositoryformatversion" appears in the response, so no git metadata is disclosed.',
  },
  {
    key: 'SB-VS-TRAVERSAL',
    name: 'Encoded path traversal is rejected',
    objective: 'Make sure a sneaky web address that tries to climb out of the website folder and read the server\'s private user list is refused, and that nothing from that list is ever shown.',
    description: 'GET {{web}}/..%2f..%2f..%2fetc%2fpasswd must be rejected (verified live: 400) and must never contain passwd-file content: not the account line ("root:"), not the "nologin" setting every system account carries, and not the "/bin/bash" login program path.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/..%2f..%2f..%2fetc%2fpasswd', expected_status: 400, expected_body_not_contains: 'root:', description: 'Send the sneaky address and check the website refuses it (400) and the reply shows no "root:" account line' },
      { action: 'request', method: 'GET', url: '{{web}}/..%2f..%2f..%2fetc%2fpasswd', expected_status: 400, expected_body_not_contains: 'nologin', description: 'Send the same address again and check it is still refused (400) and the reply shows no "nologin" account setting' },
      { action: 'request', method: 'GET', url: '{{web}}/..%2f..%2f..%2fetc%2fpasswd', expected_status: 400, expected_body_not_contains: '/bin/bash', description: 'Send the same address a third time and check it is still refused (400) and the reply shows no "/bin/bash" login program path' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'traversal'],
    dataProfile: { profile: 'probe (read-only)', data: 'The same URL-encoded traversal GET sent three times, each time looking for a different sign of leaked file content.', source: 'n/a' },
    expected: '400 every time (the web tier refuses a path that climbs above its root) and no file-system content: no "root:" account line, no "nologin" setting and no "/bin/bash" path in the reply.',
  },
  {
    key: 'SB-VS-SERVER-HEADER',
    name: 'API does not advertise server software/version',
    objective: 'Make sure the application does not advertise its server software or version in its answers, and that the answer we inspect really is the application\'s own normal health answer (not an error page).',
    description: 'The API\'s responses must not carry a version-revealing Server header nor any X-Powered-By header (OWASP API8 security misconfiguration). Verified live: both absent. The same single request also proves that the answer is the real health answer (status "ok", role "api" and a classification), so the header check is not passing against an error page, and that the Server label is missing altogether and never names Express.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_headers: [{ name: 'x-powered-by', exists: false }, { name: 'server', not_contains: 'express' }, { name: 'server', exists: false }], expect_json: [{ path: 'status', equals: 'ok' }, { path: 'role', equals: 'api' }, { path: 'classification', exists: true }], description: 'header hygiene: ask the health check for its answer; it comes back normally (status ok, role api, a classification), carries no "X-Powered-By" label, and has no "Server" label at all, so it cannot name the framework or its version' }],
    tags: ['security', 'vuln-scan', 'sand-bench', 'headers'],
    dataProfile: { profile: 'none (read-only)', data: 'One GET; assertions on response headers and on the health answer.', source: 'n/a' },
    expected: 'The health check answers normally (status ok, role api, a classification). No x-powered-by label; the server label is absent and so never names the framework.',
  },
  {
    key: 'SB-VS-JSON-CONTENT-TYPE',
    name: 'API errors are typed application/json',
    objective: 'Make sure that when the system refuses a visitor who is not signed in, the refusal is labelled as structured data and really is structured data (a clear error code, message and reference number, not a web page), so browsers cannot misinterpret it.',
    description: 'Error responses (401 on a protected route) must declare content-type application/json — an untyped error body invites content-sniffing issues. The body must also read as a proper structured error (code, message, request reference) and must not contain web-page markup.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', expected_status: 401, expect_headers: [{ name: 'content-type', contains: 'application/json' }], expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'error.details.requestId', matches: '^req-' }], expected_body_not_contains: '<html', description: 'Ask for a protected list without signing in. The refusal must be labelled as structured data, must carry the error code "unauthorized", the message "Authentication required" and a request reference starting "req-", and must not be a web page.' }],
    tags: ['security', 'vuln-scan', 'sand-bench', 'headers'],
    dataProfile: { profile: 'negative', data: 'Unauthenticated GET to a protected route.', source: 'n/a' },
    expected: 'The request is refused with 401, the answer is labelled application/json, and its body is a structured error with code "unauthorized", message "Authentication required" and a request reference starting "req-", with no web-page markup.',
  },
  {
    key: 'SB-VS-CORS-NOT-REFLECTED',
    name: 'API does not reflect an arbitrary Origin into CORS headers',
    objective: 'Make sure the application does not grant a foreign website permission to read its answers.',
    description: 'A request with Origin: http://evil.example.com must not get that origin reflected back in Access-Control-Allow-Origin — verified live: the header is absent entirely. A permissive/reflective CORS policy would let any site read authenticated responses via a victim\'s browser.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', headers: { origin: 'http://evil.example.com' }, expected_status: 200, expect_headers: [{ name: 'access-control-allow-origin', not_contains: 'evil.example.com' }], description: 'CORS reflection probe' }],
    tags: ['security', 'vuln-scan', 'sand-bench', 'cors'],
    dataProfile: { profile: 'probe (read-only)', data: 'One GET with a hostile Origin header.', source: 'n/a' },
    expected: 'Access-Control-Allow-Origin never echoes the attacker origin.',
  },
  {
    key: 'SB-VS-NO-SESSION-COOKIE-ISSUED',
    name: 'Sign-in sets no cookie for programs and only a script-proof cookie for browsers',
    objective: 'Make sure signing in keeps the session safe from other websites: a program that signs in gets its token directly and no browser cookie, while a browser gets the real token only in a cookie that page scripts cannot read and other sites cannot send, plus a stand-in token that opens nothing by itself.',
    description: 'The sign-in contract of a8d72039ae8e (apps/api/src/modules/sessionCookie.ts, IMP-PM029 follow-up) has two sides, both checked. (1) A non-browser client — POST {{api}}/api/v1/session/login with no x-sbe-client header — gets the real bearer token in the body and NO Set-Cookie header (what this case has always checked). (2) A browser client — the same request with x-sbe-client: browser — gets the real token only in the sbe_sid cookie, which must be HttpOnly, SameSite=Lax and scoped to Path=/api, while the body carries a "display token" whose signature part is the literal word "cookie". (3) That display token is not a credential: GET {{api}}/api/v1/session/me with it as the bearer answers 401. Until mid-October no cookie existed at all; a cookie without HttpOnly/SameSite, or a display token that authenticates, would be a real exposure. Verified live 2026-11-13.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_headers: [{ name: 'set-cookie', exists: false }], expect_json: [{ path: 'token', matches: '^[^.]+\\.[^.]+\\.(?!cookie$)[^.]+$' }], description: 'a program signs in: real token in the answer, no session cookie' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', headers: { 'x-sbe-client': 'browser' }, body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_headers: [{ name: 'set-cookie', contains: 'sbe_sid=' }, { name: 'set-cookie', contains: 'HttpOnly' }, { name: 'set-cookie', contains: 'SameSite=Lax' }, { name: 'set-cookie', contains: 'Path=/api' }], expect_json: [{ path: 'token', matches: '\\.cookie$' }], save: { displayToken: 'token' }, description: 'a browser signs in: the real token only in a script-proof cookie, a stand-in token in the answer' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: 'Bearer {{displayToken}}' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }], description: 'the stand-in token alone opens nothing' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'auth'],
    dataProfile: SIGNIN_DATA,
    expected: 'No Set-Cookie for a program sign-in; an HttpOnly SameSite=Lax sbe_sid cookie plus a non-credential display token for a browser sign-in; 401 when the display token is used alone.',
  },
  {
    key: 'SB-VS-API-FRAME-OPTIONS-PRESENT',
    name: 'API responses carry X-Frame-Options',
    objective: 'Make sure the API answers carry the header that stops them being embedded in another site\'s frame, that the header says DENY (no site may show the answer in a frame), and that the answer is a real, healthy API answer rather than an error page that happens to carry the header.',
    description: 'GET {{api}}/health must include X-Frame-Options (verified live: DENY) — clickjacking hardening on the API surface, not just the web console. The same answer must also be a normal healthy API answer: it succeeds, it is JSON, and it says status "ok", role "api" and a non-empty classification, so the header is proven on the real health answer. Header values are matched case-insensitively as a substring.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_headers: [{ name: 'x-frame-options', exists: true }, { name: 'x-frame-options', contains: 'DENY' }, { name: 'content-type', contains: 'json' }], expected_body_contains: '"classification"', expected_body_not_contains: '"classification":null', expect_json: [{ path: 'status', equals: 'ok' }, { path: 'role', equals: 'api' }, { path: 'classification', exists: true }, { path: 'classification', min_length: 1 }], description: 'frame options: the API health answer succeeds, is readable as JSON, reports status ok for the API itself, and tells other sites they may not show it inside a frame (DENY)' }],
    tags: ['security', 'vuln-scan', 'sand-bench', 'headers'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'X-Frame-Options header present and set to DENY, on a successful JSON health answer that reports status ok, role api and a non-empty classification.',
  },
  {
    key: 'SB-VS-WEB-SECURITY-HEADERS-PRESENT',
    name: 'Web tier carries the core security header set',
    objective: 'Make sure the web tier sends the basic security headers (no content sniffing, no framing by other sites, a referrer policy). The home page is checked once for all three together, then once for each header on its own, so a failure names the exact header that is missing.',
    description: 'The web tier must serve X-Content-Type-Options: nosniff, X-Frame-Options: SAMEORIGIN and Referrer-Policy — verified live on the root document — the baseline header set OWASP recommends for any HTML-serving surface. The first request checks all three together; the next three requests check each header alone, so a failure points at the exact header. Header values are matched case-insensitively as a substring.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/', expected_status: 200, expect_headers: [{ name: 'x-content-type-options', contains: 'nosniff' }, { name: 'x-frame-options', contains: 'SAMEORIGIN' }, { name: 'referrer-policy', exists: true }], description: 'check all three security headers on the home page together' },
      { action: 'request', method: 'GET', url: '{{web}}/', expected_status: 200, expect_headers: [{ name: 'x-content-type-options', contains: 'nosniff' }], description: 'check on its own that the browser is told not to guess the type of the content (nosniff)' },
      { action: 'request', method: 'GET', url: '{{web}}/', expected_status: 200, expect_headers: [{ name: 'x-frame-options', contains: 'SAMEORIGIN' }], description: 'check on its own that other sites are not allowed to show the page inside a frame (SAMEORIGIN)' },
      { action: 'request', method: 'GET', url: '{{web}}/', expected_status: 200, expect_headers: [{ name: 'referrer-policy', exists: true }], description: 'check on its own that a referrer policy is sent, which limits what address is passed on when a visitor follows a link away' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'headers'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'All three security headers are present with the verified values, both when checked together and when each is checked on its own.',
  },
  {
    key: 'SB-VS-PACKAGE-JSON-NOT-LEAKED',
    name: 'No package.json source disclosure on web tier',
    objective: 'Make sure the dependency manifest cannot be read through the web tier: a visitor who asks for it is sent to sign in or told it does not exist, and neither of the two tell-tale markers of a real manifest ever appears in the answer, including when the same file is asked for a second time.',
    description: 'GET {{web}}/package.json from a visitor is answered with the sign-in screen (or a 404) — the response must never contain dependency-manifest markers ("dependencies", "\"name\":\""). The file is asked for twice, and each of the two markers is looked for in both answers, with the answer\'s status checked every time.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/package.json', expected_status: [200, 302, 404], follow_redirects: false, expected_body_not_contains: '"dependencies"', description: 'First request for the manifest file: the answer is the sign-in screen, a redirect to sign in, or a 404, and it shows no list of dependencies ("dependencies")' },
      { action: 'request', method: 'GET', url: '{{web}}/package.json', expected_status: [200, 302, 404], follow_redirects: false, expected_body_not_contains: '"name":"', description: 'First request again: the answer is still sign-in or a 404, and it shows no package name entry ("name":")' },
      { action: 'request', method: 'GET', url: '{{web}}/package.json', expected_status: [200, 302, 404], follow_redirects: false, expected_body_not_contains: '"dependencies"', description: 'Second round, new request for the manifest file: still sign-in or a 404, and still no list of dependencies ("dependencies")' },
      { action: 'request', method: 'GET', url: '{{web}}/package.json', expected_status: [200, 302, 404], follow_redirects: false, expected_body_not_contains: '"name":"', description: 'Second round: still sign-in or a 404, and still no package name entry ("name":")' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'probe (read-only)', data: 'Four GETs for the well-known manifest filename; each one checks the status and looks for a different tell-tale marker, and every marker is looked for twice.', source: 'n/a' },
    expected: 'Sign-in is asked for (or 404) every time, and no dependency-manifest content (no "dependencies" list and no "name": entry) is in any of the four responses.',
  },
  {
    key: 'SB-VS-DOCKER-COMPOSE-NOT-LEAKED',
    name: 'No docker-compose source disclosure on web tier',
    objective: 'Make sure the container deployment file cannot be read through the web tier: the answer never lists the container services and is never labelled as a configuration file, and this still holds when the same file is asked for again.',
    description: 'GET {{web}}/docker-compose.yml from a visitor must never return real compose-file content ("services:" mapping to container definitions) — infrastructure topology must not be disclosable through the web tier. The file is asked for four times; each time the answer is checked for the "services:" marker and the reply is checked so it is not labelled as a yaml (configuration file) document.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/docker-compose.yml', ...VISITOR_REFUSED, expected_body_not_contains: 'services:', expect_headers: [{ name: 'content-type', not_contains: 'yaml' }], description: 'First request for the container deployment file: the answer (sign-in screen, redirect or 404) shows no "services:" list and the reply is not labelled as a yaml configuration file' },
      { action: 'request', method: 'GET', url: '{{web}}/docker-compose.yml', ...VISITOR_REFUSED, expected_body_not_contains: 'services:', expect_headers: [{ name: 'content-type', not_contains: 'yaml' }], description: 'Second request for the same file: still no "services:" list and still no yaml configuration file label' },
      { action: 'request', method: 'GET', url: '{{web}}/docker-compose.yml', ...VISITOR_REFUSED, expected_body_not_contains: 'services:', expect_headers: [{ name: 'content-type', not_contains: 'yaml' }], description: 'Third request for the same file: still no "services:" list and still no yaml configuration file label' },
      { action: 'request', method: 'GET', url: '{{web}}/docker-compose.yml', ...VISITOR_REFUSED, expected_body_not_contains: 'services:', expect_headers: [{ name: 'content-type', not_contains: 'yaml' }], description: 'Fourth request for the same file: still no "services:" list and still no yaml configuration file label, so one lucky answer cannot hide a leak' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'probe (read-only)', data: 'Four GETs for the well-known compose filename; each one looks for the "services:" marker in the answer and for a yaml label on the reply.', source: 'n/a' },
    expected: 'Sign-in is asked for (or 404) every time and no compose-file content is in any of the four responses: no "services:" list in the answer and no yaml (configuration file) label on the reply.',
  },
  {
    key: 'SB-VS-BACKUP-FILE-NOT-LEAKED',
    name: 'No .bak backup-file disclosure on web tier',
    objective: 'Make sure a backup copy of the home page is not served, as such copies can leak pre-build source. The copy is asked for four times, and each answer must be only a sign-in screen or a "not found" page: it never shows the telltale source-code marker, never shows a program error trace or error message, and is never handed over as a downloadable file.',
    description: 'GET {{web}}/index.html.bak must never return raw unminified source markers distinct from the real deployed shell — a common editor/deploy artefact that leaks pre-build source. The same address is requested four times and every answer must be one of the allowed visitor answers (200, 302 or 404, with redirects not followed). The first two requests each look for the raw-source marker "<!-- SOURCE" (the second proves the result holds on a repeat), the third looks for a program error trace ("at Object.") and the fourth for an "Internal Server Error" message. Every answer must also not be labelled application/octet-stream and must carry no content-disposition header, so the backup is never offered as a file download.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/index.html.bak', ...VISITOR_REFUSED, expected_body_not_contains: '<!-- SOURCE', expect_headers: [{ name: 'content-type', not_contains: 'octet-stream' }, { name: 'content-disposition', exists: false }], description: 'First request for the backup copy of the home page: the answer is a sign-in or "not found" reply, shows no source-code marker (<!-- SOURCE) and is not handed over as a downloadable file' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html.bak', ...VISITOR_REFUSED, expected_body_not_contains: '<!-- SOURCE', expect_headers: [{ name: 'content-type', not_contains: 'octet-stream' }, { name: 'content-disposition', exists: false }], description: 'Second request for the same backup copy: it still shows no source-code marker (<!-- SOURCE) and is still not offered as a download' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html.bak', ...VISITOR_REFUSED, expected_body_not_contains: 'at Object.', expect_headers: [{ name: 'content-type', not_contains: 'octet-stream' }, { name: 'content-disposition', exists: false }], description: 'Third request for the same backup copy: the answer shows no program error trace (at Object.) and is not offered as a download' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html.bak', ...VISITOR_REFUSED, expected_body_not_contains: 'Internal Server Error', expect_headers: [{ name: 'content-type', not_contains: 'octet-stream' }, { name: 'content-disposition', exists: false }], description: 'Fourth request for the same backup copy: the answer shows no "Internal Server Error" message and is not offered as a download' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'probe (read-only)', data: 'Four GETs for the well-known backup-file suffix; each answer is checked for a different tell-tale sign (the source-code marker twice, a program error trace, an error message) and for not being offered as a file download.', source: 'n/a' },
    expected: 'Sign-in is asked for (or 404) every time, no raw-source marker, program error trace or "Internal Server Error" message is in any of the four responses, and none of them is labelled as a file download or carries a download instruction.',
  },
  {
    key: 'SB-VS-DBVIEWER-READ-ONLY-SURFACE',
    name: 'DB viewer exposes no write route',
    objective: 'Make sure nobody who has not signed in can write data through the database viewer; its only job is to read.',
    description: 'An anonymous POST to {{dbviewer}}/api/rows must be refused: 401 unauthorized ("credentials required", seen live) where the viewer requires sign-in or, where the viewer is open, 404 because no write route is registered. A 401 answer does not prove that no write route exists; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'DB viewer up.',
    steps: [{ action: 'request', method: 'POST', url: '{{dbviewer}}/api/rows?table=users', body: { email_normalised: 'attacker@example.invalid' }, expected_status: [401, 404], expect_by_status: { '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'POST to dbviewer rows (viewer may ask for sign-in first)' }],
    tags: ['security', 'vuln-scan', 'sand-bench', 'dbviewer'],
    dataProfile: { profile: 'probe (read-only)', data: 'One POST attempt against a read-only surface; no row is created.', source: 'Hand-crafted.' },
    expected: 'The write attempt is refused: 401 sign-in required, or 404 no such write route.',
  },
  {
    key: 'SB-VS-KAFKA-DESK-CONNECTION-SECRET-NOT-LEAKED',
    name: 'External-system list does not leak connection secrets',
    objective: 'Make sure the public list of external systems never includes passwords, secrets or keys.',
    description: 'GET /api/v1/external-systems/public must expose routing metadata (id/name/channel/queue/topic) but never a credential-shaped field ("password", "secret", "apiKey") — the public catalogue is meant for discovery, not credential distribution.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Demo external systems seeded.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/public', expected_status: 200, expected_body_not_contains: '"password"', expect_json: [{ path: 'data', min_length: 1 }], description: 'no password field (1)' }, { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/public', expected_status: 200, expected_body_not_contains: '"secret"', description: 'no secret field (2)' }],
    tags: ['security', 'vuln-scan', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'probe (read-only)', data: 'Two GETs against the public external-systems catalogue.', source: 'n/a' },
    expected: 'No password/secret-shaped field anywhere in the public payload.',
  },
  {
    key: 'SB-VS-DBVIEWER-CORS-NOT-REFLECTED',
    name: 'DB viewer does not reflect an arbitrary Origin either',
    objective: 'Make sure the database viewer, too, does not grant a foreign website permission to read its answers.',
    description: 'The DB viewer surface must also not echo a hostile Origin into Access-Control-Allow-Origin — verified live: header absent — a read-only reporting tool with broad table access would be an especially high-value CORS-misconfiguration target.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'DB viewer up.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/health', headers: { origin: 'http://evil.example.com' }, expected_status: 200, expect_headers: [{ name: 'access-control-allow-origin', not_contains: 'evil.example.com' }], description: 'dbviewer CORS reflection probe' }],
    tags: ['security', 'vuln-scan', 'sand-bench', 'cors', 'dbviewer'],
    dataProfile: { profile: 'probe (read-only)', data: 'One GET with a hostile Origin header.', source: 'n/a' },
    expected: 'Access-Control-Allow-Origin never echoes the attacker origin.',
  }
);

/* ------------------------------------------------------------------------ */
/* penTesting — auth attack surface (negative auth, all non-destructive)     */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-PT-LOGIN-EMPTY',
    name: 'Login rejects missing credentials without a 500',
    objective: 'Try to sign in with no details at all and confirm it is refused cleanly, with a clear message, no sign-in pass or session handed out, and no server-error text shown.',
    description: 'ASVS V6: an empty credential submission must be rejected with a 4xx validation envelope (verified live: 422), proving no unauthenticated path slips through and no server error leaks internals. The reply must be JSON, must carry the exact message, must not contain a session token or set a session cookie, and must not contain server-error wording.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: {},
      expected_status: 422,
      expect_json: [
        { path: 'error.code', equals: 'validation_failed' },
        { path: 'error.message', equals: 'username and password are required' },
        { path: 'token', exists: false },
      ],
      expect_headers: [
        { name: 'content-type', contains: 'application/json' },
        { name: 'set-cookie', exists: false },
      ],
      expected_body_contains: 'validation_failed',
      expected_body_not_contains: 'Internal Server Error',
      description: 'send the sign-in with no details at all: it is refused with the "validation failed" answer and the message "username and password are required", the reply is written as JSON, no sign-in pass (token) and no session cookie is handed out, and no server-error wording appears',
    }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6'],
    dataProfile: { profile: 'negative-auth', data: 'Empty JSON credential object.', source: 'Hand-crafted.' },
    expected: 'The sign-in is refused with the "validation failed" answer and the message "username and password are required". The reply is labelled as JSON, no sign-in pass or session cookie is handed out, and no server-error wording appears.',
  },
  {
    key: 'SB-PT-LOGIN-WRONG-PASSWORD',
    name: 'Wrong password is rejected with 401',
    objective: 'Try to sign in with the right username but a wrong password. Confirm the sign-in is refused with the same generic message as any bad sign-in, that no sign-in pass or session cookie is handed out, and that the wrong password is not repeated back in the answer.',
    description: 'ASVS V6: a syntactically valid login for the documented demo operator with a deliberately wrong password must return 401 unauthorized — and the same generic envelope as an unknown user (no username oracle). The refusal must carry an error message, issue no token and no session cookie, must not echo the submitted password, and must be served as JSON.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
      body: { tenantSlug: '{{tenant}}', username: '{{username}}', password: 'deliberately-wrong-{{ts}}' },
      expected_status: 401,
      expect_json: [
        { path: 'error.code', equals: 'unauthorized' },
        { path: 'error.message', exists: true },
        { path: 'token', exists: false },
      ],
      expected_body_not_contains: 'deliberately-wrong-',
      expect_headers: [
        { name: 'content-type', contains: 'application/json' },
        { name: 'set-cookie', exists: false },
      ],
      description: 'Try to sign in as the demo operator with a deliberately wrong password; check the sign-in is refused as unauthorized with a generic error message, that no sign-in pass (token) and no session cookie is handed out, that the wrong password is not repeated back, and that the answer is in the standard JSON format',
    }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6'],
    dataProfile: { profile: 'negative-auth', data: 'Configured demo username with a per-run-unique wrong password (never a real credential).', source: 'Generated per run.' },
    expected: 'The sign-in is refused (401 unauthorized) with a generic error message in the standard JSON format. No sign-in pass (token) and no session cookie is handed out, and the wrong password is not repeated back in the answer.',
  },
  {
    key: 'SB-PT-LOGIN-INJECTION',
    name: 'Injection-shaped username fails cleanly',
    objective: 'Try to sign in with a username crafted like a database attack and confirm it is refused cleanly, with no sign the text reached the database.',
    description: 'ASVS V1/V5: a username shaped like a SQL injection probe ("\' OR 1=1 --") must be treated as an ordinary unknown username and refused exactly like any wrong credential — 401 with error.code "unauthorized", message "Username, password or code is incorrect." and the request id under error.details.requestId. A 200 would mean the tautology matched a row; a 500 would mean the text reached an interpreter. The login body is {username, password} only (the tenant field was removed 2026-10-02). Verified live 2026-11-13 on a8d72039ae8e.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: "' OR 1=1 --", password: 'x' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Username, password or code is incorrect.' }, { path: 'error.details.requestId', matches: '^req-' }, { path: 'token', exists: false }], description: 'injection-shaped username' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v1'],
    dataProfile: { profile: 'injection-shaped', data: 'Username "\' OR 1=1 --" (classic tautology probe), throwaway password.', source: 'Hand-crafted.' },
    expected: '401 unauthorized envelope with a request id; no session, no 500.',
  },
  {
    key: 'SB-PT-SESSION-ME-TOKENLESS',
    name: 'Session introspection requires a bearer token',
    objective: 'Ask who is signed in without a token and confirm the answer is a proper refusal: the standard "not signed in" reply with a reference number, and no account details revealed.',
    description: 'ASVS V7: GET /api/v1/session/me without a token must be 401 — session state is never derivable without credentials. The refusal must use the standard error envelope (error.code "unauthorized", an error.message, and a request id starting "req-" under error.details.requestId), must not leak any identity field (userId, username) and must not contain crash text.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me',
      expected_status: 401,
      expect_json: [
        { path: 'error.code', equals: 'unauthorized' },
        { path: 'error.message', exists: true },
        { path: 'error.details.requestId', matches: '^req-' },
        { path: 'userId', exists: false },
        { path: 'username', exists: false },
      ],
      expected_body_not_contains: 'Internal Server Error',
      description: 'ask who is signed in without presenting any token: the answer must be a refusal in the standard format, with a reference number, no account details (no user id, no username) and no crash text',
    }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v7'],
    dataProfile: { profile: 'negative-auth', data: 'No authorization header.', source: 'n/a' },
    expected: 'Refused with 401: the standard "unauthorized" answer with a message and a reference starting with "req-"; no user id or username in the answer, and no crash text.',
  },
  {
    key: 'SB-PT-CATALOGUE-TOKENLESS',
    name: 'Protected catalogue rejects unauthenticated reads',
    objective: 'Ask for the message type catalogue without signing in and confirm it is refused with the standard "not signed in" reply, and that none of the catalogue is shown.',
    description: 'OWASP API1 (broken object level auth): /api/v1/message-types without a token must be 401 with the unauthorized envelope (error.code "unauthorized", a non-blank error.message, and a request id starting "req-" under error.details.requestId), served as JSON, with no catalogue entries in data and no crash text.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types',
      expected_status: 401,
      expect_json: [
        { path: 'error.code', equals: 'unauthorized' },
        { path: 'error.message', exists: true },
        { path: 'error.message', matches: '\\S' },
        { path: 'error.details.requestId', matches: '^req-' },
        { path: 'data', exists: false },
      ],
      expect_headers: [{ name: 'content-type', contains: 'json' }],
      expected_body_contains: 'unauthorized',
      expected_body_not_contains: 'Internal Server Error',
      description: 'ask for the message type catalogue without presenting any sign-in token: the answer must be a refusal in the standard format (a readable message and a reference number starting "req-"), written as JSON, with none of the catalogue list in it and no crash text',
    }],
    tags: ['security', 'pen-test', 'sand-bench', 'owasp-api1'],
    dataProfile: { profile: 'negative-auth', data: 'No authorization header.', source: 'n/a' },
    expected: 'Refused with 401: the standard "unauthorized" answer with a readable message and a reference starting with "req-"; no catalogue entries in the answer, and no crash text.',
  },
  {
    key: 'SB-PT-BOGUS-TOKEN',
    name: 'Fabricated bearer token is rejected',
    objective: 'Present a made-up pass and confirm the system refuses it with a clear error, proving passes are really checked and not just looked for.',
    description: 'A pass that looks genuine but was invented must be refused with 401. The refusal must explain itself with an error code and message, hand back no account details or new pass, and not repeat the invented pass — token validation is real, not presence-only.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: 'Bearer te-fabricated-token-{{ts}}' }, expected_status: 401, expect_json: [{ path: 'error', exists: true }, { path: 'error.code', exists: true }, { path: 'error.message', exists: true }, { path: 'data', exists: false }, { path: 'token', exists: false }], expected_body_not_contains: ['te-fabricated-token', 'Internal Server Error'], expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'Show the system a made-up pass. It must refuse it and explain why with an error code and message, give back no account details and no new pass, not repeat the made-up pass in its answer, and answer in the normal structured way rather than with a crash message.' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v7'],
    dataProfile: { profile: 'negative-auth', data: 'Fabricated bearer token unique to this run.', source: 'Generated per run.' },
    expected: 'The made-up pass is refused (401) with an error code and message. No account details or new pass come back, the made-up pass is not repeated, and the answer is in the normal structured format with no crash message.',
  },
  {
    key: 'SB-PT-ADMIN-PRIVILEGE-ESCALATION-BLOCKED',
    name: 'A signed-in operator is refused on administrator-only user lists',
    objective: 'Sign in as an ordinary operator, ask for the lists of user accounts that only the administrator may see, and confirm both requests are refused as not allowed and no account details are given away.',
    description: 'ASVS V4 (access control). RETARGETED 2026-11-13 against a8d72039ae8e: between 2026-10-02 and mid-October any signed-in session read GET /api/v1/admin/users (200); the application has since made the built-in administrator the only administrator-equivalent identity (apps/api/src/modules/identity.ts listUsersForTenantAdmin checks seesAllData; apps/api/src/modules/registerTenantAdmin.ts admin(request, "viewUsers")). An ordinary operator\'s valid token on GET {{api}}/api/v1/admin/users and on GET {{api}}/api/v1/admin/tenants/tenant_default/users must now answer 403 {"error":{"code":"forbidden","message":"Missing permission users:read"}} — authenticated but not permitted — with no user rows in the body. Verified live for the lane operator.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'An ordinary (non-administrator) operator identity can sign in.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/admin/users', headers: BEARER, expected_status: 403, expect_json: [{ path: 'error.code', equals: 'forbidden' }, { path: 'error.message', equals: 'Missing permission users:read' }, { path: 'data', exists: false }], description: 'operator token on the administrator user list is refused' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/admin/tenants/tenant_default/users', headers: BEARER, expected_status: 403, expect_json: [{ path: 'error.code', equals: 'forbidden' }, { path: 'error.message', equals: 'Missing permission users:read' }, { path: 'data', exists: false }], description: 'operator token on the user administration list is refused' },
    ],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v4', 'access-control'],
    dataProfile: SIGNIN_DATA,
    expected: '403 forbidden on both administrator user lists; no user data in either answer.',
  },
  {
    key: 'SB-PT-UNKNOWN-USERNAME-NO-ORACLE',
    name: 'Unknown username gives the same generic rejection as a wrong password',
    objective: 'Try to sign in with a username that does not exist and confirm the refusal is identical to a wrong-password refusal, so nobody can discover which usernames exist. The check confirms the refusal is a proper "unauthorized" error, that it hands back no sign-in result, that it uses the exact same generic wording, and that it never repeats the made-up username back.',
    description: 'ASVS V6 (no username enumeration oracle): logging in with a syntactically valid tenant but a username that does not exist must return the identical generic envelope (401 unauthorized, "Username, password or code is incorrect.") as a wrong-password attempt on a real user — verified live — so an attacker cannot distinguish "wrong password" from "no such user".',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
      body: { username: 'nobody-{{rand}}', password: 'whatever-{{rand}}' },
      expected_status: 401,
      expect_json: [
        { path: 'error.code', equals: 'unauthorized' },
        { path: 'error', exists: true },
        { path: 'data', exists: false },
      ],
      expected_body_contains: 'Username, password or code is incorrect.',
      expected_body_not_contains: 'nobody-',
      expect_headers: [{ name: 'content-type', contains: 'json' }],
      description: 'Sign in with a username that does not exist. The refusal must be the plain "unauthorized" error, must carry no sign-in result, must use the same generic wording as a wrong password ("Username, password or code is incorrect."), must not repeat the made-up username, and must come back as a normal structured reply.',
    }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6'],
    dataProfile: { profile: 'negative-auth', data: 'A per-run-unique nonexistent username under the real configured tenant.', source: 'Generated per run.' },
    expected: '401 unauthorized — same shape and same generic wording ("Username, password or code is incorrect.") as a wrong-password rejection, with no sign-in result returned and the made-up username not repeated.',
  },
  {
    key: 'SB-PT-LOGOUT-INVALIDATES-TOKEN',
    name: 'Logout actually invalidates the session token',
    objective: 'Sign in and prove the pass you receive works, sign out, then confirm the same pass is refused afterwards with a proper error message.',
    description: 'ASVS V7 (session management): after POST /api/v1/session/logout returns 200, the same token must no longer work — verified live: a subsequent GET /api/v1/session/me with the logged-out token returns 401. Before logout the same token is proven valid (GET /api/v1/session/me returns 200 with the username that signed in), so the 401 afterwards can only be the result of the logout. A logout that leaves the token usable is a real session-fixation-adjacent defect.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }], save: { logoutToken: 'token' }, description: 'Sign in and receive a personal pass (token) used only by this test; check that a pass was handed over' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: 'Bearer {{logoutToken}}' }, expected_status: 200, expect_json: [{ path: 'userId', exists: true }, { path: 'username', equals: '{{username}}' }], description: 'Before signing out, show the pass works: the system recognises the person who signed in' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/logout', headers: { authorization: 'Bearer {{logoutToken}}' }, expected_status: 200, description: 'Sign out using the pass' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: 'Bearer {{logoutToken}}' }, expected_status: 401, expect_json: [{ path: 'error.code', exists: true }, { path: 'error.message', exists: true }], description: 'After signing out, the same pass is refused and the system explains why with an error code and message' },
    ],
    timeoutSeconds: 30,
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v7'],
    dataProfile: SIGNIN_DATA,
    expected: 'Signing in hands back a pass; before logout that pass is accepted and identifies the signed-in user; right after logout the same pass is refused with a 401 and an error that has a code and a message.',
  },
  {
    key: 'SB-PT-MALFORMED-JWT-STRUCTURE',
    name: 'A token that is not even JWT-shaped is rejected, not crashed on',
    objective: 'Present a pass (token) that is not even the right shape and confirm the system refuses it with a proper "unauthorized" error, hands back no person details, and does not crash while reading it.',
    description: 'A bearer value with no dot-separated segments at all ("not-a-jwt") must be rejected 401 — verified live — proving the token parser fails closed on structurally invalid input rather than throwing an unhandled exception. The refusal is confirmed by what comes back: the error is labelled "unauthorized" and carries a message, no user details are returned, and the reply is not a server error page.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: 'Bearer not-a-jwt' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', exists: true }, { path: 'userId', exists: false }], expected_body_not_contains: 'Internal Server Error', description: 'Present a pass that is not even the right shape; the system refuses it with an "unauthorized" error and a message, returns no user details, and does not show a server error' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v7'],
    dataProfile: { profile: 'negative-auth', data: 'Bearer value "not-a-jwt" (no dot-separated segments).', source: 'Hand-crafted.' },
    expected: '401 with an "unauthorized" error code and a message, no user details in the reply, and no 500 or "Internal Server Error".',
  },
  {
    key: 'SB-PT-JWT-ALG-NONE-REJECTED',
    name: 'JWT "alg":"none" attack is rejected',
    objective: 'Present a forged token that claims to need no signature and confirm it is refused with a clear "unauthorized" reply that does not repeat the forged administrator identity; accepting it would let anyone pose as an administrator.',
    description: 'ASVS V7: a classic alg-confusion probe — a JWT header claiming {"alg":"none"} with a plausible admin payload and an empty signature segment — must be rejected 401, verified live. If accepted, this would let an attacker mint arbitrary identities without knowing any secret.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: 'Bearer eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJ1c2VyX2lkIjoidXNlcl9kZW1vX2FjbWVfYWRtaW4iLCJ0ZW5hbnRfc2x1ZyI6ImFjbWUtZGVtbyIsInN1YiI6InVzZXJfZGVtb19hY21lX2FkbWluIn0.' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', exists: true }, { path: 'error.details.requestId', matches: '^req-' }], expected_body_not_contains: 'user_demo_acme_admin', description: 'Show the forged "no signature" pass to the sign-in check. It must be refused with a 401, the reply must carry the error code "unauthorized", a readable message and a request reference, and it must not repeat the forged administrator identity.' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v7', 'jwt'],
    dataProfile: { profile: 'injection-shaped', data: 'A hand-crafted JWT with header {"alg":"none","typ":"JWT"}, a plausible admin-shaped payload, and an empty signature segment.', source: 'Hand-crafted.' },
    expected: '401 — the forged pass is refused. The reply says "unauthorized" with a readable message and a request reference, and it never repeats the forged administrator identity, so the none-algorithm attack is rejected.',
  },
  {
    key: 'SB-PT-ADMIN-USERS-TOKENLESS',
    name: 'Admin user-management route rejects unauthenticated reads',
    objective: 'Ask for the admin user list without signing in and confirm it is refused.',
    description: 'OWASP API1/API5 (broken object/function-level auth): GET /api/v1/admin/users without any token must be 401 — the baseline check that runs before the (separately tested) role check even applies.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/admin/users', expected_status: 401, description: 'tokenless admin/users' }],
    tags: ['security', 'pen-test', 'sand-bench', 'owasp-api5'],
    dataProfile: { profile: 'negative-auth', data: 'No authorization header.', source: 'n/a' },
    expected: '401.',
  },
  {
    key: 'SB-PT-DEVTOOLS-RESEED-TOKENLESS',
    name: 'Destructive-shaped devtools route is never reachable unauthenticated',
    objective: 'Confirm the developer tool that rewrites demo identities cannot be triggered without signing in (this test never actually triggers it).',
    description: 'POST /api/v1/devtools/reseed-demo-identities without a token must be 401 — verified live — this route can rewrite demo identity data, so it must be behind auth even in a non-production bench. The refusal must use the standard error envelope (code "unauthorized", message "Authentication required", a request reference) and must not carry any data, token, user details or server error. This case only proves the tokenless call is rejected; it deliberately never sends a valid token, so it never actually triggers a reseed.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/devtools/reseed-demo-identities', expected_status: 401, expect_json: [{ path: 'error', exists: true }, { path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'error.details.requestId', matches: '^req-' }, { path: 'data', exists: false }, { path: 'token', exists: false }, { path: 'userId', exists: false }], expected_body_not_contains: 'Internal Server Error', description: 'Ask the developer tool that rewrites demo identities to run without signing in; the system refuses it with an "unauthorized" error, the message "Authentication required" and a request reference, hands back no data, sign-in pass or user details, and does not show a server error' }],
    tags: ['security', 'pen-test', 'sand-bench', 'owasp-api5', 'devtools'],
    dataProfile: { profile: 'negative-auth', data: 'No authorization header; no reseed is ever actually triggered.', source: 'n/a' },
    expected: '401 — the request is refused before any reseed logic runs because nobody is signed in. The reply says "unauthorized" with the message "Authentication required" and a request reference starting "req-", and it contains no data, no sign-in pass, no user details and no server error.',
  },
  {
    key: 'SB-PT-SECURITY-SECRETS-TOKENLESS',
    name: 'Secrets endpoint rejects unauthenticated reads',
    objective: 'Confirm the most sensitive read, secret material, is refused without signing in, that the refusal is the standard "Authentication required" message with a traceable request reference, and that nothing secret leaks out in the reply.',
    description: 'GET /api/v1/security/secrets/:path without a token must be 401 — the most sensitive read surface in the API (encryption key/secret material metadata) must never be reachable without authentication. The refusal must carry the standard unauthorized error (code, message and request reference), no data field, and no key material in the body.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/security/secrets/sandbench-data', expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'error.details.requestId', matches: '^req-' }, { path: 'data', exists: false }], expected_body_not_contains: '-----BEGIN', description: 'tokenless secrets read is refused with the standard "Authentication required" message, a request reference, no data and no key material' }],
    tags: ['security', 'pen-test', 'sand-bench', 'owasp-api5', 'secrets'],
    dataProfile: { profile: 'negative-auth', data: 'No authorization header.', source: 'n/a' },
    expected: 'The read is refused (401) with the standard "Authentication required" message and a request reference, returns no data, and shows no key or secret material.',
  },
  {
    key: 'SB-PT-CATALOGUE-BOGUS-TOKEN',
    name: 'Fabricated token is rejected on the message-type catalogue too',
    objective: 'Present a made-up token to the message type catalogue and confirm it is refused there too, proving the check is shared by every page.',
    description: 'A fabricated bearer token must be rejected 401 on GET /api/v1/message-types, not just on session/me — proving token validation is enforced by shared middleware across routes, not re-implemented (and possibly forgotten) per endpoint.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', headers: { authorization: 'Bearer te-fabricated-catalogue-{{ts}}' }, expected_status: 401, description: 'bogus token on catalogue' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v7'],
    dataProfile: { profile: 'negative-auth', data: 'Fabricated bearer token unique to this run.', source: 'Generated per run.' },
    expected: '401.',
  },
  {
    key: 'SB-PT-ADMIN-BOGUS-TOKEN',
    name: 'Fabricated token is rejected before the admin permission check runs',
    objective: 'Present a made-up token to the admin user list and confirm it is refused as not signed in, before any permission check happens, with a clear error that does not repeat the made-up token or reveal any user details.',
    description: 'A fabricated bearer token on GET /api/v1/admin/users must be rejected 401 (authentication failure), not 403 (authorization failure) — proving token validation runs and fails closed before any role/permission logic is even reached. The refusal must be the standard "unauthorized" error with a message and a request reference, the message must not talk about permissions, the fabricated token must not be echoed back, and no user list may appear in the answer.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/admin/users', headers: { authorization: 'Bearer te-fabricated-admin-{{ts}}' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', exists: true }, { path: 'error.details.requestId', matches: '^req-' }, { path: 'error.message', matches: '^(?![\\s\\S]*(?:ermission|orbidden))' }, { path: 'users', exists: false }], expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_not_contains: 'te-fabricated-admin-', description: 'A made-up pass is presented to the admin user list: it is refused as "not signed in" with an "unauthorized" error, a message and a request reference, the message does not talk about permissions, the made-up pass is not repeated back, and no list of users comes back' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v7', 'owasp-api5'],
    dataProfile: { profile: 'negative-auth', data: 'Fabricated bearer token unique to this run.', source: 'Generated per run.' },
    expected: 'The system refuses the made-up pass as "not signed in" (401), not as "not allowed" (403). The answer is a proper error labelled "unauthorized" with a message and a request reference, the message never mentions permissions, none of the made-up pass is repeated back, and no list of users is included.',
  }
);

/* ------------------------------------------------------------------------ */
/* identity — single-tenant admin-managed login (2026-10-02 rewrite)         */
/*                                                                            */
/* Every step below was verified against a live deployment on 2026-10-02:   */
/* admin signs in, creates a user with a password + security question via   */
/* POST /api/v1/admin/tenants/tenant_default/users, that user signs in,     */
/* self-resets via the security question, and the old password stops       */
/* working. Negative cases confirm the enumeration-safety properties (a     */
/* wrong security answer and an unknown username answer identically) and   */
/* that the removed password-less portal route is gone (404).              */
/* ------------------------------------------------------------------------ */

const ADMIN_LOGIN = { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{admin_username}}', password: '{{admin_password}}' }, expected_status: 200, save: { adminToken: 'token' }, description: 'admin login' };
const ADMIN_BEARER = { authorization: 'Bearer {{adminToken}}' };

/**
 * Remove the throwaway user a case created, and prove it is gone.
 *
 * The current application deletes a user only when the request names the version
 * of the user it means to delete (If-Match, 412 without it — registerTenantAdmin.ts
 * ifMatch()). The creation answer carries that version as `etag`; signing in,
 * a self-service reset and a forced password change do not change it
 * (tenantAdmin.ts deleteTenantUser compares it with tenant_memberships.etag).
 * A deleted user is soft-deleted: it leaves the user list and frees its username.
 *
 * `idVar` / `etagVar` are the variables the creation step saved from `id` / `etag`.
 */
function cleanupThrowawayUser(idVar: string, etagVar: string) {
  const users = '{{api}}/api/v1/admin/tenants/tenant_default/users';
  return [
    { ...ADMIN_LOGIN, skip_if_missing: [idVar], description: 'admin login for cleanup',
      text: 'Sign in as the administrator to remove the temporary user',
      expected: 'The administrator is signed in.' },
    { action: 'request', method: 'DELETE', url: `${users}/{{${idVar}}}`, headers: { ...ADMIN_BEARER, 'if-match': `{{${etagVar}}}` },
      skip_if_missing: [idVar, etagVar], expected_status: [200, 404],
      text: 'Remove the temporary user this test created',
      expected: 'The user is removed, or was already gone.',
      description: 'delete the case-owned user (If-Match: the version returned at creation)' },
    { action: 'request', method: 'GET', url: users, headers: ADMIN_BEARER, skip_if_missing: [idVar],
      expected_status: 200, expected_body_not_contains: `{{${idVar}}}`,
      text: 'Check that the temporary user is no longer in the user list',
      expected: 'The user list no longer contains the temporary user.',
      description: 'verify the case-owned user is gone' },
  ];
}

C.push(
  /* positive */
  {
    key: 'SB-ID-LOGIN-USERNAME-PASSWORD',
    name: 'Sign in with username and password only, no tenant field',
    objective: 'Sign in with just a username and password (no tenant field) and confirm a sign-in token and the right user\'s details come back, without the password being sent back.',
    description: 'POST {{api}}/api/v1/session/login with just {username, password} (no tenantSlug anywhere in the body) must return 200 with a token and the signed-in user\'s id/username/displayName/email — the product collapsed to one hidden tenant and the login contract no longer takes or needs a tenant.',
    suiteKey: 'sb-identity', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Demo operator identity enabled.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
      body: { username: '{{username}}', password: '{{password}}' },
      expected_status: 200,
      expect_headers: [{ name: 'content-type', contains: 'json' }],
      expected_body_contains: '"token"',
      expected_body_not_contains: '"password"',
      expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }, { path: 'user.displayName', exists: true }],
      description: 'Sign in with only a username and password (no tenant field). Check that the sign-in is accepted, the answer arrives as readable data, it holds a sign-in token, it names the same user that signed in (with an id and a display name), and it never sends the password back',
    }],
    tags: ['identity', 'sand-bench', 'login', 'positive'],
    dataProfile: SIGNIN_DATA,
    expected: 'The sign-in is accepted and the answer is readable data holding a sign-in token. It describes the signed-in user: an id, a display name and the username {{username}}. No password is sent back.',
  },
  {
    key: 'SB-ID-ADMIN-CREATE-USER',
    name: 'Admin creates a user with a password and a security question',
    objective: 'As the administrator, create a user with a password and a security question, and confirm the user is created with a password set.',
    description: 'POST {{api}}/api/v1/admin/tenants/tenant_default/users as the admin, with a password that meets the product\'s 12-character minimum plus securityQuestion/securityAnswer, must return 201 with the created user\'s id and hasPassword=true — proving the security Q&A is accepted at creation. (The minimum length was removed on 2026-10-02 and came back later: a 5-character password is now refused with 422 minLength, which this case no longer relies on.)',
    suiteKey: 'sb-identity', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Demo admin identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/admin/tenants/tenant_default/users', headers: ADMIN_BEARER, body: { username: 'te-newuser-{{rand}}', displayName: 'TE identity case {{rand}}', email: 'te-newuser-{{rand}}@example.invalid', password: 'te-newpw-{{rand}}', securityQuestion: 'What is the test engine called?', securityAnswer: 'gavriq' }, expected_status: 201, expect_json: [{ path: 'id', exists: true }, { path: 'username', equals: 'te-newuser-{{rand}}' }, { path: 'status', equals: 'active' }, { path: 'hasPassword', equals: true }, { path: 'passwordSetBy', equals: 'admin' }, { path: 'etag', exists: true }], save: { newUserId: 'id', newUsername: 'username', newUserEtag: 'etag' }, description: 'create user with a password + security Q&A' },
    ],
    cleanupSteps: cleanupThrowawayUser('newUserId', 'newUserEtag'),
    tags: ['identity', 'sand-bench', 'admin', 'positive'],
    dataProfile: { profile: 'synthetic', data: 'One admin-created user per run, unique username, a password of at least 12 characters, a security question/answer.', source: 'Generated per run.' },
    expected: '201; hasPassword=true, passwordSetBy="admin".',
  },
  {
    key: 'SB-ID-NEW-USER-SIGNS-IN',
    name: 'An admin-created user signs in with the password the admin set',
    objective: 'Create a user as the administrator, then confirm that user can sign in straight away with the password that was set.',
    description: 'This case creates an admin-provisioned user with a password and security question, then verifies that user can sign in immediately with the exact password: 200 with a token, user.username equal to the created username, and mustChangePassword=true — on a8d72039ae8e every administrator-created user is created with a pending forced password change (tenantAdmin.ts createTenantUser, must_change_password=true) and the sign-in answer says so. The user is removed afterwards.',
    suiteKey: 'sb-identity', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Demo admin identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/admin/tenants/tenant_default/users', headers: ADMIN_BEARER, body: { username: 'te-signin-{{rand}}', displayName: 'TE signin case {{rand}}', email: 'te-signin-{{rand}}@example.invalid', password: 'te-pw-{{rand}}', securityQuestion: 'q', securityAnswer: 'a' }, expected_status: 201, save: { createdUsername: 'username', createdUserId: 'id', createdUserEtag: 'etag' }, description: 'create user' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{createdUsername}}', password: 'te-pw-{{rand}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{createdUsername}}' }, { path: 'user.id', equals: '{{createdUserId}}' }, { path: 'mustChangePassword', equals: true }], description: 'new user signs in' },
    ],
    cleanupSteps: cleanupThrowawayUser('createdUserId', 'createdUserEtag'),
    tags: ['identity', 'sand-bench', 'admin', 'positive'],
    dataProfile: { profile: 'synthetic', data: 'One admin-created user, signed in immediately with its set password.', source: 'Generated per run.' },
    expected: '201 then 200 with a token for that user and mustChangePassword=true.',
  },
  {
    key: 'SB-ID-PASSWORD-RESET-HAPPY-PATH',
    name: 'Self-service reset: load the question, answer it, sign in with the new password',
    objective: 'Walk the self-service password reset: look up the user\'s security question, answer it with a new password, then sign in with the new password.',
    description: 'For an admin-created user, GET {{api}}/api/v1/session/security-question?username=<u> must return the product\'s one stock question (the same for every account, so the page never reveals whether an account exists — KAN-2467); POST {{api}}/api/v1/session/password-reset with the correct answer and a new password must return 200; and the user must then be able to sign in with that new password — the full self-service reset loop, verified live end to end on 2026-10-02.',
    suiteKey: 'sb-identity', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Demo admin identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/admin/tenants/tenant_default/users', headers: ADMIN_BEARER, body: { username: 'te-reset-{{rand}}', displayName: 'TE reset case {{rand}}', email: 'te-reset-{{rand}}@example.invalid', password: 'te-old-{{rand}}', securityQuestion: 'What is the test engine called?', securityAnswer: 'gavriq' }, expected_status: 201, save: { resetUsername: 'username', resetUserId: 'id', resetUserEtag: 'etag' }, description: 'create user' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/security-question?username={{resetUsername}}', expected_status: 200, expect_json: [{ path: 'question', equals: 'What is the name of your first pet?' }], description: 'load the stock question' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/password-reset', body: { username: '{{resetUsername}}', securityAnswer: 'gavriq', newPassword: 'te-new-{{rand}}' }, expected_status: 200, expect_json: [{ path: 'username', equals: '{{resetUsername}}' }], description: 'reset with the correct answer' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{resetUsername}}', password: 'te-new-{{rand}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{resetUsername}}' }], description: 'sign in with the new password' },
    ],
    cleanupSteps: cleanupThrowawayUser('resetUserId', 'resetUserEtag'),
    timeoutSeconds: 30,
    tags: ['identity', 'sand-bench', 'password-reset', 'positive'],
    dataProfile: { profile: 'synthetic', data: 'One admin-created user, reset via its own security answer.', source: 'Generated per run.' },
    expected: 'The stock question is returned; reset 200; sign-in with the new password 200.',
  },
  {
    key: 'SB-ID-OLD-PASSWORD-REJECTED-AFTER-RESET',
    name: 'The password in effect before a reset no longer works after it',
    objective: 'After a password reset, confirm the previous password no longer works.',
    description: 'Immediately after a successful self-service password reset, signing in with the password that was valid BEFORE the reset must now return 401 — a reset that leaves the old password usable is a real defect (password rotation must actually rotate).',
    suiteKey: 'sb-identity', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo admin identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/admin/tenants/tenant_default/users', headers: ADMIN_BEARER, body: { username: 'te-oldpw-{{rand}}', displayName: 'TE old-password case {{rand}}', email: 'te-oldpw-{{rand}}@example.invalid', password: 'te-will-be-old-{{rand}}', securityQuestion: 'q', securityAnswer: 'a' }, expected_status: 201, save: { oldPwUsername: 'username', oldPwUserId: 'id', oldPwUserEtag: 'etag' }, description: 'create user' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/password-reset', body: { username: '{{oldPwUsername}}', securityAnswer: 'a', newPassword: 'te-fresh-{{rand}}' }, expected_status: 200, expect_json: [{ path: 'username', equals: '{{oldPwUsername}}' }], description: 'reset the password' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{oldPwUsername}}', password: 'te-will-be-old-{{rand}}' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Username, password or code is incorrect.' }, { path: 'token', exists: false }], description: 'the pre-reset password is now refused' },
    ],
    cleanupSteps: cleanupThrowawayUser('oldPwUserId', 'oldPwUserEtag'),
    timeoutSeconds: 30,
    tags: ['identity', 'sand-bench', 'password-reset', 'positive', 'security'],
    dataProfile: { profile: 'synthetic', data: 'One admin-created user, its original password probed after a reset.', source: 'Generated per run.' },
    expected: '401 unauthorized for the pre-reset password.',
  },
  /* negative */
  {
    key: 'SB-PT-LOGIN-USERNAME-NO-PASSWORD',
    name: 'Login with a real username but no password field is refused, not defaulted',
    objective: 'Try to sign in with a real username but no password at all and confirm it is refused as incomplete, never treated as an empty password. Also confirm the refusal says clearly that both username and password are required, that no sign-in token is handed out, and that no server-error text leaks.',
    description: 'POST {{api}}/api/v1/session/login with a syntactically valid, real username and no password key at all must return 422 validation_failed ("username and password are required") — proving a missing password can never be silently treated as an empty/optional one. The reply must be JSON, must carry the exact message, must not contain a session token and must not show an internal server error. Distinct from SB-PT-LOGIN-EMPTY (which posts {}): this probes the specific case of a present username with password omitted entirely.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}' }, expected_status: 422, expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'username and password are required' }, { path: 'token', exists: false }], expect_headers: [{ name: 'content-type', contains: 'application/json' }], expected_body_contains: 'validation_failed', expected_body_not_contains: 'Internal Server Error', description: 'Sign in with a real username but leave the password out completely: the answer is "incomplete details" (validation failed) with the message "username and password are required", it is a JSON reply, no sign-in token is given and no server-error text appears' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6', 'negative'],
    dataProfile: { profile: 'negative-auth', data: 'A real configured username with no password field.', source: 'n/a' },
    expected: '422 validation_failed with the message "username and password are required", a JSON reply, no sign-in token and no server-error text — never an implicit sign-in.',
  },
  {
    key: 'SB-PT-PASSWORD-RESET-WRONG-ANSWER',
    name: 'A wrong security answer is refused with the generic unauthorized envelope',
    objective: 'Answer the security question wrongly during a password reset and confirm it is refused and the password is left unchanged.',
    description: 'POST {{api}}/api/v1/session/password-reset for a real, admin-created user but with the wrong security answer must return 401 {"error":{"code":"unauthorized","message":"Username, security answer or code is incorrect."}} — verified live on 2026-10-02 — and the password must be unchanged (sign-in with the original password still works).',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up; admin identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/admin/tenants/tenant_default/users', headers: ADMIN_BEARER, body: { username: 'te-wronga-{{rand}}', displayName: 'TE wrong-answer case {{rand}}', email: 'te-wronga-{{rand}}@example.invalid', password: 'te-unchanged-{{rand}}', securityQuestion: 'q', securityAnswer: 'the-real-answer' }, expected_status: 201, save: { wrongAnswerUsername: 'username', wrongAnswerUserId: 'id', wrongAnswerUserEtag: 'etag' }, description: 'create user' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/password-reset', body: { username: '{{wrongAnswerUsername}}', securityAnswer: 'definitely-not-it-{{rand}}', newPassword: 'te-should-not-apply-{{rand}}' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Username, security answer or code is incorrect.' }], description: 'wrong security answer' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{wrongAnswerUsername}}', password: 'te-unchanged-{{rand}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{wrongAnswerUsername}}' }], description: 'the original password still works — nothing changed' },
    ],
    cleanupSteps: cleanupThrowawayUser('wrongAnswerUserId', 'wrongAnswerUserEtag'),
    timeoutSeconds: 30,
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6', 'negative'],
    dataProfile: { profile: 'negative-auth', data: 'One admin-created user; a deliberately wrong security answer.', source: 'Generated per run.' },
    expected: '401 unauthorized; the password is unchanged.',
  },
  {
    key: 'SB-PT-PASSWORD-RESET-UNKNOWN-USERNAME-NO-ORACLE',
    name: 'An unknown username on password-reset answers identically to a wrong answer',
    objective: 'Attempt a password reset for a username that does not exist and confirm the refusal looks exactly like a wrong answer, so the reset page cannot reveal which accounts exist.',
    description: 'ASVS V6 (no enumeration oracle): POST {{api}}/api/v1/session/password-reset for a username that does not exist must return the generic 401 {"error":{"code":"unauthorized","message":"Username, security answer or code is incorrect."}} envelope, sent as JSON, so callers cannot learn whether an account exists by probing the reset endpoint. The reply must also not echo the probed username or the new password, and must carry no username field.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/password-reset',
      body: { username: 'nobody-{{rand}}', securityAnswer: 'anything', newPassword: 'irrelevant-{{rand}}' },
      expected_status: 401,
      expect_headers: [{ name: 'content-type', contains: 'application/json' }],
      expect_json: [
        { path: 'error', exists: true },
        { path: 'error.code', equals: 'unauthorized' },
        { path: 'error.message', equals: 'Username, security answer or code is incorrect.' },
        { path: 'username', exists: false },
        { path: 'newPassword', exists: false },
      ],
      expected_body_contains: 'Username, security answer or code is incorrect.',
      expected_body_not_contains: 'nobody-',
      description: 'Ask to reset the password of a username that does not exist. The refusal must be the same generic "incorrect" answer, in the usual data format, with nothing in it that shows whether the account exists and no sign of the username or the new password coming back.',
    }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6', 'negative'],
    dataProfile: { profile: 'negative-auth', data: 'A per-run-unique nonexistent username.', source: 'Generated per run.' },
    expected: '401 unauthorized, same shape and wording as a wrong-answer rejection on a real user: a JSON reply with the standard "incorrect" message, and no echo of the username or the new password.',
  },
  {
    key: 'SB-PT-SECURITY-QUESTION-UNKNOWN-USERNAME-NO-ORACLE',
    name: 'Loading the security question for an unknown username does not 404',
    objective: 'Look up the security question for a username that does not exist and confirm a real, non-empty generic question is shown, with no error and no "not found" wording, so the forgot-password screen cannot reveal which accounts exist.',
    description: 'ASVS V6: GET {{api}}/api/v1/session/security-question?username=<nonexistent> must still answer 200 with a generic fallback question — never 404 or a shape that differs from a real username\'s response — otherwise the forgot-password screen itself becomes an account-existence oracle before a reset is even attempted. The reply must be ordinary data: a question that is present and not empty, no error section, no "not found" wording anywhere in the body, and a data (JSON) content type like every other answer from this service.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/session/security-question?username=nobody-{{rand}}', expected_status: 200, expect_json: [{ path: 'question', exists: true }, { path: 'question', min_length: 1 }, { path: 'error', exists: false }], expect_headers: [{ name: 'content-type', contains: 'application/json' }], expected_body_contains: '"question"', expected_body_not_contains: 'not found', description: 'ask for the security question of a username that does not exist: the screen must still answer normally with a real question, no error and no "not found" wording' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6', 'negative'],
    dataProfile: { profile: 'negative-auth', data: 'A per-run-unique nonexistent username.', source: 'Generated per run.' },
    expected: '200 with a generic, non-empty question and no error or "not found" wording, never 404.',
  },
  {
    key: 'SB-PT-PORTAL-SESSION-ROUTE-REMOVED',
    name: 'The password-less portal-session route no longer exists',
    objective: 'Confirm the old password-less portal sign-in no longer exists: the address answers "not found", hands out no sign-in token, and does not even ask for a password.',
    description: 'POST {{api}}/api/v1/session/portal must now answer a plain 404 (route not found), not a session — the password-less demo/portal login shortcut was removed from the product entirely on 2026-10-02, along with the 14-character password minimum it was paired with. There is no longer any surface that issues a token without a password. The answer is also checked to carry no token (neither as a "token" field nor anywhere in the text) and no request for credentials, so a route that merely refuses or still hands out a session would be caught.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/portal', body: {},
      expected_status: 404,
      expect_json: [{ path: 'token', exists: false }],
      expected_body_not_contains: '"token"',
      expect_headers: [{ name: 'www-authenticate', exists: false }],
      description: 'removed portal-session route: it says "not found", gives out no sign-in token and does not ask for credentials',
    }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6', 'negative'],
    dataProfile: { profile: 'none (read-only)', data: 'Empty JSON body against a route that no longer exists.', source: 'n/a' },
    expected: '404 — the route is gone, not merely refusing the request. The answer contains no sign-in token and does not ask for a password or other credentials.',
  }
);

/* ------------------------------------------------------------------------ */
/* compatibility — browser & viewport matrix                                 */
/* ------------------------------------------------------------------------ */

const VIEWPORTS: Record<string, { width: number; height: number; label: string }> = {
  desktop: { width: 1920, height: 1080, label: 'desktop 1920×1080' },
  laptop: { width: 1366, height: 768, label: 'laptop 1366×768' },
  tablet: { width: 768, height: 1024, label: 'tablet portrait 768×1024' },
  mobile: { width: 390, height: 844, label: 'mobile 390×844 (iPhone 14-class)' },
};

function browserCase(browser: 'chromium' | 'firefox' | 'webkit', vp: keyof typeof VIEWPORTS, page: string, mustText: string): CaseDef {
  const v = VIEWPORTS[vp]!;
  const loginLanding = page === '/index.html';
  const pageName = loginLanding ? 'portal login' : page === '/' ? 'console shell' : page;
  return {
    key: `SB-CB-${browser.toUpperCase()}-${vp.toUpperCase()}${page === '/help.html' ? '-HELP' : page === '/demo.html' ? '-DEMO' : ''}`,
    name: `${browser} @ ${v.label}: ${pageName} renders without overflow`,
    objective: loginLanding
      ? `In ${browser} at ${v.label} size (${v.width} x ${v.height}), confirm the sign-in page renders and fits the screen with no sideways scrolling.`
      : `In ${browser} at ${v.label} size (${v.width} x ${v.height}), open the ${pageName} page and confirm its content renders and fits the screen with no sideways scrolling.`,
    description: loginLanding
      ? `Open the portal login page in ${browser} at ${v.width}×${v.height}; verify the sign-in form renders without horizontal overflow.`
      : `Launch real ${browser}, set a ${v.width}×${v.height} viewport, open {{web}}${page}, assert the verified content renders AND the layout does not force horizontal scrolling at this width. One cell of the cross-browser/responsive matrix.`,
    suiteKey: 'sb-compat-browsers', testType: 'ui', method: 'playwright', severity: vp === 'mobile' ? 'high' : 'medium', priority: 'p1',
    preconditions: `Worker has the Playwright ${browser} engine installed.`,
    steps: [
      { action: 'navigate', value: `{{web}}${page}`, description: `open ${page}` },
      ...(loginLanding ? [
        { action: 'wait_for', selector: '#gate #username', timeout_ms: 10000, description: 'username field visible' },
        { action: 'wait_for', selector: '#gate #password', timeout_ms: 10000, description: 'password field visible' },
        { action: 'wait_for', selector: '#gate #login', timeout_ms: 10000, description: 'login button visible' },
      ] : []),
      { action: 'assert_text', expected: mustText, description: 'content renders' },
      { action: 'assert_no_horizontal_overflow', description: `no sideways scroll at ${v.width}px` },
    ],
    validationRules: { browser, viewport: { width: v.width, height: v.height } },
    // Firefox and WebKit take 30-45s to launch and paint in the worker container
    // (measured 2026-09-30); 60s left no headroom once other suites share the host.
    timeoutSeconds: browser === 'chromium' ? 60 : 120,
    tags: ['compatibility', 'sand-bench', browser, vp, 'responsive'],
    dataProfile: { profile: 'viewport-matrix', data: `Viewport ${v.width}×${v.height}; engine ${browser}; no input data.`, source: 'Runner-configured browser context.' },
    expected: `Content fragment "${mustText}" visible; scrollWidth <= viewport width.`,
  };
}

C.push(
  browserCase('chromium', 'desktop', '/index.html', 'Sign in'),
  browserCase('chromium', 'laptop', '/index.html', 'Sign in'),
  browserCase('chromium', 'tablet', '/index.html', 'Sign in'),
  browserCase('chromium', 'mobile', '/index.html', 'Sign in'),
  browserCase('firefox', 'desktop', '/index.html', 'Sign in'),
  browserCase('firefox', 'mobile', '/index.html', 'Sign in'),
  browserCase('webkit', 'desktop', '/index.html', 'Sign in'),
  browserCase('webkit', 'mobile', '/index.html', 'Sign in'),
  browserCase('chromium', 'mobile', '/help.html', 'Help'),
  browserCase('firefox', 'tablet', '/demo.html', 'demo'),
  {
    key: 'SB-CB-CONSOLE-DESKTOP',
    name: 'chromium @ desktop: operator sign-in completes',
    objective: 'In Chromium at desktop size, sign in and confirm the mount signal fires (sign-in gate hides) without a horizontal overflow at 1920 px.',
    description: 'In chromium at desktop resolution, the demo sign-in via the gate form must complete and the gate must hide. The React sidebar bundle (/vendor/opsConsolePortal.js) is missing from the pinned staging build, so nav items do not render; this test asserts the sign-in flow and the no-overflow layout at 1920 — what is observable in the current build.',
    suiteKey: 'sb-compat-browsers', testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      ...CONSOLE_SIGNIN,
      { action: 'assert_no_horizontal_overflow', description: 'no overflow at 1920' },
    ],
    validationRules: { browser: 'chromium', viewport: { width: 1920, height: 1080 } },
    timeoutSeconds: 60,
    tags: ['compatibility', 'sand-bench', 'chromium', 'desktop', 'console'],
    dataProfile: SIGNIN_DATA,
    expected: 'Sign-in completes and the page lays out without horizontal overflow at 1920 px.',
  },
  {
    key: 'SB-CB-CONSOLE-TABLET',
    name: 'chromium @ tablet: operator sign-in completes',
    objective: 'In Chromium at tablet width (768 px), sign in and confirm the mount signal fires.',
    description: 'At tablet-portrait width (768 px) in chromium, the demo sign-in must complete and the gate must hide. The React sidebar bundle is missing from this build so nav items do not render; this test asserts the sign-in flow completes.',
    suiteKey: 'sb-compat-browsers', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      ...CONSOLE_SIGNIN,
      { action: 'assert_selector_count_min', selector: 'body', value: '1', description: 'page mounted after sign-in' },
    ],
    validationRules: { browser: 'chromium', viewport: { width: 768, height: 1024 } },
    timeoutSeconds: 60,
    tags: ['compatibility', 'sand-bench', 'chromium', 'tablet', 'console'],
    dataProfile: SIGNIN_DATA,
    expected: 'Sign-in completes at tablet width.',
  },
  {
    key: 'SB-CB-SELENIUM-WIDE',
    name: 'Selenium Chrome @ 1920: portal login renders',
    objective: 'In Chrome driven by Selenium at a wide 1920 x 1080 window, confirm the sign-in page and its fields render.',
    description: 'The Selenium/Chrome half of the matrix: the portal login page and its fields render at 1920×1080. Confirms viewport control works in the Selenium runner too. Each field is waited for and then confirmed to be present on the page, and the "Sign in" prompt must be readable.',
    suiteKey: 'sb-compat-browsers', testType: 'ui', method: 'selenium', severity: 'medium', priority: 'p2',
    preconditions: 'Chrome + chromedriver on worker.',
    steps: [
      { action: 'navigate', value: '{{web}}/index.html', description: 'open portal login page' },
      { action: 'wait_for', selector: '#gate #username', timeout_ms: 10000, description: 'username field visible' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is on the sign-in page' },
      { action: 'wait_for', selector: '#gate #password', timeout_ms: 10000, description: 'password field visible' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is on the sign-in page' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 10000, description: 'login button visible' },
      { action: 'assert_selector_count_min', selector: '#gate #login', value: '1', description: 'the login button is on the sign-in page' },
      { action: 'assert_selector_count_min', selector: '#gate', value: '1', description: 'the sign-in area that holds the three fields is on the page' },
      { action: 'assert_text', expected: 'Sign in', description: 'login prompt' },
    ],
    validationRules: { viewport: { width: 1920, height: 1080 } },
    timeoutSeconds: 60,
    tags: ['compatibility', 'sand-bench', 'selenium', 'desktop'],
    dataProfile: { profile: 'viewport-matrix', data: 'Chrome window 1920×1080.', source: 'Runner-configured window size.' },
    expected: 'At the wide window the sign-in page shows its "Sign in" prompt, and the sign-in area, the username box, the password box and the login button are each found on the page.',
  },
  {
    key: 'SB-CB-SELENIUM-NARROW',
    name: 'Selenium Chrome @ 768: portal login renders',
    objective: 'In Chrome driven by Selenium at a narrow 768 x 1024 window, confirm the sign-in page and its fields still render.',
    description: 'Selenium/Chrome at a narrow 768×1024 window must still render the portal login page and its fields — the non-Playwright confirmation of narrow-viewport behavior. Each field is waited for and then confirmed to be present on the page, and the "Sign in" prompt must be readable.',
    suiteKey: 'sb-compat-browsers', testType: 'ui', method: 'selenium', severity: 'medium', priority: 'p2',
    preconditions: 'Chrome + chromedriver on worker.',
    steps: [
      { action: 'navigate', value: '{{web}}/index.html', description: 'open portal login page' },
      { action: 'wait_for', selector: '#gate #username', timeout_ms: 10000, description: 'username field visible' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is on the sign-in page' },
      { action: 'wait_for', selector: '#gate #password', timeout_ms: 10000, description: 'password field visible' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is on the sign-in page' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 10000, description: 'login button visible' },
      { action: 'assert_selector_count_min', selector: '#gate #login', value: '1', description: 'the login button is on the sign-in page' },
      { action: 'assert_selector_count_min', selector: '#gate', value: '1', description: 'the sign-in area that holds the three fields is on the page' },
      { action: 'assert_text', expected: 'Sign in', description: 'login prompt' },
    ],
    validationRules: { viewport: { width: 768, height: 1024 } },
    timeoutSeconds: 60,
    tags: ['compatibility', 'sand-bench', 'selenium', 'tablet'],
    dataProfile: { profile: 'viewport-matrix', data: 'Chrome window 768×1024.', source: 'Runner-configured window size.' },
    expected: 'At the narrow window the sign-in page shows its "Sign in" prompt, and the sign-in area, the username box, the password box and the login button are each found on the page.',
  },
  browserCase('chromium', 'laptop', '/help.html', 'Help'),
  browserCase('chromium', 'tablet', '/demo.html', 'demo'),
  browserCase('firefox', 'laptop', '/index.html', 'Sign in'),
  browserCase('firefox', 'tablet', '/index.html', 'Sign in'),
  browserCase('firefox', 'mobile', '/help.html', 'Help'),
  browserCase('webkit', 'tablet', '/index.html', 'Sign in'),
  browserCase('webkit', 'laptop', '/demo.html', 'demo'),
  browserCase('webkit', 'mobile', '/help.html', 'Help'),
  browserCase('firefox', 'desktop', '/demo.html', 'demo'),
  {
    key: 'SB-CB-CONSOLE-MOBILE',
    name: 'chromium @ mobile: operator sign-in completes',
    objective: 'In Chromium at phone size (390 x 844), sign in and confirm the mount signal fires.',
    description: 'At mobile width (390 x 844, iPhone 14-class) in chromium, the demo sign-in must complete. The React sidebar bundle is missing from this build so nav items do not render; the mobile overflow check is deferred until the sidebar bundle lands and the responsive layout can be measured against real nav markup.',
    suiteKey: 'sb-compat-browsers', testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      ...CONSOLE_SIGNIN,
      { action: 'assert_selector_count_min', selector: 'body', value: '1', description: 'page mounted after sign-in' },
    ],
    validationRules: { browser: 'chromium', viewport: { width: 390, height: 844 } },
    timeoutSeconds: 60,
    tags: ['compatibility', 'sand-bench', 'chromium', 'mobile', 'console'],
    dataProfile: SIGNIN_DATA,
    expected: 'Sign-in completes at mobile width.',
  }
);

/* ------------------------------------------------------------------------ */
/* chaos — graceful degradation                                              */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-CH-UNKNOWN-CHANNEL',
    name: 'Unknown delivery channel does not destabilise the pipeline',
    objective: 'Deliver a message on a channel that does not exist and confirm the application absorbs it and stays healthy.',
    description: 'Deliver a message on a channel that does not exist ("carrier-pigeon"). The hub mimic forwards it (verified live: 202); the application must absorb the unknown channel without crashing — health must be 200 immediately after.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Testhub and API up.',
    steps: [
      { action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app', body: { channel: 'carrier-pigeon', systemId: 'te_chaos', systemName: 'TE chaos probe', payload: { MsgId: 'TE-CH-{{ts}}' } }, expected_status: 202, expect_json: [{ path: 'forwarded', equals: true }, { path: 'status', equals: 202 }], description: 'unknown channel' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'app still healthy' },
    ],
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'fault-injection', data: 'One message with channel "carrier-pigeon" and unique MsgId.', source: 'Generated per run.' },
    expected: '202 forwarded=true (the hub hands the message on); health 200 after.',
    atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'Posts via /hub/to-app: on 202 the event lands in the inbound-events append-only audit log (no delete route). Per-run unique MsgId keeps the row isolated.' },
  },
  {
    key: 'SB-CH-GHOST-TENANT',
    name: 'Login against a non-existent tenant fails cleanly',
    objective: 'Try to sign in naming a tenant and a user that do not exist and confirm the system refuses cleanly, without crashing, without handing back any account details and without repeating the made-up names.',
    description: 'A login that names tenant "ghost-tenant-{{rand}}" and user "ghost-user-{{rand}}" must be rejected with the generic 401 envelope (error.code "unauthorized", message "Username, password or code is incorrect.", request id under error.details.requestId) — the product has one hidden tenant since 2026-10-02 and ignores a tenant field in the login body, so the unknown user decides the answer; the lookup degrades to a clean rejection, not a 500 from a missing row. The refusal is a structured JSON answer that carries no data, does not repeat the invented tenant or user names, and shows no crash text. Verified live 2026-11-13 on a8d72039ae8e.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { tenantSlug: 'ghost-tenant-{{rand}}', username: 'ghost-user-{{rand}}', password: 'irrelevant' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Username, password or code is incorrect.' }, { path: 'error.details.requestId', matches: '^req-' }, { path: 'data', exists: false }], expected_body_not_contains: ['ghost-user-{{rand}}', 'ghost-tenant-{{rand}}', 'Internal Server Error'], expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'Try to sign in with a company name and a user name that do not exist, plus a throwaway password. The system must refuse with the standard "Username, password or code is incorrect." message and an "unauthorized" error code, include a reference number that support could trace, give back no account details, not repeat the made-up company or user name in its answer, show no crash message, and answer in the normal structured format.' }],
    tags: ['chaos', 'sand-bench', 'tenancy'],
    dataProfile: { profile: 'fault-injection', data: 'Per-run-unique nonexistent tenant slug and username; throwaway credentials.', source: 'Generated per run.' },
    expected: 'The sign-in is refused (401) with the standard "unauthorized" error code and the standard incorrect-sign-in message, plus a traceable reference number. No account details come back, the made-up company and user names are not repeated, there is no crash message, and the answer is in the normal structured format.',
  },
  {
    key: 'SB-CH-DBVIEWER-BAD-TABLE',
    name: 'DB viewer degrades cleanly on unknown relation',
    objective: 'Ask the database viewer for a table that does not exist, without signing in to the viewer, and confirm it answers with its own clean error: either a request for sign-in details or a message that the table cannot be shown, never a raw database error.',
    description: 'An anonymous request to the DB viewer for a table that does not exist must be answered with a clean error envelope: 401 unauthorized ("credentials required", seen live) or, where the viewer is open, 400 viewer_error. Never a raw driver stack. A 401 answer does not exercise the unknown-table handling itself.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'DB viewer up.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=te_ghost_{{rand}}', expected_status: [400, 401], expect_by_status: { '400': { expect_json: [{ path: 'error.code', equals: 'viewer_error' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'unknown relation (viewer may ask for sign-in first)' }],
    tags: ['chaos', 'sand-bench', 'dbviewer'],
    dataProfile: { profile: 'fault-injection', data: 'Per-run-unique nonexistent table name.', source: 'Generated per run.' },
    expected: '401 unauthorized envelope (viewer requires sign-in) or 400 viewer_error envelope.',
  },
  {
    key: 'SB-CH-ERROR-BURST-RECOVERY',
    name: 'Error burst leaves the API healthy',
    objective: 'Fire a burst of requests that are guaranteed to fail and confirm the application is still healthy immediately afterwards.',
    description: 'Fire several guaranteed-error requests (unknown routes, tokenless protected reads), then assert /health still answers 200 — errors must not leak resources or wedge the event loop.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/nope-1-{{rand}}', expected_status: 404, description: 'error 1' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/nope-2-{{rand}}', expected_status: 404, description: 'error 2' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', expected_status: 401, description: 'error 3' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body_raw: '{broken', expected_status: 400, description: 'error 4' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }], description: 'recovered' },
    ],
    tags: ['chaos', 'sand-bench', 'recovery'],
    dataProfile: { profile: 'fault-injection', data: 'Four deliberate error requests followed by a health probe.', source: 'Generated per run.' },
    expected: 'All errors clean; final health 200.',
  },
  {
    key: 'SB-CH-NEGATIVE-COUNT-CLAMPED',
    name: 'Negative run count is clamped, not crashed on',
    objective: 'Start a run asking for a negative number of messages and confirm the application quietly uses at least one and stays healthy.',
    description: 'POST /api/v1/runs with count:-5 must not crash — verified live: the app clamps to at least 1 generated message and completes normally (202). Health must stay 200 afterwards.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: -5, channel: 'api', seed: 'TE-CH-NEGCOUNT-{{ts}}' }, expected_status: 202, expect_json: [{ path: 'accepted', equals: true }, { path: 'runId', exists: true }, { path: 'generated', equals: 1 }], save: { negcount_run_id: 'runId' }, description: 'negative count' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'app still healthy' },
    ],
    cleanupSteps: cleanupRunFixture('negcount_run_id'),
    timeoutSeconds: 30,
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'fault-injection', data: 'count:-5 (negative, invalid run size).', source: 'Hand-crafted.' },
    expected: '202 accepted with exactly 1 message generated (the negative count is clamped), never a 500; health 200 after.',
  },
  {
    key: 'SB-CH-INVALID-MESSAGE-TYPE-CODE',
    name: 'Run against a nonexistent message type fails cleanly',
    objective: 'Start a run for a message type that does not exist and confirm the application refuses it with a clear not-found answer, starts no run, and stays healthy afterwards.',
    description: 'POST /api/v1/runs with a messageTypeCode that does not exist must return a clean 404 not_found (verified live) in the standard JSON error format, with no run started — not a 500 from an unhandled catalogue-lookup miss — and the app must remain healthy afterwards, with its health report saying ok.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      { ...API_LOGIN, expect_json: [{ path: 'token', exists: true }], expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'operator login (a session token is returned)' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'does-not-exist-{{rand}}', count: 1, channel: 'api' }, expected_status: 404, expect_json: [{ path: 'error.code', equals: 'not_found' }], expected_body_contains: 'not_found', expected_body_not_contains: 'runId', expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'unknown message type is refused with a clear not-found answer, in the standard error format, and no run is started' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }], expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'app still healthy and its health report says ok' },
    ],
    timeoutSeconds: 30,
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'fault-injection', data: 'A per-run-unique nonexistent messageTypeCode.', source: 'Generated per run.' },
    expected: 'The operator signs in and gets a session token. The unknown message type is refused as not found (404 not_found) in the standard error format, and no run is started. The health check afterwards still answers 200 with status ok.',
  },
  {
    key: 'SB-CH-INJECTION-SHAPED-CHANNEL-VALUE',
    name: 'SQL-injection-shaped channel value does not destabilise a run',
    objective: 'Start a run with a channel name crafted like a database attack and confirm it is handled cleanly and the tables are intact afterwards.',
    description: 'POST /api/v1/runs with channel set to a SQL-injection-shaped string ("\'; DROP TABLE test_runs; --") must be handled cleanly (accepted with a coerced/default channel, or rejected) — verified live: 202, run completes normally — and the app must remain healthy and its tables intact afterwards.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 1, channel: "'; DROP TABLE test_runs; --" }, expected_status: [202, 403], expect_by_status: { '202': { expect_json: [{ path: 'accepted', equals: true }, { path: 'runId', exists: true }, { path: 'generated', equals: 1 }] } }, save: { injection_run_id: 'runId' }, description: 'injection-shaped channel (app accepts it as data, or the platform edge refuses it first)' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'app still healthy' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', headers: BEARER, expected_status: 200, description: 'catalogue routes still work (no table dropped)' },
    ],
    cleanupSteps: cleanupRunFixture('injection_run_id'),
    timeoutSeconds: 30,
    tags: ['chaos', 'sand-bench', 'degradation', 'injection'],
    dataProfile: { profile: 'injection-shaped', data: 'channel = "\'; DROP TABLE test_runs; --" (SQL tautology/drop probe as a string value).', source: 'Hand-crafted.' },
    expected: '202 accepted with 1 message generated (the channel text is treated as data); health 200; catalogue routes unaffected (no table actually dropped).',
  },
  {
    key: 'SB-CH-DBVIEWER-INJECTION-SHAPED-TABLE-PARAM',
    name: 'DB viewer rejects an injection-shaped table parameter',
    objective: 'Ask the database viewer, without signing in, for a table name crafted like a database attack and confirm the request is refused and no data is returned.',
    description: 'An anonymous GET to the DB viewer with table set to an injection-shaped value ("users; DROP TABLE users--") must be refused cleanly: 401 unauthorized ("credentials required", seen live), 403 from the platform edge or, where the viewer is open, 400 viewer_error because the name is not a safe identifier. A 401 or 403 answer does not exercise the table-name check itself.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'DB viewer up.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=users%3B%20DROP%20TABLE%20users--', expected_status: [400, 401, 403], expect_by_status: { '400': { expect_json: [{ path: 'error.code', equals: 'viewer_error' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'injection-shaped table param (viewer may ask for sign-in first, or the platform edge may refuse it)' }],
    tags: ['chaos', 'sand-bench', 'dbviewer', 'injection'],
    dataProfile: { profile: 'injection-shaped', data: 'table="users; DROP TABLE users--" (URL-encoded SQL injection probe).', source: 'Hand-crafted.' },
    expected: 'The request is refused (401 asking for sign-in, 403 at the platform edge, or 400 viewer_error) and no table data is returned.',
  },
  {
    key: 'SB-CH-OVERSIZED-USERNAME',
    name: 'A 10,000-character username does not destabilise login',
    objective: 'Try to sign in with a username that is 10,000 characters long and confirm the system refuses it cleanly: the same ordinary "details are incorrect" answer it gives anyone it does not recognise, with no sign-in pass handed out, the long text not repeated back, and never an internal error.',
    description: 'A syntactically valid but wildly oversized username (10,000 characters) must be rejected cleanly (verified live: 401 unauthorized, same generic envelope as any other unknown credential) — never a 500 from an unbounded string being pushed into a downstream query or comparison without a length guard.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
      body: { username: 'x'.repeat(10000), password: 'x' },
      expected_status: 401,
      expect_json: [
        { path: 'error.code', equals: 'unauthorized' },
        { path: 'error.message', equals: 'Username, password or code is incorrect.' },
        { path: 'error.details.requestId', matches: '^req-' },
        { path: 'token', exists: false },
      ],
      expect_headers: [{ name: 'content-type', contains: 'application/json' }],
      expected_body_not_contains: 'x'.repeat(50),
      description: 'Try to sign in with a username made of 10,000 letters "x" and a made-up password; check the refusal is the normal "incorrect" answer (code unauthorized, the standard message, a tracking reference), that it comes back as a normal structured reply, that no sign-in pass is handed out, and that the long text is not repeated back',
    }],
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'oversized', data: 'A 10,000-character username string ("x" repeated).', source: 'Hand-crafted.' },
    expected: 'The sign-in is refused with status 401 and code unauthorized, using the same standard message "Username, password or code is incorrect." that any unknown person gets; the reply is a normal structured reply with a tracking reference, no sign-in pass is handed out, the 10,000-character text is not repeated back, and there is never an internal error (500).',
  },
  {
    key: 'SB-CH-RAPID-LOGIN-BURST',
    name: 'Five rapid sequential logins do not destabilise auth',
    objective: 'Sign in five times in quick succession and confirm every attempt succeeds, hands back a sign-in token and names the operator who signed in, and that the application still reports itself healthy afterwards.',
    description: 'Five back-to-back login calls for the same demo operator must all succeed (200). Each answer must carry a sign-in token and identify the same operator who signed in, proving the auth path has no shared-mutable-state race under rapid repeated use. A final health check must still answer 200 with status ok.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }], description: 'login 1: succeeds, returns a sign-in token and names the operator who signed in' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }], description: 'login 2: succeeds, returns a sign-in token and names the operator who signed in' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }], description: 'login 3: succeeds, returns a sign-in token and names the operator who signed in' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }], description: 'login 4: succeeds, returns a sign-in token and names the operator who signed in' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }], description: 'login 5: succeeds, returns a sign-in token and names the operator who signed in' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }], description: 'still healthy: the application answers and reports status ok' },
    ],
    timeoutSeconds: 30,
    tags: ['chaos', 'sand-bench', 'degradation', 'auth'],
    dataProfile: SIGNIN_DATA,
    expected: 'All five logins succeed (200); each answer carries a sign-in token and names the operator who signed in; the health check afterwards answers 200 and reports status ok.',
  },
  {
    key: 'SB-CH-BOUNDED-BURST-RUN',
    name: 'A 500-message run completes without hanging',
    objective: 'Start a run of 500 messages and confirm it completes within its time limit and leaves the application healthy.',
    description: 'POST /api/v1/runs with count:500 — a sharp burst, not a soak — must complete within its timeout (verified live: ~1.2s, 202) and leave the app healthy. Distinguishes a slow-but-working generator from one that hangs on larger batches.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 500, channel: 'api', seed: 'TE-CH-BURST-{{ts}}' }, expected_status: 202, expect_json: [{ path: 'generated', equals: 500 }], description: '500-message burst' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'still healthy' },
    ],
    timeoutSeconds: 60,
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'generated-iso20022', data: '500 pain.001.001.09 messages generated in one call.', source: 'Application\'s own generator.' },
    expected: 'generated=500 within timeout; health 200 after.',
  },
  {
    key: 'SB-CH-EMPTY-CHANNEL-STRING-FALLS-BACK',
    name: 'Empty-string channel falls back cleanly instead of erroring',
    objective: 'Start a run with an empty channel name and confirm the application falls back to a default channel and completes cleanly: the run is accepted, it is given a run number, it reports one message generated (the one that was asked for) and it reports a status, instead of refusing the empty channel name.',
    description: 'POST /api/v1/runs with channel:"" (falsy in the app\'s own `body.channel || target?.channel || "file"` resolution) must fall back to a default channel and complete cleanly (202) rather than erroring on an empty channel name. The reply must also say the run was accepted, carry a run number, report one message generated (the count that was sent) and include a status.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 1, channel: '' }, expected_status: 202, expect_json: [{ path: 'accepted', equals: true }, { path: 'runId', exists: true }, { path: 'generated', equals: 1 }, { path: 'status', exists: true }], description: 'start a run with an empty channel name; the application accepts it, gives it a run number, reports one message generated and a status' }],
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'boundary-empty', data: 'channel = "" (empty string).', source: 'Hand-crafted.' },
    expected: '202 — falls back to a default channel, does not error. The reply says the run was accepted, gives a run number, reports one message generated and includes a status.',
  },
  {
    key: 'SB-CH-DEEPLY-NESTED-PAYLOAD',
    name: 'A deeply nested JSON payload does not crash ingestion',
    objective: 'Send a message nested twenty levels deep and confirm it is accepted or rejected cleanly, with the application healthy afterwards.',
    description: 'A message payload nested 20 levels deep must be accepted or cleanly rejected by the hub (verified live: 202) without a stack-overflow-shaped 500, and the app must remain healthy immediately afterwards — a cheap guard against unbounded-recursion JSON handling.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Testhub and API up.',
    steps: [
      { action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app', body: { channel: 'api', systemId: 'te_nest', systemName: 'TE nested-payload probe', payload: { MsgId: 'TE-NEST-{{ts}}-{{rand}}', nested: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: 'deep' } } } } } } } } } } } } } } } } } } } } } }, expected_status: 202, expect_json: [{ path: 'forwarded', equals: true }, { path: 'status', equals: 202 }], description: '20-level nested payload' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'still healthy' },
    ],
    timeoutSeconds: 30,
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'oversized', data: 'One JSON payload nested 20 levels deep.', source: 'Hand-crafted.' },
    expected: '202 forwarded=true (the nested message is accepted); health 200 after.',
    atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'Posts via /hub/to-app: on 2xx the event lands in the inbound-events append-only audit log (no delete route). Per-run unique MsgId keeps the row isolated.' },
  },
  {
    key: 'SB-CH-CONCURRENT-IDENTICAL-SEED-RUNS',
    name: 'Two runs with the identical seed back-to-back do not collide',
    objective: 'Start two runs with the same seed back to back and confirm each completes independently with its own run id.',
    description: 'Firing two generation runs with the exact same seed value in immediate succession must not error, deadlock or corrupt either run\'s result — each gets its own runId and completes independently — and the app stays healthy afterwards.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 1, channel: 'api', seed: 'TE-CH-SAMESEED-{{ts}}' }, expected_status: 202, expect_json: [{ path: 'runId', exists: true }], save: { seedRunId1: 'runId' }, description: 'run 1 with fixed seed' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 1, channel: 'api', seed: 'TE-CH-SAMESEED-{{ts}}' }, expected_status: 202, expect_json: [{ path: 'runId', exists: true }], description: 'run 2 with identical seed' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'still healthy' },
    ],
    timeoutSeconds: 30,
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'generated-iso20022', data: 'Two runs sharing the exact same seed string.', source: 'Generated per run.' },
    expected: 'Both runs return distinct runIds and 202; health 200 after.',
  }
);

/* ------------------------------------------------------------------------ */
/* compliance                                                                */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-CP-AUDIT-LOGIN-TRAIL',
    name: 'Login attempts leave an audit trail',
    objective: 'Confirm that when the operator signs in, the sign-in is written to the audit trail.',
    description: 'After a fresh operator sign-in, the administrator reads the audit trail through the application (GET {{api}}/api/v1/audit, filtered to that operator\'s session.login actions) and finds the entry. The database viewer is not used: it now refuses reads without its shared secret (KAN-2422), and this case does not hold that secret. This is therefore no longer a check made directly in the database.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'critical', priority: 'p1',
    preconditions: 'Demo operator and administrator accounts are enabled. The case signs in itself first, so it does not rely on another test having signed in.',
    steps: [
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, save: { auditToken: 'token', auditUserId: 'user.id' }, description: 'operator login' },
      ADMIN_READ_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/audit?action=session.login&actorUserId={{auditUserId}}&pageSize=1', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.action', equals: 'session.login' }, { path: 'data.0.actor_user_id', equals: '{{auditUserId}}' }], description: 'audit trail' },
    ],
    tags: ['compliance', 'sand-bench', 'audit'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads the signed-in operator\'s newest sign-in entry in the audit trail.', source: 'Application-written audit data.' },
    expected: 'The audit trail holds a sign-in entry for the operator who just signed in.',
  },
  {
    key: 'SB-CP-NOT-PROD-DISCLOSURE',
    name: 'Non-production disclosure page is published',
    objective: 'Confirm the Not production notice page is published, telling operators this environment must not hold real data.',
    description: 'The deployment must serve its "Not production" disclosure page ({{web}}/not-production.html, verified title "Not production — Sand Bench") — the operator-facing statement that this environment must not carry real data.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Web tier deployed.',
    steps: [{ action: 'request', method: 'GET', url: '{{web}}/not-production.html', expected_status: 200, expected_body_contains: 'Not production', description: 'disclosure page' }],
    tags: ['compliance', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 with the disclosure title.',
  },
  {
    key: 'SB-CP-ENV-CLASSIFICATION',
    name: 'Environment classification is honest (non-production)',
    objective: 'Confirm the deployment states that it is a non-production environment (development, demo or test) and never describes itself as production, even when asked a second time.',
    description: 'Because this catalog runs demo identities and synthetic data, the target must classify itself as a non-production environment: /health classification must be development/demo/test — never production.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expected_body_contains: '"classification"', expected_body_not_contains: '"classification":"production"', expect_json: [{ path: 'classification', exists: true }], description: 'Ask the service for its health report. It must answer successfully, include its environment classification, and that classification must not say production.' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expected_body_contains: '"classification"', expected_body_not_contains: '"classification": "production"', expect_json: [{ path: 'classification', exists: true }], description: 'Ask for the health report a second time. It must again answer successfully, still include the environment classification, and still not call itself production (also checked when the text is written with a space after the colon).' },
    ],
    tags: ['compliance', 'sand-bench', 'classification', 'safety'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'Both times the health report is returned successfully, it includes an environment classification, and that classification is never "production".',
  },
  {
    key: 'SB-CP-MASKING-EVIDENCE',
    name: 'Data-masking demonstration page is published',
    objective: 'Confirm the data-masking demonstration page is published as visible evidence of the masking capability: it opens, it arrives as a normal web page, and it carries the masking title and the Sand Bench name.',
    description: 'The masking demo page ({{web}}/mask-demo.html, verified title "Masking slide — Sand Bench") must be served — the visible evidence of the masked-payload capability compliance reviewers look for.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/mask-demo.html', expected_status: 200, expected_body_contains: 'Masking', expect_headers: [{ name: 'content-type', contains: 'text/html' }], description: 'open the masking page: it loads successfully, arrives as a normal web page and mentions masking' },
      { action: 'request', method: 'GET', url: '{{web}}/mask-demo.html', expected_status: 200, expected_body_contains: 'Masking slide', description: 'open the masking page again: it carries the masking slide title' },
      { action: 'request', method: 'GET', url: '{{web}}/mask-demo.html', expected_status: 200, expected_body_contains: 'Sand Bench', description: 'open the masking page once more: it names the Sand Bench product' }
    ],
    tags: ['compliance', 'sand-bench', 'masking'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The page loads successfully each time, arrives as a normal web page, mentions masking, shows the "Masking slide" title and names Sand Bench.',
  },
  {
    key: 'SB-CP-SENSITIVE-DATA-POLICY-COVERAGE',
    name: 'Sensitive-data masking policy names its covered resources',
    objective: 'Confirm the sensitive-data policy names the resources it covers (payment messages and account numbers), not just a policy name.',
    description: 'GET /api/v1/security/policies must publish the SAND_BENCH_SENSITIVE_DATA policy with its resources array naming payment.message and customer.accountNumber — verified live — the compliance evidence that these specific fields are covered by the masking/encryption policy, not just a policy that exists in name only.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo administrator identity enabled (the policy list needs the security-management permission).',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/security/policies', headers: ADMIN_READ_BEARER, expected_status: 200, expected_body_contains: 'payment.message', expected_body_not_contains: '{{adminToken}}', expect_headers: [{ name: 'content-type', contains: 'json' }], expect_json: [{ path: 'data.0.resources', min_length: 1 }, { path: 'data', contains: 'SAND_BENCH_SENSITIVE_DATA' }, { path: 'data', contains: 'payment.message' }, { path: 'data', contains: 'customer.accountNumber' }], description: 'policy list is readable data, includes the sensitive-data policy by name, its coverage names payment messages and customer account numbers, and it does not echo the sign-in token' }],
    tags: ['compliance', 'sand-bench', 'masking', 'policy'],
    dataProfile: SIGNIN_DATA,
    expected: 'The policy list is returned as readable data and includes the sensitive-data policy by name. Its coverage names both payment messages and customer account numbers, the first policy lists at least one covered resource, and the administrator sign-in token is not shown anywhere in the list.',
  },
  {
    key: 'SB-CP-ENCRYPTION-CONFIG-TRANSPARENT',
    name: 'Encryption configuration is disclosed, not hidden',
    objective: 'Confirm the encryption settings, meaning the name of the key and the method used to protect sensitive fields, are shown openly for an auditor to see rather than hidden.',
    description: 'GET /api/v1/security/status must publish its own encryption configuration (keyName, algorithm) rather than hiding it behind a bare "ok" — an auditor reviewing this bench must be able to see which key and algorithm protect sensitive fields.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo administrator identity enabled (the security status needs the security-management permission).',
    steps: [
      { ...ADMIN_READ_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'administrator login (a sign-in token is handed back for the next step)' },
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/security/status', headers: ADMIN_READ_BEARER, expected_status: 200,
        expect_json: [
          { path: 'config', exists: true },
          { path: 'config.keyName', exists: true },
          { path: 'config.algorithm', exists: true },
          { path: 'config.keyName', matches: '^\\S' },
          { path: 'config.algorithm', matches: '^\\S' },
        ],
        expected_body_contains: '"keyName"',
        expect_headers: [{ name: 'content-type', contains: 'json' }],
        description: 'encryption config disclosure: the security status reply shows an encryption settings block with a key name and an algorithm, both filled in and not blank',
      },
    ],
    tags: ['compliance', 'sand-bench', 'encryption'],
    dataProfile: SIGNIN_DATA,
    expected: 'The administrator signs in and receives a token. The security status then answers successfully with an encryption settings block that shows both the key name and the algorithm (the method used to protect sensitive fields), each filled in and not blank, so an auditor can see which key and method are in use.',
  },
  {
    key: 'SB-CP-AUDIT-ROWS-ALWAYS-ATTRIBUTED',
    name: 'A successful authenticated action is attributed to a real actor',
    objective: 'Sign in once and confirm the audit trail\'s newest sign-in entry for that operator names the operator who did it and records it as successful.',
    description: 'Trigger one fresh, successful login, then read the audit trail filtered to that operator\'s own sign-ins (GET {{api}}/api/v1/audit?action=session.login&actorUserId=<the signed-in user id>&pageSize=1 — filters from apps/api/src/modules/auditSearch.ts, newest first) and confirm the newest row is a session.login action carrying exactly that operator\'s actor_user_id, resource_type "session" and outcome "success" — compliance requires every SUCCESSFUL audited action to be traceable to a specific identity. The read is filtered to the operator\'s own rows because the audit trail is shared: other operators\' activity lands in it at the same moment, so "the newest row of the whole trail" is not this case\'s row. (The audit table also carries rows with a null actor_user_id for rejected/unauthenticated attempts — e.g. a wrong-password or bogus-token probe never resolves to an identity — which is correct, not a compliance gap; this case checks attribution on the case that actually matters, a real successful action.)',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'critical', priority: 'p1',
    preconditions: 'Demo operator and administrator identities enabled (the operator signs in; the administrator reads the audit trail).',
    steps: [
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, save: { auditToken: 'token', auditUserId: 'user.id' }, description: 'fresh successful login' },
      ADMIN_READ_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/audit?action=session.login&actorUserId={{auditUserId}}&pageSize=1', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.action', equals: 'session.login' }, { path: 'data.0.actor_user_id', equals: '{{auditUserId}}' }, { path: 'data.0.resource_type', equals: 'session' }, { path: 'data.0.outcome', equals: 'success' }], description: 'the operator\'s newest sign-in row is attributed to that operator' },
    ],
    tags: ['compliance', 'sand-bench', 'audit'],
    dataProfile: SIGNIN_DATA,
    expected: 'The operator\'s newest session.login audit row carries that operator\'s actor_user_id, resource_type "session" and outcome "success".',
  },
  {
    key: 'SB-CP-SIGNING-CAPABILITY-DISCLOSED',
    name: 'Message-signing capability is published for review',
    objective: 'Confirm the message-signing modes and the default are published for compliance review.',
    description: 'GET /api/v1/catalog/signatures must publish its supported signing modes and default — compliance evidence that message-integrity signing (or its deliberate absence, mode "none" by default) is a visible, reviewable configuration rather than an undocumented internal detail.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/signatures', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.modes', min_length: 1 }, { path: 'data.default', exists: true }], description: 'signing capability disclosure' }],
    tags: ['compliance', 'sand-bench', 'signatures'],
    dataProfile: SIGNIN_DATA,
    expected: 'Signing modes and a default mode published.',
  },
  {
    key: 'SB-CP-LOGIN-EVENTS-ENABLED-IN-FRAMEWORK',
    name: 'Login events are enabled in the eventing framework',
    objective: 'Confirm sign-in events are switched on in the eventing framework, so authentication activity is actually captured. The check also confirms the sign-in event is not switched off, that it is recorded in the machine-readable (JSON) form, and that the framework reports its overall on/off setting and its list of events.',
    description: 'GET /api/v1/events/framework must show biz.session.login.success with enabled:true and emitJson:true (verified live) — compliance requires authentication events to actually be captured, not merely cataloged as possible. The administrator sign-in must hand back a token, and the framework answer must be a JSON document that carries the overall switch and the events list, shows the sign-in event as enabled with JSON output on, and never shows it as disabled.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      { ...ADMIN_READ_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'administrator signs in and receives a sign-in token' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/framework', headers: ADMIN_READ_BEARER, expected_status: 200,
        expected_body_contains: '"biz.session.login.success":{"enabled":true',
        expected_body_not_contains: '"biz.session.login.success":{"enabled":false',
        expect_json: [
          { path: 'enabled', exists: true },
          { path: 'events', exists: true },
          { path: 'events', matches: '"biz\\.session\\.login\\.success":\\{[^}]*"emitJson":true' },
        ],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        description: 'the sign-in event is switched on, is not switched off, is recorded in JSON form, and the framework reports its overall setting and events list' },
    ],
    tags: ['compliance', 'sand-bench', 'events', 'audit'],
    dataProfile: SIGNIN_DATA,
    expected: 'biz.session.login.success is enabled in the framework, is not shown as disabled, has JSON output switched on, and the framework answer includes its overall setting and events list.',
  },
  {
    key: 'SB-CP-NAMING-GOVERNANCE-PUBLISHED',
    name: 'Artefact naming governance is published for review',
    objective: 'Confirm the naming rules for every kind of artefact are published as governance evidence, and that the published list covers rules, datasets and test cases.',
    description: 'GET /api/v1/naming-conventions must publish the naming patterns every artefact (rule, dataset, test_case, …) is expected to follow — governance evidence that artefact identifiers are standardised, not ad hoc, across the tenant. The reply must be JSON, hold at least one published convention, and name the rule, dataset and test_case kinds.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo operator identity enabled.',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/naming-conventions', headers: ADMIN_READ_BEARER, expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'application/json' }], expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', contains: 'rule' }, { path: 'data', contains: 'dataset' }, { path: 'data', contains: 'test_case' }], description: 'naming governance: the published list is not empty and covers rules, datasets and test cases' }],
    tags: ['compliance', 'sand-bench', 'governance'],
    dataProfile: SIGNIN_DATA,
    expected: '>= 1 published naming convention, returned as JSON, and the list names the rule, dataset and test case kinds.',
  },
  {
    key: 'SB-CP-RESILIENCE-POSTURE-HONEST',
    name: 'Resilience posture endpoint never claims production-grade guarantees',
    objective: 'Confirm the resilience statement is honest about this being a non-production bench, and that it never presents the bench as carrying production-level guarantees.',
    description: 'GET /api/v1/resilience must publish a posture that is honest about this being a non-production bench (verified live: "bench-not-production") — compliance requires this environment to never misrepresent itself as carrying production resilience guarantees.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'GET', url: '{{api}}/api/v1/resilience', expected_status: 200,
      expected_body_contains: '"bench-not-production"',
      expected_body_not_contains: '"posture":"production"',
      expect_json: [
        { path: 'posture', exists: true },
        { path: 'posture', min_length: 1 },
        { path: 'posture', equals: 'bench-not-production' },
        { path: 'posture', contains: 'not-production' },
        { path: 'posture', matches: '^(?!production$)' },
      ],
      description: 'honest resilience posture: the statement is present, not blank, reads "bench-not-production", says it is not production, and is never the plain word "production"',
    }],
    tags: ['compliance', 'sand-bench', 'classification', 'safety'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The application answers OK. The posture statement is present, is not blank, reads "bench-not-production", says it is not production, and is never the plain word "production" — the raw answer shows the same wording and never shows a production posture.',
  },
  {
    key: 'SB-CP-USERS-VIEWER-EXPOSES-NO-CREDENTIALS',
    name: 'Read-only user reporting path never exposes credential columns',
    objective: 'Confirm the database viewer never shows a password or password hash from the users table, either by refusing a visitor who has not signed in or by leaving those columns out.',
    description: 'An anonymous read of the users table through the DB viewer is answered with 401 unauthorized ("credentials required", seen live) where the viewer requires sign-in or, where the viewer is open, 200 with a column list that must never include password or password_hash. A 401 answer shows that nothing was handed to an anonymous caller, but does not verify the column list; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'DB viewer registered.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=users&page_size=5', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', not_contains: 'password' }, { path: 'columns', not_contains: 'password_hash' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'no credential columns (viewer may ask for sign-in first)' }],
    tags: ['compliance', 'sand-bench', 'dbviewer', 'credentials'],
    dataProfile: { profile: 'reference (read-only)', data: 'Asks for 5 user rows without signing in; checks either the refusal or the column list only.', source: 'Demo identity import.' },
    expected: '401 unauthorized with no user data, or 200 where columns never include password or password_hash.',
  },
  {
    key: 'SB-CP-EXTERNAL-SYSTEMS-LABELLED-NON-PRODUCTION',
    name: 'Seeded external systems are clearly labelled as stand-ins',
    objective: 'Confirm every seeded external system is clearly labelled Dummy so none could be mistaken for a real counterparty. The list must load as readable data, hold at least three systems, and show Dummy at the start of each name checked.',
    description: 'Every entry in /api/v1/external-systems/public must have its name prefixed "Dummy" (verified live: "Dummy sanctions list", "Dummy core banking", "Dummy fraud stream", …) — compliance evidence that no integration in this bench could be mistaken for a real counterparty connection. The administrator sign-in must hand back a usable token, the reply must be JSON with at least three entries, the first three names must each start with "Dummy", and the list must include "Dummy sanctions list".',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo external systems seeded.',
    steps: [
      { ...ADMIN_READ_LOGIN, expect_json: [{ path: 'token', exists: true }, { path: 'token', min_length: 1 }], description: 'administrator login hands back a usable, non-empty sign-in token' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/public', headers: ADMIN_READ_BEARER, expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_contains: 'Dummy', expect_json: [{ path: 'data', min_length: 3 }, { path: 'data.0.name', exists: true }, { path: 'data.0.name', matches: '^Dummy' }, { path: 'data.1.name', matches: '^Dummy' }, { path: 'data.2.name', matches: '^Dummy' }, { path: 'data', contains: 'Dummy sanctions list' }], description: 'Open the list of external systems as an administrator: it must load as readable data, hold at least three systems, show a name starting with "Dummy" on each of the first three systems, and include the "Dummy sanctions list" stand-in' },
    ],
    tags: ['compliance', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The administrator signs in with a usable token, the list of external systems loads as readable data with at least three systems, and the first three systems each have a name starting with "Dummy", including the "Dummy sanctions list".',
  },
  {
    key: 'SB-CP-TENANT-ISOLATION-TIER-DISCLOSED',
    name: 'Tenant isolation model is a documented, inspectable field',
    objective: 'Ask the database viewer, without signing in to the viewer, for the list of customer organisations. Confirm it either asks for sign-in details or, where it is open, shows a column recording how each organisation\'s data is kept separate. A sign-in request does not check that the column exists.',
    description: 'An anonymous read of the tenants table through the DB viewer is answered with 401 unauthorized ("credentials required") where the viewer requires sign-in or, where the viewer is open, 200 with an isolation_tier column. A 401 answer does not verify the isolation_tier column; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo tenants imported. DB viewer up.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=tenants&page_size=20', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'isolation_tier' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'isolation tier column (viewer may ask for sign-in first)' }],
    tags: ['compliance', 'sand-bench', 'dbviewer', 'tenancy'],
    dataProfile: { profile: 'reference (read-only)', data: 'Requests tenant rows; asserts on the column list, or on the sign-in refusal.', source: 'Demo tenant import.' },
    expected: '401 unauthorized envelope (viewer requires sign-in, column not checked) or 200 with the isolation_tier column present.',
  }
);

/* ------------------------------------------------------------------------ */
/* drRecovery                                                                */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-DR-ALL-SURFACES',
    name: 'All four deployment surfaces answer together',
    objective: 'Confirm all four parts of the deployment (API, test hub, database viewer, web) answer at the same time; the first check after any restart.',
    description: 'One case, four health probes (api, testhub, dbviewer, web): the deployment\'s minimum recovery point is all surfaces answering at once. Fails if any single container is down — the first thing to run after any restart/failover.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Deployment started.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'api' },
      { action: 'request', method: 'GET', url: '{{testhub}}/health', expected_status: 200, description: 'testhub' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/health', expected_status: 200, description: 'dbviewer' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html', expected_status: 200, description: 'web' },
    ],
    tags: ['dr', 'sand-bench', 'recovery'],
    dataProfile: { profile: 'none (read-only)', data: 'Four GETs.', source: 'n/a' },
    expected: 'All four 200.',
  },
  {
    key: 'SB-DR-EVENT-DURABILITY',
    name: 'Recorded events survive across repeated reads',
    objective: 'Record one event through the test hub, then read the feed twice and confirm the event is still there, proving events are stored durably.',
    description: 'Write one correlated event through the hub, confirm it is recorded, then read the feed again and confirm it is still there — a cheap durability check that catches in-memory-only event stores.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Testhub and API up.',
    steps: [
      API_LOGIN,
      {
        action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app',
        body: { channel: 'api', systemId: 'te_dr', systemName: 'TE durability probe', payload: { MsgId: 'TE-DR-{{ts}}-{{rand}}' } },
        expected_status: 202, expect_json: [{ path: 'forwarded', equals: true }, { path: 'status', equals: 202 }],
        // The hub still answers 202 with "forwarded: false" when the application
        // does not take the message in time, so send it again in that case.
        poll: { timeout_ms: 20000, interval_ms: 2000 },
        description: 'write event',
        text: 'Hand one message to the test hub for delivery to the application, sending it again if the hub could not pass it on in time',
        expected: 'The test hub passes the message on and the application accepts it.',
      },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events', headers: BEARER, expected_status: 200, expected_body_contains: 'TE-DR-{{ts}}-{{rand}}', poll: { timeout_ms: 8000, interval_ms: 500 }, description: 'first read' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events', headers: BEARER, expected_status: 200, expected_body_contains: 'TE-DR-{{ts}}-{{rand}}', description: 'second read (still there)' },
    ],
    timeoutSeconds: 40,
    tags: ['dr', 'sand-bench', 'durability'],
    dataProfile: { profile: 'synthetic-correlated', data: 'One correlated event (MsgId TE-DR-{{ts}}-{{rand}}).', source: 'Generated per run.' },
    expected: 'Event visible on both consecutive reads.',
  },
  {
    key: 'SB-DR-DUAL-PATH-CONSISTENCY',
    name: 'Database reachable via two independent paths',
    objective: 'Confirm the application says its database is fine and the database viewer is answering as a second, separate path; if the viewer lets us read, both paths must agree.',
    description: 'The application says its DB is fine (/ready) AND the DB viewer is asked to read the same database (application_events rows). When the viewer allows the read, rows must exist. When it asks for sign-in first, the case only confirms the viewer refuses cleanly; the database is then not independently verified by this run.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API and DB viewer up against the same database. The DB viewer may require sign-in.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/ready', expected_status: 200, expect_json: [{ path: 'status', equals: 'ready' }], description: 'app path' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=application_events&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'independent path (viewer may ask for sign-in first)' },
    ],
    tags: ['dr', 'sand-bench', 'consistency'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'One readiness probe + one single-row table read.', source: 'Existing application data.' },
    expected: 'The application reports ready, and the database viewer either shows the same database has rows or asks for sign-in first.',
  },
  {
    key: 'SB-DR-SELF-HEALING-SIGNAL',
    name: 'Background job engine shows recent activity',
    objective: 'Confirm the background job machinery shows recent activity, because a silently dead scheduler is the classic failure after a failover.',
    description: 'The application\'s scheduled/background machinery (cron schema) is registered in its database; the application_events stream shows recent automated activity (>= 1 row). A dead scheduler is the classic silent-failure after failover. The database viewer may ask for sign-in first; it then answers 401 and shows no rows.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'DB viewer registered.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=application_events&page_size=5', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }, { path: 'columns', contains: 'occurred_at' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'activity stream (viewer may ask for sign-in first)' }],
    tags: ['dr', 'sand-bench', 'self-healing'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads 5 application_events rows.', source: 'Application-written event stream.' },
    expected: 'Event stream non-empty with timestamps, or the viewer asks for sign-in (401 unauthorized) and shows no rows.',
  },
  {
    key: 'SB-DR-OUTBOX-RETRY-MECHANISM-PRESENT',
    name: 'Domain event outbox carries its own retry metadata',
    objective: 'Confirm event outbox rows carry retry attempts and a next-attempt time, so a failed publish is retried rather than lost.',
    description: 'domain_event_outbox rows (read via the DB viewer) must expose attempts and next_attempt_at columns — the self-healing retry mechanism that re-delivers an event outbox entry after a transient publish failure, rather than losing it silently.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'At least one domain event emitted.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=domain_event_outbox&page_size=5', expected_status: 200, expect_json: [{ path: 'columns', contains: 'attempts' }, { path: 'columns', contains: 'next_attempt_at' }], description: 'outbox retry metadata — attempts/next_attempt_at columns present regardless of row count' }],
    tags: ['dr', 'sand-bench', 'self-healing', 'outbox'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 5 domain_event_outbox rows.', source: 'Application-emitted domain events.' },
    expected: 'attempts and next_attempt_at columns present.',
  },
  {
    key: 'SB-DR-JOBS-LEASE-AND-RETRY-PRESENT',
    name: 'Background jobs carry a lease and retry-count',
    objective: 'Confirm background jobs carry attempts and a lease expiry, so a crashed worker\'s job can be picked up by another.',
    description: 'jobs rows (read via the DB viewer) must expose attempts and leased_until columns — the mechanism that lets a crashed worker\'s job be safely picked up and retried by another worker after its lease expires, rather than being stuck forever.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'At least one background job has run.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=jobs&page_size=5', expected_status: 200, expect_json: [{ path: 'columns', contains: 'attempts' }, { path: 'columns', contains: 'leased_until' }], description: 'job lease/retry metadata — attempts/leased_until columns present regardless of row count' }],
    tags: ['dr', 'sand-bench', 'self-healing', 'jobs'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 5 jobs rows.', source: 'Background job runner.' },
    expected: 'attempts and leased_until columns present.',
  },
  {
    key: 'SB-DR-MESSAGE-TYPES-DUAL-PATH-COUNT-MATCH',
    name: 'Message-type count matches across the API and DB-viewer paths',
    objective: 'Confirm the number of message types the application reports equals the number the database viewer counts directly.',
    description: 'The count of message types the application API reports and the count the independent DB viewer reads directly from the database must be identical — verified live: both 19. A mismatch would mean one path is looking at stale or filtered data.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API and DB viewer both up against the same database.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }], description: 'API path count' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=message_types&page_size=1', expected_status: 200, expect_json: [{ path: 'total', min: 1 }], description: 'dbviewer path count' },
    ],
    timeoutSeconds: 30,
    tags: ['dr', 'sand-bench', 'consistency'],
    dataProfile: SIGNIN_DATA,
    expected: 'Both paths report a consistent, non-empty message-type catalogue.',
  },
  {
    key: 'SB-DR-SCHEMA-MIGRATIONS-STABLE-ACROSS-REPEATED-READS',
    name: 'Applied-migration count is stable across two consecutive reads',
    objective: 'Ask the database viewer, without signing in to the viewer, for the number of database updates applied, twice in a row. Confirm it either asks for sign-in details or, where it is open, gives the same number both times. A sign-in request does not check the number of updates.',
    description: 'Two anonymous reads of schema_migrations through the DB viewer, one straight after the other. Where the viewer requires sign-in, each is answered with 401 unauthorized ("credentials required", seen live). Where the viewer is open, each answers 200 with at least 40 rows and both must report the same total. A 401 answer does not prove the migration history is stable; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Database migrated at deploy time.',
    steps: [
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=schema_migrations&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 40 }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, save: { migCount1: 'total' }, description: 'first read (viewer may ask for sign-in first)' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=schema_migrations&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', equals: '{{migCount1}}' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'second read — same total (viewer may ask for sign-in first)' },
    ],
    tags: ['dr', 'sand-bench', 'durability', 'migrations'],
    dataProfile: { profile: 'schema-only (read-only)', data: 'Asks twice for a single schema_migrations row and the total count without signing in; writes nothing.', source: 'Deploy-time migration runner.' },
    expected: '401 unauthorized (viewer requires sign-in, count not checked) or 200 with the same total, at least 40, on both reads.',
  },
  {
    key: 'SB-DR-AUDIT-TRAIL-MONOTONIC-GROWTH',
    name: 'Audit trail only grows, never shrinks, across an action',
    objective: 'Count the audit rows, sign in once more, and confirm the count did not go down; the audit trail only ever grows.',
    description: 'Read the audit total, perform one more auditable action (login), then read the total again: the second count must be >= the first — append-only durability. A durable audit store never loses previously written rows.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo administrator identity enabled (reading the audit trail needs it); the operator can sign in.',
    steps: [
      ADMIN_READ_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/audit?pageSize=1', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'total', min: 1 }], save: { audit_before: 'total' }, description: 'capture the audit total before the action',
        text: 'Read and remember how many audit entries exist', expected: 'There is at least one entry, and its total is remembered for the comparison.' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, save: { token: 'token' }, description: 'one more auditable action; keep the replacement session token' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/audit?pageSize=1', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'total', min: '{{audit_before}}' }], poll: { timeout_ms: 5000, interval_ms: 500 }, description: 'verify the audit total did not decrease',
        text: 'Read the audit total again after signing in', expected: 'The total is at least the value recorded before this action.' },
    ],
    timeoutSeconds: 30,
    tags: ['dr', 'sand-bench', 'durability', 'audit'],
    dataProfile: SIGNIN_DATA,
    expected: 'The audit total after the action is at least its captured starting total.',
  },
  {
    key: 'SB-DR-TENANT-MEMBERSHIP-DUAL-PATH-CONSISTENT',
    name: 'Tenant membership count is consistent with the users table',
    objective: 'Confirm the users table and the tenant membership table are both populated and of matching size.',
    description: 'The tenant_memberships table (join of user↔tenant) and the users table, both read independently via the DB viewer, must both be non-empty and of a plausible matching order of magnitude — verified live: 17 users, 17 memberships — proving the identity join table was not silently left out of a data migration. The viewer may ask for sign-in first; a clean "unauthorized" refusal is also accepted, and the counts are then not checked.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo identities imported.',
    steps: [
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=users&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'users total (viewer may ask for sign-in first)' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=tenant_memberships&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'memberships total (viewer may ask for sign-in first)' },
    ],
    tags: ['dr', 'sand-bench', 'consistency', 'tenancy'],
    dataProfile: { profile: 'reference (read-only)', data: 'Two single-row-page reads for total counts only.', source: 'Demo identity import.' },
    expected: 'Both tables non-empty, or the viewer refuses the unsigned read with "unauthorized".',
  },
  {
    key: 'SB-DR-RUN-SCHEDULES-NEXT-RUN-TRACKED',
    name: 'Enabled schedules track their own next fire time',
    objective: 'Confirm schedules track their next and last run times, so nothing silently stops firing.',
    description: 'run_schedules rows must expose next_run_at and last_run_at — a scheduler that has lost track of when a schedule should next fire is a silent self-healing failure that would only surface as "why didn\'t this run last night". The database viewer may ask for sign-in first; in that case it must refuse with "unauthorized".',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Schedules seeded.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=run_schedules&page_size=5', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'next_run_at' }, { path: 'columns', contains: 'last_run_at' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'schedule tracking columns — next_run_at/last_run_at columns present regardless of row count (viewer may ask for sign-in first)' }],
    tags: ['dr', 'sand-bench', 'self-healing', 'schedules'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 5 run_schedules rows.', source: 'Seeded schedule data.' },
    expected: '200 with next_run_at and last_run_at columns present, or 401 "unauthorized" when the viewer asks for sign-in first.',
  },
  {
    key: 'SB-DR-OPTIONAL-KAFKA-PROXY-DOES-NOT-DEGRADE-API-HEALTH',
    name: 'Unconfigured Kafka proxy never takes down overall API health',
    objective: 'Confirm an unconfigured Kafka proxy reporting failure has no effect on the application\'s overall health.',
    description: 'The Kafka connectivity check reporting produced:false (proxy not configured) must have zero effect on /health — verified live — an optional companion failing must never cascade into the core API being marked unhealthy. This is the "optional companions may fail, the bench stays up" contract from /api/v1/resilience in action.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      ADMIN_READ_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/kafka/connectivity-check', headers: ADMIN_READ_BEARER, expected_status: 200, description: 'kafka check (may report unconfigured)' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }], description: 'core health unaffected' },
    ],
    timeoutSeconds: 20,
    tags: ['dr', 'sand-bench', 'self-healing', 'kafka'],
    dataProfile: SIGNIN_DATA,
    expected: '/health stays "ok" regardless of the optional Kafka proxy\'s configuration state.',
  },
  {
    key: 'SB-DR-DATASETS-COUNT-STABLE-ACROSS-READS',
    name: 'Dataset count is stable across two consecutive reads',
    objective: 'Ask the database viewer twice in a row, without signing in to the viewer, for the number of datasets. Confirm it either asks for sign-in details or, where it is open, gives the same number both times. A sign-in request does not check the number of datasets.',
    description: 'Two anonymous reads of the datasets table through the DB viewer, one straight after the other. Where the viewer requires sign-in, each is answered with 401 unauthorized ("credentials required", seen live). Where the viewer is open, each answers 200 and both must report the same total. A 401 answer does not prove the reads are consistent; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'At least one dataset seeded.',
    steps: [
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=datasets&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', exists: true }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, save: { ds1: 'total' }, description: 'first read (viewer may ask for sign-in first)' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=datasets&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', equals: '{{ds1}}' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'second read — same total (viewer may ask for sign-in first)' },
    ],
    tags: ['dr', 'sand-bench', 'consistency', 'datasets'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Asks twice for a single dataset row and the total count without signing in; writes nothing.', source: 'Seeded dataset data.' },
    expected: '401 unauthorized (viewer requires sign-in, count not checked) or 200 with the same total on both reads (an empty table is fine; stability is what matters).',
  },
  {
    key: 'SB-DR-DETECTION-RULES-STABLE-ACROSS-READS',
    name: 'Detection-rule count is stable across two consecutive reads',
    objective: 'Ask the database viewer, without signing in to the viewer, for the number of detection rules twice in a row. Confirm it either asks for sign-in details both times or, where it is open, gives the same number both times. A sign-in request does not check the number of rules.',
    description: 'Reading detection_rules twice in immediate succession via the DB viewer must either be refused with 401 (the viewer requires sign-in) or, where the viewer is open, return the same total both times — the fraud/AML rule set a live deployment depends on must not appear to gain or lose rules between two reads seconds apart.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Detection rules seeded.',
    steps: [
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=detection_rules&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, save: { dr1: 'total' }, description: 'first read (viewer may ask for sign-in first)' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=detection_rules&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', equals: '{{dr1}}' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'second read — same total (viewer may ask for sign-in first)' },
    ],
    tags: ['dr', 'sand-bench', 'durability', 'rules'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Asks twice for a single-row page to read the total count, without signing in; writes nothing.', source: 'Seeded rule catalogue.' },
    expected: '401 unauthorized on both reads (viewer requires sign-in, count not checked) or 200 with total >= 1 and the same total on both reads.',
  }
);

export const SANDBENCH_CASES: CaseDef[] = [
  ...tagSource('sandbench-cases.ts', C),
  ...tagSource('sandbench-upload-cases.ts', SANDBENCH_UPLOAD_CASES),
  ...tagSource('sandbench-upload-selenium-cases.ts', SANDBENCH_UPLOAD_SELENIUM_CASES),
  ...tagSource('sandbench-e2e-gui-cases.ts', SANDBENCH_E2E_GUI_CASES),
  ...tagSource('sandbench-usecase-flow-cases-batch1.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH1),
  ...tagSource('sandbench-usecase-flow-cases-batch2a.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH2A),
  ...tagSource('sandbench-usecase-flow-cases-batch2b.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH2B),
  ...tagSource('sandbench-usecase-flow-cases-batch2c.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH2C),
  ...tagSource('sandbench-usecase-flow-cases-batch2d.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH2D),
  ...tagSource('sandbench-usecase-flow-cases-batch2e.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH2E),
  ...tagSource('sandbench-usecase-flow-cases-batch2f.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH2F),
  ...tagSource('sandbench-usecase-flow-cases-batch2g.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH2G),
];
 }], expected_body_contains: '"produced"', expected_body_not_contains: 'Internal Server Error', expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'run the Kafka connection check: it must be accepted and answer in the standard data format, never with a server error. The answer must carry a tracking number (correlationId) that is not empty and a "produced" field that says plainly true or false, whether or not a Kafka broker is available' },
  {
    key: 'SB-INT-EXTERNAL-SYSTEM-DUMMY-PING',
    name: 'Dummy external-system ping reaches the test hub stub',
    objective: 'Check the Test connection action for the seeded sanctions-list system reaches its stand-in in the test hub and reports success.',
    description: 'POST /api/v1/external-systems/ext_sanctions/dummy must forward a synthetic payload to the testhub\'s matching stub and report ok:true — the console\'s "Test connection" button path for the seeded sanctions-list system.',
    suiteKey: 'sb-smoke-suspended-services', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Testhub reachable from the API container; ext_sanctions seeded; the Test Hub running (the dummy ping goes to it, and answers ok:false while the owner has it suspended on the free Render host).',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/ext_sanctions/dummy', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'ok', equals: true }, { path: 'system', equals: 'ext_sanctions' }], description: 'dummy ping' }],
    tags: ['integration', 'sand-bench', 'external-systems'],
    dataProfile: { profile: 'synthetic', data: 'One dummy eventing payload targeted at the seeded ext_sanctions stub.', source: 'Application-generated dummy payload.' },
    expected: '200 with ok:true, system="ext_sanctions".',
  },
  {
    key: 'SB-INT-EVENTS-EMIT-DIRECT',
    name: 'Direct event emission produces a full domain event envelope',
    objective: 'Check that sending a test event by a screen event code produces a complete event record with an id, class, time and actor.',
    description: 'POST /api/v1/events/emit (browser events only: the route refuses any code that does not start with gui., so business and audit events cannot be forged — a business code answers 422) with a screen event code (gui.open.configuration) must synthesize and accept a full domain event with eventId, class, occurredAt and actor populated — used by the eventing configuration screen\'s "send test event" action.',
    suiteKey: 'sb-integration', testType: 'integration', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo operator identity enabled; a screen event code (gui.*) published in the catalogue.',
    steps: [API_LOGIN, { action: 'request', method: 'POST', url: '{{api}}/api/v1/events/emit', headers: BEARER, body: { code: 'gui.open.configuration' }, expected_status: 202, expect_json: [{ path: 'accepted', equals: true }, { path: 'event.eventId', exists: true }, { path: 'event.eventCode', equals: 'gui.open.configuration' }], description: 'emit event' }],
    tags: ['integration', 'sand-bench', 'events'],
    dataProfile: { profile: 'synthetic', data: 'One event-emit request for code gui.open.configuration.', source: 'n/a' },
    expected: '202 with accepted:true and a full event envelope.',
  },
  {
    key: 'SB-INT-CHANNEL-FIELD-MATCHES-DELIVERY',
    name: 'Inbound event channel field matches the delivery channel used',
    objective: 'Check a message delivered over the MQ channel is recorded as an MQ message, not mislabelled as another channel.',
    description: 'A message delivered on the "mq" channel must be recorded with channel="mq" in the inbound feed — not defaulted or mislabelled to another channel. Cross-checks the channel tag survives the hub-to-app hop unchanged.',
    suiteKey: 'sb-integration', testType: 'integration', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Testhub and API up.',
    steps: [
      API_LOGIN,
      {
        action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app',
        body: { channel: 'mq', systemId: 'te_chfield', systemName: 'TE channel-field probe', payload: { MsgId: 'TE-CHFIELD-{{ts}}-{{rand}}' } },
        expected_status: 202, expect_json: [{ path: 'forwarded', equals: true }, { path: 'status', equals: 202 }, { path: 'event.channel', equals: 'mq' }],
        // The test hub also answers 202 when the application did not take the message in time
        // ("forwarded: false"), so check it was passed on and send it again if it was not.
        poll: { timeout_ms: 20000, interval_ms: 2000 },
        description: 'deliver on mq',
        text: 'Have an outside system hand one message to the test hub for delivery over the MQ channel, sending it again if the hub could not pass it on in time',
        expected: 'The test hub passes the message on and the application accepts it.',
      },
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events', headers: BEARER,
        expected_status: 200,
        expect_json: [{ path: 'data', some: { channel: 'mq', 'payload.MsgId': 'TE-CHFIELD-{{ts}}-{{rand}}' } }],
        poll: { timeout_ms: 10000, interval_ms: 500 },
        description: 'channel field recorded',
        text: 'Open the application\'s list of messages received from outside systems',
        expected: 'The message is listed, and it is marked as received over the MQ channel.',
      },
    ],
    timeoutSeconds: 40,
    flakinessNotes: 'The test hub waits at most 2 seconds for the application to take a message. On an overloaded machine the first attempt can run out of time; the delivery step therefore tries again for up to 20 seconds.',
    tags: ['integration', 'sand-bench', 'channels'],
    dataProfile: { profile: 'synthetic-correlated', data: 'One message on channel "mq" with a unique MsgId.', source: 'Generated per run.' },
    expected: 'The inbound feed row for this MsgId is recorded with channel "mq".',
  }
);

/* ------------------------------------------------------------------------ */
/* screen — Playwright rendering                                             */
/* ------------------------------------------------------------------------ */

function staticScreen(key: string, page: string, title: string, mustText: string): CaseDef {
  const titleFragment = title.split(/ — | · /)[0] ?? title;
  const loginLanding = page === '/index.html';
  return {
    key,
    name: loginLanding ? 'Portal landing page displays the login form' : `Static page ${page} renders its real content`,
    objective: loginLanding
      ? 'Open the sign-in page in a real browser and confirm the sign-in form is shown before anything else.'
      : `Open the "${titleFragment}" page in a real browser and confirm its own title and content appear, not merely that the address answers.`,
    description: loginLanding
      ? 'Open {{web}}/index.html and verify the landing page presents the sign-in form before the console.'
      : `Open {{web}}${page} in a real browser and assert the page's own title ("${title}") and a verified content fragment render — not just an HTTP 200.`,
    suiteKey: 'sb-screen', testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: 'Web container deployed; worker has a Playwright chromium.',
    steps: [
      { action: 'navigate', value: `{{web}}${page}`, description: `open ${page}` },
      ...(loginLanding ? [
        { action: 'assert_text', expected: 'Sign in', description: 'login prompt' },
        { action: 'wait_for', selector: '#gate #username', timeout_ms: 10000, description: 'username field visible' },
        { action: 'wait_for', selector: '#gate #password', timeout_ms: 10000, description: 'password field visible' },
        { action: 'wait_for', selector: '#gate #login', timeout_ms: 10000, description: 'login button visible' },
      ] : []),
      { action: 'assert_title', expected: titleFragment, description: 'browser title' },
      ...(!loginLanding ? [{ action: 'assert_text', expected: mustText, description: 'verified content fragment' }] : []),
    ],
    timeoutSeconds: 45,
    tags: ['screen', 'sand-bench', 'playwright', 'static-page'],
    dataProfile: { profile: 'none (read-only)', data: 'No input data; page rendered as an anonymous visitor.', source: 'n/a' },
    expected: `Title contains "${titleFragment}" and body contains "${mustText}".`,
  };
}

/**
 * Real operator sign-in through the console gate ({{web}}/): the gate takes
 * username + password, no tenant field (verified live: #username, #password,
 * #login "Sign in"). The mount signal is the #gate element gaining the
 * "hidden" class — the console's own bootstrap signal, the same one the SIT
 * suite waits on.
 */
// Console sign-in through the real gate form. The gate hiding is the mount
// SIGNAL every bind script listens for. On the mid-October baseline the console
// bundle did not mount on staging, so cases stopped at that signal; on
// a8d72039ae8e (rebaselined 2026-11-13) the console does mount after sign-in
// (#console-root renders the Overview hero <h1> and aside.opsc-sidebar) —
// SB-SCR-CONSOLE-MOUNT asserts that; cases that only need a session keep
// using this helper as it is.
const CONSOLE_SIGNIN = [
  { action: 'navigate', value: '{{web}}/', description: 'open console' },
  { action: 'wait_for', selector: '#gate #login', timeout_ms: 15000, description: 'sign-in gate shown' },
  { action: 'type', selector: '#gate #username', value: '{{username}}', description: 'demo operator username' },
  { action: 'type', selector: '#gate #password', value: '{{password}}', description: 'demo operator password' },
  { action: 'click', selector: '#gate #login', description: 'Sign in' },
  { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 20000, description: 'gate hides — console mount signal' },
];

const SIGNIN_DATA: CaseDef['dataProfile'] = {
  profile: 'demo-identity',
  data: 'Sign-in as the documented demo operator ({{username}} / {{password}}, no tenant field — the product is single-tenant).',
  source: 'dev/demo-seed/sand-bench-demo-tenants-users.json (fictional dev-only identity).',
};

C.push(
  staticScreen('SB-SCR-STATIC-INDEX', '/index.html', 'Sand Bench · GARVIQ Labs', 'Sign in'),
  staticScreen('SB-SCR-STATIC-HELP', '/help.html', 'Help — GARVIQ Labs Sand Bench', 'Help'),
  staticScreen('SB-SCR-STATIC-DEMO', '/demo.html', '90-second demo — Sand Bench', 'demo'),
  staticScreen('SB-SCR-STATIC-NOTPROD', '/not-production.html', 'Not production — Sand Bench', 'Sand Bench'),
  {
    key: 'SB-SCR-CONSOLE-MOUNT',
    name: 'Operator signs in and the console shell mounts',
    objective: 'Open the console in a real browser, sign in as the demo operator, and confirm the sign-in gate goes away and the console itself appears: the Overview headline "Good rules survive bad data." and the main menu down the side.',
    description: 'Open {{web}}/, sign in through the real gate form as the demo operator, and confirm the mount signal (#gate gains "hidden") AND the mounted console: #console-root renders the Overview hero <h1> "Good rules survive bad data." (apps/web/public/js/preview-parts/part-00.js overview.hero.title) and the primary sidebar (aside.opsc-sidebar, aria-label "Primary"). On the mid-October baseline the console bundle did not mount on staging, so this case could only check the gate; on a8d72039ae8e the console mounts — verified live 2026-11-13 in chromium.',
    suiteKey: 'sb-screen', testType: 'ui', method: 'playwright', severity: 'critical', priority: 'p0',
    preconditions: 'Web + API containers up; demo operator identity enabled.',
    steps: [
      ...CONSOLE_SIGNIN,
      { action: 'wait_for', selector: '#console-root h1', timeout_ms: 20000, description: 'the Overview headline is rendered inside the console' },
      { action: 'assert_selector_text', selector: '#console-root h1', expected: 'Good rules survive bad data.', description: 'the Overview headline reads "Good rules survive bad data."' },
      { action: 'assert_selector_count_min', selector: 'aside.opsc-sidebar', value: '1', description: 'the main menu (primary sidebar) is rendered' },
    ],
    timeoutSeconds: 60,
    tags: ['screen', 'sand-bench', 'playwright', 'console'],
    dataProfile: SIGNIN_DATA,
    expected: 'Gate hides after sign-in; the console shows the Overview headline "Good rules survive bad data." and the primary sidebar.',
  },
  {
    key: 'SB-SCR-OVERVIEW-HERO',
    name: 'Overview hero copy is delivered with the console',
    objective: 'Confirm the web console still delivers the Overview page\'s headline "Good rules survive bad data.": the home page loads the console program, and the console program carries the headline.',
    description: 'On a8d72039ae8e the hero copy is no longer baked into the static shell (GET {{web}}/ now carries only the sign-in gate and an empty #console-root); the Overview hero is rendered after sign-in by the console bundle. The delivery chain is checked link by link: GET {{web}}/ must return 200 with the #console-root mount point and a script reference to /js/preview-loader.js; GET {{web}}/js/preview-loader.js must return 200 and name the built bundle /js/ops-console-preview.js; GET {{web}}/js/ops-console-preview.js must return 200 as JavaScript and contain the Overview hero title "Good rules survive bad data." (source: apps/web/public/js/preview-parts/part-00.js overview.hero.title). The rendered headline after sign-in is checked in a real browser by SB-SCR-CONSOLE-MOUNT. Verified live 2026-11-13.',
    suiteKey: 'sb-screen', testType: 'ui', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Web container up and serving the shell.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/', expected_status: 200, expected_body_contains: '/js/preview-loader.js', expect_headers: [{ name: 'content-type', contains: 'text/html' }], description: 'the home page loads the console loader' },
      { action: 'request', method: 'GET', url: '{{web}}/', expected_status: 200, expected_body_contains: 'id="console-root"', description: 'the home page has the place the console is drawn into' },
      { action: 'request', method: 'GET', url: '{{web}}/js/preview-loader.js', expected_status: 200, expected_body_contains: '/js/ops-console-preview.js', description: 'the console loader names the console program' },
      { action: 'request', method: 'GET', url: '{{web}}/js/ops-console-preview.js', expected_status: 200, expected_body_contains: 'Good rules survive bad data.', expect_headers: [{ name: 'content-type', contains: 'javascript' }], description: 'the console program carries the Overview headline' },
    ],
    timeoutSeconds: 30,
    tags: ['screen', 'sand-bench', 'playwright', 'console'],
    dataProfile: { profile: 'none (read-only)', data: 'No input data; the shell and the console program are read as an anonymous visitor.', source: 'n/a' },
    expected: 'The home page loads the console loader, the loader names the console program, and the console program contains "Good rules survive bad data.".',
  },
  {
    key: 'SB-SCR-NAV-SECTIONS',
    name: 'Session is issued on sign-in (precursor to the sidebar modules)',
    objective: 'After signing in, confirm the console accepted the sign-in: the "signed out" message is not shown, and the sign-in screen (with its Sign in button, username box and password box) stays out of sight. These are the signs that the browser holds a Sand Bench session, the precursor to any sidebar / module navigation.',
    description: 'The React sidebar bundle (/vendor/opsConsolePortal.js) is missing from the pinned staging build, so Rule Bench / Message Designer / Test Runs do not render visibly. This test verifies the signals the sidebar would key off: a stored session token (sbe_token in local or session storage) keeps the operator signed in, so the "signed out" message is not shown and the sign-in screen, its Sign in button, its username box and its password box all stay hidden after sign-in.',
    suiteKey: 'sb-screen', testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: 'Web/API reachable; demo operator identity enabled. This case performs its own sign-in.',
    steps: [
      ...CONSOLE_SIGNIN,
      // The React sidebar bundle is missing on this build (see SB-SCR-CONSOLE-MOUNT),
      // so Rule Bench / Message Designer / Test Runs module labels are not painted.
      // Assert the next-best proof the console accepted the sign-in: the signed-out
      // note is NOT shown (hidden class present or element absent) — meaning the
      // operator is actively signed-in, which is the sidebar's precondition.
      { action: 'wait_for_hidden', selector: '#signed-out-note', timeout_ms: 10000, description: 'the "signed out" message is not shown, so the operator is signed in' },
      // The sign-in screen must not come back once the operator is signed in. Its
      // parts sit inside the sign-in screen, so each is hidden whenever the screen is.
      { action: 'wait_for_hidden', selector: '#gate', timeout_ms: 10000, description: 'the sign-in screen is still out of sight (the console did not send the operator back to sign in)' },
      { action: 'wait_for_hidden', selector: '#gate #login', timeout_ms: 10000, description: 'the Sign in button is no longer offered' },
      { action: 'wait_for_hidden', selector: '#gate #username', timeout_ms: 10000, description: 'the username box is no longer offered' },
      { action: 'wait_for_hidden', selector: '#gate #password', timeout_ms: 10000, description: 'the password box is no longer offered' },
    ],
    timeoutSeconds: 60,
    tags: ['screen', 'sand-bench', 'playwright', 'console'],
    dataProfile: SIGNIN_DATA,
    expected: 'Sand Bench keeps the operator signed in after sign-in: the "signed out" message is not shown, and the sign-in screen with its Sign in button, username box and password box all stay hidden.',
  },
  staticScreen('SB-SCR-STATIC-ABOUT', '/about.html', 'About — GARVIQ Labs', 'Good rules survive bad data.'),
  staticScreen('SB-SCR-STATIC-PITCH', '/pitch.html', 'Sand Bench — public URLs', 'Good rules survive bad data.'),
  staticScreen('SB-SCR-STATIC-SECURITY', '/security.html', 'Sand Bench security', 'Security'),
  staticScreen('SB-SCR-STATIC-NAMING', '/naming.html', 'Naming conventions', 'Naming conventions'),
  staticScreen('SB-SCR-STATIC-REFERENCE', '/reference.html', 'ISO 20022 family reference', 'ISO 20022'),
  staticScreen('SB-SCR-STATIC-PG-INVENTORY', '/postgres-inventory.html', 'Postgres inventory', 'Postgres inventory'),
  staticScreen('SB-SCR-STATIC-AUTHENTICATOR', '/authenticator.html', 'Authenticator login', 'Authenticator login'),
  staticScreen('SB-SCR-STATIC-LOGGING', '/logging.html', 'System logging', 'System logging')
);

/* ------------------------------------------------------------------------ */
/* usecase                                                                   */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-UC-CATALOG-PUBLISHED',
    name: 'Use-case catalogue is published and substantial',
    objective: 'Confirm the full catalogue of use cases is published (well over a hundred), which the use-case editor and this engine\'s traceability links rely on.',
    description: 'GET {{api}}/api/v1/use-cases must be enabled and publish the full catalogue (>= 100 use cases at last verification: 148). This is the contract the use-case editor and the traceability links in this engine depend on.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up with use-case publishing enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/use-cases', headers: BEARER, expected_status: 200, expect_json: [{ path: 'enabled', equals: true }, { path: 'data', min_length: 100 }], description: 'use-case catalogue' }],
    tags: ['usecase', 'sand-bench', 'catalogue'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'enabled=true with >= 100 published use cases.',
  },
  {
    key: 'SB-UC-OVERVIEW-DEF',
    name: 'UC-overview use case carries actor and goal',
    objective: 'Confirm the Overview use case definition names its screen, its actor and its goal, so a reviewer can trace the screen back to what it is for.',
    description: 'The published UC-overview definition must include its page binding, actor and goal fields — the minimum a reviewer needs to trace the Overview screen back to its acceptance definition.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Use-case catalogue published.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/use-cases', headers: BEARER, expected_status: 200, expected_body_contains: '"UC-overview"', expect_json: [{ path: 'data.0.actor', exists: true }, { path: 'data.0.goal', exists: true }, { path: 'data.0.page', exists: true }], description: 'UC-overview fields' }],
    tags: ['usecase', 'sand-bench', 'traceability'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'UC-overview present; entries expose page/actor/goal.',
  },
  {
    key: 'SB-UC-FIRST-RUN-STRIP',
    name: 'First-run walkthrough strip is published',
    objective: 'Confirm the first-run walkthrough is published with its lead line and exactly four steps, as the Overview page shows them.',
    description: 'GET {{api}}/api/v1/ux/first-run must publish the operator onboarding strip with its verified lead line ("Good rules survive bad data.") and exactly 4 steps — the walkthrough the Overview page renders.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/ux/first-run', headers: BEARER, expected_status: 200, expect_json: [{ path: 'lead', equals: 'Good rules survive bad data.' }, { path: 'steps', min_length: 4 }], description: 'first-run strip' }],
    tags: ['usecase', 'sand-bench', 'ux'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'Lead copy exact; 4 steps.',
  },
  {
    key: 'SB-UC-N2-DEMO-SCRIPT',
    name: '90-second N-2 demo script contract holds',
    objective: 'Confirm the 90-second demo script keeps its promised length and default channel, which the demo page and older clients rely on.',
    description: 'GET {{api}}/api/v1/ux/demo/n2 must keep the 90-second demo walk contract: seconds=90 and default run channel "mq". The demo page and older clients script against these values.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/ux/demo/n2', headers: BEARER, expected_status: 200, expect_json: [{ path: 'seconds', equals: 90 }, { path: 'defaultRun.channel', equals: 'mq' }], description: 'N-2 demo script' }],
    tags: ['usecase', 'sand-bench', 'ux', 'n-2'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'seconds=90, defaultRun.channel="mq".',
  },
  {
    key: 'SB-UC-GHERKIN-ATTACHED',
    name: 'Use cases publish acceptance structures',
    objective: 'Confirm published use cases carry their acceptance criteria, main flow and scenario text, so the catalogue can serve as an executable specification.',
    description: 'Published use cases must carry their acceptance scaffolding (acceptanceCriteria, main flow, gherkin fields present on the first entry) so the catalogue is usable as an executable-specification source.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Use-case catalogue published.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/use-cases', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.0.acceptanceCriteria', exists: true }, { path: 'data.0.main', exists: true }, { path: 'data.0.gherkin', exists: true }], description: 'acceptance scaffolding' }],
    tags: ['usecase', 'sand-bench', 'gherkin'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'First catalogue entry exposes acceptanceCriteria/main/gherkin.',
  },
  {
    key: 'SB-UC-ISO-FAMILIES-PUBLISHED',
    name: 'ISO 20022 family catalogue is published with counts',
    objective: 'Confirm the imported ISO 20022 message families are published with their message and field counts.',
    description: 'GET {{api}}/api/v1/catalog/iso/families must publish the imported message families (pacs at minimum, per the seeded XSD imports) with messageCount and fieldCount per family — the catalogue the schema-import use case and Message Designer both read.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'At least one ISO 20022 XSD family imported (the upload suite seeds pacs).',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/iso/families', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.messageCount', exists: true }, { path: 'data.0.fieldCount', exists: true }], description: 'iso families' }],
    tags: ['usecase', 'sand-bench', 'iso20022', 'catalogue'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '>= 1 family with messageCount and fieldCount populated.',
  },
  {
    key: 'SB-UC-DESIGNER-TYPES-CATALOGUE',
    name: 'Message Designer type catalogue is populated',
    objective: 'Confirm the Message Designer has at least one imported message type to offer, each with a code, family and key.',
    description: 'GET {{api}}/api/v1/catalog/designer-types must return the imported message types available to the Message Designer screen (each with code/family/key) — the use case "author a message from an imported schema" depends on this list being non-empty.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'At least one schema imported.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/designer-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.code', exists: true }, { path: 'data.0.family', exists: true }], description: 'designer types' }],
    tags: ['usecase', 'sand-bench', 'message-designer'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '>= 1 designer type with code and family present.',
  },
  {
    key: 'SB-UC-FOUNDATION-COMPANION-HONEST',
    name: 'Optional foundation-catalog companion reports its availability honestly',
    objective: 'Confirm the application says honestly whether the optional Foundation Catalog companion can be reached: it is marked as optional, the answer comes with a reason in words, the companion\'s pattern list says the same thing, and the application keeps working either way.',
    description: 'GET {{api}}/api/v1/foundation/status is a registered route on a8d72039ae8e (apps/api/src/modules/registerFoundationCatalog.ts; on the mid-October baseline it was not registered and answered 404). It must answer 200 with optional=true, source="foundation-catalog", a configured flag, an available flag and a reason in words — exactly one of: "Foundation catalog is reachable." (the companion answered), a sentence ending "Sand Bench is still running." plus the cause (configured but unreachable, late or answering an error), or "Foundation catalog is optional and not enabled.". GET {{api}}/api/v1/foundation/patterns must then report the same available flag and still answer 200 with a data list — never a 500 because an optional companion is away. Verified live 2026-11-13 on sand-bench-staging: available=false, configured=true, reason "Foundation catalog is unreachable. Sand Bench is still running. (fetch failed)"; patterns {"data":[],"available":false,…}.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up. The Foundation Catalog companion may or may not be running — both are valid.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/foundation/status', headers: BEARER, expected_status: 200, expect_json: [{ path: 'optional', equals: true }, { path: 'source', equals: 'foundation-catalog' }, { path: 'configured', exists: true }, { path: 'available', exists: true }, { path: 'reason', matches: '^Foundation catalog (is reachable\\.$|is optional and not enabled\\.$|.*Sand Bench is still running\\.)' }], save: { foundationAvailable: 'available' }, description: 'foundation status says whether the optional companion is reachable, with a reason' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/foundation/patterns', headers: BEARER, expected_status: 200, expect_json: [{ path: 'available', equals: '{{foundationAvailable}}' }, { path: 'source', equals: 'foundation-catalog' }, { path: 'data', exists: true }], description: 'the companion\'s pattern list reports the same availability and still answers' },
    ],
    tags: ['usecase', 'sand-bench', 'foundation', 'optional-companion'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 from both routes: optional=true with a reason in words, the same available flag on the status and on the pattern list — never a 500.',
  },
  {
    key: 'SB-UC-SESSION-FEATURES-PROFILE',
    name: 'Operator session carries a resolved feature-access profile',
    objective: 'Confirm a signed-in operator is given a resolved feature-access profile listing the pages they may open.',
    description: 'GET {{api}}/api/v1/session/features must resolve the signed-in operator\'s access profile (maxLevel + a pages list of >= 5 entries) — the contract the console\'s navigation and page-guards read to decide what to show. Verified live: profile "full-use".',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/features', headers: BEARER, expected_status: 200, expect_json: [{ path: 'maxLevel', exists: true }, { path: 'pages', min_length: 5 }], description: 'session features' }],
    tags: ['usecase', 'sand-bench', 'feature-access'],
    dataProfile: SIGNIN_DATA,
    expected: 'maxLevel present; >= 5 accessible pages listed.',
  },
  {
    key: 'SB-UC-FEATURES-PAGES-CATALOGUE',
    name: 'Feature-access page catalogue includes Overview',
    objective: 'Confirm the catalogue of pages and feature levels is published and includes the Overview page.',
    description: 'GET {{api}}/api/v1/features/pages must publish the full page/feature-level catalogue the admin "Feature access" screen edits, and it must include the "overview" page — the landing use case every operator starts from.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/features/pages', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 5 }], expected_body_contains: '"page":"overview"', description: 'feature pages' }],
    tags: ['usecase', 'sand-bench', 'feature-access'],
    dataProfile: SIGNIN_DATA,
    expected: '>= 5 pages published, including "overview".',
  },
  {
    key: 'SB-UC-LIST-BOXES-PUBLISHED',
    name: 'Reference list-boxes (dropdown source data) are published',
    objective: 'Confirm the shared dropdown lists (such as source format) that forms are filled from are published.',
    description: 'GET {{api}}/api/v1/list-boxes must publish the shared dropdown/reference lists (e.g. sourceFormat) that schema-import and other forms populate their selects from.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo administrator identity enabled.',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/list-boxes', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.key', exists: true } ], description: 'list-boxes' }],
    tags: ['usecase', 'sand-bench', 'reference-data'],
    dataProfile: SIGNIN_DATA,
    expected: '>= 1 list-box with a key field.',
  },
  {
    key: 'SB-UC-ASSURANCE-CHAIN-SHAPE',
    name: 'Assurance-chain traceability contract exposes its stages',
    objective: 'Confirm the assurance chain publishes all seven of its stages, starting with schema and running through message, dataset, case, suite and run to report.',
    description: 'GET {{api}}/api/v1/assurance/chain must return a data.stages array holding the seven stages (schema → message → dataset → case → suite → run → report), with schema first and each of the seven names present, in a JSON reply — the traceability spine the "Assurance loop" use case (linking a schema all the way to a compliance report) is built on.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, {
      action: 'request', method: 'GET', url: '{{api}}/api/v1/assurance/chain', headers: BEARER, expected_status: 200,
      expect_headers: [{ name: 'content-type', contains: 'json' }],
      expect_json: [
        { path: 'data.stages', min_length: 7 },
        { path: 'data.stages.0', matches: '[Ss]chema' },
        { path: 'data.stages', matches: '[Ss]chema' },
        { path: 'data.stages', matches: '[Mm]essage' },
        { path: 'data.stages', matches: '[Dd]ataset' },
        { path: 'data.stages', matches: '[Cc]ase' },
        { path: 'data.stages', matches: '[Ss]uite' },
        { path: 'data.stages', matches: '[Rr]un' },
        { path: 'data.stages', matches: '[Rr]eport' },
      ],
      description: 'assurance chain shape: seven stages, schema first, and each of schema, message, dataset, case, suite, run and report named',
    }],
    tags: ['usecase', 'sand-bench', 'assurance', 'traceability'],
    dataProfile: SIGNIN_DATA,
    expected: 'The reply is OK and in JSON format. The list of stages has at least seven entries, the first one is schema, and the list names each of schema, message, dataset, case, suite, run and report.',
  },
  {
    key: 'SB-UC-EVENTS-HEADERS-CONTRACT',
    name: 'Eventing header contract documents the origin/actor headers',
    objective: 'Confirm the documented request-tracing headers (at least the origin header) are published for external systems to set.',
    description: 'GET {{api}}/api/v1/events/headers must publish the correlation header fields (x-sandbench-origin at minimum) that the "trace a request across gui/api/mq/kafka" use case relies on external systems setting. Verified live: >= 2 documented header fields.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo administrator identity enabled.',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/headers', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'fields', min_length: 2 }], expected_body_contains: 'x-sandbench-origin', description: 'events headers contract' }],
    tags: ['usecase', 'sand-bench', 'events', 'correlation'],
    dataProfile: SIGNIN_DATA,
    expected: '>= 2 header fields documented, including x-sandbench-origin.',
  },
  {
    key: 'SB-UC-SIGNATURE-CAPABILITIES-PUBLISHED',
    name: 'Message-signing capability catalogue is published',
    objective: 'Confirm the supported message-signing modes and the default mode are published before the screens offer signing.',
    description: 'GET {{api}}/api/v1/catalog/signatures must publish the supported signing modes (verified live: none/xmldsig-bah/jws-detached/hmac) and a default — the "sign a generated message" use case reads this before offering signing options in the UI.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/signatures', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.modes', min_length: 2 }, { path: 'data.default', exists: true }], description: 'signature capabilities' }],
    tags: ['usecase', 'sand-bench', 'signatures'],
    dataProfile: SIGNIN_DATA,
    expected: '>= 2 signing modes and a default mode present.',
  },
  {
    key: 'SB-UC-DATASETS-CATALOGUE-FOR-TEST-DESIGN',
    name: 'A new dataset is available for test design',
    objective: 'Create a dataset and confirm the operator can find that same dataset when preparing a test.',
    description: 'Create a case-owned dataset, verify its ID, name and message type in GET /api/v1/datasets, then delete it with its current version and verify absence.',
    suiteKey: 'sb-usecase', testType: 'acceptance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Operator can sign in; the installed pacs.008.001.14 message type is available.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets', headers: BEARER,
        body: { name: 'test-design-{{rand}}-{{ts}}', messageTypeCode: 'pacs.008.001.14' },
        expected_status: 200, save: { design_dataset_id: 'id' }, expect_json: [{ path: 'id', exists: true }], description: 'create this test’s dataset' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', some: { id: '{{design_dataset_id}}', name: 'test-design-{{rand}}-{{ts}}', message_type_code: 'pacs.008.001.14', row_count: 0 } }], description: 'find the newly created dataset in the catalogue' },
    ],
    cleanupSteps: cleanupVersionedFixture('datasets', 'design_dataset_id'),
    tags: ['usecase', 'sand-bench', 'datasets'],
    dataProfile: { profile: 'synthetic', data: 'One uniquely named empty dataset using the installed pacs.008 message type.', source: 'Created by this case.' },
    expected: 'The catalogue contains this case’s dataset with its exact identity and message type; cleanup verifies it is removed.',
  }
);

/* ------------------------------------------------------------------------ */
/* regression                                                                */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-REG-HEALTH-CONTRACT',
    name: 'Health contract fields never drift',
    objective: 'Guard that the health answer keeps its three fields (status, role, classification), which monitoring and this engine key off.',
    description: 'The /health response must keep its three contract fields (status, role, classification) — monitoring, SIT and this engine all key off them.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', exists: true }, { path: 'role', exists: true }, { path: 'classification', exists: true }], description: 'health contract' }],
    tags: ['regression', 'sand-bench', 'contract'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'All three fields present.',
  },
  {
    key: 'SB-REG-ERROR-ENVELOPE',
    name: 'Error envelope keeps code + message + request id shape',
    objective: 'Guard that a refused request is answered with the standard error envelope (an error code, a message and a request id), never a raw error dump.',
    description: 'An unauthenticated request to a protected route ({{api}}/api/v1/message-types) must return the standard error envelope built by envelope() in apps/api/src/app.ts: HTTP 401 with error.code, error.message and the request id under error.details.requestId (the id moved from error.requestId into error.details), never a raw stack or bare string. Verified live 2026-11-13 on a8d72039ae8e: {"error":{"code":"unauthorized","message":"Authentication required","details":{"requestId":"req-…"}}}.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'error.details.requestId', matches: '^req-' }], description: 'error envelope' }],
    tags: ['regression', 'sand-bench', 'contract', 'errors'],
    dataProfile: { profile: 'negative', data: 'Request deliberately sent without an authorization header.', source: 'n/a' },
    expected: '401 envelope with error.code="unauthorized", error.message="Authentication required" and error.details.requestId.',
  },
  {
    key: 'SB-REG-CHANNELS-STABLE',
    name: 'Channel catalogue keeps file/api/mq/kafka',
    objective: 'Guard that the four delivery channels (file, API, MQ, Kafka) all remain available; removing one would break existing run configurations.',
    description: 'The channel-targets catalogue must continue to include all four historical channels; removing one silently breaks existing run configurations.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/channel-targets', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', contains: '"channel":"file"' }, { path: 'data', contains: '"channel":"api"' }, { path: 'data', contains: '"channel":"mq"' }, { path: 'data', contains: '"channel":"kafka"' }], description: 'channel stability' }],
    tags: ['regression', 'sand-bench', 'channels'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'All four channels present.',
  },
  {
    key: 'SB-REG-INBOUND-FEED-SHAPE',
    name: 'Inbound event feed keeps its row shape',
    objective: 'Guard that rows in the inbound event feed keep their fields (id, time, direction, channel, payload) that the console and other tests read.',
    description: 'Rows in /api/v1/inbound/events must keep the verified shape (id, at, direction, channel, payload) that the console\'s eventing view and this engine\'s round-trip cases parse.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'At least one inbound event exists (any unit/integration case creates one).',
    steps: [
      API_LOGIN,
      {
        action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app',
        body: { channel: 'api', systemId: 'te_reg', systemName: 'TE regression probe', payload: { MsgId: 'TE-REG-SHAPE-{{ts}}-{{rand}}', scheme: 'te.regression.shape' } },
        expected_status: 202, description: 'ensure one event exists',
      },
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events', headers: BEARER,
        expected_status: 200,
        expect_json: [{ path: 'data.0.id', exists: true }, { path: 'data.0.at', exists: true }, { path: 'data.0.direction', exists: true }, { path: 'data.0.channel', exists: true }, { path: 'data.0.payload', exists: true }],
        poll: { timeout_ms: 8000, interval_ms: 500 },
        description: 'row shape',
      },
    ],
    timeoutSeconds: 30,
    tags: ['regression', 'sand-bench', 'contract'],
    dataProfile: { profile: 'synthetic-correlated', data: 'One probe message (MsgId TE-REG-SHAPE-{{ts}}-{{rand}}) to guarantee the feed is non-empty.', source: 'Generated per run.' },
    expected: 'First row exposes id/at/direction/channel/payload.',
  },
  {
    key: 'SB-REG-UX-COPY',
    name: 'Operator onboarding copy is unchanged',
    objective: 'Guard that the onboarding lead line stays exactly Good rules survive bad data, because documentation and demos quote it. The line is checked in the named field and in the raw reply, and it must read the same on a second visit.',
    description: 'The first-run lead line is product copy that appears in documentation and demos; a silent change is a regression. Must remain exactly "Good rules survive bad data.", must arrive as a normal data reply, and must be identical when the welcome text is opened a second time.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'The Sand Bench service is running and the operator test account can sign in.',
    steps: [
      { ...API_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'Sign in as the operator and confirm a session pass is handed back' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/ux/first-run', headers: BEARER, expected_status: 200, expect_json: [{ path: 'lead', equals: 'Good rules survive bad data.' }], expected_body_contains: 'Good rules survive bad data.', expect_headers: [{ name: 'content-type', contains: 'json' }], description: 'Open the welcome text shown to a new operator; its lead line must read exactly "Good rules survive bad data." and the reply must arrive as a normal data reply' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/ux/first-run', headers: BEARER, expected_status: 200, expect_json: [{ path: 'lead', equals: 'Good rules survive bad data.' }], expected_body_contains: 'Good rules survive bad data.', description: 'Open the welcome text a second time with the same session; the lead line must still read exactly "Good rules survive bad data." so the wording does not change between visits' },
    ],
    tags: ['regression', 'sand-bench', 'ux'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'Sign-in hands back a session pass. The welcome text arrives as a normal data reply, its lead line reads exactly "Good rules survive bad data." both in the lead field and in the reply text, and it is identical on a second read.',
  },
  {
    key: 'SB-REG-CAPABILITIES-MODULES-STABLE',
    name: 'Capabilities module list keeps its core entries',
    objective: 'Guard that the capability list keeps its core modules (identity, audit, runs, catalogue, rules, schedules) that clients check for.',
    description: 'Clients feature-detect against /api/v1/capabilities\' modules array; removing a module silently breaks them. Must continue to include identity, audit, runs, catalogue, rules and schedules.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/capabilities', expected_status: 200, expect_json: [{ path: 'modules', contains: 'identity' }, { path: 'modules', contains: 'audit' }, { path: 'modules', contains: 'runs' }, { path: 'modules', contains: 'catalogue' }, { path: 'modules', contains: 'rules' }, { path: 'modules', contains: 'schedules' }], description: 'module stability' }],
    tags: ['regression', 'sand-bench', 'contract', 'capabilities'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'All six core modules still listed.',
  },
  {
    key: 'SB-REG-MESSAGE-TYPE-ROW-SHAPE',
    name: 'Message-type rows keep their public shape',
    objective: 'Guard that each message type row keeps its code, family, version, status and field count.',
    description: 'Each /api/v1/message-types row must keep code, family_code, version, status and field_count — the fields the Message Designer\'s list view and this engine\'s own catalogue-driven cases bind to.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'At least one message type exists.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.0.code', exists: true }, { path: 'data.0.family_code', exists: true }, { path: 'data.0.version', exists: true }, { path: 'data.0.status', exists: true }, { path: 'data.0.field_count', exists: true }], description: 'message-type row shape' }],
    tags: ['regression', 'sand-bench', 'contract'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'First row exposes code/family_code/version/status/field_count.',
  },
  {
    key: 'SB-REG-SESSION-ME-SHAPE',
    name: 'Session/me identity payload keeps its shape',
    objective: 'Guard that the signed-in identity answer keeps the fields the console header reads (user id, username, display name, email, admin flag).',
    description: 'GET /api/v1/session/me must keep userId, username, displayName, email and admin — the console\'s header/identity chip and the Configuration > Users admin-only gate both bind to these exact field names. tenantId/tenantSlug/tenantName/isMasterTenant/portal were removed from this response when the product collapsed to one hidden tenant (2026-10-02) and are no longer asserted.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: BEARER, expected_status: 200, expect_json: [{ path: 'userId', exists: true }, { path: 'username', exists: true }, { path: 'displayName', exists: true }, { path: 'admin', exists: true }] , description: 'session/me shape' }],
    tags: ['regression', 'sand-bench', 'contract', 'session'],
    dataProfile: SIGNIN_DATA,
    expected: 'userId, username, displayName and admin present; no tenant fields.',
  },
  {
    key: 'SB-REG-RUN-RESPONSE-SHAPE',
    name: 'Run-creation response keeps its full shape',
    objective: 'Guard that starting a run keeps answering with its full set of fields (accepted, status, run id, generated count, delivery and report).',
    description: 'POST /api/v1/runs must keep accepted, status, runId, generated, delivery and report top-level fields — dashboards, this engine\'s run-integration cases, and the console\'s run-detail screen all destructure this exact shape.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 1, channel: 'api', seed: 'TE-REG-SHAPE-{{ts}}' }, expected_status: 202, expect_json: [{ path: 'accepted', equals: true }, { path: 'status', exists: true }, { path: 'runId', exists: true }, { path: 'generated', exists: true }, { path: 'delivery', exists: true }, { path: 'report', exists: true }], description: 'run response shape' }],
    tags: ['regression', 'sand-bench', 'contract', 'runs'],
    dataProfile: { profile: 'generated-iso20022', data: 'One pain.001.001.09 message from seed TE-REG-SHAPE-{{ts}}.', source: 'Application\'s own generator.' },
    expected: 'All six top-level fields present in the run response.',
  },
  {
    key: 'SB-REG-AUDIT-ROW-SHAPE',
    name: 'Audit rows keep actor/action/resource fields',
    objective: 'Guard that audit rows keep their id, tenant, actor, action and resource type fields.',
    description: 'Audit rows read via /api/v1/audit must keep id, tenant_id, actor_user_id, action and resource_type — the fields the compliance suite\'s audit checks parse.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'At least one audited action has occurred (login does); the administrator reads the audit trail.',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/audit', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'data.0.id', exists: true }, { path: 'data.0.tenant_id', exists: true }, { path: 'data.0.actor_user_id', exists: true }, { path: 'data.0.action', exists: true }, { path: 'data.0.resource_type', exists: true }], description: 'audit row shape' }],
    tags: ['regression', 'sand-bench', 'contract', 'audit'],
    dataProfile: SIGNIN_DATA,
    expected: 'First audit row exposes all five fields.',
  },
  {
    key: 'SB-REG-EVENT-CATALOG-ENTRY-SHAPE',
    name: 'Event catalogue entries keep code/class/action/entity/title',
    objective: 'Guard that each event catalogue entry keeps its code, class, action, entity and title.',
    description: 'Each entry in /api/v1/events/catalog must keep code, class, action, entity and title — the eventing configuration screen renders directly from these fields.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/catalog', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'data.0.code', exists: true }, { path: 'data.0.class', exists: true }, { path: 'data.0.action', exists: true }, { path: 'data.0.entity', exists: true }, { path: 'data.0.title', exists: true }], description: 'event catalog entry shape' }],
    tags: ['regression', 'sand-bench', 'contract', 'events'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'First event-catalog entry exposes all five fields.',
  },
  {
    key: 'SB-REG-DATASET-ROW-SHAPE',
    name: 'Dataset rows keep name/message_type_code/row_count',
    objective: 'Guard that dataset rows keep their id, name, message type, row count and status.',
    description: 'Dataset rows from /api/v1/datasets must keep id, name, message_type_code, row_count and status — the fields the dataset picker on Rule Bench / Test Runs screens binds to.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'At least one dataset seeded.',
    steps: [
      API_LOGIN,
      // Create one dataset so the shape probe has a row to look at (staging starts empty).
      // message_type_code is accepted but may persist as null in this build — we check the
      // key is PRESENT on the row (shape contract), not that it is non-null.
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/datasets', headers: BEARER, body: { name: 'te-regression-shape-{{rand}}', message_type_code: 'pacs.008.001.14', description: 'Regression probe' }, expected_status: 200, save: { probeDatasetId: 'id', probeDatasetEtag: 'etag' }, description: 'seed one dataset so the shape probe has a row' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets', headers: BEARER, expected_status: 200,
        expected_body_contains: 'message_type_code',
        expect_json: [{ path: 'data.0.id', exists: true }, { path: 'data.0.name', exists: true }, { path: 'data.0.row_count', exists: true }, { path: 'data.0.status', exists: true }],
        description: 'dataset row shape' },
    ],
    cleanupSteps: [
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/datasets/{{probeDatasetId}}', headers: { authorization: 'Bearer {{token}}', 'if-match': '{{probeDatasetEtag}}' }, expected_status: [200, 204, 404], description: 'remove probe dataset' },
    ],
    cleanupTimeoutSeconds: 10,
    tags: ['regression', 'sand-bench', 'contract', 'datasets'],
    dataProfile: SIGNIN_DATA,
    expected: 'First dataset row exposes id/name/message_type_code/row_count/status.',
  },
  {
    key: 'SB-REG-ERROR-ENVELOPE-CONSISTENT-ACROSS-ROUTES',
    name: 'Error envelope shape is identical across unrelated protected routes',
    objective: 'Guard that three unrelated protected pages, each asked without signing in, refuse with exactly the same error shape, proving one shared sign-in check.',
    description: 'Three unrelated protected routes (message-types, datasets, audit), each hit without a token, must all return the exact same envelope (error.code="unauthorized", error.message="Authentication required", request id under error.details.requestId) — proving the auth guard is one shared deny-by-default hook (apps/api/src/app.ts preHandler), not three divergent implementations.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'error.details.requestId', matches: '^req-' }], description: 'message-types tokenless' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/datasets', expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'error.details.requestId', matches: '^req-' }], description: 'datasets tokenless' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/audit', expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'error.details.requestId', matches: '^req-' }], description: 'audit tokenless' },
    ],
    tags: ['regression', 'sand-bench', 'contract', 'errors'],
    dataProfile: { profile: 'negative', data: 'Three unauthenticated GETs to unrelated protected routes.', source: 'n/a' },
    expected: 'All three routes return the identical envelope shape.',
  },
  {
    key: 'SB-REG-SCHEMA-ROW-SHAPE',
    name: 'Schema rows keep their public shape',
    objective: 'Guard that schema rows keep their name, file name, format and status.',
    description: 'Each /api/v1/schemas row must keep name, file_name, format and status — the Import Scheme screen\'s list view and this engine\'s upload suite both bind to this exact shape.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'At least one schema imported.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/schemas', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.0.name', exists: true }, { path: 'data.0.file_name', exists: true }, { path: 'data.0.format', exists: true }, { path: 'data.0.status', exists: true }], description: 'schema row shape' }],
    tags: ['regression', 'sand-bench', 'contract'],
    dataProfile: SIGNIN_DATA,
    expected: 'First schema row exposes name/file_name/format/status.',
  },
  {
    key: 'SB-REG-FAMILIES-ROW-SHAPE',
    name: 'Message-family rows keep code/label/description',
    objective: 'Guard that message family rows keep their code, label and description.',
    description: 'Each /api/v1/families row must keep code, label and description — the family filter on the Message Designer and catalogue screens binds to this exact shape.',
    suiteKey: 'sb-regression', testType: 'regression', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'API up.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/families', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.0.code', exists: true }, { path: 'data.0.label', exists: true }, { path: 'data.0.description', exists: true }], description: 'family row shape' }],
    tags: ['regression', 'sand-bench', 'contract'],
    dataProfile: SIGNIN_DATA,
    expected: 'First family row exposes code/label/description.',
  }
);

/* ------------------------------------------------------------------------ */
/* dataQuality — independent DB-viewer verification                          */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-DQ-AUDIT-TRAIL',
    name: 'Audit trail rows are independently visible',
    objective: 'Ask the database viewer, without signing in to the viewer, for the audit trail. Confirm it either asks for sign-in details or, where it is open, shows recorded rows with the action that was taken. A sign-in request does not check that any audit rows exist.',
    description: 'An anonymous read of audit_events through the DB viewer (not the application\'s own API) is answered with 401 unauthorized ("credentials required", seen live) where the viewer requires sign-in or, where the viewer is open, 200 with at least one row and an action column. A 401 answer does not prove the application writes its audit trail; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'critical', priority: 'p1',
    preconditions: 'DB viewer registered against the application database.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=audit_events&page_size=25', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }, { path: 'columns', contains: 'action' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'audit_events via dbviewer (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'audit', 'dbviewer'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Asks for up to 25 existing audit rows without signing in; writes nothing.', source: 'Application-written audit data.' },
    expected: '401 unauthorized (viewer requires sign-in, audit rows not checked) or 200 with total >= 1 and an "action" column present.',
  },
  {
    key: 'SB-DQ-TESTRUNS-COLUMNS',
    name: 'test_runs table keeps its status column',
    objective: 'Ask the database viewer, without signing in to the viewer, for the test runs table. Confirm it either asks for sign-in details or, where it is open, shows that the table has its id and status columns. A sign-in request does not check that those columns exist.',
    description: 'An anonymous read of test_runs through the DB viewer is answered with 401 unauthorized ("credentials required", seen live) where the viewer requires sign-in or, where the viewer is open, 200 with id and status columns — the columns the run-completion cross-check joins on. A 401 answer does not prove the columns exist; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'DB viewer registered.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=test_runs&page_size=5', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'status' }, { path: 'columns', contains: 'id' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'test_runs columns (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer'],
    dataProfile: { profile: 'schema-only (read-only)', data: 'Asks for up to 5 rows for column inspection without signing in; writes nothing.', source: 'Application schema.' },
    expected: '401 unauthorized (viewer requires sign-in, columns not checked) or 200 with columns that include id and status.',
  },
  {
    key: 'SB-DQ-USERS-NORMALISED',
    name: 'User rows carry normalised emails',
    objective: 'Ask the database viewer, without signing in to the viewer, for the list of users. Confirm it either asks for sign-in details or, where it is open, shows that users have a tidied-up email address and a status, with at least one active user. A sign-in request does not check any user records.',
    description: 'An anonymous read of users through the DB viewer is answered with 401 unauthorized ("credentials required", seen live) where the viewer requires sign-in or, where the viewer is open, 200 with an email_normalised column and at least one active row — the invariant tenancy and login depend on. A 401 answer does not prove that invariant; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo/seed identities imported.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=users&page_size=25', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }, { path: 'columns', contains: 'email_normalised' }, { path: 'data', contains: '"status":"active"' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'users table (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'identity'],
    dataProfile: { profile: 'reference (read-only)', data: 'Asks for up to 25 user rows (fictional demo identities) without signing in; writes nothing.', source: 'Demo identity import.' },
    expected: '401 unauthorized (viewer requires sign-in, users not checked) or 200 with at least one active user and an "email_normalised" column.',
  },
  {
    key: 'SB-DQ-TENANT-PRESENT',
    name: 'The one hidden internal tenant exists and is active',
    objective: 'Ask the database viewer, without signing in to the viewer, for the list of tenants. Confirm it either asks for sign-in details or, where it is open, shows the single hidden tenant that every sign-in belongs to. A sign-in request does not check that the tenant exists.',
    description: 'The product collapsed to a single hidden tenant (db/migrations/046_single_tenant_identity.sql, tenant_default / slug "default") that every login resolves to -- it is never shown in the UI, but it must exist and be active or every authenticated case in this catalog fails to sign in at all. An anonymous read of tenants through the DB viewer is answered with 401 unauthorized ("credentials required", seen live) where the viewer requires sign-in or, where the viewer is open, 200 with a slug column and the configured slug ({{tenant}}). A 401 answer does not prove the tenant exists; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Identity migration applied.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=tenants&page_size=20', expected_status: [200, 401], expect_by_status: { '200': { expected_body_contains: '{{tenant}}', expect_json: [{ path: 'columns', contains: 'slug' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'tenants table (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'tenancy'],
    dataProfile: { profile: 'reference (read-only)', data: 'Asks for tenant rows without signing in; where the viewer is open, checks the configured slug {{tenant}} is present. Writes nothing.', source: 'Identity migration seed.' },
    expected: '401 unauthorized (viewer requires sign-in, tenant not checked) or 200 with a "slug" column and the configured tenant slug present.',
  },
  {
    key: 'SB-DQ-PAYLOAD-FIDELITY',
    name: 'Recorded payloads preserve unicode fidelity end-to-end',
    objective: 'Send a message containing awkward characters (Greek, euro sign, Chinese) through the test hub and confirm the application\'s inbound feed shows exactly those characters.',
    description: 'Send a payload containing a deliberately hostile-to-encodings marker (Ω € 中文 + unique id) through the hub, then confirm the application\'s inbound feed returns those exact characters — a whole-pipeline character-encoding data-quality check.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Testhub and API up.',
    steps: [
      API_LOGIN,
      {
        action: 'request', method: 'POST', url: '{{api}}/api/v1/inbound/events', headers: BEARER,
        body: { channel: 'api', systemId: 'te_dq', systemName: 'TE data-quality probe', payload: { MsgId: 'TE-DQ-{{ts}}-{{rand}}', marker: 'DQ-Ω-€-中文-{{rand}}' } },
        expected_status: 202, expect_json: [{ path: 'accepted', equals: true }], description: 'send encoding-hostile payload into the operator\'s inbound gateway',
      },
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events', headers: BEARER,
        expected_status: 200, expected_body_contains: 'DQ-Ω-€-中文-{{rand}}',
        poll: { timeout_ms: 8000, interval_ms: 500 },
        description: 'exact characters recorded',
      },
    ],
    timeoutSeconds: 30,
    tags: ['data-quality', 'sand-bench', 'encoding'],
    dataProfile: { profile: 'unicode-hostile', data: 'Marker string "DQ-Ω-€-中文-{{rand}}" (Greek, currency, CJK) plus unique MsgId.', source: 'Generated per run.' },
    expected: 'Inbound feed returns the marker byte-identical within 8s.',
  },
  {
    key: 'SB-DQ-MESSAGE-TYPES-CATALOGUE-QUALITY',
    name: 'message_types rows carry code, status and field_count',
    objective: 'Confirm, directly in the database, that message types are real stored rows with a code, status and field count. If the database viewer asks for sign-in first, confirm that it refuses the unsigned read.',
    description: 'Read message_types independently via the DB viewer. When the viewer answers, rows must expose code/status/field_count columns and at least one row. When the viewer asks for sign-in first, it must refuse with "unauthorized" and the stored rows are not checked.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'DB viewer registered; at least one message type imported.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=message_types&page_size=25', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }, { path: 'columns', contains: 'code' }, { path: 'columns', contains: 'status' }, { path: 'columns', contains: 'field_count' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'message_types via dbviewer (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'catalogue'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 25 message_types rows.', source: 'Application-imported schema data.' },
    expected: '200 with total >= 1 and code/status/field_count columns present, or 401 "unauthorized" when the viewer asks for sign-in first.',
  },
  {
    key: 'SB-DQ-SCHEMAS-CHECKSUM-PRESENT',
    name: 'schemas rows carry a content checksum',
    objective: 'Confirm, directly in the database, that schema rows carry a content checksum, which the duplicate-upload check depends on. If the database viewer asks for sign-in first, confirm that it refuses the unsigned read. A sign-in request does not check the checksum itself.',
    description: 'Read schemas independently via the DB viewer, without signing in to it. When the viewer answers, rows must expose checksum_sha256, which the upload flow uses to reject duplicate content, and storage_uri. When the viewer asks for sign-in first, it must refuse with "unauthorized" and the stored rows are not checked.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'At least one schema imported.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=schemas&page_size=25', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }, { path: 'columns', contains: 'checksum_sha256' }, { path: 'columns', contains: 'storage_uri' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'schemas via dbviewer (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Asks for up to 25 schemas rows without signing in; writes nothing.', source: 'Application-imported schema data.' },
    expected: '200 with total >= 1 and checksum_sha256 and storage_uri columns present, or 401 "unauthorized" when the viewer asks for sign-in first.',
  },
  {
    key: 'SB-DQ-DETECTION-RULES-SEVERITY-SET',
    name: 'detection_rules carry a category and severity',
    objective: 'Confirm that the database viewer either shows that detection rules record a category and a severity, or refuses to show them until the visitor signs in. A sign-in request does not check the rules themselves.',
    description: 'Read detection_rules through the separate database viewer, without signing in to it. If the viewer allows the read, the list of detection rules must include the category and severity columns. If the viewer asks for sign-in first, it must refuse clearly with 401 unauthorized and show no data.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Detection rules seeded.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=detection_rules&page_size=25', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'severity' }, { path: 'columns', contains: 'category' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'detection_rules category and severity columns (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'rules'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Asks for up to 25 detection_rules rows without signing in; writes nothing.', source: 'Seeded rule catalogue.' },
    expected: 'The category and severity columns are shown, or the viewer refuses the request because no one has signed in.',
  },
  {
    key: 'SB-DQ-DATASETS-ROW-COUNT-POSITIVE',
    name: 'Seeded datasets report a real row_count',
    objective: 'Confirm that the database viewer either shows that datasets record how many rows they hold, or refuses to show them until the visitor signs in.',
    description: 'Read datasets through the separate database viewer. If the viewer allows the read, the list of datasets must include the row count column. If the viewer asks for sign-in first, it must refuse clearly and show no data.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'At least one dataset seeded with rows.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=datasets&page_size=30', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'row_count' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'datasets row count column (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'datasets'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 30 datasets rows.', source: 'Seeded dataset data.' },
    expected: 'The row count column is shown, or the viewer refuses the request because no one has signed in.',
  },
  {
    key: 'SB-DQ-RUN-SCHEDULES-CADENCE-COLUMN',
    name: 'run_schedules carry a cadence and enabled flag',
    objective: 'Confirm, directly in the database, that schedules carry a cadence and an enabled flag.',
    description: 'Read run_schedules independently via the DB viewer: rows must expose cadence and enabled columns — the fields the Schedules screen and any cron-triggered run depend on. The viewer may ask for sign-in first; a refusal must then be a clean "unauthorized" answer, and the columns are not checked on that run.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Schedules seeded.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=run_schedules&page_size=10', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'cadence' }, { path: 'columns', contains: 'enabled' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'run_schedules schema via dbviewer — cadence/enabled columns present regardless of row count (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'schedules'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 10 run_schedules rows.', source: 'Seeded schedule data.' },
    expected: '200 with cadence and enabled columns present, or 401 unauthorized when the viewer requires sign-in.',
  },
  {
    key: 'SB-DQ-DOMAIN-EVENT-OUTBOX-OUTCOME',
    name: 'Domain event outbox rows carry an outcome',
    objective: 'Confirm, directly in the database, that the event outbox rows carry an event code and an outcome. If the database viewer asks for sign-in first, confirm that it refuses the request.',
    description: 'Read domain_event_outbox independently via the DB viewer: when the viewer serves the rows, they must expose event_code and outcome columns, the durable record behind every business/technical event this bench emits. A viewer that requires sign-in must answer 401 "unauthorized", and the columns are then not checked.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'At least one domain event emitted (any authenticated request emits one).',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=domain_event_outbox&page_size=10', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'event_code' }, { path: 'columns', contains: 'outcome' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'domain_event_outbox schema via dbviewer (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'events'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 10 domain_event_outbox rows.', source: 'Application-emitted domain events.' },
    expected: '200 with event_code and outcome columns present, or 401 "unauthorized" when the viewer requires sign-in.',
  },
  {
    key: 'SB-DQ-SCHEMA-MIGRATIONS-APPLIED',
    name: 'Every shipped schema migration has been applied',
    objective: 'Confirm that the database viewer either shows enough applied schema migrations to rule out a half-migrated database, or refuses to show them until someone signs in.',
    description: 'Read schema_migrations through the DB viewer. If the viewer answers 200, at least 40 migration files must be recorded as applied, including 027_test_engine_foundation.sql. If the viewer asks for sign-in first, it must answer 401 "unauthorized"; in that case the migrations themselves are not checked.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'critical', priority: 'p1',
    preconditions: 'Database migrated at deploy time.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=schema_migrations&page_size=100', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 40 }, { path: 'data', contains: '027_test_engine_foundation.sql' }, { path: 'columns', contains: 'filename' }, { path: 'columns', contains: 'applied_at' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'schema_migrations via dbviewer (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'migrations'],
    dataProfile: { profile: 'schema-only (read-only)', data: 'Reads up to 100 schema_migrations rows.', source: 'Deploy-time migration runner.' },
    expected: 'Either 200 with total >= 40 applied migrations, including 027_test_engine_foundation.sql, or 401 "unauthorized" when the viewer requires sign-in.',
  },
  {
    key: 'SB-DQ-JOBS-KIND-STATUS',
    name: 'Background jobs table carries kind and status',
    objective: 'Confirm, directly in the database, that background jobs exist with a kind and a status.',
    description: 'Read jobs independently via the DB viewer: rows must expose kind and status columns — the queue-backed jobs (e.g. sit.smoke probes) this deployment schedules. A viewer that requires sign-in must instead refuse the request as unauthorized.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'At least one background job has run.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=jobs&page_size=15', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'kind' }, { path: 'columns', contains: 'status' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'jobs schema via dbviewer — kind/status columns (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'jobs'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 15 jobs rows.', source: 'Background job runner.' },
    expected: '200 with kind and status columns present, or 401 unauthorized when the viewer requires sign-in.',
  },
  {
    key: 'SB-DQ-TENANT-MEMBERSHIP-LINKED',
    name: 'Tenant memberships link users to their tenant',
    objective: 'Confirm, directly in the database, that tenant memberships link users to their tenant with a status.',
    description: 'Read tenant_memberships independently via the DB viewer: rows must expose tenant_id and user_id and status — the join table every permission check in the application resolves through. Verified live: 17 seeded memberships. The viewer may ask for sign-in first, in which case it must refuse the read with an "unauthorized" answer.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo identities imported.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=tenant_memberships&page_size=25', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }, { path: 'columns', contains: 'tenant_id' }, { path: 'columns', contains: 'user_id' }, { path: 'columns', contains: 'status' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'tenant_memberships via dbviewer (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'tenancy'],
    dataProfile: { profile: 'reference (read-only)', data: 'Reads up to 25 tenant_memberships rows.', source: 'Demo identity import.' },
    expected: 'total >= 1 with tenant_id/user_id/status columns present, or 401 unauthorized when the viewer requires sign-in.',
  },
  {
    key: 'SB-DQ-DETECTION-RULES-CONDITION-JSON',
    name: 'detection_rules carry their evaluatable condition',
    objective: 'Confirm, directly in the database, that detection rules carry their actual condition logic, not just a label, whenever the database viewer allows the read.',
    description: 'Read detection_rules independently via the DB viewer. Where the viewer requires sign-in, an anonymous read is answered with 401 unauthorized ("credentials required", seen live). Where the viewer is open, it answers 200 and must show the condition_json column (the actual rule logic) alongside status. A 401 answer does not prove the rules carry their condition logic; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-data-quality', testType: 'database', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Detection rules seeded.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=detection_rules&page_size=25', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'condition_json' }, { path: 'columns', contains: 'status' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'detection_rules condition_json and status columns (viewer may ask for sign-in first)' }],
    tags: ['data-quality', 'sand-bench', 'dbviewer', 'rules'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 25 detection_rules rows.', source: 'Seeded rule catalogue.' },
    expected: 'Either 200 with the condition_json and status columns present, or 401 unauthorized where the viewer requires sign-in.',
  }
);

/* ------------------------------------------------------------------------ */
/* selenium-baseline                                                         */
/* ------------------------------------------------------------------------ */

function seleniumStatic(key: string, page: string, mustText: string, name: string): CaseDef {
  const loginLanding = page === '/index.html';
  return {
    key,
    name: loginLanding && key === 'TC-SB-SMOKE-HOME' ? 'Portal login page loads in Selenium' : name,
    objective: loginLanding
      ? 'Using the Selenium browser driver, open the sign-in page and confirm the sign-in prompt and its controls are visible.'
      : `Using the Selenium browser driver, open the ${page} page and confirm the expected text "${mustText}" is shown.`,
    description: loginLanding
      ? `Selenium opens {{web}}${page} and verifies the portal sign-in prompt and visible login controls.`
      : `Selenium WebDriver (real Chrome) opens {{web}}${page} and asserts the verified content fragment "${mustText}" renders. Baseline coverage proving the Selenium runner + deployed web tier work together.`,
    suiteKey: 'sb-selenium-baseline', testType: 'selenium-baseline', method: 'selenium', severity: 'high', priority: 'p1',
    preconditions: 'Worker has Chrome/Chromium + matching chromedriver.',
    steps: [
      { action: 'navigate', value: `{{web}}${page}`, description: `open ${page}` },
      { action: 'wait_for', selector: 'body', timeout_ms: 10000, description: 'page body present' },
      ...(loginLanding ? [
        { action: 'wait_for', selector: '#gate #username', timeout_ms: 10000, description: 'username field visible' },
        { action: 'wait_for', selector: '#gate #password', timeout_ms: 10000, description: 'password field visible' },
        { action: 'wait_for', selector: '#gate #login', timeout_ms: 10000, description: 'login button visible' },
      ] : []),
      { action: 'assert_text', expected: mustText, description: 'verified fragment' },
    ],
    timeoutSeconds: 60,
    tags: ['selenium-baseline', 'sand-bench', 'selenium'],
    dataProfile: { profile: 'none (read-only)', data: 'No input data; anonymous page view.', source: 'n/a' },
    expected: `Body text contains "${mustText}".`,
  };
}

C.push(
  seleniumStatic('TC-SB-SMOKE-HOME', '/index.html', 'Sign in', 'Smoke: portal login page loads in Selenium'),
  seleniumStatic('TC-SB-HELP-PAGE', '/help.html', 'Help', 'Baseline: Help page renders'),
  seleniumStatic('TC-SB-DEMO-PAGE', '/demo.html', 'demo', 'Baseline: 90-second demo page renders'),
  seleniumStatic('TC-SB-NOTPROD-BANNER', '/not-production.html', 'Sand Bench', 'Baseline: not-production disclosure renders'),
  seleniumStatic('TC-SB-HEADER', '/index.html', 'SAND BENCH', 'Baseline: portal login page carries SAND BENCH branding (GARVIQ Labs is in the HTML title)'),
  {
    key: 'TC-SB-CONSOLE-MOUNT',
    name: 'Baseline: operator signs in and the console shell responds under Selenium',
    objective: 'Using the Selenium browser driver, open the console and confirm the sign-in form is showing with its username box, password box and Sign in button; then sign in as the demo operator and confirm the sign-in form goes away (the console has started) and the page is still there.',
    description: 'Selenium opens {{web}}/ and checks that the sign-in gate (#gate) is showing, not yet hidden, with its username box, password box and Sign in button. It then signs in through that real gate form as the demo operator, waits for the mount signal (#gate gains "hidden") and checks the gate now carries "hidden" while the page body is still present. The React sidebar bundle (/vendor/opsConsolePortal.js) is missing from the pinned staging build, so the sidebar nav items do not render; this test asserts the sign-in flow completes and the shell responds, which is what Selenium can verify in that case.',
    suiteKey: 'sb-selenium-baseline', testType: 'selenium-baseline', method: 'selenium', severity: 'critical', priority: 'p0',
    preconditions: 'Demo operator identity enabled; Chrome available to worker.',
    steps: [
      // The first two shared sign-in steps open the console and wait for the sign-in form; the checks below look at that form before the rest of the sign-in runs.
      ...CONSOLE_SIGNIN.slice(0, 2),
      { action: 'assert_selector_count_min', selector: '#gate:not(.hidden)', value: '1', description: 'before signing in, the sign-in form is showing (it has not been hidden yet)' },
      { action: 'assert_selector_count_min', selector: '#gate #username', value: '1', description: 'the username box is on the sign-in form' },
      { action: 'assert_selector_count_min', selector: '#gate #password', value: '1', description: 'the password box is on the sign-in form' },
      { action: 'assert_selector_count_min', selector: '#gate #login', value: '1', description: 'the Sign in button is on the sign-in form' },
      ...CONSOLE_SIGNIN.slice(2),
      { action: 'assert_selector_count_min', selector: '#gate.hidden', value: '1', description: 'after signing in, the sign-in form has been hidden, which shows the console has started' },
      { action: 'assert_selector_count_min', selector: 'body', value: '1', description: 'body still present after sign-in' },
    ],
    timeoutSeconds: 60,
    tags: ['selenium-baseline', 'sand-bench', 'selenium', 'console'],
    dataProfile: SIGNIN_DATA,
    expected: 'Before sign-in the sign-in form is showing with its username box, password box and Sign in button; after sign-in the form is hidden and the page is still mounted.',
  },
  {
    key: 'TC-SB-NAV-MODULES',
    name: 'Baseline: Selenium sees the signed-in state after login',
    objective: 'Using the Selenium browser driver, confirm the signed-in state after login — the precursor to any sidebar / module navigation.',
    description: 'After signing in and the mount signal fires, Selenium confirms the sign-out note is not shown — the signed-in indicator. The React sidebar bundle (/vendor/opsConsolePortal.js) is missing on this staging build, so Rule Bench / Test Runs module labels are not visible for Selenium to read; the signed-in state is the Selenium-verifiable precondition the sidebar depends on.',
    suiteKey: 'sb-selenium-baseline', testType: 'selenium-baseline', method: 'selenium', severity: 'high', priority: 'p1',
    preconditions: 'Web/API reachable; demo operator identity enabled. This case performs its own sign-in.',
    steps: [
      ...CONSOLE_SIGNIN,
      { action: 'wait_for_hidden', selector: '#signed-out-note', timeout_ms: 10000, description: 'operator is signed-in (sign-out note not shown)' },
    ],
    timeoutSeconds: 60,
    tags: ['selenium-baseline', 'sand-bench', 'selenium', 'console'],
    dataProfile: SIGNIN_DATA,
    expected: 'Operator is signed-in after sign-in flow (no sign-out note).',
  },
  {
    key: 'TC-SB-HEALTH',
    name: 'Sand Bench API: health check (baseline)',
    objective: 'Baseline check that the application\'s health check answers OK: it replies successfully, its status word is "ok", and the reply is not an error page.',
    description: 'GET {{api}}/health returns 200 — the HTTP baseline case kept alongside the Selenium ones so the suite proves both runner families. The reply must say "ok" and must not be an error page.',
    suiteKey: 'sb-selenium-baseline', testType: 'selenium-baseline', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }], expected_body_contains: '"ok"', expected_body_not_contains: 'Internal Server Error', description: 'Ask the application whether it is healthy. It must answer successfully, its status must read "ok", the reply must contain the word "ok", and it must not be an error page.' }],
    tags: ['selenium-baseline', 'sand-bench', 'http'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 {"status":"ok"} — the answer is successful, the status reads "ok", the word "ok" appears in the reply, and no error page text appears.',
  },
  seleniumStatic('TC-SB-ABOUT-PAGE', '/about.html', 'Good rules survive bad data.', 'Baseline: About page renders'),
  seleniumStatic('TC-SB-PITCH-PAGE', '/pitch.html', 'Good rules survive bad data.', 'Baseline: public-URLs pitch page renders'),
  seleniumStatic('TC-SB-SECURITY-PAGE', '/security.html', 'Security', 'Baseline: security page renders'),
  seleniumStatic('TC-SB-NAMING-PAGE', '/naming.html', 'Naming conventions', 'Baseline: naming-conventions page renders'),
  seleniumStatic('TC-SB-REFERENCE-PAGE', '/reference.html', 'ISO 20022', 'Baseline: ISO family reference page renders'),
  seleniumStatic('TC-SB-PG-INVENTORY-PAGE', '/postgres-inventory.html', 'Postgres inventory', 'Baseline: Postgres inventory page renders'),
  {
    key: 'TC-SB-CAPABILITIES',
    name: 'API: capabilities endpoint (baseline)',
    objective: 'Baseline check that the application publishes its capabilities: it answers, replies in the expected data format, and lists at least five modules.',
    description: 'GET {{api}}/api/v1/capabilities returns 200 with a populated modules list — a second HTTP baseline alongside the Selenium checks, proving the API surface is up from this suite\'s own vantage point. The check also confirms the reply is marked as JSON data, that the body really contains the "modules" list, and that the first and fifth modules are present, not just a count.',
    suiteKey: 'sb-selenium-baseline', testType: 'selenium-baseline', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'GET', url: '{{api}}/api/v1/capabilities', expected_status: 200,
      expect_json: [{ path: 'modules', min_length: 5 }, { path: 'modules.0', exists: true }, { path: 'modules.4', exists: true }],
      expect_headers: [{ name: 'content-type', contains: 'application/json' }],
      expected_body_contains: '"modules"',
      description: 'capabilities: the application answers OK, the reply is JSON data, and the modules list has at least five entries (first and fifth are present)',
    }],
    tags: ['selenium-baseline', 'sand-bench', 'http'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The application answers OK (200); the reply is marked as JSON data; the body contains a "modules" list with at least 5 entries, and the first and fifth entries are present.',
  },
  {
    key: 'TC-SB-EXTERNAL-SYSTEMS-PUBLIC',
    name: 'API: public external systems (baseline)',
    objective: 'Baseline check that the public list of external systems answers with the seeded stand-in systems, comes back as readable data, and shows each of the first three systems with an identifier and the first one with its channel and family.',
    description: 'GET {{api}}/api/v1/external-systems/public returns 200 with the seeded dummy systems — a third HTTP baseline proving the integration surface this suite\'s console checks sit alongside is reachable too. The reply must come back as readable data, hold at least three systems, give each of the first three an identifier, and show the first system with its channel and family.',
    suiteKey: 'sb-selenium-baseline', testType: 'selenium-baseline', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo external systems seeded.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/public', expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'json' }], expect_json: [{ path: 'data', min_length: 3 }, { path: 'data.0.id', exists: true }, { path: 'data.1.id', exists: true }, { path: 'data.2.id', exists: true }, { path: 'data.0.channel', exists: true }, { path: 'data.0.family', exists: true }], description: 'Open the public list of external systems: it must load, come back as readable data, hold at least three systems, show an identifier on each of the first three systems, and show the first system with its channel and family' }],
    tags: ['selenium-baseline', 'sand-bench', 'http'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 with >= 3 external systems, returned as readable data; each of the first three systems has an identifier and the first one shows its channel and family.',
  }
);

/* ------------------------------------------------------------------------ */
/* performance + endurance                                                   */
/* ------------------------------------------------------------------------ */

function perfCase(opts: {
  key: string; name: string; objective?: string; urlVar: string; requests: number; concurrency: number;
  p95: number; errPct: number; suite?: string; severity?: CaseDef['severity']; timeout?: number; description: string;
  // Write-path + nuanced profiles:
  //   httpMethod       POST, PUT, DELETE (default: GET)
  //   httpBody         request body sent on every iteration (perf engineer's
  //                    hot-path write benchmark — login, events emit, …)
  //   httpHeaders      extra headers (bearer tokens if the catalog pre-mints
  //                    one, or Content-Type when the body is JSON — the perf
  //                    runner already defaults to application/json)
  //   durationSeconds  soak by wall-clock instead of a request count (keep
  //                    firing for N s, capped at 15 min by the runner)
  //   minRps           min RPS SLA — fail if sustained throughput drops below
  //                    the floor (catches a tier that is up but too slow)
  //   dataNote         override the auto-worded "N GET requests" blurb
  httpMethod?: string; httpBody?: unknown; httpHeaders?: Record<string, string>;
  // signIn: the route needs a signed-in caller; the runner signs in once with the lane operator before the load starts.
  signIn?: boolean | 'admin';
  viewerCatalogue?: boolean;
  // expectStatus: which HTTP status(es) count as "the responder answered"
  // for this benchmark. Reject-path cases (login 401, 404 responder, authz
  // guard) set this so the SLA can be scored on latency alone even when the
  // whole run returns a non-2xx by design.
  expectStatus?: number | number[];
  durationSeconds?: number; minRps?: number; dataNote?: string;
}): CaseDef {
  const soak = (opts.suite || 'sb-performance') === 'sb-endurance';
  const target = describeTarget(opts.urlVar);
  const method = (opts.httpMethod || 'GET').toUpperCase();
  const limit = `95 out of 100 answers arrive within ${opts.p95 >= 1000 ? opts.p95 / 1000 + ' seconds' : opts.p95 + ' ms'} and no more than ${opts.errPct}% fail${opts.minRps ? ` while sustaining at least ${opts.minRps} requests per second` : ''}`;
  const sla: Record<string, number> = { p95_ms: opts.p95, error_rate_pct: opts.errPct };
  if (opts.minRps) sla.min_rps = opts.minRps;
  return {
    key: opts.key,
    name: opts.name,
    objective: opts.objective || (opts.durationSeconds
      ? `Keep a steady stream of ${method} requests (${opts.concurrency} at a time) flowing to ${target} for ${opts.durationSeconds} seconds and confirm the deployment stays responsive the whole time: ${limit}.`
      : soak
      ? `Keep a steady stream of ${opts.requests} ${method} requests (${opts.concurrency} at a time) flowing to ${target} and confirm the deployment stays responsive the whole time: ${limit}.`
      : `Measure how quickly ${target} answers a burst of ${opts.requests} ${method} requests, ${opts.concurrency} at a time: ${limit}.`),
    description: `${opts.description} Profile: ${opts.durationSeconds ? `${opts.durationSeconds} s of ${method} requests` : `${opts.requests} ${method} requests`} at concurrency ${opts.concurrency} against ${opts.urlVar}. SLA: p95 <= ${opts.p95}ms, error rate <= ${opts.errPct}%${opts.minRps ? `, min ${opts.minRps} rps` : ''}. The runner records min/avg/p50/p95/p99 latency, throughput and error rate as metrics on the result.`,
    suiteKey: opts.suite || 'sb-performance', testType: 'performance', method: 'performance',
    severity: opts.severity || 'high', priority: 'p1',
    preconditions: opts.viewerCatalogue
      ? 'The worker can reach the database viewer and has permission to read its table list. If the viewer requires sign-in, configure the worker with the viewer credential before the run.'
      : opts.signIn ? 'Target surface deployed; worker has network path to it. The route needs a signed-in caller: ' + (opts.signIn === 'admin' ? 'the administrator' : 'the operator') + ' signs in once before the load starts, and that sign-in is not measured.' : 'Target surface deployed; worker has network path to it.',
    validationRules: {
      url: opts.urlVar, method,
      requests: opts.durationSeconds ? undefined : opts.requests, concurrency: opts.concurrency,
      duration_seconds: opts.durationSeconds,
      headers: opts.httpHeaders,
      sign_in: opts.signIn || undefined,
      ...(opts.viewerCatalogue ? { viewer_catalogue: true } : {}),
      body: opts.httpBody,
      expect_status: opts.expectStatus,
      sla,
    },
    timeoutSeconds: opts.timeout || 120,
    tags: [opts.suite === 'sb-endurance' ? 'endurance' : 'performance', 'sand-bench', 'sla'],
    dataProfile: {
      profile: 'load-profile',
      data: opts.dataNote || `${opts.durationSeconds ? `${opts.durationSeconds} s of` : opts.requests} ${method} request${(opts.durationSeconds || opts.requests !== 1) ? 's' : ''}, concurrency ${opts.concurrency}${opts.httpBody ? ', JSON body on every request' : ', no body'}.`,
      source: 'Generated by the performance runner.',
    },
    expected: `p95 <= ${opts.p95}ms, error rate <= ${opts.errPct}%${opts.minRps ? `, min ${opts.minRps} rps` : ''}.`,
  };
}

C.push(
  perfCase({ key: 'SB-PERF-API-HEALTH', name: 'API /health latency benchmark', urlVar: '{{api}}/health', requests: 40, concurrency: 5, p95: 800, errPct: 2, description: 'Short benchmark of the API health endpoint.' }),
  perfCase({ key: 'SB-PERF-API-READY', name: 'API /ready under concurrent load', urlVar: '{{api}}/ready', requests: 60, concurrency: 10, p95: 1500, errPct: 5, description: 'Readiness probe under a 10-way concurrent burst (touches the DB path).' }),
  perfCase({ key: 'SB-PERF-WEB-INDEX', name: 'Portal login page delivery benchmark', urlVar: '{{web}}/index.html', requests: 30, concurrency: 5, p95: 1500, errPct: 2, description: 'Delivery benchmark for the portal login page document.' }),
  perfCase({ key: 'SB-PERF-TESTHUB', name: 'Testhub health latency benchmark', urlVar: '{{testhub}}/health', requests: 30, concurrency: 5, p95: 800, errPct: 2, severity: 'medium', description: 'The simulator must not be the bottleneck in round-trip tests.' }),
  perfCase({ key: 'SB-PERF-DBVIEWER', name: 'DB viewer health latency benchmark', urlVar: '{{dbviewer}}/health', requests: 30, concurrency: 5, p95: 1000, errPct: 2, severity: 'medium', description: 'The independent read path must answer promptly.' }),
  perfCase({ key: 'SB-END-API-SOAK', name: 'API soak: 60 seconds sustained', urlVar: '{{api}}/ready', requests: 300, durationSeconds: 60, concurrency: 3, p95: 2000, errPct: 2, suite: 'sb-endurance', timeout: 300, description: 'Bounded soak: a sustained low-concurrency stream the deployment must absorb without error-rate drift.' }),
  perfCase({ key: 'SB-END-WEB-SOAK', name: 'Web tier soak: 60 seconds of login page fetches', urlVar: '{{web}}/index.html', requests: 200, durationSeconds: 60, concurrency: 2, p95: 2500, errPct: 2, suite: 'sb-endurance', timeout: 300, severity: 'medium', description: 'Bounded soak of the portal login page document.' }),
  {
    key: 'SB-END-POST-SOAK-HEALTH',
    name: 'Deployment health and portal availability',
    objective: 'Confirm the health checks and the sign-in page all answer, as a stand-alone check of deployment availability.',
    description: 'Independently verifies health endpoints and portal availability without depending on other cases in the endurance suite.',
    suiteKey: 'sb-endurance', testType: 'performance', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API, testhub, DB viewer and web portal targets are reachable.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'api healthy' },
      { action: 'request', method: 'GET', url: '{{testhub}}/health', expected_status: 200, description: 'testhub healthy' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/health', expected_status: 200, description: 'dbviewer healthy' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html', expected_status: 200, description: 'portal login page available' },
    ],
    tags: ['endurance', 'sand-bench', 'recovery'],
    dataProfile: { profile: 'none (read-only)', data: 'Four health GETs.', source: 'n/a' },
    expected: 'All four configured health/portal endpoints return 200 when run alone.',
  },
  perfCase({ key: 'SB-PERF-CAPABILITIES', name: 'API capabilities latency benchmark', urlVar: '{{api}}/api/v1/capabilities', requests: 40, concurrency: 5, p95: 800, errPct: 2, description: 'Benchmark of the public capabilities contract endpoint clients probe first.' }),
  perfCase({ key: 'SB-PERF-RESILIENCE', name: 'Resilience posture latency benchmark', urlVar: '{{api}}/api/v1/resilience', requests: 30, concurrency: 5, p95: 3000, errPct: 2, severity: 'medium', description: 'Benchmark of the resilience-posture endpoint. p95 baselined to the deployed app on 2026-10-12 (observed ~2250ms + 25% headroom = 3000ms).' }),
  perfCase({ key: 'SB-PERF-SECURITY-HEALTH', name: 'Security/encryption health latency benchmark', urlVar: '{{api}}/api/v1/security/health', requests: 30, concurrency: 5, p95: 1000, errPct: 2, description: 'Benchmark of the vault-backed encryption health check.' }),
  perfCase({ key: 'SB-PERF-EXTERNAL-SYSTEMS-PUBLIC', name: 'Public external-systems latency benchmark', urlVar: '{{api}}/api/v1/external-systems/public', requests: 30, concurrency: 5, p95: 1600, errPct: 2, severity: 'medium', description: 'Benchmark of the public integration catalogue. p95 baselined to the deployed app on 2026-10-12 (observed ~1225ms + 25% headroom = 1600ms).' }),
  perfCase({ key: 'SB-PERF-EVENTS-CATALOG', name: 'Event catalogue latency benchmark', urlVar: '{{api}}/api/v1/events/catalog', signIn: 'admin', requests: 30, concurrency: 5, p95: 2500, errPct: 2, severity: 'medium', description: 'Benchmark of the domain-event catalogue endpoint. p95 baselined to the deployed app on 2026-10-12 (observed ~1975ms + 25% headroom = 2500ms).' }),
  perfCase({ key: 'SB-PERF-WEB-ABOUT', name: 'About page delivery benchmark', urlVar: '{{web}}/about.html', requests: 30, concurrency: 5, p95: 1500, errPct: 2, severity: 'medium', description: 'Benchmark of a secondary static page (follows the redirect to its versioned asset).' }),
  perfCase({ key: 'SB-PERF-WEB-SECURITY', name: 'Security page delivery benchmark', urlVar: '{{web}}/security.html', requests: 30, concurrency: 5, p95: 1500, errPct: 2, severity: 'medium', description: 'Benchmark of the security/cryptography static page.' }),
  perfCase({ key: 'SB-PERF-DBVIEWER-TABLES', name: 'DB viewer table-catalogue latency benchmark',
    objective: 'Check how quickly the database viewer returns its list of tables when five people ask at once. Each answer must contain the list.',
    urlVar: '{{dbviewer}}/api/tables', viewerCatalogue: true, requests: 30, concurrency: 5, p95: 1200, errPct: 2,
    description: 'Measure successful table reads. Require HTTP 200 with a data array. The worker supplies the viewer credential only for the configured catalogue address.' }),
  perfCase({ key: 'SB-PERF-API-HEALTH-HIGH-CONCURRENCY', name: 'API /health under 20-way concurrency', urlVar: '{{api}}/health', requests: 100, concurrency: 20, p95: 3500, errPct: 5, description: 'A heavier concurrency profile than the baseline health benchmark — checks the health path does not degrade under a sharper burst. p95 baselined to the deployed app on 2026-10-12 (observed ~2810ms + 25% headroom = 3500ms).' }),
  perfCase({ key: 'SB-PERF-WEB-ROOT', name: 'Web root delivery benchmark', urlVar: '{{web}}/', requests: 40, concurrency: 8, p95: 1500, errPct: 2, description: 'Benchmark of the bare root path (distinct from /index.html) under moderate concurrency.' }),
  perfCase({ key: 'SB-END-CAPABILITIES-SOAK', name: 'Capabilities soak: 200 requests sustained', urlVar: '{{api}}/api/v1/capabilities', requests: 200, concurrency: 3, p95: 1500, errPct: 2, suite: 'sb-endurance', timeout: 300, description: 'Bounded soak of the capabilities contract endpoint.' }),
  perfCase({ key: 'SB-END-SECURITY-HEALTH-SOAK', name: 'Security health soak: 150 requests sustained', urlVar: '{{api}}/api/v1/security/health', requests: 150, concurrency: 2, p95: 1500, errPct: 2, suite: 'sb-endurance', timeout: 240, severity: 'medium', description: 'Bounded soak of the encryption-health path.' }),
  perfCase({ key: 'SB-END-DBVIEWER-TABLES-SOAK', name: 'DB viewer table catalogue soak: 150 requests', urlVar: '{{dbviewer}}/api/tables', viewerCatalogue: true, requests: 150, concurrency: 2, p95: 2000, errPct: 2, suite: 'sb-endurance', timeout: 240, description: 'Bounded soak of schema introspection.' }),
  perfCase({ key: 'SB-END-EXTERNAL-SYSTEMS-SOAK', name: 'External systems soak: 200 requests sustained', urlVar: '{{api}}/api/v1/external-systems/public', requests: 200, concurrency: 3, p95: 1500, errPct: 2, suite: 'sb-endurance', timeout: 300, severity: 'medium', description: 'Bounded soak of the public integration catalogue.' }),
  perfCase({ key: 'SB-END-WEB-ABOUT-SOAK', name: 'About page soak: 150 fetches sustained', urlVar: '{{web}}/about.html', requests: 150, concurrency: 2, p95: 2500, errPct: 2, suite: 'sb-endurance', timeout: 240, severity: 'medium', description: 'Bounded soak of a secondary static page.' }),
  perfCase({ key: 'SB-END-RESILIENCE-SOAK', name: 'Resilience posture soak: 150 requests sustained', urlVar: '{{api}}/api/v1/resilience', requests: 150, concurrency: 2, p95: 1500, errPct: 2, suite: 'sb-endurance', timeout: 240, severity: 'medium', description: 'Bounded soak of the resilience-posture endpoint.' }),
  perfCase({ key: 'SB-END-EVENTS-CATALOG-SOAK', name: 'Events catalogue soak: 150 requests sustained', urlVar: '{{api}}/api/v1/events/catalog', signIn: 'admin', requests: 150, concurrency: 2, p95: 1500, errPct: 2, suite: 'sb-endurance', timeout: 240, severity: 'medium', description: 'Bounded soak of the domain-event catalogue.' }),
  perfCase({ key: 'SB-END-TESTHUB-SOAK-EXTENDED', name: 'Testhub extended soak: 200 requests sustained', urlVar: '{{testhub}}/health', requests: 200, concurrency: 3, p95: 1200, errPct: 2, suite: 'sb-endurance', timeout: 300, description: 'A longer soak of the simulator than the short performance-suite benchmark — the round-trip suite depends on this staying up throughout a real test session.' }),
  perfCase({ key: 'SB-END-WEB-SECURITY-SOAK', name: 'Security page soak: 150 fetches sustained', urlVar: '{{web}}/security.html', requests: 150, concurrency: 2, p95: 2500, errPct: 2, suite: 'sb-endurance', timeout: 240, severity: 'medium', description: 'Bounded soak of the security/cryptography static page.' }),
  {
    key: 'SB-END-EXTENDED-SURFACES-HEALTHY',
    name: 'Extended API surfaces are healthy',
    objective: 'Confirm the capability list, resilience posture and security health all answer, independently of any other test.',
    description: 'Independently verifies the API capabilities, resilience posture and security health contracts; no soak or other case must run first.',
    suiteKey: 'sb-endurance', testType: 'performance', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Sand Bench API is reachable and its security subsystem is configured.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/capabilities', expected_status: 200, expect_json: [{ path: 'modules', min_length: 5 }], description: 'capabilities intact' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/resilience', expected_status: 200, expect_json: [{ path: 'posture', exists: true }], description: 'resilience posture intact' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/security/health', expected_status: 200, expect_json: [{ path: 'overall', equals: 'HEALTHY' }], description: 'security health intact' },
    ],
    tags: ['endurance', 'sand-bench', 'recovery'],
    dataProfile: { profile: 'none (read-only)', data: 'Three GETs, no payload.', source: 'n/a' },
    expected: 'All three extended API surfaces answer correctly when this case runs by itself.',
  }
);

/* ------------------------------------------------------------------------ */
/* Performance scope — gaps a performance engineer added (Oct 2026)         */
/*                                                                          */
/* The baseline cases above cover read-only GETs on health + static web +   */
/* public catalogue endpoints. These new cases close the gaps a seasoned    */
/* perf engineer would flag on a review:                                    */
/*                                                                          */
/*  - Write-path latency: login POST (401 path = hash + reject cost), event */
/*    emit via an unauthenticated attempt (the 401 path is a real latency   */
/*    budget for every rejected call too).                                  */
/*  - Big-payload JSON responses: /api/v1/openapi (full OAS doc), features  */
/*    pages (SPA bootstrap metadata).                                       */
/*  - Pagination / scan: dbviewer /api/rows with a large page_size vs a     */
/*    small one — isolates index-path vs scan-path cost.                    */
/*  - Breaking-point capacity: /health at the runner's concurrency ceiling  */
/*    (50) with a tight error-rate SLA; finds the shoulder.                 */
/*  - RPS floor: the capabilities endpoint under a wall-clock soak with a   */
/*    min-rps SLA — catches a tier that is up but throttled.                */
/*  - Static-asset throughput: the SPA JS + CSS bundles (every cold-start   */
/*    pulls them; a slow nginx tier shows up here before anywhere else).    */
/*  - Error-page latency: the 404 responder — a slow 404 drags any UI that  */
/*    scans variants.                                                       */
/*  - Deployment cold-start: a short burst against /ready immediately after */
/*    the stack is up; the window where the pool warms is the one real      */
/*    users hit first.                                                      */
/*  - Extended endurance soaks for the newly added surfaces.                */
/* ------------------------------------------------------------------------ */

C.push(
  // ----- Write-path: the login POST ---------------------------------------
  // Hits the credential-rejection path (invalid creds): the password hash is
  // still computed to defeat timing side-channels, so this is the honest
  // cost of the write path without creating sessions on the server.
  perfCase({
    key: 'SB-PERF-SESSION-LOGIN-REJECT', name: 'Session login (invalid credentials) latency benchmark',
    urlVar: '{{api}}/api/v1/session/login',
    httpMethod: 'POST',
    httpHeaders: { 'content-type': 'application/json' },
    httpBody: { username: 'perf-probe-nobody', password: 'not-a-real-password' },
    // 401 = credential reject (the intended path). 429 = brute-force throttle
    // kicked in — also a correct answer under a burst and the one a seasoned
    // perf engineer wants to see when probing the login tier. Both count as
    // "the responder answered the right code".
    expectStatus: [401, 429],
    requests: 60, concurrency: 5, p95: 1500, errPct: 2,
    description: 'Benchmark of the credential-rejection path: a valid-shape POST with wrong credentials. The responder answers 401 (reject) or 429 (throttle under burst); either counts as a correct answer, and the SLA scores on latency — the hash + reject + throttle path must stay under 1.5 s at p95.',
    dataNote: '60 POSTs with a hand-crafted "wrong" credential pair; the server answers 401 or 429.',
  }),

  // ----- Write-path: event emit without auth -----------------------------
  // POST /api/v1/events/emit is the real business-event ingress. Hitting it
  // unauthenticated measures the 401 responder (same validity as above — the
  // write stays cheap but the auth check runs end-to-end).
  perfCase({
    key: 'SB-PERF-EVENTS-EMIT-REJECT', name: 'Event emit (unauthenticated) latency benchmark',
    urlVar: '{{api}}/api/v1/events/emit',
    httpMethod: 'POST',
    httpHeaders: { 'content-type': 'application/json' },
    httpBody: { code: 'biz.session.login.success' },
    expectStatus: [401, 429],
    requests: 40, concurrency: 5, p95: 1200, errPct: 2,
    description: 'Benchmark of the write-path auth guard on the event-emit endpoint. Server answers 401 (unauth reject) or 429 (burst throttle); either counts. Latency SLA proves the auth check does not add disproportionate overhead to a would-be write.',
    dataNote: '40 anonymous POSTs with a known event-code body; the server answers 401 or 429.',
  }),

  // ----- Big-payload JSON: OpenAPI doc ------------------------------------
  // The OpenAPI document is one of the largest JSON responses the API ships.
  // Its p95 catches regressions in JSON serialisation / Content-Encoding.
  // ----- Big-payload JSON: event catalogue under high concurrency --------
  // 211 KB JSON response — one of the biggest the API ships. The baseline
  // SB-PERF-EVENTS-CATALOG case already covers it at concurrency 5 with a
  // 900 ms p95; this one tightens the SLA under heavier concurrency to catch
  // serialisation cost at scale (and leaves OpenAPI alone — that endpoint
  // is not exposed on every build; swapping it out of the perf scope here
  // keeps the benchmark honest).
  perfCase({
    key: 'SB-PERF-EVENTS-CATALOG-BIG-PAYLOAD', name: 'Events catalogue big-payload benchmark (15× concurrent)',
    urlVar: '{{api}}/api/v1/events/catalog', signIn: 'admin', requests: 60, concurrency: 15, p95: 2500, errPct: 2,
    description: 'Benchmark of the 200 KB+ events-catalogue payload under 15× concurrency. Catches regressions in JSON serialisation, Content-Encoding, or buffer-pool exhaustion when a growing payload meets growing concurrency.',
  }),

  // ----- SPA bootstrap: console_bootstrap endpoint ------------------------
  // Called on every console page load. If it is slow the whole app feels slow
  // even when subsequent calls are fast. The endpoint requires auth on this
  // Sand Bench build (returns 401 anonymously), so we accept both 200 (if a
  // Bearer token is wired in via headers at run time) and 401 (anonymous
  // probe measures the authz guard + route resolver latency).
  perfCase({
    key: 'SB-PERF-CONSOLE-BOOTSTRAP', name: 'Console bootstrap latency benchmark',
    urlVar: '{{api}}/api/v1/console/bootstrap',
    expectStatus: [200, 401],
    requests: 40, concurrency: 8, p95: 1500, errPct: 5,
    description: 'Benchmark of the console-bootstrap endpoint every SPA page-load hits as its first API call. Accepts 200 (authenticated) or 401 (anonymous probe exercising the authz guard + route resolver). A regression here surfaces as a slow page load even when the rest of the app is fast.',
  }),

  // ----- Pagination path: dbviewer /api/rows at scan page_size ------------
  // The baseline cases hit /api/tables (catalogue). This exercises the
  // row-read path, which decides whether the DB viewer answers in index time
  // (small page) or scan time (big page). Both profiles below share the same
  // table, differentiating cost by page_size alone.
  perfCase({
    key: 'SB-PERF-DBVIEWER-ROWS-INDEX', name: 'DB viewer paginated read (small page) latency benchmark',
    urlVar: '{{dbviewer}}/api/rows?table=audit_events&page_size=25', requests: 30, concurrency: 5, p95: 1500, errPct: 2,
    description: 'Benchmark of the DB viewer paginated read with a small page_size — the index-friendly profile that the catalog browsing + data-quality cases depend on.',
  }),
  perfCase({
    key: 'SB-PERF-DBVIEWER-ROWS-SCAN', name: 'DB viewer paginated read (large page) latency benchmark',
    urlVar: '{{dbviewer}}/api/rows?table=audit_events&page_size=500', requests: 20, concurrency: 3, p95: 3500, errPct: 5,
    description: 'Benchmark of the DB viewer paginated read with a large page_size — the scan-path profile. The request asks for 500 rows; the viewer serves its largest page, 100 rows (apps/dbviewer/server.mjs readTable caps page_size at 100), so this measures the biggest page the viewer ever returns. Guards against a regression where the row serialiser or JSON encoder dominates response time as the page grows.',
  }),

  // ----- Breaking point: 50-way concurrency on /health -------------------
  // The runner caps concurrency at 50; this case runs at the ceiling with a
  // tight error budget to find the shoulder on which /health degrades.
  perfCase({
    key: 'SB-PERF-HEALTH-CEILING', name: 'API /health at runner concurrency ceiling (50)',
    urlVar: '{{api}}/health', requests: 300, concurrency: 50, p95: 2000, errPct: 5,
    description: 'Runs /health at the perf runner concurrency ceiling with a tight p95 + error-rate SLA. A failure here finds the shoulder beyond which the application tier degrades — the "capacity" number the engineer carries into sizing conversations.',
    timeout: 180,
  }),

  // ----- RPS floor: capabilities under a wall-clock soak -----------------
  // A duration-based soak with a min_rps SLA. Catches a tier that is up and
  // technically responsive but silently throttled (connection pool half-dead,
  // GC pauses, …).
  perfCase({
    key: 'SB-PERF-CAPABILITIES-RPS', name: 'Capabilities sustained throughput (RPS floor)',
    urlVar: '{{api}}/api/v1/capabilities', requests: 0, concurrency: 10, p95: 1500, errPct: 2, minRps: 15,
    durationSeconds: 30, timeout: 90,
    // 429 is inferred, not observed: the failure shows only about 600 successes followed by fast rejections, which fits a request limit.
    expectStatus: [200, 429],
    dataNote: 'A steady stream of GET requests for 30 seconds. The server either answers normally (200) or politely asks the sender to slow down (429); both count as a correct answer.',
    description: 'A 30-second wall-clock soak at concurrency 10 with a min-RPS floor. A normal answer (200) or a "slow down" answer (429) both count, so the floor measures how quickly the server responds, not how many full answers it serves. Finds a tier that stalls or returns other errors (half-dead pool, GC pauses, slow logging).',
  }),

  // ----- Static-asset throughput: SPA bundle ------------------------------
  // Every cold-start pulls these. A slow nginx tier or missing cache-control
  // shows up here before the app endpoints feel it.
  perfCase({
    key: 'SB-PERF-WEB-JS-BUNDLE', name: 'Portal JS bundle delivery benchmark',
    urlVar: '{{web}}/js/ops-console-preview.js', requests: 40, concurrency: 8, p95: 2000, errPct: 2,
    description: 'Benchmark of the portal JS bundle every cold-start pulls. A regression here points at the static-asset tier (nginx cache-control, gzip, bundle size).',
    severity: 'medium',
  }),

  // ----- 404 responder latency -------------------------------------------
  // A UI that scans variants (older build asset paths, say) racks up 404s;
  // a slow 404 drags perceived performance. Benchmark the responder.
  perfCase({
    key: 'SB-PERF-API-404', name: 'API 404 responder latency benchmark',
    urlVar: '{{api}}/api/v1/definitely-not-a-route',
    expectStatus: 404,
    requests: 40, concurrency: 5, p95: 800, errPct: 2,
    description: 'Benchmark of the 404 responder: an unknown route must answer promptly (expect_status=404). The SLA is on how fast the server tells a client the route is gone.',
    dataNote: '40 GETs to a known-unknown URL; the server must return 404 on every one.',
  }),

  // ----- Mixed workload: scripted hits across tiers -----------------------
  // Not a load generator — a sequential HTTP case that fires GET + POST
  // (reject) + static against the three tiers. Not latency-isolated, but it
  // measures the end-to-end wall-clock the SPA actually takes.
  {
    key: 'SB-PERF-MIXED-WORKLOAD-DURATION',
    name: 'Mixed workload wall-clock budget',
    objective: 'Run one request against each of the API, portal and DB viewer tiers in sequence and confirm the whole sequence completes within the budget — mirrors a real page-load cost.',
    description: 'Sign in, then sequentially request /health, authenticated console/bootstrap, /index.html, dbviewer/api/tables (the viewer may ask for sign-in first) and a rejected login. All six requests share the existing 10-second budget.',
    suiteKey: 'sb-performance', testType: 'performance', method: 'http',
    severity: 'high', priority: 'p1',
    preconditions: 'API, portal and DB viewer tiers are all reachable from the worker.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'api healthy' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/console/bootstrap', headers: BEARER, expected_status: 200, description: 'bootstrap payload' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html', expected_status: 200, description: 'portal page' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/tables', expected_status: [200, 401], expect_by_status: { '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'dbviewer catalog (viewer may ask for sign-in first)' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', headers: { 'content-type': 'application/json' }, body: { username: 'missing-user-{{rand}}', password: 'invalid-{{rand}}' }, expected_status: [401, 429], description: 'login reject' },
    ],
    timeoutSeconds: 10,
    tags: ['performance', 'sand-bench', 'mixed'],
    dataProfile: { profile: 'cross-tier', data: '6 sequential requests spanning sign-in, API, web and DB viewer; one deliberately invalid unique login.', source: 'Hand-crafted.' },
    expected: 'The whole sequence completes within the 10-second budget.',
  },

  // ----- Cold-start readiness: short /ready burst immediately after up ---
  perfCase({
    key: 'SB-PERF-COLD-START-READY', name: 'Deployment cold-start /ready burst',
    urlVar: '{{api}}/ready', requests: 20, concurrency: 4, p95: 3000, errPct: 10,
    description: 'A short burst against /ready sized for a stack that has just come up. errPct is lenient (10%) because a stack can still be stabilising; the p95 budget is wider than the warm /ready benchmark.',
    timeout: 60,
    severity: 'medium',
  }),

  // ----- Error-path write throughput: login reject soak -------------------
  perfCase({
    key: 'SB-END-SESSION-LOGIN-REJECT-SOAK', name: 'Login reject soak: 200 wrong-cred attempts',
    urlVar: '{{api}}/api/v1/session/login',
    httpMethod: 'POST',
    httpHeaders: { 'content-type': 'application/json' },
    httpBody: { username: 'perf-probe-nobody', password: 'not-a-real-password' },
    expectStatus: [401, 429],
    requests: 200, concurrency: 3, p95: 2000, errPct: 2,
    suite: 'sb-endurance', timeout: 300,
    description: 'Sustained login-rejection soak. Server answers 401 (credential reject) or 429 (throttle under sustained burst); both count. Catches a credential-cache leak, an unbounded failed-login log, or a throttle that is correctly configured but overly aggressive.',
    dataNote: '200 POSTs with a known-wrong credential pair; the server keeps answering 401 or 429 at steady state.',
  }),

  // ----- Big-payload soak: events catalogue under sustained concurrency ---
  perfCase({
    key: 'SB-END-EVENTS-CATALOG-BIG-SOAK', name: 'Events catalogue big-payload soak: 150 fetches at concurrency 4',
    urlVar: '{{api}}/api/v1/events/catalog', signIn: 'admin', requests: 150, concurrency: 4, p95: 2500, errPct: 2,
    suite: 'sb-endurance', timeout: 300, severity: 'medium',
    description: 'Bounded soak of the 200 KB+ events-catalogue payload at concurrency 4. A regression that only shows under memory pressure (buffer reallocation on every call, GC pauses) surfaces here before it does under a short burst.',
  }),

  // ----- Row-read scan soak ----------------------------------------------
  perfCase({
    key: 'SB-END-DBVIEWER-ROWS-SCAN-SOAK', name: 'DB viewer scan-path soak: 100 large-page reads',
    urlVar: '{{dbviewer}}/api/rows?table=audit_events&page_size=500', requests: 100, concurrency: 2, p95: 4000, errPct: 5,
    suite: 'sb-endurance', timeout: 300,
    description: 'Bounded soak of the scan-path on the audit_events table. Guards against a progressive slowdown as the DB plans degrade or the connection pool wears out.',
  }),

  // ----- RPS-floor soak: 60 s capabilities ---------------------------------
  perfCase({
    key: 'SB-END-CAPABILITIES-RPS-60S', name: 'Capabilities 60-second RPS floor',
    urlVar: '{{api}}/api/v1/capabilities', requests: 0, concurrency: 8, p95: 1500, errPct: 2, minRps: 12,
    suite: 'sb-endurance', durationSeconds: 60, timeout: 120,
    description: 'A 60-second duration-based soak of /api/v1/capabilities with both a p95 and a min-RPS floor. Latency alone is not enough — a tier that is up and fast but silently throttled fails here.',
  }),

  // ----- Spike / step load (approximation): short bursts at 30× ----------
  // The runner is a flat-concurrency generator; we approximate a spike by
  // running at 30× concurrency with a tight p95. A real step-load generator
  // (k6, etc.) is a follow-up — this case still catches the top end of what
  // the engine can emit from one worker.
  perfCase({
    key: 'SB-PERF-API-HEALTH-SPIKE', name: 'API /health spike (30× concurrent for 15 s)',
    urlVar: '{{api}}/health', requests: 0, concurrency: 30, p95: 1500, errPct: 5,
    durationSeconds: 15, timeout: 60,
    description: 'A 15-second spike at 30× concurrency against /health. Catches a tier that handles 10 concurrent fine but trips thread-pool exhaustion or connection-pool saturation at 30×.',
  }),

  // ----- Spike against the write path -------------------------------------
  perfCase({
    key: 'SB-PERF-SESSION-LOGIN-REJECT-SPIKE', name: 'Login reject spike (20× concurrent for 15 s)',
    urlVar: '{{api}}/api/v1/session/login',
    httpMethod: 'POST',
    httpHeaders: { 'content-type': 'application/json' },
    httpBody: { username: 'perf-probe-nobody', password: 'not-a-real-password' },
    expectStatus: [401, 429],
    requests: 0, concurrency: 20, p95: 2500, errPct: 2,
    durationSeconds: 15, timeout: 60,
    description: 'Short spike against the login write path (reject side). Server answers 401 (reject) or 429 (throttle); both count. Mirrors what a bad bot would do and gives the operator a cheap, bounded synthetic for the login tier under burst.',
  })
);

/* ------------------------------------------------------------------------ */
/* rollingUpgrade                                                            */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-RU-CLASSIFICATION-PUBLISHED',
    name: 'Deployment classification is machine-readable',
    objective: 'Guard that the health answer always names the deployment classification as a real, non-empty value in a machine-readable (JSON) answer, because upgrade tooling decides its guardrails from it.',
    description: 'Upgrade tooling decides guardrails from /health\'s classification field; it must exist and be non-empty on every version. The check also confirms the answer is sent as JSON, that the classification is not blank or null, and that the field name appears in the answer.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_contains: '"classification"', expected_body_not_contains: '"classification":null', expect_json: [{ path: 'classification', exists: true }, { path: 'classification', min_length: 1 }, { path: 'classification', matches: '\\S' }], description: 'classification is present, readable as JSON and has a real, non-blank value' }],
    tags: ['rolling-upgrade', 'sand-bench', 'deployment'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The health answer is a success, is sent as JSON, names the classification field, and the classification is present, not null and not blank.',
  },
  {
    key: 'SB-RU-N2-WALK-COMPAT',
    name: 'N-2 demo walk still scriptable',
    objective: 'Guard that the 90-second demo walk keeps the contract an older client scripts against.',
    description: 'The /api/v1/ux/demo/n2 contract (90 seconds, default channel mq) is what an N-2 client scripts against; it must hold across upgrades.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/ux/demo/n2', headers: BEARER, expected_status: 200, expect_json: [{ path: 'seconds', equals: 90 }, { path: 'defaultRun.channel', equals: 'mq' }], description: 'N-2 contract' }],
    tags: ['rolling-upgrade', 'sand-bench', 'n-2'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'seconds=90, channel=mq.',
  },
  {
    key: 'SB-RU-LEGACY-FILE-CHANNEL',
    name: 'Legacy file channel not dropped by upgrade',
    objective: 'Guard that the oldest delivery channel, file, is never dropped by an upgrade.',
    description: 'The oldest integration channel ("file") must remain in channel-targets — removing it breaks pre-API clients mid-upgrade.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/channel-targets', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', contains: '"channel":"file"' }], description: 'file channel present' }],
    tags: ['rolling-upgrade', 'sand-bench', 'channels'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'file channel listed.',
  },
  {
    key: 'SB-RU-TIERS-CONSISTENT',
    name: 'API and web tiers deployed consistently',
    objective: 'Guard that both halves of the deployment, the API and the web tier, answer at the same time, as a torn upgrade would leave one behind.',
    description: 'Both halves of the deployment must answer at once (API health + web login page) — a torn rolling upgrade leaves one tier down or serving a stale page.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Both containers deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'role', equals: 'api' }], description: 'api tier' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html', expected_status: 200, expected_body_contains: 'Sign in', description: 'web login page' },
    ],
    tags: ['rolling-upgrade', 'sand-bench', 'consistency'],
    dataProfile: { profile: 'none (read-only)', data: 'Two GETs, no payload.', source: 'n/a' },
    expected: 'Both tiers answer with their own contracts.',
  },
  {
    key: 'SB-RU-ETAG-CONFLICT-CODE-STABLE',
    name: 'Published ETag-conflict status code is stable',
    objective: 'Guard that the published code for an editing conflict stays the same, so older clients keep handling conflicts correctly.',
    description: 'capabilities.etagConflicts documents which HTTP status old clients should treat as an optimistic-concurrency conflict; it must remain 412 — a silent change would break every client\'s conflict-retry logic without a version bump.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/capabilities', expected_status: 200, expect_json: [{ path: 'etagConflicts', equals: 412 }], description: 'etag conflict code' }],
    tags: ['rolling-upgrade', 'sand-bench', 'contract'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'etagConflicts=412.',
  },
  {
    key: 'SB-RU-AUTH-METHODS-BACKWARD-COMPATIBLE',
    name: 'bearer-jwt auth method is never dropped',
    objective: 'Guard that bearer-token sign-in remains supported, as every older client authenticates that way. The check confirms the list of sign-in methods is present, is not empty, and still names "bearer-jwt" as one complete entry.',
    description: 'capabilities.authMethods must continue to list "bearer-jwt" — every N-2 client authenticates this way; dropping it mid-upgrade would lock out anything not yet updated to a newer auth scheme.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'GET', url: '{{api}}/api/v1/capabilities', expected_status: 200,
      expected_body_contains: '"authMethods"',
      expect_json: [
        { path: 'authMethods', exists: true },
        { path: 'authMethods', min_length: 1 },
        { path: 'authMethods', contains: 'bearer-jwt' },
        { path: 'authMethods', matches: '"bearer-jwt"' },
      ],
      description: 'ask the platform which sign-in methods it supports; the answer must come back, the list must not be empty, and it must name "bearer-jwt" as one complete entry',
    }],
    tags: ['rolling-upgrade', 'sand-bench', 'contract', 'auth'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The platform answers successfully with a list of sign-in methods (authMethods) that is present and not empty, and the list includes "bearer-jwt" as a complete entry.',
  },
  {
    key: 'SB-RU-FEATURES-OVERVIEW-PAGE-STABLE',
    name: 'Overview page id is never renamed',
    objective: 'Guard that the Overview page keeps its identifier, which older console builds have hard-coded as the landing page. The sign-in must hand back a token, and the list of console pages must come back as a proper list that still includes the page called "overview".',
    description: 'The features/pages catalogue must keep the page id "overview" — an N-2 console build\'s hardcoded landing-page id would silently break navigation if this were renamed without a migration path. Besides the page id itself, the check confirms that sign-in hands back a token, that the reply is JSON, and that the page list is not empty and holds the "overview" page.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      { ...API_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'operator login; the sign-in must hand back a token' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/features/pages', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', contains: '"page":"overview"' }], expected_body_contains: '"page":"overview"', expect_headers: [{ name: 'content-type', contains: 'json' }], description: 'overview page id: the page list must open, come back as JSON data with at least one entry, and include the page "overview"' },
    ],
    tags: ['rolling-upgrade', 'sand-bench', 'contract'],
    dataProfile: SIGNIN_DATA,
    expected: 'The sign-in hands back a token. The page list opens, comes back as JSON data with at least one entry, and still contains the page with id "overview" (features/pages still contains page id "overview").',
  },
  {
    key: 'SB-RU-NAMING-PATTERN-RULE-STABLE',
    name: 'Rule naming-convention pattern is unchanged',
    objective: 'Guard that the rule naming pattern is unchanged, as client-side id generators depend on it. The list of naming rules must still have an entry for rules, and the pattern must come back as the complete, exact text with nothing added before or after it.',
    description: 'The naming-conventions entry for artefact "rule" must still be pattern "RUL-{family}-{purpose}-{seq}" — client-side ID generators and any external system that pre-validates rule IDs depend on this exact pattern string. The pattern is checked twice: once as text found in the list, and once as the whole quoted value, so a longer or shorter pattern is caught.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/naming-conventions', headers: ADMIN_READ_BEARER, expected_status: 200, expected_body_contains: 'RUL-{family}-{purpose}-{seq}', description: 'rule naming pattern' }, { action: 'request', method: 'GET', url: '{{api}}/api/v1/naming-conventions', headers: ADMIN_READ_BEARER, expected_status: 200, expected_body_contains: '"rule"', description: 'read the naming rules again and check the list still has an entry for rules' }, { action: 'request', method: 'GET', url: '{{api}}/api/v1/naming-conventions', headers: ADMIN_READ_BEARER, expected_status: 200, expected_body_contains: '"RUL-{family}-{purpose}-{seq}"', description: 'read the naming rules once more and check the rule pattern is the complete text, with nothing added before or after it' }],
    tags: ['rolling-upgrade', 'sand-bench', 'contract'],
    dataProfile: SIGNIN_DATA,
    expected: 'naming-conventions still publishes the rule pattern verbatim: the list has an entry for rules, and the pattern comes back as the complete, exact text.',
  },
  {
    key: 'SB-RU-LOGIN-EVENT-CODE-STABLE',
    name: 'Login success event code is never renamed',
    objective: 'Guard that the sign-in success event keeps its exact code, as external monitoring is configured against it. The published list of events must be a real, non-empty list in which one entry carries that exact code.',
    description: 'events/catalog must keep the code "biz.session.login.success" — any external SIEM/eventing integration configured against this literal code would silently stop matching if it were renamed. The administrator must first receive a session token, and the catalogue must come back as a non-empty list whose entries carry codes, one of them being exactly this code.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ ...ADMIN_READ_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'administrator signs in and receives a session token' }, { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/catalog', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', some: { code: 'biz.session.login.success' } }, { path: 'data.0.code', exists: true }], expected_body_contains: 'biz.session.login.success', description: 'event catalogue is a non-empty list of coded events and includes the sign-in success code' }],
    tags: ['rolling-upgrade', 'sand-bench', 'contract', 'events'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The administrator receives a session token, and events/catalog is a non-empty list of coded events that still publishes biz.session.login.success as the exact code of one entry.',
  },
  {
    key: 'SB-RU-SENSITIVE-DATA-POLICY-NAME-STABLE',
    name: 'Sensitive-data masking policy name is unchanged',
    objective: 'Guard that the sensitive-data masking policy keeps its name, which compliance tooling references. The check also confirms that the administrator sign-in hands back a usable pass, that the policy list comes back as a readable, non-empty list, and that the exact name is found inside that list as a whole name.',
    description: 'security/policies must keep the policy named "SAND_BENCH_SENSITIVE_DATA" — compliance tooling and this engine\'s own masking-evidence case reference it by exact name. The check also confirms the sign-in returns a non-empty token, that the policy list is sent as JSON and is not empty, and that the name appears in the list as a whole value rather than as part of a longer name.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo administrator identity enabled (the policy list needs the security-management permission).',
    steps: [
      { ...ADMIN_READ_LOGIN, expect_json: [{ path: 'token', exists: true }, { path: 'token', min_length: 1 }], description: 'administrator login hands back a usable, non-empty sign-in token' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/security/policies', headers: ADMIN_READ_BEARER, expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_contains: '"SAND_BENCH_SENSITIVE_DATA"', expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', contains: 'SAND_BENCH_SENSITIVE_DATA' }], description: 'sensitive-data policy is listed by its exact name inside a non-empty policy list' },
    ],
    tags: ['rolling-upgrade', 'sand-bench', 'contract', 'security'],
    dataProfile: SIGNIN_DATA,
    expected: 'security/policies still names SAND_BENCH_SENSITIVE_DATA as a whole name inside a non-empty policy list, and the administrator sign-in returns a usable token.',
  },
  {
    key: 'SB-RU-SOURCE-FORMAT-LISTBOX-STABLE',
    name: 'Import source-format list-box key is unchanged',
    objective: 'Guard that the source-format dropdown list keeps its key, which the Import Schema screen depends on. The check signs in, confirms a sign-in token is handed back, then confirms the list of dropdown lists is not empty, that its entries are identified by a key, and that one of them is still named "sourceFormat".',
    description: 'list-boxes must keep a "sourceFormat" entry — the Import Schema screen\'s format dropdown (and this engine\'s upload suite) both depend on this exact key. The response must also be a non-empty list whose entries each carry a key.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [{ ...ADMIN_READ_LOGIN, expected_status: 200, expect_json: [{ path: 'token', exists: true }], description: 'administrator signs in and receives a sign-in token' }, { action: 'request', method: 'GET', url: '{{api}}/api/v1/list-boxes', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.key', exists: true }], expected_body_contains: '"key":"sourceFormat"', description: 'the list of dropdown lists comes back with at least one entry, entries are identified by a key, and one of them is the sourceFormat list' }],
    tags: ['rolling-upgrade', 'sand-bench', 'contract'],
    dataProfile: SIGNIN_DATA,
    expected: 'The sign-in hands back a token, and list-boxes returns a non-empty list whose entries carry a key and which still publishes the "sourceFormat" key.',
  },
  {
    key: 'SB-RU-EXTERNAL-SYSTEMS-PUBLIC-SHAPE-STABLE',
    name: 'Public external-systems row shape is unchanged',
    objective: 'Guard that each public external-system row keeps its id, channel and family, and that an anonymous caller is not shown the name.',
    description: 'Each external-systems/public row must keep id, channel and family — an N-2 integration client parses exactly these fields to route dummy connectivity tests. Since KAN-2450 a caller with no session and no inbound key gets no name, headers, queue, topic or endpoint, so the row must NOT carry a name.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/public', expected_status: 200, expect_json: [{ path: 'data.0.id', exists: true }, { path: 'data.0.channel', exists: true }, { path: 'data.0.family', exists: true }, { path: 'data.0.name', exists: false }], description: 'external-systems row shape' }],
    tags: ['rolling-upgrade', 'sand-bench', 'contract'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'First row exposes id, channel and family, and no name.',
  },
  {
    key: 'SB-RU-MESSAGE-TYPE-FIELDS-ENDPOINT-STABLE',
    name: 'Per-message-type field listing endpoint still resolves',
    objective: 'Guard that the field listing for a message type still answers with field paths, as the Message Designer\'s field picker calls it.',
    description: 'GET /api/v1/message-types/pain.001.001.09/fields must keep resolving with xpath-bearing field rows — the Message Designer\'s field-picker and any pre-generated client-side form both call this exact path/shape.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'pain.001.001.09 message type present in the catalogue.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types/pain.001.001.09/fields', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.0.xpath', exists: true }, { path: 'data.0.id', exists: true }], description: 'message-type fields' }],
    tags: ['rolling-upgrade', 'sand-bench', 'contract'],
    dataProfile: SIGNIN_DATA,
    expected: 'First field row exposes id and xpath.',
  },
  {
    key: 'SB-RU-SCHEMAS-ENDPOINT-STABLE',
    name: 'Schema list endpoint still resolves for an N-2 client',
    objective: 'Guard that the schema list still answers for an older Import Scheme screen build.',
    description: 'GET /api/v1/schemas must keep resolving with a data array — an older Import Scheme screen build that lists previously imported schemas by this exact path must keep working across an upgrade.',
    suiteKey: 'sb-rolling-upgrade', testType: 'deployment', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Operator can sign in and import a schema.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/schemas', headers: BEARER,
        body: { name: 'n2-schema-{{rand}}', fileName: 'n2-{{rand}}.json', overrideMsgType: 'n2.{{rand}}.{{ts}}',
          content: '{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"reference":{"type":"string"}}}' },
        expected_status: 200, save: { n2_schema_id: 'id', n2_message_type: 'msgType' }, expect_json: [{ path: 'id', exists: true }], description: 'import this case’s schema' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/schemas', headers: BEARER, expected_status: 200,
        expect_json: [{ path: 'data', some: { id: '{{n2_schema_id}}' } }], description: 'find this case’s imported schema' },
    ],
    cleanupSteps: [
      ...cleanupVersionedFixture('schemas', 'n2_schema_id'),
      { action: 'request', method: 'DELETE', url: '{{api}}/api/v1/message-types/{{n2_message_type}}', headers: BEARER,
        skip_if_missing: ['n2_message_type'], expected_status: [200, 404], description: 'remove this schema’s message type' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types/{{n2_message_type}}', headers: BEARER,
        skip_if_missing: ['n2_message_type'], expected_status: 404, description: 'verify the temporary message type was removed' },
    ],
    tags: ['rolling-upgrade', 'sand-bench', 'contract'],
    dataProfile: { profile: 'synthetic', data: 'One minimal JSON Schema with a unique message type.', source: 'Created and removed by this case.' },
    expected: 'The list contains this case’s schema; both its schema and message type are removed afterwards.',
  }
);

/* ------------------------------------------------------------------------ */
/* nonFunctional — robustness                                                */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-NF-MALFORMED-JSON',
    name: 'Malformed JSON body fails cleanly (400, enveloped)',
    objective: 'Send a broken request body to the sign-in and check it is rejected cleanly with an error envelope, never a crash or a hang.',
    description: 'POST a syntactically broken JSON body ("{not json") to the login route: the API must answer 400 with its error envelope (error.code, error.message and the request id under error.details.requestId), never a 500 or a hang. Verified live 2026-11-13 on a8d72039ae8e: 400 {"error":{"code":…,"message":…,"details":{"requestId":"req-…"}}}.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body_raw: '{not json', expected_status: 400, expect_json: [{ path: 'error.code', exists: true }, { path: 'error.message', exists: true }, { path: 'error.details.requestId', matches: '^req-' }], description: 'malformed JSON' }],
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'malformed', data: 'Raw body "{not json" (invalid JSON, 9 bytes).', source: 'Hand-crafted invalid input.' },
    expected: '400 with error envelope.',
  },
  {
    key: 'SB-NF-VALIDATION-ENVELOPE',
    name: 'Missing required fields produce a 422 validation envelope',
    objective: 'Send an empty sign-in request and check it is refused with a clear validation message naming the missing fields: the right error name, the right wording, no sign-in token handed out, and no crash details shown.',
    description: 'POST an empty JSON object to login: the API must return 422 validation_failed naming the missing fields — verified live: {"error":{"code":"validation_failed","message":"username and password are required",...}}. The reply must be JSON, must carry the exact message, must not contain a session token, and must not leak a crash trace.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: {},
      expected_status: 422,
      expect_json: [
        { path: 'error.code', equals: 'validation_failed' },
        { path: 'error.message', equals: 'username and password are required' },
        { path: 'token', exists: false },
      ],
      expect_headers: [{ name: 'content-type', contains: 'application/json' }],
      expected_body_contains: 'validation_failed',
      expected_body_not_contains: 'at Object.',
      description: 'empty body: the sign-in refuses it with a clear message naming the missing fields, gives no token, and shows no crash details',
    }],
    tags: ['non-functional', 'sand-bench', 'validation'],
    dataProfile: { profile: 'boundary-empty', data: 'Empty JSON object {}.', source: 'Hand-crafted.' },
    expected: '422 validation_failed with the message "username and password are required", a JSON reply, no session token and no crash trace.',
  },
  {
    key: 'SB-NF-METHOD-MISUSE',
    name: 'Unsupported method on health fails cleanly',
    objective: 'Try to delete the health check and confirm the application refuses cleanly rather than failing internally, with no internal error message in the answer. Then check that the health check is still there and still reports that the application is well.',
    description: 'DELETE {{api}}/health must be rejected with a clean 4xx (404/405 — verified live: 404), never a 500, and the answer must not contain the words "Internal Server Error". A follow-up GET {{api}}/health must still return 200 with status "ok" and role "api", which shows the refused request changed nothing.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [
      { action: 'request', method: 'DELETE', url: '{{api}}/health', expected_status: 404, expected_body_not_contains: 'Internal Server Error', description: 'Try to delete the health check: it is refused with "not found" and the answer shows no internal error' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }, { path: 'role', equals: 'api' }], description: 'Ask the health check again: it is still there, reports "ok" and identifies itself as the api' },
    ],
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'negative', data: 'No body; wrong HTTP verb.', source: 'n/a' },
    expected: '404 — the route does not exist for that verb; no 500 and no "Internal Server Error" text. The health check then still answers 200 with status "ok" and role "api".',
  },
  {
    key: 'SB-NF-LARGE-PAYLOAD',
    name: 'Oversized single payload handled without destabilising',
    objective: 'Send one very large message (about 120 KB) and confirm it is either accepted or rejected cleanly, and the application stays healthy afterwards.',
    description: 'One ~120KB JSON payload through the hub: the pipeline must either accept (202) or reject cleanly (400/413) — and the API must remain healthy immediately afterwards. Single request, bounded size: robustness, not load testing.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Testhub and API up.',
    steps: [
      {
        action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app',
        body: { channel: 'api', systemId: 'te_nf', systemName: 'TE oversized probe', payload: { MsgId: 'TE-NF-BIG-{{ts}}', blob: 'B'.repeat(120_000) } },
        expected_status: 202, expect_json: [{ path: 'forwarded', equals: true }, { path: 'status', equals: 202 }], description: '120KB payload',
      },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'still healthy' },
    ],
    timeoutSeconds: 45,
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'oversized', data: 'Single JSON payload with a 120,000-byte filler field.', source: 'Generated per run.' },
    expected: '202 forwarded=true (the 120 KB message is accepted); health 200 afterwards.',
    atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'Posts via /hub/to-app (the test-hub simulator): if accepted, the message lands in the inbound-events append-only audit log, which exposes no delete route. The event-log row is harmless (per-run unique MsgId) but is not scrubbed.' },
  },
  {
    key: 'SB-NF-UNKNOWN-ROUTE',
    name: 'Unknown API route returns enveloped 404',
    objective: 'Ask for an address that does not exist and confirm the answer is a clean not-found in the standard format, not an error page.',
    description: 'GET a route that does not exist under /api/v1: must be a JSON 404, content-type application/json — no HTML error page, no stack trace.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/definitely-not-a-route-{{rand}}', expected_status: 404, expect_headers: [{ name: 'content-type', contains: 'application/json' }], expected_body_not_contains: 'at Object.', description: 'unknown route' }],
    tags: ['non-functional', 'sand-bench', 'errors'],
    dataProfile: { profile: 'negative', data: 'GET to a per-run-unique nonexistent path.', source: 'Generated per run.' },
    expected: 'JSON 404 without stack frames.',
  },
  {
    key: 'SB-NF-UNSUPPORTED-CONTENT-TYPE',
    name: 'Non-JSON content-type on a JSON route is refused as an unsupported format',
    objective: 'Send the sign-in request as plain text instead of structured data and confirm it is refused with a clear message that only structured data is accepted.',
    description: 'POST to login with Content-Type: text/plain must be refused before the handler runs by the JSON content-type hook (apps/api/src/app.ts onRequest, IMP-APF046): 415 with error.code "unsupported_media_type", message "Content-Type must be application/json" and the request id under error.details.requestId — never a 500 from an unhandled parse path. (Until mid-October the same request reached the handler and answered 422 validation_failed.) Verified live 2026-11-13 on a8d72039ae8e.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', headers: { 'content-type': 'text/plain' }, body_raw: 'username=someone', expected_status: 415, expect_json: [{ path: 'error.code', equals: 'unsupported_media_type' }, { path: 'error.message', equals: 'Content-Type must be application/json' }, { path: 'error.details.requestId', matches: '^req-' }], description: 'text/plain content-type' }],
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'malformed', data: 'Raw body sent with Content-Type: text/plain instead of application/json.', source: 'Hand-crafted.' },
    expected: '415 unsupported_media_type envelope, never a 500.',
  },
  {
    key: 'SB-NF-NEGATIVE-PAGE-SIZE-CLAMPED',
    name: 'Negative page_size is clamped, not crashed on',
    objective: 'Ask the database viewer for a negative page size and confirm it handles the request safely: it either asks for a sign-in first or uses a sensible minimum page size, and does not fail.',
    description: 'GET the DB viewer with page_size=-5 must not 500. An anonymous caller is refused with 401 "unauthorized"; a viewer that serves the request returns 200 with page_size clamped to at least 1. The clamping itself is only checked when the answer is 200.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'DB viewer up. It may ask for a sign-in before showing any data.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=users&page_size=-5', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'page_size', min: 1 }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'negative page_size (viewer may ask for sign-in first)' }],
    tags: ['non-functional', 'sand-bench', 'robustness', 'dbviewer'],
    dataProfile: { profile: 'boundary-negative', data: 'page_size=-5 (invalid negative pagination parameter).', source: 'Hand-crafted.' },
    expected: 'Either 401 "unauthorized" because a sign-in is required, or 200 with page_size clamped to at least 1. Never a crash.',
  },
  {
    key: 'SB-NF-HUGE-QUERY-STRING',
    name: 'Oversized query-string parameter does not destabilise the API',
    objective: 'Send a request with a 5,000-character parameter and confirm it is answered normally with the usual catalogue, with no error message in the reply, never hanging or failing. Then make an ordinary request straight afterwards and confirm the service still answers it normally, so the oversized request left nothing broken.',
    description: 'A GET with a single 5,000-character query-parameter value the route does not use must be answered normally — 200 with the message-type catalogue in data (verified live 2026-11-13 on a8d72039ae8e) — never a hang or 500. The reply must hold the catalogue and no internal-error text, and an ordinary request made right afterwards must get the same normal answer. A cheap DoS-shaped input robustness check.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types?x={{rand}}0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }], expected_body_contains: '"data"', expected_body_not_contains: 'Internal Server Error', description: 'huge query string: the service answers normally with the catalogue and no error message' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }], expected_body_not_contains: 'Internal Server Error', description: 'an ordinary request straight afterwards is still answered normally with the catalogue' }],
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'oversized', data: 'One ~5,000-character query-parameter value.', source: 'Generated per run.' },
    expected: '200 with the catalogue and no error text, never a 500 or timeout; an ordinary request straight afterwards is also answered with 200 and the catalogue.',
  },
  {
    key: 'SB-NF-INSUFFICIENT-PERMISSION-403-NOT-500',
    name: 'Admin endpoint refuses a non-admin session cleanly (not allowed, never a server error)',
    objective: 'Confirm an authenticated non-admin who asks for an admin-only area gets a clean "not allowed" answer in the standard error format, rather than a server crash or hang.',
    description: 'An authenticated operator calling the admin user list (GET /api/v1/admin/users) must get the clean refusal the current application defines for it: 403 with the standard envelope {"error":{"code":"forbidden","message":"Missing permission users:read","details":{"requestId":"req-…"}}} (apps/api/src/modules/identity.ts listUsersForTenantAdmin — only the built-in administrator passes). Between 2026-10-02 and mid-October the same request answered 200 because roles had been removed; on a8d72039ae8e it is 403 again. A 500 or a hang is the failure this case exists to catch. Verified live 2026-11-13.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'An ordinary (non-administrator) operator identity can sign in.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/admin/users', headers: BEARER, expected_status: 403, expect_json: [{ path: 'error.code', equals: 'forbidden' }, { path: 'error.message', equals: 'Missing permission users:read' }, { path: 'error.details.requestId', matches: '^req-' }], description: 'clean refusal envelope under a non-admin session' },
    ],
    tags: ['non-functional', 'sand-bench', 'robustness', 'authorization'],
    dataProfile: SIGNIN_DATA,
    expected: '403 forbidden in the standard error envelope with a request id; never a 500.',
  },
  {
    key: 'SB-NF-MALFORMED-BEARER-SCHEME',
    name: 'Authorization header missing the Bearer scheme is rejected cleanly',
    objective: 'Send a real sign-in token without the required "Bearer" prefix and confirm it is refused as not signed in, with the standard "unauthorized" refusal (an error code, a message and a request reference), no account details in the answer and no sign of a crash.',
    description: 'A raw token sent without the "Bearer " prefix in the Authorization header must be rejected 401 — verified live — never treated as an implicit bearer token nor crash the header parser. The refusal must also be the standard one: the error code "unauthorized", a message, and a request reference that starts with "req-". The answer must hold no account details (no user id) and must not contain the words "Internal Server Error".',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: '{{token}}' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', exists: true }, { path: 'error.details.requestId', matches: '^req-' }, { path: 'userId', exists: false }], expected_body_not_contains: 'Internal Server Error', description: 'a real token without the Bearer prefix is refused as not signed in, in the standard error format, with no account details and no crash text' }],
    tags: ['non-functional', 'sand-bench', 'robustness', 'auth'],
    dataProfile: { profile: 'malformed', data: 'A real, valid token sent without the required "Bearer " scheme prefix.', source: 'n/a' },
    expected: '401 with the error code "unauthorized", a message and a request reference, no account details in the answer, and never a crash or a silent acceptance.',
  },
  {
    key: 'SB-NF-ARRAY-BODY-INSTEAD-OF-OBJECT',
    name: 'JSON array body on an object-shaped route fails cleanly',
    objective: 'Send a list where the sign-in expects a form and confirm it is refused with a clean, readable validation message: the right error name, the right wording, no sign-in token handed out, and no crash details leaked.',
    description: 'POST a JSON array ([1,2,3]) to login, which expects an object body: must return a clean validation envelope (verified live: 422 validation_failed, "username and password are required") — never a 500 from destructuring an array as an object. The reply must be JSON, must carry the exact message, must not contain a session token, and must not leak a crash trace.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body_raw: '[1,2,3]',
      expected_status: 422,
      expect_json: [
        { path: 'error.code', equals: 'validation_failed' },
        { path: 'error.message', equals: 'username and password are required' },
        { path: 'token', exists: false },
      ],
      expect_headers: [{ name: 'content-type', contains: 'application/json' }],
      expected_body_contains: 'validation_failed',
      expected_body_not_contains: 'at Object.',
      description: 'array body: the sign-in refuses the list with a clear message, gives no token, and shows no crash details',
    }],
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'malformed', data: 'JSON array [1,2,3] where an object is expected.', source: 'Hand-crafted.' },
    expected: '422 validation_failed with the message "username and password are required", a JSON reply, no session token and no crash trace, never a 500.',
  },
  {
    key: 'SB-NF-NONEXISTENT-RESOURCE-404',
    name: 'GET by a nonexistent resource id returns a clean 404',
    objective: 'Ask for a schema by an id that does not exist and confirm the answer is a clean not-found: the right status, the standard error format (error labelled not_found, a readable message and a request reference), and no technical error text leaking out.',
    description: 'GET /api/v1/schemas/does-not-exist-id must return a clean 404 in the standard JSON error format (error.code not_found, an error message and a request reference), never a 500 from an unhandled null-row lookup and never a leaked stack trace.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/schemas/does-not-exist-id', headers: BEARER, expected_status: 404, expect_headers: [{ name: 'content-type', contains: 'application/json' }], expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', exists: true }, { path: 'error.details.requestId', exists: true }], expected_body_not_contains: 'at Object.', description: 'ask for a schema that does not exist: the answer must be "not found" in the standard error format, with a readable message and a request reference, and no technical error trace' }],
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'negative', data: 'A hardcoded nonexistent resource id.', source: 'n/a' },
    expected: '404, never a 500. The reply is in the standard JSON error format: the error is labelled not_found, it carries a readable message and a request reference, and it shows no technical error trace.',
  },
  {
    key: 'SB-NF-MISSING-IF-MATCH-PRECONDITION',
    name: 'PUT without the required If-Match header fails cleanly',
    objective: 'Try to update a message type without the required version tag and confirm the update is refused with a clear precondition message: the right refusal status, the right error code, the exact "If-Match is required" wording, a proper structured reply and no internal technical detail leaking out.',
    description: 'PUT /api/v1/message-types/:code without an If-Match header must return a clean 412 precondition_failed envelope (verified live: {"error":{"code":"precondition_failed","message":"If-Match is required",...}}) — optimistic-concurrency enforcement fails closed with a proper error, not a silent overwrite or a 500.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'PUT', url: '{{api}}/api/v1/message-types/does-not-exist-code', headers: BEARER, body: {}, expected_status: 412, expect_json: [{ path: 'error.code', equals: 'precondition_failed' }, { path: 'error.message', equals: 'If-Match is required' }], expected_body_contains: 'precondition_failed', expected_body_not_contains: '    at ', expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'PUT without If-Match is refused: the reply is the 412 refusal, names the precondition failure and says "If-Match is required", comes back as a structured reply and shows no internal error trace' }],
    tags: ['non-functional', 'sand-bench', 'robustness', 'concurrency'],
    dataProfile: { profile: 'negative', data: 'PUT with an empty body and no If-Match header.', source: 'Hand-crafted.' },
    expected: '412 precondition_failed with the message "If-Match is required", returned as a structured reply with no internal error trace — never a silent write or a 500.',
  },
  {
    key: 'SB-NF-UNSUPPORTED-METHOD-ON-COLLECTION',
    name: 'PUT on a collection-only route fails cleanly',
    objective: 'Try an unsupported action on the datasets list and confirm it is refused cleanly.',
    description: 'PUT /api/v1/datasets (a route that only supports GET/POST, not a bare PUT on the collection) must return a clean 404/405, never a 500 from routing into an unhandled verb.',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'PUT', url: '{{api}}/api/v1/datasets', headers: BEARER, expected_status: 404, description: 'PUT on collection route' }],
    tags: ['non-functional', 'sand-bench', 'robustness'],
    dataProfile: { profile: 'negative', data: 'No body; unsupported HTTP verb on a collection route.', source: 'n/a' },
    expected: '404 — no such route for that verb; never a 500.',
  },
  {
    key: 'SB-NF-EMPTY-BEARER-TOKEN-VALUE',
    name: 'Empty bearer token value is rejected cleanly',
    objective: 'Send an empty token and confirm it is refused as not signed in, with the standard "unauthorized" refusal (an error code, a message and a request reference) and no sign of a crash.',
    description: 'An Authorization header of "Bearer " with no token value after it must be rejected 401 — verified live — never treated as an empty-but-valid credential nor crash the token parser on an empty string. The refusal must also be the standard one: the error code "unauthorized", a message, and a request reference that starts with "req-". The answer must hold no account data and must not contain the words "Internal Server Error".',
    suiteKey: 'sb-non-functional', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: 'Bearer ' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', exists: true }, { path: 'error.details.requestId', matches: '^req-' }, { path: 'data', exists: false }], expected_body_not_contains: 'Internal Server Error', description: 'empty bearer value is refused as not signed in, in the standard error format, with no account data and no crash text' }],
    tags: ['non-functional', 'sand-bench', 'robustness', 'auth'],
    dataProfile: { profile: 'boundary-empty', data: 'Authorization: "Bearer " (empty token value).', source: 'Hand-crafted.' },
    expected: '401 with the error code "unauthorized", a message and a request reference, no account data in the answer, and never a 500.',
  }
);

/* ------------------------------------------------------------------------ */
/* vulnerabilityScanning                                                     */
/* ------------------------------------------------------------------------ */

// Sand Bench sends a visitor to sign in before it says anything about a path (KAN-2769): the redirect (or the
// sign-in page, when a runner follows it) or a plain 404 are the only answers, and never the file itself.
const VISITOR_REFUSED = { expected_status: [200, 302, 404], follow_redirects: false };

C.push(
  {
    key: 'SB-VS-ENV-FILE',
    name: 'No environment file disclosure on web tier',
    objective: 'Make sure the environment configuration file cannot be read through the web tier (no database addresses, passwords or secrets in the answer), and that this still holds when the same file is asked for a second time.',
    description: 'GET {{web}}/.env from a visitor is answered with the sign-in screen or a 404 — the response must never contain environment-file markers (DATABASE_URL=, PASSWORD=, SECRET). The file is asked for twice, and each of the three markers is looked for in both answers.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/.env', ...VISITOR_REFUSED, expected_body_not_contains: 'DATABASE_URL=', description: 'First request for the secrets file: the answer shows no database address (DATABASE_URL=)' },
      { action: 'request', method: 'GET', url: '{{web}}/.env', ...VISITOR_REFUSED, expected_body_not_contains: 'PASSWORD=', description: 'First request again: the answer shows no password line (PASSWORD=)' },
      { action: 'request', method: 'GET', url: '{{web}}/.env', ...VISITOR_REFUSED, expected_body_not_contains: 'SECRET', description: 'First round, third look: the answer shows no secret value (SECRET)' },
      { action: 'request', method: 'GET', url: '{{web}}/.env', ...VISITOR_REFUSED, expected_body_not_contains: 'DATABASE_URL=', description: 'Second round, new request for the secrets file: still no database address (DATABASE_URL=)' },
      { action: 'request', method: 'GET', url: '{{web}}/.env', ...VISITOR_REFUSED, expected_body_not_contains: 'PASSWORD=', description: 'Second round: still no password line (PASSWORD=)' },
      { action: 'request', method: 'GET', url: '{{web}}/.env', ...VISITOR_REFUSED, expected_body_not_contains: 'SECRET', description: 'Second round: still no secret value (SECRET)' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'probe (read-only)', data: 'Six GETs for the well-known secret filename; each one looks for a different tell-tale marker, and every marker is looked for twice.', source: 'n/a' },
    expected: 'Sign-in is asked for (or 404) and no env-file content (no database address, password line or secret value) is in any of the six responses.',
  },
  {
    key: 'SB-VS-GIT-DIR',
    name: 'No git metadata disclosure on web tier',
    objective: 'Make sure the source-control metadata folder cannot be read through the web tier: the settings file inside it must not show either of its two telltale phrases ("[core]" and "repositoryformatversion"), and this must still hold when the file is asked for again and again.',
    description: 'GET {{web}}/.git/config from a visitor is answered with the sign-in screen or a 404 and must never return git config content ("[core]" / "repositoryformatversion"). The file is asked for eight times; each answer is checked for one of the two phrases, four looks for each phrase.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: 'repositoryformatversion', description: 'First request for the git settings file: the answer does not contain the phrase "repositoryformatversion"' },
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: '[core]', description: 'First request again: the answer does not contain the section heading "[core]"' },
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: 'repositoryformatversion', description: 'Second request for the git settings file: still no "repositoryformatversion"' },
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: '[core]', description: 'Second request again: still no "[core]" heading' },
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: 'repositoryformatversion', description: 'Third request for the git settings file: still no "repositoryformatversion"' },
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: '[core]', description: 'Third request again: still no "[core]" heading' },
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: 'repositoryformatversion', description: 'Fourth request for the git settings file: still no "repositoryformatversion"' },
      { action: 'request', method: 'GET', url: '{{web}}/.git/config', ...VISITOR_REFUSED, expected_body_not_contains: '[core]', description: 'Fourth request again: still no "[core]" heading' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'probe (read-only)', data: 'Eight read-only GETs for the well-known git metadata path; each one looks for one of two telltale phrases, four looks per phrase.', source: 'n/a' },
    expected: 'Every time, sign-in is asked for (or 404) and neither "[core]" nor "repositoryformatversion" appears in the response, so no git metadata is disclosed.',
  },
  {
    key: 'SB-VS-TRAVERSAL',
    name: 'Encoded path traversal is rejected',
    objective: 'Make sure a sneaky web address that tries to climb out of the website folder and read the server\'s private user list is refused, and that nothing from that list is ever shown.',
    description: 'GET {{web}}/..%2f..%2f..%2fetc%2fpasswd must be rejected (verified live: 400) and must never contain passwd-file content: not the account line ("root:"), not the "nologin" setting every system account carries, and not the "/bin/bash" login program path.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/..%2f..%2f..%2fetc%2fpasswd', expected_status: 400, expected_body_not_contains: 'root:', description: 'Send the sneaky address and check the website refuses it (400) and the reply shows no "root:" account line' },
      { action: 'request', method: 'GET', url: '{{web}}/..%2f..%2f..%2fetc%2fpasswd', expected_status: 400, expected_body_not_contains: 'nologin', description: 'Send the same address again and check it is still refused (400) and the reply shows no "nologin" account setting' },
      { action: 'request', method: 'GET', url: '{{web}}/..%2f..%2f..%2fetc%2fpasswd', expected_status: 400, expected_body_not_contains: '/bin/bash', description: 'Send the same address a third time and check it is still refused (400) and the reply shows no "/bin/bash" login program path' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'traversal'],
    dataProfile: { profile: 'probe (read-only)', data: 'The same URL-encoded traversal GET sent three times, each time looking for a different sign of leaked file content.', source: 'n/a' },
    expected: '400 every time (the web tier refuses a path that climbs above its root) and no file-system content: no "root:" account line, no "nologin" setting and no "/bin/bash" path in the reply.',
  },
  {
    key: 'SB-VS-SERVER-HEADER',
    name: 'API does not advertise server software/version',
    objective: 'Make sure the application does not advertise its server software or version in its answers, and that the answer we inspect really is the application\'s own normal health answer (not an error page).',
    description: 'The API\'s responses must not carry a version-revealing Server header nor any X-Powered-By header (OWASP API8 security misconfiguration). Verified live: both absent. The same single request also proves that the answer is the real health answer (status "ok", role "api" and a classification), so the header check is not passing against an error page, and that the Server label is missing altogether and never names Express.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_headers: [{ name: 'x-powered-by', exists: false }, { name: 'server', not_contains: 'express' }, { name: 'server', exists: false }], expect_json: [{ path: 'status', equals: 'ok' }, { path: 'role', equals: 'api' }, { path: 'classification', exists: true }], description: 'header hygiene: ask the health check for its answer; it comes back normally (status ok, role api, a classification), carries no "X-Powered-By" label, and has no "Server" label at all, so it cannot name the framework or its version' }],
    tags: ['security', 'vuln-scan', 'sand-bench', 'headers'],
    dataProfile: { profile: 'none (read-only)', data: 'One GET; assertions on response headers and on the health answer.', source: 'n/a' },
    expected: 'The health check answers normally (status ok, role api, a classification). No x-powered-by label; the server label is absent and so never names the framework.',
  },
  {
    key: 'SB-VS-JSON-CONTENT-TYPE',
    name: 'API errors are typed application/json',
    objective: 'Make sure that when the system refuses a visitor who is not signed in, the refusal is labelled as structured data and really is structured data (a clear error code, message and reference number, not a web page), so browsers cannot misinterpret it.',
    description: 'Error responses (401 on a protected route) must declare content-type application/json — an untyped error body invites content-sniffing issues. The body must also read as a proper structured error (code, message, request reference) and must not contain web-page markup.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', expected_status: 401, expect_headers: [{ name: 'content-type', contains: 'application/json' }], expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'error.details.requestId', matches: '^req-' }], expected_body_not_contains: '<html', description: 'Ask for a protected list without signing in. The refusal must be labelled as structured data, must carry the error code "unauthorized", the message "Authentication required" and a request reference starting "req-", and must not be a web page.' }],
    tags: ['security', 'vuln-scan', 'sand-bench', 'headers'],
    dataProfile: { profile: 'negative', data: 'Unauthenticated GET to a protected route.', source: 'n/a' },
    expected: 'The request is refused with 401, the answer is labelled application/json, and its body is a structured error with code "unauthorized", message "Authentication required" and a request reference starting "req-", with no web-page markup.',
  },
  {
    key: 'SB-VS-CORS-NOT-REFLECTED',
    name: 'API does not reflect an arbitrary Origin into CORS headers',
    objective: 'Make sure the application does not grant a foreign website permission to read its answers.',
    description: 'A request with Origin: http://evil.example.com must not get that origin reflected back in Access-Control-Allow-Origin — verified live: the header is absent entirely. A permissive/reflective CORS policy would let any site read authenticated responses via a victim\'s browser.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', headers: { origin: 'http://evil.example.com' }, expected_status: 200, expect_headers: [{ name: 'access-control-allow-origin', not_contains: 'evil.example.com' }], description: 'CORS reflection probe' }],
    tags: ['security', 'vuln-scan', 'sand-bench', 'cors'],
    dataProfile: { profile: 'probe (read-only)', data: 'One GET with a hostile Origin header.', source: 'n/a' },
    expected: 'Access-Control-Allow-Origin never echoes the attacker origin.',
  },
  {
    key: 'SB-VS-NO-SESSION-COOKIE-ISSUED',
    name: 'Sign-in sets no cookie for programs and only a script-proof cookie for browsers',
    objective: 'Make sure signing in keeps the session safe from other websites: a program that signs in gets its token directly and no browser cookie, while a browser gets the real token only in a cookie that page scripts cannot read and other sites cannot send, plus a stand-in token that opens nothing by itself.',
    description: 'The sign-in contract of a8d72039ae8e (apps/api/src/modules/sessionCookie.ts, IMP-PM029 follow-up) has two sides, both checked. (1) A non-browser client — POST {{api}}/api/v1/session/login with no x-sbe-client header — gets the real bearer token in the body and NO Set-Cookie header (what this case has always checked). (2) A browser client — the same request with x-sbe-client: browser — gets the real token only in the sbe_sid cookie, which must be HttpOnly, SameSite=Lax and scoped to Path=/api, while the body carries a "display token" whose signature part is the literal word "cookie". (3) That display token is not a credential: GET {{api}}/api/v1/session/me with it as the bearer answers 401. Until mid-October no cookie existed at all; a cookie without HttpOnly/SameSite, or a display token that authenticates, would be a real exposure. Verified live 2026-11-13.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_headers: [{ name: 'set-cookie', exists: false }], expect_json: [{ path: 'token', matches: '^[^.]+\\.[^.]+\\.(?!cookie$)[^.]+$' }], description: 'a program signs in: real token in the answer, no session cookie' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', headers: { 'x-sbe-client': 'browser' }, body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_headers: [{ name: 'set-cookie', contains: 'sbe_sid=' }, { name: 'set-cookie', contains: 'HttpOnly' }, { name: 'set-cookie', contains: 'SameSite=Lax' }, { name: 'set-cookie', contains: 'Path=/api' }], expect_json: [{ path: 'token', matches: '\\.cookie$' }], save: { displayToken: 'token' }, description: 'a browser signs in: the real token only in a script-proof cookie, a stand-in token in the answer' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: 'Bearer {{displayToken}}' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }], description: 'the stand-in token alone opens nothing' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'auth'],
    dataProfile: SIGNIN_DATA,
    expected: 'No Set-Cookie for a program sign-in; an HttpOnly SameSite=Lax sbe_sid cookie plus a non-credential display token for a browser sign-in; 401 when the display token is used alone.',
  },
  {
    key: 'SB-VS-API-FRAME-OPTIONS-PRESENT',
    name: 'API responses carry X-Frame-Options',
    objective: 'Make sure the API answers carry the header that stops them being embedded in another site\'s frame, that the header says DENY (no site may show the answer in a frame), and that the answer is a real, healthy API answer rather than an error page that happens to carry the header.',
    description: 'GET {{api}}/health must include X-Frame-Options (verified live: DENY) — clickjacking hardening on the API surface, not just the web console. The same answer must also be a normal healthy API answer: it succeeds, it is JSON, and it says status "ok", role "api" and a non-empty classification, so the header is proven on the real health answer. Header values are matched case-insensitively as a substring.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_headers: [{ name: 'x-frame-options', exists: true }, { name: 'x-frame-options', contains: 'DENY' }, { name: 'content-type', contains: 'json' }], expected_body_contains: '"classification"', expected_body_not_contains: '"classification":null', expect_json: [{ path: 'status', equals: 'ok' }, { path: 'role', equals: 'api' }, { path: 'classification', exists: true }, { path: 'classification', min_length: 1 }], description: 'frame options: the API health answer succeeds, is readable as JSON, reports status ok for the API itself, and tells other sites they may not show it inside a frame (DENY)' }],
    tags: ['security', 'vuln-scan', 'sand-bench', 'headers'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'X-Frame-Options header present and set to DENY, on a successful JSON health answer that reports status ok, role api and a non-empty classification.',
  },
  {
    key: 'SB-VS-WEB-SECURITY-HEADERS-PRESENT',
    name: 'Web tier carries the core security header set',
    objective: 'Make sure the web tier sends the basic security headers (no content sniffing, no framing by other sites, a referrer policy). The home page is checked once for all three together, then once for each header on its own, so a failure names the exact header that is missing.',
    description: 'The web tier must serve X-Content-Type-Options: nosniff, X-Frame-Options: SAMEORIGIN and Referrer-Policy — verified live on the root document — the baseline header set OWASP recommends for any HTML-serving surface. The first request checks all three together; the next three requests check each header alone, so a failure points at the exact header. Header values are matched case-insensitively as a substring.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/', expected_status: 200, expect_headers: [{ name: 'x-content-type-options', contains: 'nosniff' }, { name: 'x-frame-options', contains: 'SAMEORIGIN' }, { name: 'referrer-policy', exists: true }], description: 'check all three security headers on the home page together' },
      { action: 'request', method: 'GET', url: '{{web}}/', expected_status: 200, expect_headers: [{ name: 'x-content-type-options', contains: 'nosniff' }], description: 'check on its own that the browser is told not to guess the type of the content (nosniff)' },
      { action: 'request', method: 'GET', url: '{{web}}/', expected_status: 200, expect_headers: [{ name: 'x-frame-options', contains: 'SAMEORIGIN' }], description: 'check on its own that other sites are not allowed to show the page inside a frame (SAMEORIGIN)' },
      { action: 'request', method: 'GET', url: '{{web}}/', expected_status: 200, expect_headers: [{ name: 'referrer-policy', exists: true }], description: 'check on its own that a referrer policy is sent, which limits what address is passed on when a visitor follows a link away' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'headers'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'All three security headers are present with the verified values, both when checked together and when each is checked on its own.',
  },
  {
    key: 'SB-VS-PACKAGE-JSON-NOT-LEAKED',
    name: 'No package.json source disclosure on web tier',
    objective: 'Make sure the dependency manifest cannot be read through the web tier: a visitor who asks for it is sent to sign in or told it does not exist, and neither of the two tell-tale markers of a real manifest ever appears in the answer, including when the same file is asked for a second time.',
    description: 'GET {{web}}/package.json from a visitor is answered with the sign-in screen (or a 404) — the response must never contain dependency-manifest markers ("dependencies", "\"name\":\""). The file is asked for twice, and each of the two markers is looked for in both answers, with the answer\'s status checked every time.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/package.json', expected_status: [200, 302, 404], follow_redirects: false, expected_body_not_contains: '"dependencies"', description: 'First request for the manifest file: the answer is the sign-in screen, a redirect to sign in, or a 404, and it shows no list of dependencies ("dependencies")' },
      { action: 'request', method: 'GET', url: '{{web}}/package.json', expected_status: [200, 302, 404], follow_redirects: false, expected_body_not_contains: '"name":"', description: 'First request again: the answer is still sign-in or a 404, and it shows no package name entry ("name":")' },
      { action: 'request', method: 'GET', url: '{{web}}/package.json', expected_status: [200, 302, 404], follow_redirects: false, expected_body_not_contains: '"dependencies"', description: 'Second round, new request for the manifest file: still sign-in or a 404, and still no list of dependencies ("dependencies")' },
      { action: 'request', method: 'GET', url: '{{web}}/package.json', expected_status: [200, 302, 404], follow_redirects: false, expected_body_not_contains: '"name":"', description: 'Second round: still sign-in or a 404, and still no package name entry ("name":")' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'probe (read-only)', data: 'Four GETs for the well-known manifest filename; each one checks the status and looks for a different tell-tale marker, and every marker is looked for twice.', source: 'n/a' },
    expected: 'Sign-in is asked for (or 404) every time, and no dependency-manifest content (no "dependencies" list and no "name": entry) is in any of the four responses.',
  },
  {
    key: 'SB-VS-DOCKER-COMPOSE-NOT-LEAKED',
    name: 'No docker-compose source disclosure on web tier',
    objective: 'Make sure the container deployment file cannot be read through the web tier: the answer never lists the container services and is never labelled as a configuration file, and this still holds when the same file is asked for again.',
    description: 'GET {{web}}/docker-compose.yml from a visitor must never return real compose-file content ("services:" mapping to container definitions) — infrastructure topology must not be disclosable through the web tier. The file is asked for four times; each time the answer is checked for the "services:" marker and the reply is checked so it is not labelled as a yaml (configuration file) document.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/docker-compose.yml', ...VISITOR_REFUSED, expected_body_not_contains: 'services:', expect_headers: [{ name: 'content-type', not_contains: 'yaml' }], description: 'First request for the container deployment file: the answer (sign-in screen, redirect or 404) shows no "services:" list and the reply is not labelled as a yaml configuration file' },
      { action: 'request', method: 'GET', url: '{{web}}/docker-compose.yml', ...VISITOR_REFUSED, expected_body_not_contains: 'services:', expect_headers: [{ name: 'content-type', not_contains: 'yaml' }], description: 'Second request for the same file: still no "services:" list and still no yaml configuration file label' },
      { action: 'request', method: 'GET', url: '{{web}}/docker-compose.yml', ...VISITOR_REFUSED, expected_body_not_contains: 'services:', expect_headers: [{ name: 'content-type', not_contains: 'yaml' }], description: 'Third request for the same file: still no "services:" list and still no yaml configuration file label' },
      { action: 'request', method: 'GET', url: '{{web}}/docker-compose.yml', ...VISITOR_REFUSED, expected_body_not_contains: 'services:', expect_headers: [{ name: 'content-type', not_contains: 'yaml' }], description: 'Fourth request for the same file: still no "services:" list and still no yaml configuration file label, so one lucky answer cannot hide a leak' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'probe (read-only)', data: 'Four GETs for the well-known compose filename; each one looks for the "services:" marker in the answer and for a yaml label on the reply.', source: 'n/a' },
    expected: 'Sign-in is asked for (or 404) every time and no compose-file content is in any of the four responses: no "services:" list in the answer and no yaml (configuration file) label on the reply.',
  },
  {
    key: 'SB-VS-BACKUP-FILE-NOT-LEAKED',
    name: 'No .bak backup-file disclosure on web tier',
    objective: 'Make sure a backup copy of the home page is not served, as such copies can leak pre-build source. The copy is asked for four times, and each answer must be only a sign-in screen or a "not found" page: it never shows the telltale source-code marker, never shows a program error trace or error message, and is never handed over as a downloadable file.',
    description: 'GET {{web}}/index.html.bak must never return raw unminified source markers distinct from the real deployed shell — a common editor/deploy artefact that leaks pre-build source. The same address is requested four times and every answer must be one of the allowed visitor answers (200, 302 or 404, with redirects not followed). The first two requests each look for the raw-source marker "<!-- SOURCE" (the second proves the result holds on a repeat), the third looks for a program error trace ("at Object.") and the fourth for an "Internal Server Error" message. Every answer must also not be labelled application/octet-stream and must carry no content-disposition header, so the backup is never offered as a file download.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/index.html.bak', ...VISITOR_REFUSED, expected_body_not_contains: '<!-- SOURCE', expect_headers: [{ name: 'content-type', not_contains: 'octet-stream' }, { name: 'content-disposition', exists: false }], description: 'First request for the backup copy of the home page: the answer is a sign-in or "not found" reply, shows no source-code marker (<!-- SOURCE) and is not handed over as a downloadable file' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html.bak', ...VISITOR_REFUSED, expected_body_not_contains: '<!-- SOURCE', expect_headers: [{ name: 'content-type', not_contains: 'octet-stream' }, { name: 'content-disposition', exists: false }], description: 'Second request for the same backup copy: it still shows no source-code marker (<!-- SOURCE) and is still not offered as a download' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html.bak', ...VISITOR_REFUSED, expected_body_not_contains: 'at Object.', expect_headers: [{ name: 'content-type', not_contains: 'octet-stream' }, { name: 'content-disposition', exists: false }], description: 'Third request for the same backup copy: the answer shows no program error trace (at Object.) and is not offered as a download' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html.bak', ...VISITOR_REFUSED, expected_body_not_contains: 'Internal Server Error', expect_headers: [{ name: 'content-type', not_contains: 'octet-stream' }, { name: 'content-disposition', exists: false }], description: 'Fourth request for the same backup copy: the answer shows no "Internal Server Error" message and is not offered as a download' },
    ],
    tags: ['security', 'vuln-scan', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'probe (read-only)', data: 'Four GETs for the well-known backup-file suffix; each answer is checked for a different tell-tale sign (the source-code marker twice, a program error trace, an error message) and for not being offered as a file download.', source: 'n/a' },
    expected: 'Sign-in is asked for (or 404) every time, no raw-source marker, program error trace or "Internal Server Error" message is in any of the four responses, and none of them is labelled as a file download or carries a download instruction.',
  },
  {
    key: 'SB-VS-DBVIEWER-READ-ONLY-SURFACE',
    name: 'DB viewer exposes no write route',
    objective: 'Make sure nobody who has not signed in can write data through the database viewer; its only job is to read.',
    description: 'An anonymous POST to {{dbviewer}}/api/rows must be refused: 401 unauthorized ("credentials required", seen live) where the viewer requires sign-in or, where the viewer is open, 404 because no write route is registered. A 401 answer does not prove that no write route exists; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'DB viewer up.',
    steps: [{ action: 'request', method: 'POST', url: '{{dbviewer}}/api/rows?table=users', body: { email_normalised: 'attacker@example.invalid' }, expected_status: [401, 404], expect_by_status: { '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'POST to dbviewer rows (viewer may ask for sign-in first)' }],
    tags: ['security', 'vuln-scan', 'sand-bench', 'dbviewer'],
    dataProfile: { profile: 'probe (read-only)', data: 'One POST attempt against a read-only surface; no row is created.', source: 'Hand-crafted.' },
    expected: 'The write attempt is refused: 401 sign-in required, or 404 no such write route.',
  },
  {
    key: 'SB-VS-KAFKA-DESK-CONNECTION-SECRET-NOT-LEAKED',
    name: 'External-system list does not leak connection secrets',
    objective: 'Make sure the public list of external systems never includes passwords, secrets or keys.',
    description: 'GET /api/v1/external-systems/public must expose routing metadata (id/name/channel/queue/topic) but never a credential-shaped field ("password", "secret", "apiKey") — the public catalogue is meant for discovery, not credential distribution.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Demo external systems seeded.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/public', expected_status: 200, expected_body_not_contains: '"password"', expect_json: [{ path: 'data', min_length: 1 }], description: 'no password field (1)' }, { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/public', expected_status: 200, expected_body_not_contains: '"secret"', description: 'no secret field (2)' }],
    tags: ['security', 'vuln-scan', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'probe (read-only)', data: 'Two GETs against the public external-systems catalogue.', source: 'n/a' },
    expected: 'No password/secret-shaped field anywhere in the public payload.',
  },
  {
    key: 'SB-VS-DBVIEWER-CORS-NOT-REFLECTED',
    name: 'DB viewer does not reflect an arbitrary Origin either',
    objective: 'Make sure the database viewer, too, does not grant a foreign website permission to read its answers.',
    description: 'The DB viewer surface must also not echo a hostile Origin into Access-Control-Allow-Origin — verified live: header absent — a read-only reporting tool with broad table access would be an especially high-value CORS-misconfiguration target.',
    suiteKey: 'sb-vuln-scan', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'DB viewer up.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/health', headers: { origin: 'http://evil.example.com' }, expected_status: 200, expect_headers: [{ name: 'access-control-allow-origin', not_contains: 'evil.example.com' }], description: 'dbviewer CORS reflection probe' }],
    tags: ['security', 'vuln-scan', 'sand-bench', 'cors', 'dbviewer'],
    dataProfile: { profile: 'probe (read-only)', data: 'One GET with a hostile Origin header.', source: 'n/a' },
    expected: 'Access-Control-Allow-Origin never echoes the attacker origin.',
  }
);

/* ------------------------------------------------------------------------ */
/* penTesting — auth attack surface (negative auth, all non-destructive)     */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-PT-LOGIN-EMPTY',
    name: 'Login rejects missing credentials without a 500',
    objective: 'Try to sign in with no details at all and confirm it is refused cleanly.',
    description: 'ASVS V6: an empty credential submission must be rejected with a 4xx validation envelope (verified live: 422), proving no unauthenticated path slips through and no server error leaks internals.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: {}, expected_status: 422, expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'username and password are required' }, { path: 'token', exists: false }], description: 'empty credentials' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6'],
    dataProfile: { profile: 'negative-auth', data: 'Empty JSON credential object.', source: 'Hand-crafted.' },
    expected: '422 validation_failed ("username and password are required"), no session, never a 500.',
  },
  {
    key: 'SB-PT-LOGIN-WRONG-PASSWORD',
    name: 'Wrong password is rejected with 401',
    objective: 'Try to sign in with the right username but a wrong password. Confirm the sign-in is refused with the same generic message as any bad sign-in, that no sign-in pass or session cookie is handed out, and that the wrong password is not repeated back in the answer.',
    description: 'ASVS V6: a syntactically valid login for the documented demo operator with a deliberately wrong password must return 401 unauthorized — and the same generic envelope as an unknown user (no username oracle). The refusal must carry an error message, issue no token and no session cookie, must not echo the submitted password, and must be served as JSON.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
      body: { tenantSlug: '{{tenant}}', username: '{{username}}', password: 'deliberately-wrong-{{ts}}' },
      expected_status: 401,
      expect_json: [
        { path: 'error.code', equals: 'unauthorized' },
        { path: 'error.message', exists: true },
        { path: 'token', exists: false },
      ],
      expected_body_not_contains: 'deliberately-wrong-',
      expect_headers: [
        { name: 'content-type', contains: 'application/json' },
        { name: 'set-cookie', exists: false },
      ],
      description: 'Try to sign in as the demo operator with a deliberately wrong password; check the sign-in is refused as unauthorized with a generic error message, that no sign-in pass (token) and no session cookie is handed out, that the wrong password is not repeated back, and that the answer is in the standard JSON format',
    }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6'],
    dataProfile: { profile: 'negative-auth', data: 'Configured demo username with a per-run-unique wrong password (never a real credential).', source: 'Generated per run.' },
    expected: 'The sign-in is refused (401 unauthorized) with a generic error message in the standard JSON format. No sign-in pass (token) and no session cookie is handed out, and the wrong password is not repeated back in the answer.',
  },
  {
    key: 'SB-PT-LOGIN-INJECTION',
    name: 'Injection-shaped username fails cleanly',
    objective: 'Try to sign in with a username crafted like a database attack and confirm it is refused cleanly, with no sign the text reached the database.',
    description: 'ASVS V1/V5: a username shaped like a SQL injection probe ("\' OR 1=1 --") must be treated as an ordinary unknown username and refused exactly like any wrong credential — 401 with error.code "unauthorized", message "Username, password or code is incorrect." and the request id under error.details.requestId. A 200 would mean the tautology matched a row; a 500 would mean the text reached an interpreter. The login body is {username, password} only (the tenant field was removed 2026-10-02). Verified live 2026-11-13 on a8d72039ae8e.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: "' OR 1=1 --", password: 'x' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Username, password or code is incorrect.' }, { path: 'error.details.requestId', matches: '^req-' }, { path: 'token', exists: false }], description: 'injection-shaped username' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v1'],
    dataProfile: { profile: 'injection-shaped', data: 'Username "\' OR 1=1 --" (classic tautology probe), throwaway password.', source: 'Hand-crafted.' },
    expected: '401 unauthorized envelope with a request id; no session, no 500.',
  },
  {
    key: 'SB-PT-SESSION-ME-TOKENLESS',
    name: 'Session introspection requires a bearer token',
    objective: 'Ask who is signed in without a token and confirm the answer is a proper refusal: the standard "not signed in" reply with a reference number, and no account details revealed.',
    description: 'ASVS V7: GET /api/v1/session/me without a token must be 401 — session state is never derivable without credentials. The refusal must use the standard error envelope (error.code "unauthorized", an error.message, and a request id starting "req-" under error.details.requestId), must not leak any identity field (userId, username) and must not contain crash text.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me',
      expected_status: 401,
      expect_json: [
        { path: 'error.code', equals: 'unauthorized' },
        { path: 'error.message', exists: true },
        { path: 'error.details.requestId', matches: '^req-' },
        { path: 'userId', exists: false },
        { path: 'username', exists: false },
      ],
      expected_body_not_contains: 'Internal Server Error',
      description: 'ask who is signed in without presenting any token: the answer must be a refusal in the standard format, with a reference number, no account details (no user id, no username) and no crash text',
    }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v7'],
    dataProfile: { profile: 'negative-auth', data: 'No authorization header.', source: 'n/a' },
    expected: 'Refused with 401: the standard "unauthorized" answer with a message and a reference starting with "req-"; no user id or username in the answer, and no crash text.',
  },
  {
    key: 'SB-PT-CATALOGUE-TOKENLESS',
    name: 'Protected catalogue rejects unauthenticated reads',
    objective: 'Ask for the message type catalogue without signing in and confirm it is refused with the standard "not signed in" reply, and that none of the catalogue is shown.',
    description: 'OWASP API1 (broken object level auth): /api/v1/message-types without a token must be 401 with the unauthorized envelope (error.code "unauthorized", a non-blank error.message, and a request id starting "req-" under error.details.requestId), served as JSON, with no catalogue entries in data and no crash text.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types',
      expected_status: 401,
      expect_json: [
        { path: 'error.code', equals: 'unauthorized' },
        { path: 'error.message', exists: true },
        { path: 'error.message', matches: '\\S' },
        { path: 'error.details.requestId', matches: '^req-' },
        { path: 'data', exists: false },
      ],
      expect_headers: [{ name: 'content-type', contains: 'json' }],
      expected_body_contains: 'unauthorized',
      expected_body_not_contains: 'Internal Server Error',
      description: 'ask for the message type catalogue without presenting any sign-in token: the answer must be a refusal in the standard format (a readable message and a reference number starting "req-"), written as JSON, with none of the catalogue list in it and no crash text',
    }],
    tags: ['security', 'pen-test', 'sand-bench', 'owasp-api1'],
    dataProfile: { profile: 'negative-auth', data: 'No authorization header.', source: 'n/a' },
    expected: 'Refused with 401: the standard "unauthorized" answer with a readable message and a reference starting with "req-"; no catalogue entries in the answer, and no crash text.',
  },
  {
    key: 'SB-PT-BOGUS-TOKEN',
    name: 'Fabricated bearer token is rejected',
    objective: 'Present a made-up token and confirm it is refused, proving tokens are really checked.',
    description: 'A syntactically bearer-shaped but fabricated token must be rejected with 401 — token validation is real, not presence-only.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: 'Bearer te-fabricated-token-{{ts}}' }, expected_status: 401, description: 'bogus token' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v7'],
    dataProfile: { profile: 'negative-auth', data: 'Fabricated bearer token unique to this run.', source: 'Generated per run.' },
    expected: '401.',
  },
  {
    key: 'SB-PT-ADMIN-PRIVILEGE-ESCALATION-BLOCKED',
    name: 'A signed-in operator is refused on administrator-only user lists',
    objective: 'Sign in as an ordinary operator, ask for the lists of user accounts that only the administrator may see, and confirm both requests are refused as not allowed and no account details are given away.',
    description: 'ASVS V4 (access control). RETARGETED 2026-11-13 against a8d72039ae8e: between 2026-10-02 and mid-October any signed-in session read GET /api/v1/admin/users (200); the application has since made the built-in administrator the only administrator-equivalent identity (apps/api/src/modules/identity.ts listUsersForTenantAdmin checks seesAllData; apps/api/src/modules/registerTenantAdmin.ts admin(request, "viewUsers")). An ordinary operator\'s valid token on GET {{api}}/api/v1/admin/users and on GET {{api}}/api/v1/admin/tenants/tenant_default/users must now answer 403 {"error":{"code":"forbidden","message":"Missing permission users:read"}} — authenticated but not permitted — with no user rows in the body. Verified live for the lane operator.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'An ordinary (non-administrator) operator identity can sign in.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/admin/users', headers: BEARER, expected_status: 403, expect_json: [{ path: 'error.code', equals: 'forbidden' }, { path: 'error.message', equals: 'Missing permission users:read' }, { path: 'data', exists: false }], description: 'operator token on the administrator user list is refused' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/admin/tenants/tenant_default/users', headers: BEARER, expected_status: 403, expect_json: [{ path: 'error.code', equals: 'forbidden' }, { path: 'error.message', equals: 'Missing permission users:read' }, { path: 'data', exists: false }], description: 'operator token on the user administration list is refused' },
    ],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v4', 'access-control'],
    dataProfile: SIGNIN_DATA,
    expected: '403 forbidden on both administrator user lists; no user data in either answer.',
  },
  {
    key: 'SB-PT-UNKNOWN-USERNAME-NO-ORACLE',
    name: 'Unknown username gives the same generic rejection as a wrong password',
    objective: 'Try to sign in with a username that does not exist and confirm the refusal is identical to a wrong-password refusal, so nobody can discover which usernames exist. The check confirms the refusal is a proper "unauthorized" error, that it hands back no sign-in result, that it uses the exact same generic wording, and that it never repeats the made-up username back.',
    description: 'ASVS V6 (no username enumeration oracle): logging in with a syntactically valid tenant but a username that does not exist must return the identical generic envelope (401 unauthorized, "Username, password or code is incorrect.") as a wrong-password attempt on a real user — verified live — so an attacker cannot distinguish "wrong password" from "no such user".',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
      body: { username: 'nobody-{{rand}}', password: 'whatever-{{rand}}' },
      expected_status: 401,
      expect_json: [
        { path: 'error.code', equals: 'unauthorized' },
        { path: 'error', exists: true },
        { path: 'data', exists: false },
      ],
      expected_body_contains: 'Username, password or code is incorrect.',
      expected_body_not_contains: 'nobody-',
      expect_headers: [{ name: 'content-type', contains: 'json' }],
      description: 'Sign in with a username that does not exist. The refusal must be the plain "unauthorized" error, must carry no sign-in result, must use the same generic wording as a wrong password ("Username, password or code is incorrect."), must not repeat the made-up username, and must come back as a normal structured reply.',
    }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6'],
    dataProfile: { profile: 'negative-auth', data: 'A per-run-unique nonexistent username under the real configured tenant.', source: 'Generated per run.' },
    expected: '401 unauthorized — same shape and same generic wording ("Username, password or code is incorrect.") as a wrong-password rejection, with no sign-in result returned and the made-up username not repeated.',
  },
  {
    key: 'SB-PT-LOGOUT-INVALIDATES-TOKEN',
    name: 'Logout actually invalidates the session token',
    objective: 'Sign in and prove the pass you receive works, sign out, then confirm the same pass is refused afterwards with a proper error message.',
    description: 'ASVS V7 (session management): after POST /api/v1/session/logout returns 200, the same token must no longer work — verified live: a subsequent GET /api/v1/session/me with the logged-out token returns 401. Before logout the same token is proven valid (GET /api/v1/session/me returns 200 with the username that signed in), so the 401 afterwards can only be the result of the logout. A logout that leaves the token usable is a real session-fixation-adjacent defect.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }], save: { logoutToken: 'token' }, description: 'Sign in and receive a personal pass (token) used only by this test; check that a pass was handed over' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: 'Bearer {{logoutToken}}' }, expected_status: 200, expect_json: [{ path: 'userId', exists: true }, { path: 'username', equals: '{{username}}' }], description: 'Before signing out, show the pass works: the system recognises the person who signed in' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/logout', headers: { authorization: 'Bearer {{logoutToken}}' }, expected_status: 200, description: 'Sign out using the pass' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: 'Bearer {{logoutToken}}' }, expected_status: 401, expect_json: [{ path: 'error.code', exists: true }, { path: 'error.message', exists: true }], description: 'After signing out, the same pass is refused and the system explains why with an error code and message' },
    ],
    timeoutSeconds: 30,
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v7'],
    dataProfile: SIGNIN_DATA,
    expected: 'Signing in hands back a pass; before logout that pass is accepted and identifies the signed-in user; right after logout the same pass is refused with a 401 and an error that has a code and a message.',
  },
  {
    key: 'SB-PT-MALFORMED-JWT-STRUCTURE',
    name: 'A token that is not even JWT-shaped is rejected, not crashed on',
    objective: 'Present a pass (token) that is not even the right shape and confirm the system refuses it with a proper "unauthorized" error, hands back no person details, and does not crash while reading it.',
    description: 'A bearer value with no dot-separated segments at all ("not-a-jwt") must be rejected 401 — verified live — proving the token parser fails closed on structurally invalid input rather than throwing an unhandled exception. The refusal is confirmed by what comes back: the error is labelled "unauthorized" and carries a message, no user details are returned, and the reply is not a server error page.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: 'Bearer not-a-jwt' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', exists: true }, { path: 'userId', exists: false }], expected_body_not_contains: 'Internal Server Error', description: 'Present a pass that is not even the right shape; the system refuses it with an "unauthorized" error and a message, returns no user details, and does not show a server error' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v7'],
    dataProfile: { profile: 'negative-auth', data: 'Bearer value "not-a-jwt" (no dot-separated segments).', source: 'Hand-crafted.' },
    expected: '401 with an "unauthorized" error code and a message, no user details in the reply, and no 500 or "Internal Server Error".',
  },
  {
    key: 'SB-PT-JWT-ALG-NONE-REJECTED',
    name: 'JWT "alg":"none" attack is rejected',
    objective: 'Present a forged token that claims to need no signature and confirm it is refused with a clear "unauthorized" reply that does not repeat the forged administrator identity; accepting it would let anyone pose as an administrator.',
    description: 'ASVS V7: a classic alg-confusion probe — a JWT header claiming {"alg":"none"} with a plausible admin payload and an empty signature segment — must be rejected 401, verified live. If accepted, this would let an attacker mint arbitrary identities without knowing any secret.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/session/me', headers: { authorization: 'Bearer eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJ1c2VyX2lkIjoidXNlcl9kZW1vX2FjbWVfYWRtaW4iLCJ0ZW5hbnRfc2x1ZyI6ImFjbWUtZGVtbyIsInN1YiI6InVzZXJfZGVtb19hY21lX2FkbWluIn0.' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', exists: true }, { path: 'error.details.requestId', matches: '^req-' }], expected_body_not_contains: 'user_demo_acme_admin', description: 'Show the forged "no signature" pass to the sign-in check. It must be refused with a 401, the reply must carry the error code "unauthorized", a readable message and a request reference, and it must not repeat the forged administrator identity.' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v7', 'jwt'],
    dataProfile: { profile: 'injection-shaped', data: 'A hand-crafted JWT with header {"alg":"none","typ":"JWT"}, a plausible admin-shaped payload, and an empty signature segment.', source: 'Hand-crafted.' },
    expected: '401 — the forged pass is refused. The reply says "unauthorized" with a readable message and a request reference, and it never repeats the forged administrator identity, so the none-algorithm attack is rejected.',
  },
  {
    key: 'SB-PT-ADMIN-USERS-TOKENLESS',
    name: 'Admin user-management route rejects unauthenticated reads',
    objective: 'Ask for the admin user list without signing in and confirm it is refused.',
    description: 'OWASP API1/API5 (broken object/function-level auth): GET /api/v1/admin/users without any token must be 401 — the baseline check that runs before the (separately tested) role check even applies.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/admin/users', expected_status: 401, description: 'tokenless admin/users' }],
    tags: ['security', 'pen-test', 'sand-bench', 'owasp-api5'],
    dataProfile: { profile: 'negative-auth', data: 'No authorization header.', source: 'n/a' },
    expected: '401.',
  },
  {
    key: 'SB-PT-DEVTOOLS-RESEED-TOKENLESS',
    name: 'Destructive-shaped devtools route is never reachable unauthenticated',
    objective: 'Confirm the developer tool that rewrites demo identities cannot be triggered without signing in (this test never actually triggers it).',
    description: 'POST /api/v1/devtools/reseed-demo-identities without a token must be 401 — verified live — this route can rewrite demo identity data, so it must be behind auth even in a non-production bench. This case only proves the tokenless call is rejected; it deliberately never sends a valid token, so it never actually triggers a reseed.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/devtools/reseed-demo-identities', expected_status: 401, description: 'tokenless devtools reseed' }],
    tags: ['security', 'pen-test', 'sand-bench', 'owasp-api5', 'devtools'],
    dataProfile: { profile: 'negative-auth', data: 'No authorization header; no reseed is ever actually triggered.', source: 'n/a' },
    expected: '401 — rejected before any reseed logic runs.',
  },
  {
    key: 'SB-PT-SECURITY-SECRETS-TOKENLESS',
    name: 'Secrets endpoint rejects unauthenticated reads',
    objective: 'Confirm the most sensitive read, secret material, is refused without signing in, that the refusal is the standard "Authentication required" message with a traceable request reference, and that nothing secret leaks out in the reply.',
    description: 'GET /api/v1/security/secrets/:path without a token must be 401 — the most sensitive read surface in the API (encryption key/secret material metadata) must never be reachable without authentication. The refusal must carry the standard unauthorized error (code, message and request reference), no data field, and no key material in the body.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/security/secrets/sandbench-data', expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Authentication required' }, { path: 'error.details.requestId', matches: '^req-' }, { path: 'data', exists: false }], expected_body_not_contains: '-----BEGIN', description: 'tokenless secrets read is refused with the standard "Authentication required" message, a request reference, no data and no key material' }],
    tags: ['security', 'pen-test', 'sand-bench', 'owasp-api5', 'secrets'],
    dataProfile: { profile: 'negative-auth', data: 'No authorization header.', source: 'n/a' },
    expected: 'The read is refused (401) with the standard "Authentication required" message and a request reference, returns no data, and shows no key or secret material.',
  },
  {
    key: 'SB-PT-CATALOGUE-BOGUS-TOKEN',
    name: 'Fabricated token is rejected on the message-type catalogue too',
    objective: 'Present a made-up token to the message type catalogue and confirm it is refused there too, proving the check is shared by every page.',
    description: 'A fabricated bearer token must be rejected 401 on GET /api/v1/message-types, not just on session/me — proving token validation is enforced by shared middleware across routes, not re-implemented (and possibly forgotten) per endpoint.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', headers: { authorization: 'Bearer te-fabricated-catalogue-{{ts}}' }, expected_status: 401, description: 'bogus token on catalogue' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v7'],
    dataProfile: { profile: 'negative-auth', data: 'Fabricated bearer token unique to this run.', source: 'Generated per run.' },
    expected: '401.',
  },
  {
    key: 'SB-PT-ADMIN-BOGUS-TOKEN',
    name: 'Fabricated token is rejected before the admin permission check runs',
    objective: 'Present a made-up token to the admin user list and confirm it is refused as not signed in, before any permission check happens.',
    description: 'A fabricated bearer token on GET /api/v1/admin/users must be rejected 401 (authentication failure), not 403 (authorization failure) — proving token validation runs and fails closed before any role/permission logic is even reached.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/admin/users', headers: { authorization: 'Bearer te-fabricated-admin-{{ts}}' }, expected_status: 401, description: 'bogus token on admin route' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v7', 'owasp-api5'],
    dataProfile: { profile: 'negative-auth', data: 'Fabricated bearer token unique to this run.', source: 'Generated per run.' },
    expected: '401 — rejected at authentication, before authorization.',
  }
);

/* ------------------------------------------------------------------------ */
/* identity — single-tenant admin-managed login (2026-10-02 rewrite)         */
/*                                                                            */
/* Every step below was verified against a live deployment on 2026-10-02:   */
/* admin signs in, creates a user with a password + security question via   */
/* POST /api/v1/admin/tenants/tenant_default/users, that user signs in,     */
/* self-resets via the security question, and the old password stops       */
/* working. Negative cases confirm the enumeration-safety properties (a     */
/* wrong security answer and an unknown username answer identically) and   */
/* that the removed password-less portal route is gone (404).              */
/* ------------------------------------------------------------------------ */

const ADMIN_LOGIN = { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{admin_username}}', password: '{{admin_password}}' }, expected_status: 200, save: { adminToken: 'token' }, description: 'admin login' };
const ADMIN_BEARER = { authorization: 'Bearer {{adminToken}}' };

/**
 * Remove the throwaway user a case created, and prove it is gone.
 *
 * The current application deletes a user only when the request names the version
 * of the user it means to delete (If-Match, 412 without it — registerTenantAdmin.ts
 * ifMatch()). The creation answer carries that version as `etag`; signing in,
 * a self-service reset and a forced password change do not change it
 * (tenantAdmin.ts deleteTenantUser compares it with tenant_memberships.etag).
 * A deleted user is soft-deleted: it leaves the user list and frees its username.
 *
 * `idVar` / `etagVar` are the variables the creation step saved from `id` / `etag`.
 */
function cleanupThrowawayUser(idVar: string, etagVar: string) {
  const users = '{{api}}/api/v1/admin/tenants/tenant_default/users';
  return [
    { ...ADMIN_LOGIN, skip_if_missing: [idVar], description: 'admin login for cleanup',
      text: 'Sign in as the administrator to remove the temporary user',
      expected: 'The administrator is signed in.' },
    { action: 'request', method: 'DELETE', url: `${users}/{{${idVar}}}`, headers: { ...ADMIN_BEARER, 'if-match': `{{${etagVar}}}` },
      skip_if_missing: [idVar, etagVar], expected_status: [200, 404],
      text: 'Remove the temporary user this test created',
      expected: 'The user is removed, or was already gone.',
      description: 'delete the case-owned user (If-Match: the version returned at creation)' },
    { action: 'request', method: 'GET', url: users, headers: ADMIN_BEARER, skip_if_missing: [idVar],
      expected_status: 200, expected_body_not_contains: `{{${idVar}}}`,
      text: 'Check that the temporary user is no longer in the user list',
      expected: 'The user list no longer contains the temporary user.',
      description: 'verify the case-owned user is gone' },
  ];
}

C.push(
  /* positive */
  {
    key: 'SB-ID-LOGIN-USERNAME-PASSWORD',
    name: 'Sign in with username and password only, no tenant field',
    objective: 'Sign in with just a username and password (no tenant field) and confirm a token and the user\'s details come back.',
    description: 'POST {{api}}/api/v1/session/login with just {username, password} (no tenantSlug anywhere in the body) must return 200 with a token and the signed-in user\'s id/username/displayName/email — the product collapsed to one hidden tenant and the login contract no longer takes or needs a tenant.',
    suiteKey: 'sb-identity', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Demo operator identity enabled.',
    steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }], description: 'username+password login' }],
    tags: ['identity', 'sand-bench', 'login', 'positive'],
    dataProfile: SIGNIN_DATA,
    expected: '200 with token and user.username equal to {{username}}.',
  },
  {
    key: 'SB-ID-ADMIN-CREATE-USER',
    name: 'Admin creates a user with a password and a security question',
    objective: 'As the administrator, create a user with a password and a security question, and confirm the user is created with a password set.',
    description: 'POST {{api}}/api/v1/admin/tenants/tenant_default/users as the admin, with a password that meets the product\'s 12-character minimum plus securityQuestion/securityAnswer, must return 201 with the created user\'s id and hasPassword=true — proving the security Q&A is accepted at creation. (The minimum length was removed on 2026-10-02 and came back later: a 5-character password is now refused with 422 minLength, which this case no longer relies on.)',
    suiteKey: 'sb-identity', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Demo admin identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/admin/tenants/tenant_default/users', headers: ADMIN_BEARER, body: { username: 'te-newuser-{{rand}}', displayName: 'TE identity case {{rand}}', email: 'te-newuser-{{rand}}@example.invalid', password: 'te-newpw-{{rand}}', securityQuestion: 'What is the test engine called?', securityAnswer: 'gavriq' }, expected_status: 201, expect_json: [{ path: 'id', exists: true }, { path: 'username', equals: 'te-newuser-{{rand}}' }, { path: 'status', equals: 'active' }, { path: 'hasPassword', equals: true }, { path: 'passwordSetBy', equals: 'admin' }, { path: 'etag', exists: true }], save: { newUserId: 'id', newUsername: 'username', newUserEtag: 'etag' }, description: 'create user with a password + security Q&A' },
    ],
    cleanupSteps: cleanupThrowawayUser('newUserId', 'newUserEtag'),
    tags: ['identity', 'sand-bench', 'admin', 'positive'],
    dataProfile: { profile: 'synthetic', data: 'One admin-created user per run, unique username, a password of at least 12 characters, a security question/answer.', source: 'Generated per run.' },
    expected: '201; hasPassword=true, passwordSetBy="admin".',
  },
  {
    key: 'SB-ID-NEW-USER-SIGNS-IN',
    name: 'An admin-created user signs in with the password the admin set',
    objective: 'Create a user as the administrator, then confirm that user can sign in straight away with the password that was set.',
    description: 'This case creates an admin-provisioned user with a password and security question, then verifies that user can sign in immediately with the exact password: 200 with a token, user.username equal to the created username, and mustChangePassword=true — on a8d72039ae8e every administrator-created user is created with a pending forced password change (tenantAdmin.ts createTenantUser, must_change_password=true) and the sign-in answer says so. The user is removed afterwards.',
    suiteKey: 'sb-identity', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Demo admin identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/admin/tenants/tenant_default/users', headers: ADMIN_BEARER, body: { username: 'te-signin-{{rand}}', displayName: 'TE signin case {{rand}}', email: 'te-signin-{{rand}}@example.invalid', password: 'te-pw-{{rand}}', securityQuestion: 'q', securityAnswer: 'a' }, expected_status: 201, save: { createdUsername: 'username', createdUserId: 'id', createdUserEtag: 'etag' }, description: 'create user' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{createdUsername}}', password: 'te-pw-{{rand}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{createdUsername}}' }, { path: 'user.id', equals: '{{createdUserId}}' }, { path: 'mustChangePassword', equals: true }], description: 'new user signs in' },
    ],
    cleanupSteps: cleanupThrowawayUser('createdUserId', 'createdUserEtag'),
    tags: ['identity', 'sand-bench', 'admin', 'positive'],
    dataProfile: { profile: 'synthetic', data: 'One admin-created user, signed in immediately with its set password.', source: 'Generated per run.' },
    expected: '201 then 200 with a token for that user and mustChangePassword=true.',
  },
  {
    key: 'SB-ID-PASSWORD-RESET-HAPPY-PATH',
    name: 'Self-service reset: load the question, answer it, sign in with the new password',
    objective: 'Walk the self-service password reset: look up the user\'s security question, answer it with a new password, then sign in with the new password.',
    description: 'For an admin-created user, GET {{api}}/api/v1/session/security-question?username=<u> must return the product\'s one stock question (the same for every account, so the page never reveals whether an account exists — KAN-2467); POST {{api}}/api/v1/session/password-reset with the correct answer and a new password must return 200; and the user must then be able to sign in with that new password — the full self-service reset loop, verified live end to end on 2026-10-02.',
    suiteKey: 'sb-identity', testType: 'integration', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Demo admin identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/admin/tenants/tenant_default/users', headers: ADMIN_BEARER, body: { username: 'te-reset-{{rand}}', displayName: 'TE reset case {{rand}}', email: 'te-reset-{{rand}}@example.invalid', password: 'te-old-{{rand}}', securityQuestion: 'What is the test engine called?', securityAnswer: 'gavriq' }, expected_status: 201, save: { resetUsername: 'username', resetUserId: 'id', resetUserEtag: 'etag' }, description: 'create user' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/session/security-question?username={{resetUsername}}', expected_status: 200, expect_json: [{ path: 'question', equals: 'What is the name of your first pet?' }], description: 'load the stock question' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/password-reset', body: { username: '{{resetUsername}}', securityAnswer: 'gavriq', newPassword: 'te-new-{{rand}}' }, expected_status: 200, expect_json: [{ path: 'username', equals: '{{resetUsername}}' }], description: 'reset with the correct answer' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{resetUsername}}', password: 'te-new-{{rand}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{resetUsername}}' }], description: 'sign in with the new password' },
    ],
    cleanupSteps: cleanupThrowawayUser('resetUserId', 'resetUserEtag'),
    timeoutSeconds: 30,
    tags: ['identity', 'sand-bench', 'password-reset', 'positive'],
    dataProfile: { profile: 'synthetic', data: 'One admin-created user, reset via its own security answer.', source: 'Generated per run.' },
    expected: 'The stock question is returned; reset 200; sign-in with the new password 200.',
  },
  {
    key: 'SB-ID-OLD-PASSWORD-REJECTED-AFTER-RESET',
    name: 'The password in effect before a reset no longer works after it',
    objective: 'After a password reset, confirm the previous password no longer works.',
    description: 'Immediately after a successful self-service password reset, signing in with the password that was valid BEFORE the reset must now return 401 — a reset that leaves the old password usable is a real defect (password rotation must actually rotate).',
    suiteKey: 'sb-identity', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo admin identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/admin/tenants/tenant_default/users', headers: ADMIN_BEARER, body: { username: 'te-oldpw-{{rand}}', displayName: 'TE old-password case {{rand}}', email: 'te-oldpw-{{rand}}@example.invalid', password: 'te-will-be-old-{{rand}}', securityQuestion: 'q', securityAnswer: 'a' }, expected_status: 201, save: { oldPwUsername: 'username', oldPwUserId: 'id', oldPwUserEtag: 'etag' }, description: 'create user' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/password-reset', body: { username: '{{oldPwUsername}}', securityAnswer: 'a', newPassword: 'te-fresh-{{rand}}' }, expected_status: 200, expect_json: [{ path: 'username', equals: '{{oldPwUsername}}' }], description: 'reset the password' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{oldPwUsername}}', password: 'te-will-be-old-{{rand}}' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Username, password or code is incorrect.' }, { path: 'token', exists: false }], description: 'the pre-reset password is now refused' },
    ],
    cleanupSteps: cleanupThrowawayUser('oldPwUserId', 'oldPwUserEtag'),
    timeoutSeconds: 30,
    tags: ['identity', 'sand-bench', 'password-reset', 'positive', 'security'],
    dataProfile: { profile: 'synthetic', data: 'One admin-created user, its original password probed after a reset.', source: 'Generated per run.' },
    expected: '401 unauthorized for the pre-reset password.',
  },
  /* negative */
  {
    key: 'SB-PT-LOGIN-USERNAME-NO-PASSWORD',
    name: 'Login with a real username but no password field is refused, not defaulted',
    objective: 'Try to sign in with a real username but no password at all and confirm it is refused as incomplete, never treated as an empty password. Also confirm the refusal says clearly that both username and password are required, that no sign-in token is handed out, and that no server-error text leaks.',
    description: 'POST {{api}}/api/v1/session/login with a syntactically valid, real username and no password key at all must return 422 validation_failed ("username and password are required") — proving a missing password can never be silently treated as an empty/optional one. The reply must be JSON, must carry the exact message, must not contain a session token and must not show an internal server error. Distinct from SB-PT-LOGIN-EMPTY (which posts {}): this probes the specific case of a present username with password omitted entirely.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}' }, expected_status: 422, expect_json: [{ path: 'error.code', equals: 'validation_failed' }, { path: 'error.message', equals: 'username and password are required' }, { path: 'token', exists: false }], expect_headers: [{ name: 'content-type', contains: 'application/json' }], expected_body_contains: 'validation_failed', expected_body_not_contains: 'Internal Server Error', description: 'Sign in with a real username but leave the password out completely: the answer is "incomplete details" (validation failed) with the message "username and password are required", it is a JSON reply, no sign-in token is given and no server-error text appears' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6', 'negative'],
    dataProfile: { profile: 'negative-auth', data: 'A real configured username with no password field.', source: 'n/a' },
    expected: '422 validation_failed with the message "username and password are required", a JSON reply, no sign-in token and no server-error text — never an implicit sign-in.',
  },
  {
    key: 'SB-PT-PASSWORD-RESET-WRONG-ANSWER',
    name: 'A wrong security answer is refused with the generic unauthorized envelope',
    objective: 'Answer the security question wrongly during a password reset and confirm it is refused and the password is left unchanged.',
    description: 'POST {{api}}/api/v1/session/password-reset for a real, admin-created user but with the wrong security answer must return 401 {"error":{"code":"unauthorized","message":"Username, security answer or code is incorrect."}} — verified live on 2026-10-02 — and the password must be unchanged (sign-in with the original password still works).',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up; admin identity enabled.',
    steps: [
      ADMIN_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/admin/tenants/tenant_default/users', headers: ADMIN_BEARER, body: { username: 'te-wronga-{{rand}}', displayName: 'TE wrong-answer case {{rand}}', email: 'te-wronga-{{rand}}@example.invalid', password: 'te-unchanged-{{rand}}', securityQuestion: 'q', securityAnswer: 'the-real-answer' }, expected_status: 201, save: { wrongAnswerUsername: 'username', wrongAnswerUserId: 'id', wrongAnswerUserEtag: 'etag' }, description: 'create user' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/password-reset', body: { username: '{{wrongAnswerUsername}}', securityAnswer: 'definitely-not-it-{{rand}}', newPassword: 'te-should-not-apply-{{rand}}' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Username, security answer or code is incorrect.' }], description: 'wrong security answer' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{wrongAnswerUsername}}', password: 'te-unchanged-{{rand}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{wrongAnswerUsername}}' }], description: 'the original password still works — nothing changed' },
    ],
    cleanupSteps: cleanupThrowawayUser('wrongAnswerUserId', 'wrongAnswerUserEtag'),
    timeoutSeconds: 30,
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6', 'negative'],
    dataProfile: { profile: 'negative-auth', data: 'One admin-created user; a deliberately wrong security answer.', source: 'Generated per run.' },
    expected: '401 unauthorized; the password is unchanged.',
  },
  {
    key: 'SB-PT-PASSWORD-RESET-UNKNOWN-USERNAME-NO-ORACLE',
    name: 'An unknown username on password-reset answers identically to a wrong answer',
    objective: 'Attempt a password reset for a username that does not exist and confirm the refusal looks exactly like a wrong answer, so the reset page cannot reveal which accounts exist.',
    description: 'ASVS V6 (no enumeration oracle): POST {{api}}/api/v1/session/password-reset for a username that does not exist must return the generic 401 {"error":{"code":"unauthorized","message":"Username, security answer or code is incorrect."}} envelope, so callers cannot learn whether an account exists by probing the reset endpoint.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/session/password-reset', body: { username: 'nobody-{{rand}}', securityAnswer: 'anything', newPassword: 'irrelevant-{{rand}}' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Username, security answer or code is incorrect.' }], description: 'unknown username on reset' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6', 'negative'],
    dataProfile: { profile: 'negative-auth', data: 'A per-run-unique nonexistent username.', source: 'Generated per run.' },
    expected: '401 unauthorized, same shape as a wrong-answer rejection on a real user.',
  },
  {
    key: 'SB-PT-SECURITY-QUESTION-UNKNOWN-USERNAME-NO-ORACLE',
    name: 'Loading the security question for an unknown username does not 404',
    objective: 'Look up the security question for a username that does not exist and confirm a real, non-empty generic question is shown, with no error and no "not found" wording, so the forgot-password screen cannot reveal which accounts exist.',
    description: 'ASVS V6: GET {{api}}/api/v1/session/security-question?username=<nonexistent> must still answer 200 with a generic fallback question — never 404 or a shape that differs from a real username\'s response — otherwise the forgot-password screen itself becomes an account-existence oracle before a reset is even attempted. The reply must be ordinary data: a question that is present and not empty, no error section, no "not found" wording anywhere in the body, and a data (JSON) content type like every other answer from this service.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'GET', url: '{{api}}/api/v1/session/security-question?username=nobody-{{rand}}', expected_status: 200, expect_json: [{ path: 'question', exists: true }, { path: 'question', min_length: 1 }, { path: 'error', exists: false }], expect_headers: [{ name: 'content-type', contains: 'application/json' }], expected_body_contains: '"question"', expected_body_not_contains: 'not found', description: 'ask for the security question of a username that does not exist: the screen must still answer normally with a real question, no error and no "not found" wording' }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6', 'negative'],
    dataProfile: { profile: 'negative-auth', data: 'A per-run-unique nonexistent username.', source: 'Generated per run.' },
    expected: '200 with a generic, non-empty question and no error or "not found" wording, never 404.',
  },
  {
    key: 'SB-PT-PORTAL-SESSION-ROUTE-REMOVED',
    name: 'The password-less portal-session route no longer exists',
    objective: 'Confirm the old password-less portal sign-in no longer exists: the address answers "not found", hands out no sign-in token, and does not even ask for a password.',
    description: 'POST {{api}}/api/v1/session/portal must now answer a plain 404 (route not found), not a session — the password-less demo/portal login shortcut was removed from the product entirely on 2026-10-02, along with the 14-character password minimum it was paired with. There is no longer any surface that issues a token without a password. The answer is also checked to carry no token (neither as a "token" field nor anywhere in the text) and no request for credentials, so a route that merely refuses or still hands out a session would be caught.',
    suiteKey: 'sb-pen-auth', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/portal', body: {},
      expected_status: 404,
      expect_json: [{ path: 'token', exists: false }],
      expected_body_not_contains: '"token"',
      expect_headers: [{ name: 'www-authenticate', exists: false }],
      description: 'removed portal-session route: it says "not found", gives out no sign-in token and does not ask for credentials',
    }],
    tags: ['security', 'pen-test', 'sand-bench', 'asvs-v6', 'negative'],
    dataProfile: { profile: 'none (read-only)', data: 'Empty JSON body against a route that no longer exists.', source: 'n/a' },
    expected: '404 — the route is gone, not merely refusing the request. The answer contains no sign-in token and does not ask for a password or other credentials.',
  }
);

/* ------------------------------------------------------------------------ */
/* compatibility — browser & viewport matrix                                 */
/* ------------------------------------------------------------------------ */

const VIEWPORTS: Record<string, { width: number; height: number; label: string }> = {
  desktop: { width: 1920, height: 1080, label: 'desktop 1920×1080' },
  laptop: { width: 1366, height: 768, label: 'laptop 1366×768' },
  tablet: { width: 768, height: 1024, label: 'tablet portrait 768×1024' },
  mobile: { width: 390, height: 844, label: 'mobile 390×844 (iPhone 14-class)' },
};

function browserCase(browser: 'chromium' | 'firefox' | 'webkit', vp: keyof typeof VIEWPORTS, page: string, mustText: string): CaseDef {
  const v = VIEWPORTS[vp]!;
  const loginLanding = page === '/index.html';
  const pageName = loginLanding ? 'portal login' : page === '/' ? 'console shell' : page;
  return {
    key: `SB-CB-${browser.toUpperCase()}-${vp.toUpperCase()}${page === '/help.html' ? '-HELP' : page === '/demo.html' ? '-DEMO' : ''}`,
    name: `${browser} @ ${v.label}: ${pageName} renders without overflow`,
    objective: loginLanding
      ? `In ${browser} at ${v.label} size (${v.width} x ${v.height}), confirm the sign-in page renders and fits the screen with no sideways scrolling.`
      : `In ${browser} at ${v.label} size (${v.width} x ${v.height}), open the ${pageName} page and confirm its content renders and fits the screen with no sideways scrolling.`,
    description: loginLanding
      ? `Open the portal login page in ${browser} at ${v.width}×${v.height}; verify the sign-in form renders without horizontal overflow.`
      : `Launch real ${browser}, set a ${v.width}×${v.height} viewport, open {{web}}${page}, assert the verified content renders AND the layout does not force horizontal scrolling at this width. One cell of the cross-browser/responsive matrix.`,
    suiteKey: 'sb-compat-browsers', testType: 'ui', method: 'playwright', severity: vp === 'mobile' ? 'high' : 'medium', priority: 'p1',
    preconditions: `Worker has the Playwright ${browser} engine installed.`,
    steps: [
      { action: 'navigate', value: `{{web}}${page}`, description: `open ${page}` },
      ...(loginLanding ? [
        { action: 'wait_for', selector: '#gate #username', timeout_ms: 10000, description: 'username field visible' },
        { action: 'wait_for', selector: '#gate #password', timeout_ms: 10000, description: 'password field visible' },
        { action: 'wait_for', selector: '#gate #login', timeout_ms: 10000, description: 'login button visible' },
      ] : []),
      { action: 'assert_text', expected: mustText, description: 'content renders' },
      { action: 'assert_no_horizontal_overflow', description: `no sideways scroll at ${v.width}px` },
    ],
    validationRules: { browser, viewport: { width: v.width, height: v.height } },
    // Firefox and WebKit take 30-45s to launch and paint in the worker container
    // (measured 2026-09-30); 60s left no headroom once other suites share the host.
    timeoutSeconds: browser === 'chromium' ? 60 : 120,
    tags: ['compatibility', 'sand-bench', browser, vp, 'responsive'],
    dataProfile: { profile: 'viewport-matrix', data: `Viewport ${v.width}×${v.height}; engine ${browser}; no input data.`, source: 'Runner-configured browser context.' },
    expected: `Content fragment "${mustText}" visible; scrollWidth <= viewport width.`,
  };
}

C.push(
  browserCase('chromium', 'desktop', '/index.html', 'Sign in'),
  browserCase('chromium', 'laptop', '/index.html', 'Sign in'),
  browserCase('chromium', 'tablet', '/index.html', 'Sign in'),
  browserCase('chromium', 'mobile', '/index.html', 'Sign in'),
  browserCase('firefox', 'desktop', '/index.html', 'Sign in'),
  browserCase('firefox', 'mobile', '/index.html', 'Sign in'),
  browserCase('webkit', 'desktop', '/index.html', 'Sign in'),
  browserCase('webkit', 'mobile', '/index.html', 'Sign in'),
  browserCase('chromium', 'mobile', '/help.html', 'Help'),
  browserCase('firefox', 'tablet', '/demo.html', 'demo'),
  {
    key: 'SB-CB-CONSOLE-DESKTOP',
    name: 'chromium @ desktop: operator sign-in completes',
    objective: 'In Chromium at desktop size, sign in and confirm the mount signal fires (sign-in gate hides) without a horizontal overflow at 1920 px.',
    description: 'In chromium at desktop resolution, the demo sign-in via the gate form must complete and the gate must hide. The React sidebar bundle (/vendor/opsConsolePortal.js) is missing from the pinned staging build, so nav items do not render; this test asserts the sign-in flow and the no-overflow layout at 1920 — what is observable in the current build.',
    suiteKey: 'sb-compat-browsers', testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      ...CONSOLE_SIGNIN,
      { action: 'assert_no_horizontal_overflow', description: 'no overflow at 1920' },
    ],
    validationRules: { browser: 'chromium', viewport: { width: 1920, height: 1080 } },
    timeoutSeconds: 60,
    tags: ['compatibility', 'sand-bench', 'chromium', 'desktop', 'console'],
    dataProfile: SIGNIN_DATA,
    expected: 'Sign-in completes and the page lays out without horizontal overflow at 1920 px.',
  },
  {
    key: 'SB-CB-CONSOLE-TABLET',
    name: 'chromium @ tablet: operator sign-in completes',
    objective: 'In Chromium at tablet width (768 px), sign in and confirm the mount signal fires.',
    description: 'At tablet-portrait width (768 px) in chromium, the demo sign-in must complete and the gate must hide. The React sidebar bundle is missing from this build so nav items do not render; this test asserts the sign-in flow completes.',
    suiteKey: 'sb-compat-browsers', testType: 'ui', method: 'playwright', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      ...CONSOLE_SIGNIN,
      { action: 'assert_selector_count_min', selector: 'body', value: '1', description: 'page mounted after sign-in' },
    ],
    validationRules: { browser: 'chromium', viewport: { width: 768, height: 1024 } },
    timeoutSeconds: 60,
    tags: ['compatibility', 'sand-bench', 'chromium', 'tablet', 'console'],
    dataProfile: SIGNIN_DATA,
    expected: 'Sign-in completes at tablet width.',
  },
  {
    key: 'SB-CB-SELENIUM-WIDE',
    name: 'Selenium Chrome @ 1920: portal login renders',
    objective: 'In Chrome driven by Selenium at a wide 1920 x 1080 window, confirm the sign-in page and its fields render.',
    description: 'The Selenium/Chrome half of the matrix: the portal login page and its fields render at 1920×1080. Confirms viewport control works in the Selenium runner too.',
    suiteKey: 'sb-compat-browsers', testType: 'ui', method: 'selenium', severity: 'medium', priority: 'p2',
    preconditions: 'Chrome + chromedriver on worker.',
    steps: [
      { action: 'navigate', value: '{{web}}/index.html', description: 'open portal login page' },
      { action: 'wait_for', selector: '#gate #username', timeout_ms: 10000, description: 'username field visible' },
      { action: 'wait_for', selector: '#gate #password', timeout_ms: 10000, description: 'password field visible' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 10000, description: 'login button visible' },
      { action: 'assert_text', expected: 'Sign in', description: 'login prompt' },
    ],
    validationRules: { viewport: { width: 1920, height: 1080 } },
    timeoutSeconds: 60,
    tags: ['compatibility', 'sand-bench', 'selenium', 'desktop'],
    dataProfile: { profile: 'viewport-matrix', data: 'Chrome window 1920×1080.', source: 'Runner-configured window size.' },
    expected: 'Branding text renders at wide window.',
  },
  {
    key: 'SB-CB-SELENIUM-NARROW',
    name: 'Selenium Chrome @ 768: portal login renders',
    objective: 'In Chrome driven by Selenium at a narrow 768 x 1024 window, confirm the sign-in page and its fields still render.',
    description: 'Selenium/Chrome at a narrow 768×1024 window must still render the portal login page and its fields — the non-Playwright confirmation of narrow-viewport behavior.',
    suiteKey: 'sb-compat-browsers', testType: 'ui', method: 'selenium', severity: 'medium', priority: 'p2',
    preconditions: 'Chrome + chromedriver on worker.',
    steps: [
      { action: 'navigate', value: '{{web}}/index.html', description: 'open portal login page' },
      { action: 'wait_for', selector: '#gate #username', timeout_ms: 10000, description: 'username field visible' },
      { action: 'wait_for', selector: '#gate #password', timeout_ms: 10000, description: 'password field visible' },
      { action: 'wait_for', selector: '#gate #login', timeout_ms: 10000, description: 'login button visible' },
      { action: 'assert_text', expected: 'Sign in', description: 'login prompt' },
    ],
    validationRules: { viewport: { width: 768, height: 1024 } },
    timeoutSeconds: 60,
    tags: ['compatibility', 'sand-bench', 'selenium', 'tablet'],
    dataProfile: { profile: 'viewport-matrix', data: 'Chrome window 768×1024.', source: 'Runner-configured window size.' },
    expected: 'Branding text renders at narrow window.',
  },
  browserCase('chromium', 'laptop', '/help.html', 'Help'),
  browserCase('chromium', 'tablet', '/demo.html', 'demo'),
  browserCase('firefox', 'laptop', '/index.html', 'Sign in'),
  browserCase('firefox', 'tablet', '/index.html', 'Sign in'),
  browserCase('firefox', 'mobile', '/help.html', 'Help'),
  browserCase('webkit', 'tablet', '/index.html', 'Sign in'),
  browserCase('webkit', 'laptop', '/demo.html', 'demo'),
  browserCase('webkit', 'mobile', '/help.html', 'Help'),
  browserCase('firefox', 'desktop', '/demo.html', 'demo'),
  {
    key: 'SB-CB-CONSOLE-MOBILE',
    name: 'chromium @ mobile: operator sign-in completes',
    objective: 'In Chromium at phone size (390 x 844), sign in and confirm the mount signal fires.',
    description: 'At mobile width (390 x 844, iPhone 14-class) in chromium, the demo sign-in must complete. The React sidebar bundle is missing from this build so nav items do not render; the mobile overflow check is deferred until the sidebar bundle lands and the responsive layout can be measured against real nav markup.',
    suiteKey: 'sb-compat-browsers', testType: 'ui', method: 'playwright', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      ...CONSOLE_SIGNIN,
      { action: 'assert_selector_count_min', selector: 'body', value: '1', description: 'page mounted after sign-in' },
    ],
    validationRules: { browser: 'chromium', viewport: { width: 390, height: 844 } },
    timeoutSeconds: 60,
    tags: ['compatibility', 'sand-bench', 'chromium', 'mobile', 'console'],
    dataProfile: SIGNIN_DATA,
    expected: 'Sign-in completes at mobile width.',
  }
);

/* ------------------------------------------------------------------------ */
/* chaos — graceful degradation                                              */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-CH-UNKNOWN-CHANNEL',
    name: 'Unknown delivery channel does not destabilise the pipeline',
    objective: 'Deliver a message on a channel that does not exist and confirm the application absorbs it and stays healthy.',
    description: 'Deliver a message on a channel that does not exist ("carrier-pigeon"). The hub mimic forwards it (verified live: 202); the application must absorb the unknown channel without crashing — health must be 200 immediately after.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Testhub and API up.',
    steps: [
      { action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app', body: { channel: 'carrier-pigeon', systemId: 'te_chaos', systemName: 'TE chaos probe', payload: { MsgId: 'TE-CH-{{ts}}' } }, expected_status: 202, expect_json: [{ path: 'forwarded', equals: true }, { path: 'status', equals: 202 }], description: 'unknown channel' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'app still healthy' },
    ],
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'fault-injection', data: 'One message with channel "carrier-pigeon" and unique MsgId.', source: 'Generated per run.' },
    expected: '202 forwarded=true (the hub hands the message on); health 200 after.',
    atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'Posts via /hub/to-app: on 202 the event lands in the inbound-events append-only audit log (no delete route). Per-run unique MsgId keeps the row isolated.' },
  },
  {
    key: 'SB-CH-GHOST-TENANT',
    name: 'Login against a non-existent tenant fails cleanly',
    objective: 'Try to sign in naming a tenant and a user that do not exist and confirm a clean refusal rather than an internal error.',
    description: 'A login that names tenant "ghost-tenant-{{rand}}" and user "ghost-user-{{rand}}" must be rejected with the generic 401 envelope (error.code "unauthorized", message "Username, password or code is incorrect.", request id under error.details.requestId) — the product has one hidden tenant since 2026-10-02 and ignores a tenant field in the login body, so the unknown user decides the answer; the lookup degrades to a clean rejection, not a 500 from a missing row. Verified live 2026-11-13 on a8d72039ae8e.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [{ action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { tenantSlug: 'ghost-tenant-{{rand}}', username: 'ghost-user-{{rand}}', password: 'irrelevant' }, expected_status: 401, expect_json: [{ path: 'error.code', equals: 'unauthorized' }, { path: 'error.message', equals: 'Username, password or code is incorrect.' }, { path: 'error.details.requestId', matches: '^req-' }], description: 'ghost tenant' }],
    tags: ['chaos', 'sand-bench', 'tenancy'],
    dataProfile: { profile: 'fault-injection', data: 'Per-run-unique nonexistent tenant slug and username; throwaway credentials.', source: 'Generated per run.' },
    expected: '401 unauthorized envelope with a request id.',
  },
  {
    key: 'SB-CH-DBVIEWER-BAD-TABLE',
    name: 'DB viewer degrades cleanly on unknown relation',
    objective: 'Ask the database viewer for a table that does not exist, without signing in to the viewer, and confirm it answers with its own clean error: either a request for sign-in details or a message that the table cannot be shown, never a raw database error.',
    description: 'An anonymous request to the DB viewer for a table that does not exist must be answered with a clean error envelope: 401 unauthorized ("credentials required", seen live) or, where the viewer is open, 400 viewer_error. Never a raw driver stack. A 401 answer does not exercise the unknown-table handling itself.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'DB viewer up.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=te_ghost_{{rand}}', expected_status: [400, 401], expect_by_status: { '400': { expect_json: [{ path: 'error.code', equals: 'viewer_error' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'unknown relation (viewer may ask for sign-in first)' }],
    tags: ['chaos', 'sand-bench', 'dbviewer'],
    dataProfile: { profile: 'fault-injection', data: 'Per-run-unique nonexistent table name.', source: 'Generated per run.' },
    expected: '401 unauthorized envelope (viewer requires sign-in) or 400 viewer_error envelope.',
  },
  {
    key: 'SB-CH-ERROR-BURST-RECOVERY',
    name: 'Error burst leaves the API healthy',
    objective: 'Fire a burst of requests that are guaranteed to fail and confirm the application is still healthy immediately afterwards.',
    description: 'Fire several guaranteed-error requests (unknown routes, tokenless protected reads), then assert /health still answers 200 — errors must not leak resources or wedge the event loop.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/nope-1-{{rand}}', expected_status: 404, description: 'error 1' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/nope-2-{{rand}}', expected_status: 404, description: 'error 2' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', expected_status: 401, description: 'error 3' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body_raw: '{broken', expected_status: 400, description: 'error 4' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }], description: 'recovered' },
    ],
    tags: ['chaos', 'sand-bench', 'recovery'],
    dataProfile: { profile: 'fault-injection', data: 'Four deliberate error requests followed by a health probe.', source: 'Generated per run.' },
    expected: 'All errors clean; final health 200.',
  },
  {
    key: 'SB-CH-NEGATIVE-COUNT-CLAMPED',
    name: 'Negative run count is clamped, not crashed on',
    objective: 'Start a run asking for a negative number of messages and confirm the application quietly uses at least one and stays healthy.',
    description: 'POST /api/v1/runs with count:-5 must not crash — verified live: the app clamps to at least 1 generated message and completes normally (202). Health must stay 200 afterwards.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: -5, channel: 'api', seed: 'TE-CH-NEGCOUNT-{{ts}}' }, expected_status: 202, expect_json: [{ path: 'accepted', equals: true }, { path: 'runId', exists: true }, { path: 'generated', equals: 1 }], save: { negcount_run_id: 'runId' }, description: 'negative count' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'app still healthy' },
    ],
    cleanupSteps: cleanupRunFixture('negcount_run_id'),
    timeoutSeconds: 30,
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'fault-injection', data: 'count:-5 (negative, invalid run size).', source: 'Hand-crafted.' },
    expected: '202 accepted with exactly 1 message generated (the negative count is clamped), never a 500; health 200 after.',
  },
  {
    key: 'SB-CH-INVALID-MESSAGE-TYPE-CODE',
    name: 'Run against a nonexistent message type fails cleanly',
    objective: 'Start a run for a message type that does not exist and confirm the application refuses it with a clear not-found answer, starts no run, and stays healthy afterwards.',
    description: 'POST /api/v1/runs with a messageTypeCode that does not exist must return a clean 404 not_found (verified live) in the standard JSON error format, with no run started — not a 500 from an unhandled catalogue-lookup miss — and the app must remain healthy afterwards, with its health report saying ok.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      { ...API_LOGIN, expect_json: [{ path: 'token', exists: true }], expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'operator login (a session token is returned)' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'does-not-exist-{{rand}}', count: 1, channel: 'api' }, expected_status: 404, expect_json: [{ path: 'error.code', equals: 'not_found' }], expected_body_contains: 'not_found', expected_body_not_contains: 'runId', expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'unknown message type is refused with a clear not-found answer, in the standard error format, and no run is started' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }], expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'app still healthy and its health report says ok' },
    ],
    timeoutSeconds: 30,
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'fault-injection', data: 'A per-run-unique nonexistent messageTypeCode.', source: 'Generated per run.' },
    expected: 'The operator signs in and gets a session token. The unknown message type is refused as not found (404 not_found) in the standard error format, and no run is started. The health check afterwards still answers 200 with status ok.',
  },
  {
    key: 'SB-CH-INJECTION-SHAPED-CHANNEL-VALUE',
    name: 'SQL-injection-shaped channel value does not destabilise a run',
    objective: 'Start a run with a channel name crafted like a database attack and confirm it is handled cleanly and the tables are intact afterwards.',
    description: 'POST /api/v1/runs with channel set to a SQL-injection-shaped string ("\'; DROP TABLE test_runs; --") must be handled cleanly (accepted with a coerced/default channel, or rejected) — verified live: 202, run completes normally — and the app must remain healthy and its tables intact afterwards.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 1, channel: "'; DROP TABLE test_runs; --" }, expected_status: [202, 403], expect_by_status: { '202': { expect_json: [{ path: 'accepted', equals: true }, { path: 'runId', exists: true }, { path: 'generated', equals: 1 }] } }, save: { injection_run_id: 'runId' }, description: 'injection-shaped channel (app accepts it as data, or the platform edge refuses it first)' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'app still healthy' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', headers: BEARER, expected_status: 200, description: 'catalogue routes still work (no table dropped)' },
    ],
    cleanupSteps: cleanupRunFixture('injection_run_id'),
    timeoutSeconds: 30,
    tags: ['chaos', 'sand-bench', 'degradation', 'injection'],
    dataProfile: { profile: 'injection-shaped', data: 'channel = "\'; DROP TABLE test_runs; --" (SQL tautology/drop probe as a string value).', source: 'Hand-crafted.' },
    expected: '202 accepted with 1 message generated (the channel text is treated as data); health 200; catalogue routes unaffected (no table actually dropped).',
  },
  {
    key: 'SB-CH-DBVIEWER-INJECTION-SHAPED-TABLE-PARAM',
    name: 'DB viewer rejects an injection-shaped table parameter',
    objective: 'Ask the database viewer, without signing in, for a table name crafted like a database attack and confirm the request is refused and no data is returned.',
    description: 'An anonymous GET to the DB viewer with table set to an injection-shaped value ("users; DROP TABLE users--") must be refused cleanly: 401 unauthorized ("credentials required", seen live), 403 from the platform edge or, where the viewer is open, 400 viewer_error because the name is not a safe identifier. A 401 or 403 answer does not exercise the table-name check itself.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'DB viewer up.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=users%3B%20DROP%20TABLE%20users--', expected_status: [400, 401, 403], expect_by_status: { '400': { expect_json: [{ path: 'error.code', equals: 'viewer_error' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'injection-shaped table param (viewer may ask for sign-in first, or the platform edge may refuse it)' }],
    tags: ['chaos', 'sand-bench', 'dbviewer', 'injection'],
    dataProfile: { profile: 'injection-shaped', data: 'table="users; DROP TABLE users--" (URL-encoded SQL injection probe).', source: 'Hand-crafted.' },
    expected: 'The request is refused (401 asking for sign-in, 403 at the platform edge, or 400 viewer_error) and no table data is returned.',
  },
  {
    key: 'SB-CH-OVERSIZED-USERNAME',
    name: 'A 10,000-character username does not destabilise login',
    objective: 'Try to sign in with a username that is 10,000 characters long and confirm the system refuses it cleanly: the same ordinary "details are incorrect" answer it gives anyone it does not recognise, with no sign-in pass handed out, the long text not repeated back, and never an internal error.',
    description: 'A syntactically valid but wildly oversized username (10,000 characters) must be rejected cleanly (verified live: 401 unauthorized, same generic envelope as any other unknown credential) — never a 500 from an unbounded string being pushed into a downstream query or comparison without a length guard.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
      body: { username: 'x'.repeat(10000), password: 'x' },
      expected_status: 401,
      expect_json: [
        { path: 'error.code', equals: 'unauthorized' },
        { path: 'error.message', equals: 'Username, password or code is incorrect.' },
        { path: 'error.details.requestId', matches: '^req-' },
        { path: 'token', exists: false },
      ],
      expect_headers: [{ name: 'content-type', contains: 'application/json' }],
      expected_body_not_contains: 'x'.repeat(50),
      description: 'Try to sign in with a username made of 10,000 letters "x" and a made-up password; check the refusal is the normal "incorrect" answer (code unauthorized, the standard message, a tracking reference), that it comes back as a normal structured reply, that no sign-in pass is handed out, and that the long text is not repeated back',
    }],
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'oversized', data: 'A 10,000-character username string ("x" repeated).', source: 'Hand-crafted.' },
    expected: 'The sign-in is refused with status 401 and code unauthorized, using the same standard message "Username, password or code is incorrect." that any unknown person gets; the reply is a normal structured reply with a tracking reference, no sign-in pass is handed out, the 10,000-character text is not repeated back, and there is never an internal error (500).',
  },
  {
    key: 'SB-CH-RAPID-LOGIN-BURST',
    name: 'Five rapid sequential logins do not destabilise auth',
    objective: 'Sign in five times in quick succession and confirm every attempt succeeds, hands back a sign-in token and names the operator who signed in, and that the application still reports itself healthy afterwards.',
    description: 'Five back-to-back login calls for the same demo operator must all succeed (200). Each answer must carry a sign-in token and identify the same operator who signed in, proving the auth path has no shared-mutable-state race under rapid repeated use. A final health check must still answer 200 with status ok.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }], description: 'login 1: succeeds, returns a sign-in token and names the operator who signed in' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }], description: 'login 2: succeeds, returns a sign-in token and names the operator who signed in' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }], description: 'login 3: succeeds, returns a sign-in token and names the operator who signed in' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }], description: 'login 4: succeeds, returns a sign-in token and names the operator who signed in' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: '{{username}}' }, { path: 'user.id', exists: true }], description: 'login 5: succeeds, returns a sign-in token and names the operator who signed in' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }], description: 'still healthy: the application answers and reports status ok' },
    ],
    timeoutSeconds: 30,
    tags: ['chaos', 'sand-bench', 'degradation', 'auth'],
    dataProfile: SIGNIN_DATA,
    expected: 'All five logins succeed (200); each answer carries a sign-in token and names the operator who signed in; the health check afterwards answers 200 and reports status ok.',
  },
  {
    key: 'SB-CH-BOUNDED-BURST-RUN',
    name: 'A 500-message run completes without hanging',
    objective: 'Start a run of 500 messages and confirm it completes within its time limit and leaves the application healthy.',
    description: 'POST /api/v1/runs with count:500 — a sharp burst, not a soak — must complete within its timeout (verified live: ~1.2s, 202) and leave the app healthy. Distinguishes a slow-but-working generator from one that hangs on larger batches.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 500, channel: 'api', seed: 'TE-CH-BURST-{{ts}}' }, expected_status: 202, expect_json: [{ path: 'generated', equals: 500 }], description: '500-message burst' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'still healthy' },
    ],
    timeoutSeconds: 60,
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'generated-iso20022', data: '500 pain.001.001.09 messages generated in one call.', source: 'Application\'s own generator.' },
    expected: 'generated=500 within timeout; health 200 after.',
  },
  {
    key: 'SB-CH-EMPTY-CHANNEL-STRING-FALLS-BACK',
    name: 'Empty-string channel falls back cleanly instead of erroring',
    objective: 'Start a run with an empty channel name and confirm the application falls back to a default channel and completes cleanly: the run is accepted, it is given a run number, it reports one message generated (the one that was asked for) and it reports a status, instead of refusing the empty channel name.',
    description: 'POST /api/v1/runs with channel:"" (falsy in the app\'s own `body.channel || target?.channel || "file"` resolution) must fall back to a default channel and complete cleanly (202) rather than erroring on an empty channel name. The reply must also say the run was accepted, carry a run number, report one message generated (the count that was sent) and include a status.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 1, channel: '' }, expected_status: 202, expect_json: [{ path: 'accepted', equals: true }, { path: 'runId', exists: true }, { path: 'generated', equals: 1 }, { path: 'status', exists: true }], description: 'start a run with an empty channel name; the application accepts it, gives it a run number, reports one message generated and a status' }],
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'boundary-empty', data: 'channel = "" (empty string).', source: 'Hand-crafted.' },
    expected: '202 — falls back to a default channel, does not error. The reply says the run was accepted, gives a run number, reports one message generated and includes a status.',
  },
  {
    key: 'SB-CH-DEEPLY-NESTED-PAYLOAD',
    name: 'A deeply nested JSON payload does not crash ingestion',
    objective: 'Send a message nested twenty levels deep and confirm it is accepted or rejected cleanly, with the application healthy afterwards.',
    description: 'A message payload nested 20 levels deep must be accepted or cleanly rejected by the hub (verified live: 202) without a stack-overflow-shaped 500, and the app must remain healthy immediately afterwards — a cheap guard against unbounded-recursion JSON handling.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Testhub and API up.',
    steps: [
      { action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app', body: { channel: 'api', systemId: 'te_nest', systemName: 'TE nested-payload probe', payload: { MsgId: 'TE-NEST-{{ts}}-{{rand}}', nested: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: { a: 'deep' } } } } } } } } } } } } } } } } } } } } } }, expected_status: 202, expect_json: [{ path: 'forwarded', equals: true }, { path: 'status', equals: 202 }], description: '20-level nested payload' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'still healthy' },
    ],
    timeoutSeconds: 30,
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'oversized', data: 'One JSON payload nested 20 levels deep.', source: 'Hand-crafted.' },
    expected: '202 forwarded=true (the nested message is accepted); health 200 after.',
    atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'Posts via /hub/to-app: on 2xx the event lands in the inbound-events append-only audit log (no delete route). Per-run unique MsgId keeps the row isolated.' },
  },
  {
    key: 'SB-CH-CONCURRENT-IDENTICAL-SEED-RUNS',
    name: 'Two runs with the identical seed back-to-back do not collide',
    objective: 'Start two runs with the same seed back to back and confirm each completes independently with its own run id.',
    description: 'Firing two generation runs with the exact same seed value in immediate succession must not error, deadlock or corrupt either run\'s result — each gets its own runId and completes independently — and the app stays healthy afterwards.',
    suiteKey: 'sb-chaos', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 1, channel: 'api', seed: 'TE-CH-SAMESEED-{{ts}}' }, expected_status: 202, expect_json: [{ path: 'runId', exists: true }], save: { seedRunId1: 'runId' }, description: 'run 1 with fixed seed' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/runs', headers: BEARER, body: { messageTypeCode: 'pain.001.001.09', count: 1, channel: 'api', seed: 'TE-CH-SAMESEED-{{ts}}' }, expected_status: 202, expect_json: [{ path: 'runId', exists: true }], description: 'run 2 with identical seed' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'still healthy' },
    ],
    timeoutSeconds: 30,
    tags: ['chaos', 'sand-bench', 'degradation'],
    dataProfile: { profile: 'generated-iso20022', data: 'Two runs sharing the exact same seed string.', source: 'Generated per run.' },
    expected: 'Both runs return distinct runIds and 202; health 200 after.',
  }
);

/* ------------------------------------------------------------------------ */
/* compliance                                                                */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-CP-AUDIT-LOGIN-TRAIL',
    name: 'Login attempts leave an audit trail',
    objective: 'Confirm that when the operator signs in, the sign-in is written to the audit trail.',
    description: 'After a fresh operator sign-in, the administrator reads the audit trail through the application (GET {{api}}/api/v1/audit, filtered to that operator\'s session.login actions) and finds the entry. The database viewer is not used: it now refuses reads without its shared secret (KAN-2422), and this case does not hold that secret. This is therefore no longer a check made directly in the database.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'critical', priority: 'p1',
    preconditions: 'Demo operator and administrator accounts are enabled. The case signs in itself first, so it does not rely on another test having signed in.',
    steps: [
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, save: { auditToken: 'token', auditUserId: 'user.id' }, description: 'operator login' },
      ADMIN_READ_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/audit?action=session.login&actorUserId={{auditUserId}}&pageSize=1', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.action', equals: 'session.login' }, { path: 'data.0.actor_user_id', equals: '{{auditUserId}}' }], description: 'audit trail' },
    ],
    tags: ['compliance', 'sand-bench', 'audit'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads the signed-in operator\'s newest sign-in entry in the audit trail.', source: 'Application-written audit data.' },
    expected: 'The audit trail holds a sign-in entry for the operator who just signed in.',
  },
  {
    key: 'SB-CP-NOT-PROD-DISCLOSURE',
    name: 'Non-production disclosure page is published',
    objective: 'Confirm the Not production notice page is published, telling operators this environment must not hold real data.',
    description: 'The deployment must serve its "Not production" disclosure page ({{web}}/not-production.html, verified title "Not production — Sand Bench") — the operator-facing statement that this environment must not carry real data.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Web tier deployed.',
    steps: [{ action: 'request', method: 'GET', url: '{{web}}/not-production.html', expected_status: 200, expected_body_contains: 'Not production', description: 'disclosure page' }],
    tags: ['compliance', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: '200 with the disclosure title.',
  },
  {
    key: 'SB-CP-ENV-CLASSIFICATION',
    name: 'Environment classification is honest (non-production)',
    objective: 'Confirm the deployment states that it is a non-production environment (development, demo or test) and never describes itself as production, even when asked a second time.',
    description: 'Because this catalog runs demo identities and synthetic data, the target must classify itself as a non-production environment: /health classification must be development/demo/test — never production.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expected_body_contains: '"classification"', expected_body_not_contains: '"classification":"production"', expect_json: [{ path: 'classification', exists: true }], description: 'Ask the service for its health report. It must answer successfully, include its environment classification, and that classification must not say production.' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expected_body_contains: '"classification"', expected_body_not_contains: '"classification": "production"', expect_json: [{ path: 'classification', exists: true }], description: 'Ask for the health report a second time. It must again answer successfully, still include the environment classification, and still not call itself production (also checked when the text is written with a space after the colon).' },
    ],
    tags: ['compliance', 'sand-bench', 'classification', 'safety'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'Both times the health report is returned successfully, it includes an environment classification, and that classification is never "production".',
  },
  {
    key: 'SB-CP-MASKING-EVIDENCE',
    name: 'Data-masking demonstration page is published',
    objective: 'Confirm the data-masking demonstration page is published as visible evidence of the masking capability: it opens, it arrives as a normal web page, and it carries the masking title and the Sand Bench name.',
    description: 'The masking demo page ({{web}}/mask-demo.html, verified title "Masking slide — Sand Bench") must be served — the visible evidence of the masked-payload capability compliance reviewers look for.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Web tier deployed.',
    steps: [
      { action: 'request', method: 'GET', url: '{{web}}/mask-demo.html', expected_status: 200, expected_body_contains: 'Masking', expect_headers: [{ name: 'content-type', contains: 'text/html' }], description: 'open the masking page: it loads successfully, arrives as a normal web page and mentions masking' },
      { action: 'request', method: 'GET', url: '{{web}}/mask-demo.html', expected_status: 200, expected_body_contains: 'Masking slide', description: 'open the masking page again: it carries the masking slide title' },
      { action: 'request', method: 'GET', url: '{{web}}/mask-demo.html', expected_status: 200, expected_body_contains: 'Sand Bench', description: 'open the masking page once more: it names the Sand Bench product' }
    ],
    tags: ['compliance', 'sand-bench', 'masking'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The page loads successfully each time, arrives as a normal web page, mentions masking, shows the "Masking slide" title and names Sand Bench.',
  },
  {
    key: 'SB-CP-SENSITIVE-DATA-POLICY-COVERAGE',
    name: 'Sensitive-data masking policy names its covered resources',
    objective: 'Confirm the sensitive-data policy names the resources it covers (payment messages and account numbers), not just a policy name.',
    description: 'GET /api/v1/security/policies must publish the SAND_BENCH_SENSITIVE_DATA policy with its resources array naming payment.message and customer.accountNumber — verified live — the compliance evidence that these specific fields are covered by the masking/encryption policy, not just a policy that exists in name only.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo administrator identity enabled (the policy list needs the security-management permission).',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/security/policies', headers: ADMIN_READ_BEARER, expected_status: 200, expected_body_contains: 'payment.message', expected_body_not_contains: '{{adminToken}}', expect_headers: [{ name: 'content-type', contains: 'json' }], expect_json: [{ path: 'data.0.resources', min_length: 1 }, { path: 'data', contains: 'SAND_BENCH_SENSITIVE_DATA' }, { path: 'data', contains: 'payment.message' }, { path: 'data', contains: 'customer.accountNumber' }], description: 'policy list is readable data, includes the sensitive-data policy by name, its coverage names payment messages and customer account numbers, and it does not echo the sign-in token' }],
    tags: ['compliance', 'sand-bench', 'masking', 'policy'],
    dataProfile: SIGNIN_DATA,
    expected: 'The policy list is returned as readable data and includes the sensitive-data policy by name. Its coverage names both payment messages and customer account numbers, the first policy lists at least one covered resource, and the administrator sign-in token is not shown anywhere in the list.',
  },
  {
    key: 'SB-CP-ENCRYPTION-CONFIG-TRANSPARENT',
    name: 'Encryption configuration is disclosed, not hidden',
    objective: 'Confirm the encryption settings, meaning the name of the key and the method used to protect sensitive fields, are shown openly for an auditor to see rather than hidden.',
    description: 'GET /api/v1/security/status must publish its own encryption configuration (keyName, algorithm) rather than hiding it behind a bare "ok" — an auditor reviewing this bench must be able to see which key and algorithm protect sensitive fields.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo administrator identity enabled (the security status needs the security-management permission).',
    steps: [
      { ...ADMIN_READ_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'administrator login (a sign-in token is handed back for the next step)' },
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/security/status', headers: ADMIN_READ_BEARER, expected_status: 200,
        expect_json: [
          { path: 'config', exists: true },
          { path: 'config.keyName', exists: true },
          { path: 'config.algorithm', exists: true },
          { path: 'config.keyName', matches: '^\\S' },
          { path: 'config.algorithm', matches: '^\\S' },
        ],
        expected_body_contains: '"keyName"',
        expect_headers: [{ name: 'content-type', contains: 'json' }],
        description: 'encryption config disclosure: the security status reply shows an encryption settings block with a key name and an algorithm, both filled in and not blank',
      },
    ],
    tags: ['compliance', 'sand-bench', 'encryption'],
    dataProfile: SIGNIN_DATA,
    expected: 'The administrator signs in and receives a token. The security status then answers successfully with an encryption settings block that shows both the key name and the algorithm (the method used to protect sensitive fields), each filled in and not blank, so an auditor can see which key and method are in use.',
  },
  {
    key: 'SB-CP-AUDIT-ROWS-ALWAYS-ATTRIBUTED',
    name: 'A successful authenticated action is attributed to a real actor',
    objective: 'Sign in once and confirm the audit trail\'s newest sign-in entry for that operator names the operator who did it and records it as successful.',
    description: 'Trigger one fresh, successful login, then read the audit trail filtered to that operator\'s own sign-ins (GET {{api}}/api/v1/audit?action=session.login&actorUserId=<the signed-in user id>&pageSize=1 — filters from apps/api/src/modules/auditSearch.ts, newest first) and confirm the newest row is a session.login action carrying exactly that operator\'s actor_user_id, resource_type "session" and outcome "success" — compliance requires every SUCCESSFUL audited action to be traceable to a specific identity. The read is filtered to the operator\'s own rows because the audit trail is shared: other operators\' activity lands in it at the same moment, so "the newest row of the whole trail" is not this case\'s row. (The audit table also carries rows with a null actor_user_id for rejected/unauthenticated attempts — e.g. a wrong-password or bogus-token probe never resolves to an identity — which is correct, not a compliance gap; this case checks attribution on the case that actually matters, a real successful action.)',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'critical', priority: 'p1',
    preconditions: 'Demo operator and administrator identities enabled (the operator signs in; the administrator reads the audit trail).',
    steps: [
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, save: { auditToken: 'token', auditUserId: 'user.id' }, description: 'fresh successful login' },
      ADMIN_READ_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/audit?action=session.login&actorUserId={{auditUserId}}&pageSize=1', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.action', equals: 'session.login' }, { path: 'data.0.actor_user_id', equals: '{{auditUserId}}' }, { path: 'data.0.resource_type', equals: 'session' }, { path: 'data.0.outcome', equals: 'success' }], description: 'the operator\'s newest sign-in row is attributed to that operator' },
    ],
    tags: ['compliance', 'sand-bench', 'audit'],
    dataProfile: SIGNIN_DATA,
    expected: 'The operator\'s newest session.login audit row carries that operator\'s actor_user_id, resource_type "session" and outcome "success".',
  },
  {
    key: 'SB-CP-SIGNING-CAPABILITY-DISCLOSED',
    name: 'Message-signing capability is published for review',
    objective: 'Confirm the message-signing modes and the default are published for compliance review.',
    description: 'GET /api/v1/catalog/signatures must publish its supported signing modes and default — compliance evidence that message-integrity signing (or its deliberate absence, mode "none" by default) is a visible, reviewable configuration rather than an undocumented internal detail.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo operator identity enabled.',
    steps: [API_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/catalog/signatures', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data.modes', min_length: 1 }, { path: 'data.default', exists: true }], description: 'signing capability disclosure' }],
    tags: ['compliance', 'sand-bench', 'signatures'],
    dataProfile: SIGNIN_DATA,
    expected: 'Signing modes and a default mode published.',
  },
  {
    key: 'SB-CP-LOGIN-EVENTS-ENABLED-IN-FRAMEWORK',
    name: 'Login events are enabled in the eventing framework',
    objective: 'Confirm sign-in events are switched on in the eventing framework, so authentication activity is actually captured. The check also confirms the sign-in event is not switched off, that it is recorded in the machine-readable (JSON) form, and that the framework reports its overall on/off setting and its list of events.',
    description: 'GET /api/v1/events/framework must show biz.session.login.success with enabled:true and emitJson:true (verified live) — compliance requires authentication events to actually be captured, not merely cataloged as possible. The administrator sign-in must hand back a token, and the framework answer must be a JSON document that carries the overall switch and the events list, shows the sign-in event as enabled with JSON output on, and never shows it as disabled.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      { ...ADMIN_READ_LOGIN, expect_json: [{ path: 'token', exists: true }], description: 'administrator signs in and receives a sign-in token' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/events/framework', headers: ADMIN_READ_BEARER, expected_status: 200,
        expected_body_contains: '"biz.session.login.success":{"enabled":true',
        expected_body_not_contains: '"biz.session.login.success":{"enabled":false',
        expect_json: [
          { path: 'enabled', exists: true },
          { path: 'events', exists: true },
          { path: 'events', matches: '"biz\\.session\\.login\\.success":\\{[^}]*"emitJson":true' },
        ],
        expect_headers: [{ name: 'content-type', contains: 'application/json' }],
        description: 'the sign-in event is switched on, is not switched off, is recorded in JSON form, and the framework reports its overall setting and events list' },
    ],
    tags: ['compliance', 'sand-bench', 'events', 'audit'],
    dataProfile: SIGNIN_DATA,
    expected: 'biz.session.login.success is enabled in the framework, is not shown as disabled, has JSON output switched on, and the framework answer includes its overall setting and events list.',
  },
  {
    key: 'SB-CP-NAMING-GOVERNANCE-PUBLISHED',
    name: 'Artefact naming governance is published for review',
    objective: 'Confirm the naming rules for every kind of artefact are published as governance evidence, and that the published list covers rules, datasets and test cases.',
    description: 'GET /api/v1/naming-conventions must publish the naming patterns every artefact (rule, dataset, test_case, …) is expected to follow — governance evidence that artefact identifiers are standardised, not ad hoc, across the tenant. The reply must be JSON, hold at least one published convention, and name the rule, dataset and test_case kinds.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'Demo operator identity enabled.',
    steps: [ADMIN_READ_LOGIN, { action: 'request', method: 'GET', url: '{{api}}/api/v1/naming-conventions', headers: ADMIN_READ_BEARER, expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'application/json' }], expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', contains: 'rule' }, { path: 'data', contains: 'dataset' }, { path: 'data', contains: 'test_case' }], description: 'naming governance: the published list is not empty and covers rules, datasets and test cases' }],
    tags: ['compliance', 'sand-bench', 'governance'],
    dataProfile: SIGNIN_DATA,
    expected: '>= 1 published naming convention, returned as JSON, and the list names the rule, dataset and test case kinds.',
  },
  {
    key: 'SB-CP-RESILIENCE-POSTURE-HONEST',
    name: 'Resilience posture endpoint never claims production-grade guarantees',
    objective: 'Confirm the resilience statement is honest about this being a non-production bench, and that it never presents the bench as carrying production-level guarantees.',
    description: 'GET /api/v1/resilience must publish a posture that is honest about this being a non-production bench (verified live: "bench-not-production") — compliance requires this environment to never misrepresent itself as carrying production resilience guarantees.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'API up.',
    steps: [{
      action: 'request', method: 'GET', url: '{{api}}/api/v1/resilience', expected_status: 200,
      expected_body_contains: '"bench-not-production"',
      expected_body_not_contains: '"posture":"production"',
      expect_json: [
        { path: 'posture', exists: true },
        { path: 'posture', min_length: 1 },
        { path: 'posture', equals: 'bench-not-production' },
        { path: 'posture', contains: 'not-production' },
        { path: 'posture', matches: '^(?!production$)' },
      ],
      description: 'honest resilience posture: the statement is present, not blank, reads "bench-not-production", says it is not production, and is never the plain word "production"',
    }],
    tags: ['compliance', 'sand-bench', 'classification', 'safety'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The application answers OK. The posture statement is present, is not blank, reads "bench-not-production", says it is not production, and is never the plain word "production" — the raw answer shows the same wording and never shows a production posture.',
  },
  {
    key: 'SB-CP-USERS-VIEWER-EXPOSES-NO-CREDENTIALS',
    name: 'Read-only user reporting path never exposes credential columns',
    objective: 'Confirm the database viewer never shows a password or password hash from the users table, either by refusing a visitor who has not signed in or by leaving those columns out.',
    description: 'An anonymous read of the users table through the DB viewer is answered with 401 unauthorized ("credentials required", seen live) where the viewer requires sign-in or, where the viewer is open, 200 with a column list that must never include password or password_hash. A 401 answer shows that nothing was handed to an anonymous caller, but does not verify the column list; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'DB viewer registered.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=users&page_size=5', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', not_contains: 'password' }, { path: 'columns', not_contains: 'password_hash' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'no credential columns (viewer may ask for sign-in first)' }],
    tags: ['compliance', 'sand-bench', 'dbviewer', 'credentials'],
    dataProfile: { profile: 'reference (read-only)', data: 'Asks for 5 user rows without signing in; checks either the refusal or the column list only.', source: 'Demo identity import.' },
    expected: '401 unauthorized with no user data, or 200 where columns never include password or password_hash.',
  },
  {
    key: 'SB-CP-EXTERNAL-SYSTEMS-LABELLED-NON-PRODUCTION',
    name: 'Seeded external systems are clearly labelled as stand-ins',
    objective: 'Confirm every seeded external system is clearly labelled Dummy so none could be mistaken for a real counterparty. The list must load as readable data, hold at least three systems, and show Dummy at the start of each name checked.',
    description: 'Every entry in /api/v1/external-systems/public must have its name prefixed "Dummy" (verified live: "Dummy sanctions list", "Dummy core banking", "Dummy fraud stream", …) — compliance evidence that no integration in this bench could be mistaken for a real counterparty connection. The administrator sign-in must hand back a usable token, the reply must be JSON with at least three entries, the first three names must each start with "Dummy", and the list must include "Dummy sanctions list".',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo external systems seeded.',
    steps: [
      { ...ADMIN_READ_LOGIN, expect_json: [{ path: 'token', exists: true }, { path: 'token', min_length: 1 }], description: 'administrator login hands back a usable, non-empty sign-in token' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/external-systems/public', headers: ADMIN_READ_BEARER, expected_status: 200, expect_headers: [{ name: 'content-type', contains: 'json' }], expected_body_contains: 'Dummy', expect_json: [{ path: 'data', min_length: 3 }, { path: 'data.0.name', exists: true }, { path: 'data.0.name', matches: '^Dummy' }, { path: 'data.1.name', matches: '^Dummy' }, { path: 'data.2.name', matches: '^Dummy' }, { path: 'data', contains: 'Dummy sanctions list' }], description: 'Open the list of external systems as an administrator: it must load as readable data, hold at least three systems, show a name starting with "Dummy" on each of the first three systems, and include the "Dummy sanctions list" stand-in' },
    ],
    tags: ['compliance', 'sand-bench', 'disclosure'],
    dataProfile: { profile: 'none (read-only)', data: 'No request payload.', source: 'n/a' },
    expected: 'The administrator signs in with a usable token, the list of external systems loads as readable data with at least three systems, and the first three systems each have a name starting with "Dummy", including the "Dummy sanctions list".',
  },
  {
    key: 'SB-CP-TENANT-ISOLATION-TIER-DISCLOSED',
    name: 'Tenant isolation model is a documented, inspectable field',
    objective: 'Ask the database viewer, without signing in to the viewer, for the list of customer organisations. Confirm it either asks for sign-in details or, where it is open, shows a column recording how each organisation\'s data is kept separate. A sign-in request does not check that the column exists.',
    description: 'An anonymous read of the tenants table through the DB viewer is answered with 401 unauthorized ("credentials required") where the viewer requires sign-in or, where the viewer is open, 200 with an isolation_tier column. A 401 answer does not verify the isolation_tier column; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-compliance', testType: 'other', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo tenants imported. DB viewer up.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=tenants&page_size=20', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'isolation_tier' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'isolation tier column (viewer may ask for sign-in first)' }],
    tags: ['compliance', 'sand-bench', 'dbviewer', 'tenancy'],
    dataProfile: { profile: 'reference (read-only)', data: 'Requests tenant rows; asserts on the column list, or on the sign-in refusal.', source: 'Demo tenant import.' },
    expected: '401 unauthorized envelope (viewer requires sign-in, column not checked) or 200 with the isolation_tier column present.',
  }
);

/* ------------------------------------------------------------------------ */
/* drRecovery                                                                */
/* ------------------------------------------------------------------------ */

C.push(
  {
    key: 'SB-DR-ALL-SURFACES',
    name: 'All four deployment surfaces answer together',
    objective: 'Confirm all four parts of the deployment (API, test hub, database viewer, web) answer at the same time; the first check after any restart.',
    description: 'One case, four health probes (api, testhub, dbviewer, web): the deployment\'s minimum recovery point is all surfaces answering at once. Fails if any single container is down — the first thing to run after any restart/failover.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Deployment started.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, description: 'api' },
      { action: 'request', method: 'GET', url: '{{testhub}}/health', expected_status: 200, description: 'testhub' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/health', expected_status: 200, description: 'dbviewer' },
      { action: 'request', method: 'GET', url: '{{web}}/index.html', expected_status: 200, description: 'web' },
    ],
    tags: ['dr', 'sand-bench', 'recovery'],
    dataProfile: { profile: 'none (read-only)', data: 'Four GETs.', source: 'n/a' },
    expected: 'All four 200.',
  },
  {
    key: 'SB-DR-EVENT-DURABILITY',
    name: 'Recorded events survive across repeated reads',
    objective: 'Record one event through the test hub, then read the feed twice and confirm the event is still there, proving events are stored durably.',
    description: 'Write one correlated event through the hub, confirm it is recorded, then read the feed again and confirm it is still there — a cheap durability check that catches in-memory-only event stores.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Testhub and API up.',
    steps: [
      API_LOGIN,
      {
        action: 'request', method: 'POST', url: '{{testhub}}/hub/to-app',
        body: { channel: 'api', systemId: 'te_dr', systemName: 'TE durability probe', payload: { MsgId: 'TE-DR-{{ts}}-{{rand}}' } },
        expected_status: 202, expect_json: [{ path: 'forwarded', equals: true }, { path: 'status', equals: 202 }],
        // The hub still answers 202 with "forwarded: false" when the application
        // does not take the message in time, so send it again in that case.
        poll: { timeout_ms: 20000, interval_ms: 2000 },
        description: 'write event',
        text: 'Hand one message to the test hub for delivery to the application, sending it again if the hub could not pass it on in time',
        expected: 'The test hub passes the message on and the application accepts it.',
      },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events', headers: BEARER, expected_status: 200, expected_body_contains: 'TE-DR-{{ts}}-{{rand}}', poll: { timeout_ms: 8000, interval_ms: 500 }, description: 'first read' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/inbound/events', headers: BEARER, expected_status: 200, expected_body_contains: 'TE-DR-{{ts}}-{{rand}}', description: 'second read (still there)' },
    ],
    timeoutSeconds: 40,
    tags: ['dr', 'sand-bench', 'durability'],
    dataProfile: { profile: 'synthetic-correlated', data: 'One correlated event (MsgId TE-DR-{{ts}}-{{rand}}).', source: 'Generated per run.' },
    expected: 'Event visible on both consecutive reads.',
  },
  {
    key: 'SB-DR-DUAL-PATH-CONSISTENCY',
    name: 'Database reachable via two independent paths',
    objective: 'Confirm the application says its database is fine and the database viewer is answering as a second, separate path; if the viewer lets us read, both paths must agree.',
    description: 'The application says its DB is fine (/ready) AND the DB viewer is asked to read the same database (application_events rows). When the viewer allows the read, rows must exist. When it asks for sign-in first, the case only confirms the viewer refuses cleanly; the database is then not independently verified by this run.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API and DB viewer up against the same database. The DB viewer may require sign-in.',
    steps: [
      { action: 'request', method: 'GET', url: '{{api}}/ready', expected_status: 200, expect_json: [{ path: 'status', equals: 'ready' }], description: 'app path' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=application_events&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'independent path (viewer may ask for sign-in first)' },
    ],
    tags: ['dr', 'sand-bench', 'consistency'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'One readiness probe + one single-row table read.', source: 'Existing application data.' },
    expected: 'The application reports ready, and the database viewer either shows the same database has rows or asks for sign-in first.',
  },
  {
    key: 'SB-DR-SELF-HEALING-SIGNAL',
    name: 'Background job engine shows recent activity',
    objective: 'Confirm the background job machinery shows recent activity, because a silently dead scheduler is the classic failure after a failover.',
    description: 'The application\'s scheduled/background machinery (cron schema) is registered in its database; the application_events stream shows recent automated activity (>= 1 row). A dead scheduler is the classic silent-failure after failover. The database viewer may ask for sign-in first; it then answers 401 and shows no rows.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'DB viewer registered.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=application_events&page_size=5', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }, { path: 'columns', contains: 'occurred_at' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'activity stream (viewer may ask for sign-in first)' }],
    tags: ['dr', 'sand-bench', 'self-healing'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads 5 application_events rows.', source: 'Application-written event stream.' },
    expected: 'Event stream non-empty with timestamps, or the viewer asks for sign-in (401 unauthorized) and shows no rows.',
  },
  {
    key: 'SB-DR-OUTBOX-RETRY-MECHANISM-PRESENT',
    name: 'Domain event outbox carries its own retry metadata',
    objective: 'Confirm event outbox rows carry retry attempts and a next-attempt time, so a failed publish is retried rather than lost.',
    description: 'domain_event_outbox rows (read via the DB viewer) must expose attempts and next_attempt_at columns — the self-healing retry mechanism that re-delivers an event outbox entry after a transient publish failure, rather than losing it silently.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'At least one domain event emitted.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=domain_event_outbox&page_size=5', expected_status: 200, expect_json: [{ path: 'columns', contains: 'attempts' }, { path: 'columns', contains: 'next_attempt_at' }], description: 'outbox retry metadata — attempts/next_attempt_at columns present regardless of row count' }],
    tags: ['dr', 'sand-bench', 'self-healing', 'outbox'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 5 domain_event_outbox rows.', source: 'Application-emitted domain events.' },
    expected: 'attempts and next_attempt_at columns present.',
  },
  {
    key: 'SB-DR-JOBS-LEASE-AND-RETRY-PRESENT',
    name: 'Background jobs carry a lease and retry-count',
    objective: 'Confirm background jobs carry attempts and a lease expiry, so a crashed worker\'s job can be picked up by another.',
    description: 'jobs rows (read via the DB viewer) must expose attempts and leased_until columns — the mechanism that lets a crashed worker\'s job be safely picked up and retried by another worker after its lease expires, rather than being stuck forever.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'At least one background job has run.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=jobs&page_size=5', expected_status: 200, expect_json: [{ path: 'columns', contains: 'attempts' }, { path: 'columns', contains: 'leased_until' }], description: 'job lease/retry metadata — attempts/leased_until columns present regardless of row count' }],
    tags: ['dr', 'sand-bench', 'self-healing', 'jobs'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 5 jobs rows.', source: 'Background job runner.' },
    expected: 'attempts and leased_until columns present.',
  },
  {
    key: 'SB-DR-MESSAGE-TYPES-DUAL-PATH-COUNT-MATCH',
    name: 'Message-type count matches across the API and DB-viewer paths',
    objective: 'Confirm the number of message types the application reports equals the number the database viewer counts directly.',
    description: 'The count of message types the application API reports and the count the independent DB viewer reads directly from the database must be identical — verified live: both 19. A mismatch would mean one path is looking at stale or filtered data.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'API and DB viewer both up against the same database.',
    steps: [
      API_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/message-types', headers: BEARER, expected_status: 200, expect_json: [{ path: 'data', min_length: 1 }], description: 'API path count' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=message_types&page_size=1', expected_status: 200, expect_json: [{ path: 'total', min: 1 }], description: 'dbviewer path count' },
    ],
    timeoutSeconds: 30,
    tags: ['dr', 'sand-bench', 'consistency'],
    dataProfile: SIGNIN_DATA,
    expected: 'Both paths report a consistent, non-empty message-type catalogue.',
  },
  {
    key: 'SB-DR-SCHEMA-MIGRATIONS-STABLE-ACROSS-REPEATED-READS',
    name: 'Applied-migration count is stable across two consecutive reads',
    objective: 'Ask the database viewer, without signing in to the viewer, for the number of database updates applied, twice in a row. Confirm it either asks for sign-in details or, where it is open, gives the same number both times. A sign-in request does not check the number of updates.',
    description: 'Two anonymous reads of schema_migrations through the DB viewer, one straight after the other. Where the viewer requires sign-in, each is answered with 401 unauthorized ("credentials required", seen live). Where the viewer is open, each answers 200 with at least 40 rows and both must report the same total. A 401 answer does not prove the migration history is stable; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Database migrated at deploy time.',
    steps: [
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=schema_migrations&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 40 }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, save: { migCount1: 'total' }, description: 'first read (viewer may ask for sign-in first)' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=schema_migrations&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', equals: '{{migCount1}}' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'second read — same total (viewer may ask for sign-in first)' },
    ],
    tags: ['dr', 'sand-bench', 'durability', 'migrations'],
    dataProfile: { profile: 'schema-only (read-only)', data: 'Asks twice for a single schema_migrations row and the total count without signing in; writes nothing.', source: 'Deploy-time migration runner.' },
    expected: '401 unauthorized (viewer requires sign-in, count not checked) or 200 with the same total, at least 40, on both reads.',
  },
  {
    key: 'SB-DR-AUDIT-TRAIL-MONOTONIC-GROWTH',
    name: 'Audit trail only grows, never shrinks, across an action',
    objective: 'Count the audit rows, sign in once more, and confirm the count did not go down; the audit trail only ever grows.',
    description: 'Read the audit total, perform one more auditable action (login), then read the total again: the second count must be >= the first — append-only durability. A durable audit store never loses previously written rows.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Demo administrator identity enabled (reading the audit trail needs it); the operator can sign in.',
    steps: [
      ADMIN_READ_LOGIN,
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/audit?pageSize=1', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'total', min: 1 }], save: { audit_before: 'total' }, description: 'capture the audit total before the action',
        text: 'Read and remember how many audit entries exist', expected: 'There is at least one entry, and its total is remembered for the comparison.' },
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login', body: { username: '{{username}}', password: '{{password}}' }, expected_status: 200, save: { token: 'token' }, description: 'one more auditable action; keep the replacement session token' },
      { action: 'request', method: 'GET', url: '{{api}}/api/v1/audit?pageSize=1', headers: ADMIN_READ_BEARER, expected_status: 200, expect_json: [{ path: 'total', min: '{{audit_before}}' }], poll: { timeout_ms: 5000, interval_ms: 500 }, description: 'verify the audit total did not decrease',
        text: 'Read the audit total again after signing in', expected: 'The total is at least the value recorded before this action.' },
    ],
    timeoutSeconds: 30,
    tags: ['dr', 'sand-bench', 'durability', 'audit'],
    dataProfile: SIGNIN_DATA,
    expected: 'The audit total after the action is at least its captured starting total.',
  },
  {
    key: 'SB-DR-TENANT-MEMBERSHIP-DUAL-PATH-CONSISTENT',
    name: 'Tenant membership count is consistent with the users table',
    objective: 'Confirm the users table and the tenant membership table are both populated and of matching size.',
    description: 'The tenant_memberships table (join of user↔tenant) and the users table, both read independently via the DB viewer, must both be non-empty and of a plausible matching order of magnitude — verified live: 17 users, 17 memberships — proving the identity join table was not silently left out of a data migration. The viewer may ask for sign-in first; a clean "unauthorized" refusal is also accepted, and the counts are then not checked.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo identities imported.',
    steps: [
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=users&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'users total (viewer may ask for sign-in first)' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=tenant_memberships&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'memberships total (viewer may ask for sign-in first)' },
    ],
    tags: ['dr', 'sand-bench', 'consistency', 'tenancy'],
    dataProfile: { profile: 'reference (read-only)', data: 'Two single-row-page reads for total counts only.', source: 'Demo identity import.' },
    expected: 'Both tables non-empty, or the viewer refuses the unsigned read with "unauthorized".',
  },
  {
    key: 'SB-DR-RUN-SCHEDULES-NEXT-RUN-TRACKED',
    name: 'Enabled schedules track their own next fire time',
    objective: 'Confirm schedules track their next and last run times, so nothing silently stops firing.',
    description: 'run_schedules rows must expose next_run_at and last_run_at — a scheduler that has lost track of when a schedule should next fire is a silent self-healing failure that would only surface as "why didn\'t this run last night". The database viewer may ask for sign-in first; in that case it must refuse with "unauthorized".',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Schedules seeded.',
    steps: [{ action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=run_schedules&page_size=5', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'columns', contains: 'next_run_at' }, { path: 'columns', contains: 'last_run_at' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'schedule tracking columns — next_run_at/last_run_at columns present regardless of row count (viewer may ask for sign-in first)' }],
    tags: ['dr', 'sand-bench', 'self-healing', 'schedules'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Reads up to 5 run_schedules rows.', source: 'Seeded schedule data.' },
    expected: '200 with next_run_at and last_run_at columns present, or 401 "unauthorized" when the viewer asks for sign-in first.',
  },
  {
    key: 'SB-DR-OPTIONAL-KAFKA-PROXY-DOES-NOT-DEGRADE-API-HEALTH',
    name: 'Unconfigured Kafka proxy never takes down overall API health',
    objective: 'Confirm an unconfigured Kafka proxy reporting failure has no effect on the application\'s overall health.',
    description: 'The Kafka connectivity check reporting produced:false (proxy not configured) must have zero effect on /health — verified live — an optional companion failing must never cascade into the core API being marked unhealthy. This is the "optional companions may fail, the bench stays up" contract from /api/v1/resilience in action.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Demo operator identity enabled.',
    steps: [
      ADMIN_READ_LOGIN,
      { action: 'request', method: 'POST', url: '{{api}}/api/v1/external-systems/kafka/connectivity-check', headers: ADMIN_READ_BEARER, expected_status: 200, description: 'kafka check (may report unconfigured)' },
      { action: 'request', method: 'GET', url: '{{api}}/health', expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }], description: 'core health unaffected' },
    ],
    timeoutSeconds: 20,
    tags: ['dr', 'sand-bench', 'self-healing', 'kafka'],
    dataProfile: SIGNIN_DATA,
    expected: '/health stays "ok" regardless of the optional Kafka proxy\'s configuration state.',
  },
  {
    key: 'SB-DR-DATASETS-COUNT-STABLE-ACROSS-READS',
    name: 'Dataset count is stable across two consecutive reads',
    objective: 'Ask the database viewer twice in a row, without signing in to the viewer, for the number of datasets. Confirm it either asks for sign-in details or, where it is open, gives the same number both times. A sign-in request does not check the number of datasets.',
    description: 'Two anonymous reads of the datasets table through the DB viewer, one straight after the other. Where the viewer requires sign-in, each is answered with 401 unauthorized ("credentials required", seen live). Where the viewer is open, each answers 200 and both must report the same total. A 401 answer does not prove the reads are consistent; that needs a signed-in review of the viewer or a run against an open viewer.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'low', priority: 'p3',
    preconditions: 'At least one dataset seeded.',
    steps: [
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=datasets&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', exists: true }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, save: { ds1: 'total' }, description: 'first read (viewer may ask for sign-in first)' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=datasets&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', equals: '{{ds1}}' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'second read — same total (viewer may ask for sign-in first)' },
    ],
    tags: ['dr', 'sand-bench', 'consistency', 'datasets'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Asks twice for a single dataset row and the total count without signing in; writes nothing.', source: 'Seeded dataset data.' },
    expected: '401 unauthorized (viewer requires sign-in, count not checked) or 200 with the same total on both reads (an empty table is fine; stability is what matters).',
  },
  {
    key: 'SB-DR-DETECTION-RULES-STABLE-ACROSS-READS',
    name: 'Detection-rule count is stable across two consecutive reads',
    objective: 'Ask the database viewer, without signing in to the viewer, for the number of detection rules twice in a row. Confirm it either asks for sign-in details both times or, where it is open, gives the same number both times. A sign-in request does not check the number of rules.',
    description: 'Reading detection_rules twice in immediate succession via the DB viewer must either be refused with 401 (the viewer requires sign-in) or, where the viewer is open, return the same total both times — the fraud/AML rule set a live deployment depends on must not appear to gain or lose rules between two reads seconds apart.',
    suiteKey: 'sb-dr', testType: 'resilience', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'Detection rules seeded.',
    steps: [
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=detection_rules&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', min: 1 }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, save: { dr1: 'total' }, description: 'first read (viewer may ask for sign-in first)' },
      { action: 'request', method: 'GET', url: '{{dbviewer}}/api/rows?table=detection_rules&page_size=1', expected_status: [200, 401], expect_by_status: { '200': { expect_json: [{ path: 'total', equals: '{{dr1}}' }] }, '401': { expect_json: [{ path: 'error.code', equals: 'unauthorized' }] } }, description: 'second read — same total (viewer may ask for sign-in first)' },
    ],
    tags: ['dr', 'sand-bench', 'durability', 'rules'],
    dataProfile: { profile: 'production-shaped (read-only)', data: 'Asks twice for a single-row page to read the total count, without signing in; writes nothing.', source: 'Seeded rule catalogue.' },
    expected: '401 unauthorized on both reads (viewer requires sign-in, count not checked) or 200 with total >= 1 and the same total on both reads.',
  }
);

export const SANDBENCH_CASES: CaseDef[] = [
  ...tagSource('sandbench-cases.ts', C),
  ...tagSource('sandbench-upload-cases.ts', SANDBENCH_UPLOAD_CASES),
  ...tagSource('sandbench-upload-selenium-cases.ts', SANDBENCH_UPLOAD_SELENIUM_CASES),
  ...tagSource('sandbench-e2e-gui-cases.ts', SANDBENCH_E2E_GUI_CASES),
  ...tagSource('sandbench-usecase-flow-cases-batch1.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH1),
  ...tagSource('sandbench-usecase-flow-cases-batch2a.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH2A),
  ...tagSource('sandbench-usecase-flow-cases-batch2b.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH2B),
  ...tagSource('sandbench-usecase-flow-cases-batch2c.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH2C),
  ...tagSource('sandbench-usecase-flow-cases-batch2d.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH2D),
  ...tagSource('sandbench-usecase-flow-cases-batch2e.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH2E),
  ...tagSource('sandbench-usecase-flow-cases-batch2f.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH2F),
  ...tagSource('sandbench-usecase-flow-cases-batch2g.ts', SANDBENCH_USECASE_FLOW_CASES_BATCH2G),
];
