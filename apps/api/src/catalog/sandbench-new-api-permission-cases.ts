/**
 * Who may do what on the Sand Bench API, and which input it turns away.
 *
 * Two families of case, all through the http runner and all written so that NOTHING is changed in the application:
 *
 *   1. By role. For the administrator-only parts of the API, what a caller who is not signed in (401), an ordinary
 *      operator (403, with the exact reason the route gives) and the administrator each get. The registered catalogue
 *      already proves "no sign-in means 401" for every route (SB-API-*, built from the route table), the operator's
 *      403 on the two user lists (SB-PT-ADMIN-PRIVILEGE-ESCALATION-BLOCKED), on connections
 *      (SB-INT-EVT-CONNECTION-OPERATOR-SEES-THE-CHOICE-NOT-THE-ADDRESS), on the event list
 *      (SB-INT-EVT-SCREEN-EVENT-APPEARS-IN-EVENT-LIST-FORGED-ONE-REFUSED) and on the eventing settings (endurance).
 *      It does not prove the operator's 403 on the other administrator-only routes below; these cases do.
 *   2. Refused input. A caller who IS allowed (the administrator on user administration, the operator on screen events
 *      and drill sets) sends input that is incomplete, of the wrong kind, too long or carries a field the route does
 *      not know, and gets the documented 422 (or 412 / 404) with the route's own message.
 *
 * How a refused write is kept harmless: every write an operator attempts carries a body the route would turn away even
 * if the permission check were missing (an empty body, an empty list, a reference that does not exist), so a regression
 * makes the case fail without leaving anything behind.
 *
 * Where each fact was read (product source of the build under test, D:\smchandrupatla\sbe-local-stack\apps\api\src):
 *   - 401 "Authentication required" for any /api/ route not on the public list: app.ts (deny-by-default hook), kernel/publicRoutes.ts
 *   - which permissions are administrator-only: modules/accessCatalogue.ts (groups marked admin), kernel/policy.ts (can())
 *   - the error envelope { error: { code, message, details, fields } }: app.ts envelope(), kernel/errors.ts
 *   - audit trail: modules/registerAudit.ts, modules/auditSearch.ts            - settings: modules/consoleSettings.ts, modules/registerIsoCatalog.ts
 *   - users, roles, user limit, sign-up settings: modules/registerTenantAdmin.ts, modules/tenantAdmin.ts, app.ts (older /admin/users routes)
 *   - encryption: security/registerSecurity.ts                                 - events: modules/registerEventRoutes.ts, modules/guiEventInput.ts
 *   - naming rules: modules/liveConsole.ts                                     - the application clock: modules/registerUx.ts
 *   - list boxes: modules/registerListBoxes.ts, modules/listBoxes.ts           - platform tenants: modules/registerSpecPersist.ts, modules/platformGuard.ts
 *   - Terms of Use: modules/registerLegalTerms.ts                              - coverage: modules/registerTestCoverage.ts
 *   - business-domain engine: modules/registerBusinessDomainEngine.ts         - quotas: modules/registerTenantQuotas.ts
 *   - drill sets and their setup block: modules/registerTestSuites.ts, modules/collections.ts, modules/caseSetup.ts
 *
 * Nothing here was run: the local stack was down when the file was written. Registration is done centrally.
 * Reviewed against the same source on 2026-12-23: every route, method, permission, status and message above was re-read
 * (kernel/policy.ts can() grants every non-admin permission to any active account, so each refusal relies on a
 * permission of an admin group in modules/accessCatalogue.ts; all of those used here are in one).
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

const FILE = 'sandbench-new-api-permission-cases.ts';

export const SB_NEW_API_PERM_SUITE: SuiteDef = {
  key: 'sb-new-api-permission',
  name: 'Who may do what, and which input is refused',
  description:
    'Checks of the permission rules of the application: what a visitor who is not signed in, an ordinary operator and the administrator each get on the administrator-only parts, and that incomplete, mistyped or oversized input is turned away with a clear reason.',
  typeKey: 'penTesting',
  category: 'qc',
};

type Step = Record<string, unknown>;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** The one tenant of this installation, as the registered user-administration cases address it. */
const TENANT = '/api/v1/admin/tenants/tenant_default';

const OPERATOR_LOGIN: Step = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{username}}', password: '{{password}}' },
  expected_status: 200,
  expect_json: [{ path: 'token', exists: true }, { path: 'user.id', exists: true }],
  save: { token: 'token', operatorUserId: 'user.id' },
  description: 'operator login',
  text: 'Sign in as an ordinary operator (an account with no administrator rights)',
  expected: 'The sign-in is accepted.',
};
const BEARER = { authorization: 'Bearer {{token}}' };

const ADMIN_LOGIN: Step = {
  action: 'request', method: 'POST', url: '{{api}}/api/v1/session/login',
  body: { username: '{{admin_username}}', password: '{{admin_password}}' },
  expected_status: 200,
  expect_json: [{ path: 'token', exists: true }],
  save: { adminToken: 'token' },
  description: 'administrator login',
  text: 'Sign in as the administrator',
  expected: 'The sign-in is accepted.',
};
const ADMIN_BEARER = { authorization: 'Bearer {{adminToken}}' };

/** A request with no sign-in at all: the application must ask for one (401) and show nothing. */
function notSignedIn(method: Method, path: string, text: string, body?: unknown): Step {
  return {
    action: 'request', method, url: `{{api}}${path}`,
    ...(body !== undefined ? { body } : {}),
    expected_status: 401,
    expect_json: [
      { path: 'error.code', equals: 'unauthorized' },
      { path: 'error.message', equals: 'Authentication required' },
      { path: 'data', exists: false },
    ],
    description: `${method} ${path} with no sign-in: 401 unauthorized "Authentication required"`,
    text,
    expected: 'The application refuses — sign-in required (401) — and shows nothing.',
  };
}

/** A request by the signed-in operator that only an administrator may make: refused (403) with the route's own reason. */
function operatorRefused(method: Method, path: string, reason: string, text: string, body?: unknown): Step {
  return {
    action: 'request', method, url: `{{api}}${path}`, headers: BEARER,
    ...(body !== undefined ? { body } : {}),
    expected_status: 403,
    expect_json: [
      { path: 'error.code', equals: 'forbidden' },
      { path: 'error.message', equals: reason },
      { path: 'data', exists: false },
    ],
    description: `${method} ${path} as the operator: 403 forbidden "${reason}"`,
    text,
    expected: `The application refuses — not allowed (403) — and gives the reason "${reason}".`,
  };
}

type Refusal = {
  /** Exact error.message. */
  message: string;
  /** error.fields entries the route sets, by field name (names without a dot only). */
  fields?: Record<string, string>;
  /** Text the answer must contain (for field names that carry a dot). */
  contains?: string;
  /** error.code when it is not the usual validation_failed. */
  code?: string;
  testData?: string;
};

/** Input an allowed caller sends that the route must turn away (422) with its own message, before anything is saved. */
function inputRefused(who: 'operator' | 'administrator', method: Method, path: string, body: unknown, refusal: Refusal, text: string): Step {
  return {
    action: 'request', method, url: `{{api}}${path}`, headers: who === 'operator' ? BEARER : ADMIN_BEARER, body,
    expected_status: 422,
    expect_json: [
      { path: 'error.code', equals: refusal.code ?? 'validation_failed' },
      { path: 'error.message', equals: refusal.message },
      ...Object.entries(refusal.fields ?? {}).map(([field, why]) => ({ path: `error.fields.${field}`, equals: why })),
    ],
    ...(refusal.contains ? { expected_body_contains: refusal.contains } : {}),
    description: `${method} ${path} as the ${who}: 422 "${refusal.message}"`,
    text,
    expected: `The application rejects the input (422) and says: "${refusal.message}".`,
    ...(refusal.testData ? { testData: refusal.testData } : {}),
  };
}

const READS_ONLY: CaseDef['dataProfile'] = {
  profile: 'none (read-only)',
  data: 'No input data: the same read is made by each kind of caller.',
  source: 'n/a',
};
const REFUSED_WRITES: CaseDef['dataProfile'] = {
  profile: 'negative-access',
  data: 'Reads, and writes that carry an empty body or a made-up reference, so nothing could be saved even by mistake.',
  source: 'Hand-crafted; references are unique to the run.',
};
const BAD_INPUT: CaseDef['dataProfile'] = {
  profile: 'invalid-input',
  data: 'Deliberately incomplete, mistyped or oversized input; names carry a tag unique to the run.',
  source: 'Hand-crafted; generated at run time where a name is needed.',
};

const GATE_FAILURE =
  'The operator the run was lent holds an administrator role (it must be an ordinary account), or the route lost its permission check. The second is a real exposure in the application, not a test fault.';
const INPUT_FAILURE =
  'The application changed the wording of a refusal, or stopped checking the input before saving. Compare the message in the run transcript with the product source named in the description.';

const NO_REASON = 'Missing permission admin:tenant';
const NO_ROLE_ADMIN = 'Missing permission access-profiles:manage';
const NO_USER_ADMIN = 'Missing permission users:write';
const NO_KEYS = 'Missing permission security:manage';
const NO_LIST_BOXES = 'List boxes need the Manage tenant configuration permission (admin:tenant).';
const NO_PLATFORM = 'Missing permission platform:admin (platform operators only)';
const BAD_LIMIT = 'User limit must be a whole number from 1 to 10000.';

/** A reference that never exists: unique to the run, and named so a reader sees it is made up. */
const NO_SUCH_USER = `${TENANT}/users/no-such-user-{{rand}}`;
const PROBE_NAME = 'TE permission probe {{rand}}';
/** A connection that never exists, so nothing can be sent to a saved system. */
const NO_SUCH_CONNECTION = '/api/v1/external-systems/no-such-connection-{{rand}}';
/** Never accepted as settings, so a lost guard answers 422 instead of saving defaults over the real ones. */
const REJECTED_SETTINGS = { value: { testhubBase: 'not-a-url' } };
/** Every stored integration setting; the PATCH replaces them all. */
const INTEGRATION_FIELDS = ['testhubBase', 'appBase', 'inboundPath', 'testhubSendPath', 'testhubToAppPath', 'systemsPath'];
/** 513 characters: one more than a screen event field may carry (modules/guiEventInput.ts, fieldChars 512). */
const LABEL_513 = 'x'.repeat(513);
/** 201 characters: one more than a screen event name may have (modules/guiEventInput.ts, codeChars 200). */
const CODE_201 = `gui.${'x'.repeat(197)}`;
/** 11 entries: one more than a setup block may list (modules/caseSetup.ts, MAX_SETUP_LIST 10). */
const ELEVEN_DATASETS = Array.from({ length: 11 }, (_, i) => ({ datasetId: `te-permission-probe-${i + 1}` }));

const C: CaseDef[] = [
  /* ---------------------------------------------------------------------------------------------------------------- */
  /* By role                                                                                                           */
  /* ---------------------------------------------------------------------------------------------------------------- */
  {
    key: 'SB-FN-PERM-AUDIT-TRAIL-ADMINISTRATOR-ONLY',
    name: 'The audit trail is shown to the administrator and to nobody else',
    objective:
      'Ask for the audit trail (the record of who did what) without signing in, as an ordinary operator and as the administrator. Confirm only the administrator is shown entries, so the record of other people\'s actions is not open to everyone who holds an account.',
    description:
      'GET {{api}}/api/v1/audit?pageSize=1 three ways. No session: 401 unauthorized "Authentication required" (deny-by-default hook in app.ts). Lane operator: 403 forbidden "Missing permission admin:tenant" (modules/registerAudit.ts; admin:tenant is administrator-only in modules/accessCatalogue.ts and kernel/policy.ts). Administrator: 200 with at least one entry (every sign-in writes a session.login row, modules/identity.ts), pageSize 1 and a total (modules/auditSearch.ts). Read-only.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'The application is running; an ordinary operator and the administrator can both sign in.',
    steps: [
      notSignedIn('GET', '/api/v1/audit?pageSize=1', 'Ask for the audit trail without signing in'),
      OPERATOR_LOGIN,
      operatorRefused('GET', '/api/v1/audit?pageSize=1', NO_REASON, 'Ask for the audit trail as the operator'),
      ADMIN_LOGIN,
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/audit?pageSize=1', headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [
          { path: 'data', min_length: 1 },
          { path: 'data.0.action', exists: true },
          { path: 'pageSize', equals: 1 },
          { path: 'total', min: 1 },
        ],
        description: 'GET /api/v1/audit?pageSize=1 as the administrator: 200 with one entry and the total',
        text: 'Ask for the audit trail as the administrator, one entry at a time',
        expected: 'The application answers (200) with one entry that names an action, and says how many entries there are in all.',
      },
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'access-control', 'audit', 'auth-required', 'negative', 'owasp-api5'],
    dataProfile: READS_ONLY,
    expected: 'No sign-in: refused, sign-in required. Operator: refused, not allowed. Administrator: shown the audit trail.',
    owner: 'Quality control team',
    component: 'Audit trail',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: GATE_FAILURE,
  },
  {
    key: 'SB-FN-PERM-APP-SETTINGS-OPERATOR-REFUSED',
    name: 'An ordinary operator cannot read or change the application settings',
    objective:
      'Sign in as an ordinary operator and try to read the application settings, save one, change one and change the largest file size the schema import accepts. Confirm every attempt is refused while the one figure the import screen needs stays readable, and that the administrator can still read the settings.',
    description:
      'As the lane operator: GET /api/v1/settings, POST /api/v1/settings {} , PATCH /api/v1/settings/chrome {} (modules/consoleSettings.ts) and PUT /api/v1/settings/import-schema {} (modules/registerIsoCatalog.ts) each answer 403 forbidden "Missing permission admin:tenant". The bodies are empty, and the key "chrome" and an empty size are refused by those routes anyway, so nothing could be saved even without the check. GET /api/v1/settings/import-schema stays open to any session (the Import schema screen reads its size limit): 200 with data.maxFileSizeBytes. As the administrator GET /api/v1/settings answers 200 with a data list.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running; an ordinary operator and the administrator can both sign in.',
    steps: [
      OPERATOR_LOGIN,
      operatorRefused('GET', '/api/v1/settings', NO_REASON, 'Ask for the application settings as the operator'),
      operatorRefused('POST', '/api/v1/settings', NO_REASON, 'Try to save application settings as the operator', {}),
      operatorRefused('PATCH', '/api/v1/settings/chrome', NO_REASON, 'Try to change one named setting as the operator', {}),
      operatorRefused('PUT', '/api/v1/settings/import-schema', NO_REASON, 'Try to change the largest file size the schema import accepts, as the operator', {}),
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/settings/import-schema', headers: BEARER,
        expected_status: 200,
        expect_json: [{ path: 'data.maxFileSizeBytes', min: 1 }],
        description: 'GET /api/v1/settings/import-schema as the operator: 200 with the size limit (deliberately open to any session)',
        text: 'Read the largest file size the schema import accepts, as the operator',
        expected: 'The application answers (200) with the size limit: this one figure is open to every signed-in person because the import screen shows it.',
      },
      ADMIN_LOGIN,
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/settings', headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [{ path: 'data', exists: true }, { path: 'error', exists: false }],
        description: 'GET /api/v1/settings as the administrator: 200 with the settings list',
        text: 'Ask for the application settings as the administrator',
        expected: 'The application answers (200) with the list of settings.',
      },
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'access-control', 'configuration', 'auth-required', 'negative', 'owasp-api5'],
    dataProfile: REFUSED_WRITES,
    expected: 'The operator is refused on every read and change of the settings, can still read the import size limit, and the administrator reads the settings.',
    owner: 'Quality control team',
    component: 'Configuration',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: GATE_FAILURE,
  },
  {
    key: 'SB-FN-PERM-USER-CHANGES-OPERATOR-REFUSED',
    name: 'An ordinary operator cannot create, change, sign out or remove users',
    objective:
      'Sign in as an ordinary operator and try each thing only an administrator may do to user accounts: create a user, change how many users are allowed, reset a password, sign someone out everywhere, and remove a user. Confirm every attempt is refused with the reason, so an ordinary account cannot add accounts, change them or lock other people out.',
    description:
      'As the lane operator, each call answers 403 forbidden before the route looks at its input (callerContext in modules/registerTenantAdmin.ts; requireAuth + assertPermission in app.ts for the older route): POST /api/v1/admin/tenants/tenant_default/users {} and PATCH …/user-limit {maxUsers:0} and POST …/users/<made-up>/sessions/revoke and DELETE …/users/<made-up> give "Missing permission users:write"; POST …/users/<made-up>/password-reset gives "Only administrators can reset passwords (users:reset-password)"; POST /api/v1/admin/users {} gives "Missing permission users:write"; GET /api/v1/admin/tenants gives "Only administrators can open user administration". Bodies are empty or invalid and the user reference does not exist, so no account could be created or changed.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'The application is running; an ordinary operator can sign in.',
    steps: [
      OPERATOR_LOGIN,
      operatorRefused('POST', `${TENANT}/users`, NO_USER_ADMIN, 'Try to create a user as the operator', {}),
      operatorRefused('PATCH', `${TENANT}/user-limit`, NO_USER_ADMIN, 'Try to change how many users are allowed, as the operator', { maxUsers: 0 }),
      operatorRefused('POST', `${NO_SUCH_USER}/password-reset`, 'Only administrators can reset passwords (users:reset-password)', 'Try to reset another person\'s password as the operator', {}),
      operatorRefused('POST', `${NO_SUCH_USER}/sessions/revoke`, NO_USER_ADMIN, 'Try to sign another person out everywhere, as the operator', {}),
      operatorRefused('DELETE', NO_SUCH_USER, NO_USER_ADMIN, 'Try to remove a user as the operator'),
      operatorRefused('POST', '/api/v1/admin/users', NO_USER_ADMIN, 'Try to create a user through the older user route, as the operator', {}),
      operatorRefused('GET', '/api/v1/admin/tenants', 'Only administrators can open user administration', 'Try to open user administration as the operator'),
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'access-control', 'users', 'auth-required', 'negative', 'owasp-api5'],
    dataProfile: REFUSED_WRITES,
    expected: 'All seven attempts are refused as not allowed, each with the reason the application gives; no account is created or changed.',
    owner: 'Quality control team',
    component: 'User administration',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: GATE_FAILURE,
  },
  {
    key: 'SB-FN-PERM-ROLE-CHANGES-OPERATOR-REFUSED',
    name: 'An ordinary operator cannot see or change user roles',
    objective:
      'Sign in as an ordinary operator and try to list the user roles, see which permissions exist, create a role, change one and remove one. Confirm every attempt is refused, so nobody can hand themselves more rights, and that the administrator is still shown the roles.',
    description:
      'As the lane operator each call answers 403 forbidden "Missing permission access-profiles:manage": GET /api/v1/admin/tenants/tenant_default/roles, GET …/permissions, POST …/roles {}, PATCH and DELETE …/roles/<made-up> (modules/registerTenantAdmin.ts), GET and POST /api/v1/admin/functional-access-profiles and GET /api/v1/admin/data-access-profiles (app.ts, assertPermission). Bodies are empty and the role reference does not exist. As the administrator GET …/roles answers 200 with at least one role and capabilities.manageRoles true.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'The application is running; an ordinary operator and the administrator can both sign in.',
    steps: [
      OPERATOR_LOGIN,
      operatorRefused('GET', `${TENANT}/roles`, NO_ROLE_ADMIN, 'Ask for the list of user roles as the operator'),
      operatorRefused('GET', `${TENANT}/permissions`, NO_ROLE_ADMIN, 'Ask which permissions a role can carry, as the operator'),
      operatorRefused('POST', `${TENANT}/roles`, NO_ROLE_ADMIN, 'Try to create a role as the operator', {}),
      operatorRefused('PATCH', `${TENANT}/roles/no-such-role-{{rand}}`, NO_ROLE_ADMIN, 'Try to change a role as the operator', {}),
      operatorRefused('DELETE', `${TENANT}/roles/no-such-role-{{rand}}`, NO_ROLE_ADMIN, 'Try to remove a role as the operator'),
      operatorRefused('GET', '/api/v1/admin/functional-access-profiles', NO_ROLE_ADMIN, 'Ask for the roles through the older route, as the operator'),
      operatorRefused('POST', '/api/v1/admin/functional-access-profiles', NO_ROLE_ADMIN, 'Try to create a role through the older route, as the operator', {}),
      operatorRefused('GET', '/api/v1/admin/data-access-profiles', NO_ROLE_ADMIN, 'Ask for the data access profiles (which records each role may see) as the operator'),
      ADMIN_LOGIN,
      {
        action: 'request', method: 'GET', url: `{{api}}${TENANT}/roles`, headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.name', exists: true }, { path: 'capabilities.manageRoles', equals: true }],
        description: 'GET /api/v1/admin/tenants/tenant_default/roles as the administrator: 200 with the roles',
        text: 'Ask for the list of user roles as the administrator',
        expected: 'The application answers (200) with at least one role and confirms the administrator may manage roles.',
      },
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'access-control', 'roles', 'auth-required', 'negative', 'owasp-api5'],
    dataProfile: REFUSED_WRITES,
    expected: 'The operator is refused on all eight attempts; the administrator is shown the roles.',
    owner: 'Quality control team',
    component: 'User roles',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: GATE_FAILURE,
  },
  {
    key: 'SB-FN-PERM-ENCRYPTION-SETTINGS-BY-ROLE',
    name: 'Encryption settings and protected records are for the administrator only',
    objective:
      'Ask how the application protects sensitive data (its encryption status, rules and protected records) without signing in, as an ordinary operator and as the administrator, and try to change those settings as the operator. Confirm only the administrator gets an answer, because these screens show how secrets are kept.',
    description:
      'security/registerSecurity.ts (securityAdmin: a session, then security:manage). No session: GET /api/v1/security/status answers 401. Lane operator: GET /api/v1/security/status, GET /api/v1/security/policies, GET /api/v1/security/records, PATCH /api/v1/security/encryption {} and PUT /api/v1/security/policies {} each answer 403 forbidden "Missing permission security:manage" (an empty body changes no encryption setting, and an empty policy list is refused by the service, so nothing could change). Administrator: GET /api/v1/security/status answers 200 with config, coverage and health.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'The application is running; an ordinary operator and the administrator can both sign in.',
    steps: [
      notSignedIn('GET', '/api/v1/security/status', 'Ask for the encryption status without signing in'),
      OPERATOR_LOGIN,
      operatorRefused('GET', '/api/v1/security/status', NO_KEYS, 'Ask for the encryption status as the operator'),
      operatorRefused('GET', '/api/v1/security/policies', NO_KEYS, 'Ask for the encryption rules as the operator'),
      operatorRefused('GET', '/api/v1/security/records', NO_KEYS, 'Ask for the list of protected records as the operator'),
      operatorRefused('PATCH', '/api/v1/security/encryption', NO_KEYS, 'Try to change the encryption settings as the operator', {}),
      operatorRefused('PUT', '/api/v1/security/policies', NO_KEYS, 'Try to replace the encryption rules as the operator', {}),
      ADMIN_LOGIN,
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/security/status', headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [{ path: 'config', exists: true }, { path: 'coverage', exists: true }, { path: 'health', exists: true }],
        description: 'GET /api/v1/security/status as the administrator: 200 with config, coverage and health',
        text: 'Ask for the encryption status as the administrator',
        expected: 'The application answers (200) with its encryption settings, how much data they cover and the health of the key store.',
      },
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'access-control', 'encryption', 'auth-required', 'negative', 'owasp-api5'],
    dataProfile: REFUSED_WRITES,
    expected: 'No sign-in: refused, sign-in required. Operator: refused on every read and change. Administrator: shown the encryption status.',
    owner: 'Quality control team',
    component: 'Encryption',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: GATE_FAILURE,
  },
  {
    key: 'SB-FN-PERM-EVENT-RECORDS-BY-ROLE',
    name: 'The recorded application events can be read and exported by the administrator only',
    objective:
      'Ask for the recorded application events (which name people, the network address they came from and the browser they used) and for the switches that decide what is recorded: without signing in, as an ordinary operator and as the administrator. Confirm only the administrator gets them, and that an operator cannot switch recording off.',
    description:
      'modules/registerEventRoutes.ts (configAdmin: a session, then admin:tenant; the export was once open to anyone). No session: GET /api/v1/events/export answers 401. Lane operator: GET /api/v1/events/export, GET /api/v1/events?limit=1, GET /api/v1/events/catalog, GET /api/v1/events/framework, GET /api/v1/events/headers and PATCH /api/v1/events/framework {} each answer 403 forbidden "Missing permission admin:tenant" (the empty body names no switch). Administrator: GET /api/v1/events/framework answers 200 with enabled and formats.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'The application is running; an ordinary operator and the administrator can both sign in.',
    steps: [
      notSignedIn('GET', '/api/v1/events/export', 'Ask for an export of the recorded events without signing in'),
      OPERATOR_LOGIN,
      operatorRefused('GET', '/api/v1/events/export', NO_REASON, 'Ask for an export of the recorded events as the operator'),
      operatorRefused('GET', '/api/v1/events?limit=1', NO_REASON, 'Ask for the latest recorded event as the operator'),
      operatorRefused('GET', '/api/v1/events/catalog', NO_REASON, 'Ask for the list of event kinds as the operator'),
      operatorRefused('GET', '/api/v1/events/framework', NO_REASON, 'Ask which events are switched on, as the operator'),
      operatorRefused('GET', '/api/v1/events/headers', NO_REASON, 'Ask which request details are recorded with each event, as the operator'),
      operatorRefused('PATCH', '/api/v1/events/framework', NO_REASON, 'Try to change which events are recorded, as the operator', {}),
      ADMIN_LOGIN,
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/events/framework', headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [{ path: 'enabled', exists: true }, { path: 'formats', exists: true }, { path: 'error', exists: false }],
        description: 'GET /api/v1/events/framework as the administrator: 200 with the switches',
        text: 'Ask which events are switched on, as the administrator',
        expected: 'The application answers (200) with the recording switch and the formats events are written in.',
      },
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'access-control', 'events', 'auth-required', 'negative', 'owasp-api5'],
    dataProfile: REFUSED_WRITES,
    expected: 'No sign-in: refused, sign-in required. Operator: refused on every read and on the change. Administrator: shown the event switches.',
    owner: 'Quality control team',
    component: 'Application events',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: GATE_FAILURE,
  },
  {
    key: 'SB-FN-PERM-LIST-BOXES-BY-ROLE',
    name: 'An operator can read the Source format list but only the administrator manages list boxes',
    objective:
      'Ask for the list boxes (the choices offered in drop-down lists) as an ordinary operator and as the administrator. Confirm the operator may open the "Source format" list on its own, because the schema import screen needs it, but is refused the overview of all lists and any change, and that the administrator sees the overview but still cannot add an empty choice.',
    description:
      'modules/registerListBoxes.ts. Lane operator: GET /api/v1/list-boxes answers 403 forbidden "List boxes need the Manage tenant configuration permission (admin:tenant)."; GET /api/v1/list-boxes/sourceFormat (reader: any session; sourceFormat is the only list box defined in modules/listBoxes.ts LIST_BOXES, and an empty list is reseeded with its defaults on read) answers 200 with data.key sourceFormat, data.name "Source format" and its items; POST /api/v1/list-boxes/sourceFormat/items {} and DELETE …/items/<made-up> answer the same 403. Administrator: GET /api/v1/list-boxes answers 200 including sourceFormat; POST …/sourceFormat/items {} answers 422 validation_failed "Check the highlighted fields." with fields label and value "required" (normaliseNewItem), so nothing is added.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application is running; an ordinary operator and the administrator can both sign in.',
    steps: [
      OPERATOR_LOGIN,
      operatorRefused('GET', '/api/v1/list-boxes', NO_LIST_BOXES, 'Ask for the overview of all list boxes as the operator'),
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/list-boxes/sourceFormat', headers: BEARER,
        expected_status: 200,
        expect_json: [{ path: 'data.key', equals: 'sourceFormat' }, { path: 'data.name', equals: 'Source format' }, { path: 'data.items', min_length: 1 }],
        description: 'GET /api/v1/list-boxes/sourceFormat as the operator: 200 (one named list is open to any session)',
        text: 'Read the "Source format" list as the operator',
        expected: 'The application answers (200) with the "Source format" list and its choices.',
      },
      operatorRefused('POST', '/api/v1/list-boxes/sourceFormat/items', NO_LIST_BOXES, 'Try to add a choice to the "Source format" list as the operator', {}),
      operatorRefused('DELETE', '/api/v1/list-boxes/sourceFormat/items/no-such-item-{{rand}}', NO_LIST_BOXES, 'Try to remove a choice from the list as the operator'),
      ADMIN_LOGIN,
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/list-boxes', headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', some: { key: 'sourceFormat' } }],
        description: 'GET /api/v1/list-boxes as the administrator: 200 with the overview of every list',
        text: 'Ask for the overview of all list boxes as the administrator',
        expected: 'The application answers (200) with the lists, the "Source format" list among them.',
      },
      inputRefused('administrator', 'POST', '/api/v1/list-boxes/sourceFormat/items', {},
        { message: 'Check the highlighted fields.', fields: { label: 'required', value: 'required' }, testData: 'An empty item: no label and no value.' },
        'Try to add an empty choice to the "Source format" list as the administrator'),
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'access-control', 'list-boxes', 'auth-required', 'negative'],
    dataProfile: REFUSED_WRITES,
    expected: 'The operator reads the "Source format" list and is refused the overview and every change; the administrator sees the overview and an empty choice is rejected.',
    owner: 'Quality control team',
    component: 'List boxes',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: GATE_FAILURE,
  },
  {
    key: 'SB-FN-PERM-TENANT-REGISTRY-REFUSAL-RECORDED',
    name: 'An operator is refused the registry of tenants and the attempt is written to the audit trail',
    objective:
      'Sign in as an ordinary operator and try to list every tenant of the installation and to add one. Confirm both attempts are refused, and that the administrator then finds the refused attempt in the audit trail under the operator\'s name, so a try at reaching every customer\'s space never goes unnoticed.',
    description:
      'modules/registerSpecPersist.ts + modules/platformGuard.ts (requirePlatformAdmin): as the lane operator GET /api/v1/platform/tenants and POST /api/v1/platform/tenants {} answer 403 forbidden "Missing permission platform:admin (platform operators only)", and before the refusal a row is written to audit_events with action platform.tenants.denied and outcome denied. The case reads the application clock first (GET /api/v1/ux/clock, epochMs), then as the administrator reads GET /api/v1/audit?action=platform.tenants.denied&actorUserId=<the operator>&pageSize=20 and requires one row with that action, outcome denied, the operator as actor and created_at at or after the clock reading. The audit trail has no delete route: the rows stay, as designed.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'The application is running; an ordinary operator and the administrator can both sign in.',
    steps: [
      OPERATOR_LOGIN,
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/ux/clock', headers: BEARER,
        expected_status: 200,
        expect_json: [{ path: 'epochMs', min: 1 }],
        save: { refusedSince: 'epochMs' },
        description: 'read the application clock (lower time bound for the audit search)',
        text: 'Note the application\'s current time, so that only attempts recorded from now on count',
        expected: 'The application reports its current time.',
      },
      operatorRefused('GET', '/api/v1/platform/tenants', NO_PLATFORM, 'Ask for the list of every tenant as the operator'),
      operatorRefused('POST', '/api/v1/platform/tenants', NO_PLATFORM, 'Try to add a tenant as the operator', {}),
      ADMIN_LOGIN,
      {
        action: 'request', method: 'GET',
        url: '{{api}}/api/v1/audit?action=platform.tenants.denied&actorUserId={{operatorUserId}}&pageSize=20',
        headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [
          { path: 'data', min_length: 1 },
          { path: 'data', some: { action: 'platform.tenants.denied', outcome: 'denied', actor_user_id: '{{operatorUserId}}', created_at: { at_or_after: '{{refusedSince}}' } } },
        ],
        description: 'GET /api/v1/audit filtered to platform.tenants.denied by this operator: one row recorded during this run',
        text: 'As the administrator, look in the audit trail for refused attempts on the tenant registry made by this operator',
        expected: 'The audit trail holds an entry marked "denied" for this operator, recorded during this test.',
        testData: 'The operator\'s own account reference and the time noted at the start.',
      },
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'access-control', 'audit', 'tenants', 'auth-required', 'negative', 'owasp-api5'],
    dataProfile: {
      profile: 'negative-access',
      data: 'Two refused requests (one read, one with an empty body) and one read of the audit trail. The refusals add audit entries, which the application keeps by design.',
      source: 'Hand-crafted.',
    },
    expected: 'Both attempts are refused as not allowed, and the audit trail shows the refusal against the operator.',
    owner: 'Quality control team',
    component: 'Audit trail',
    estimatedDuration: 'Under 1m',
    commonFailureCauses:
      'The operator the run was lent holds an administrator role, the tenant registry lost its check (a real exposure), or the refusal is no longer written to the audit trail (a real loss of evidence).',
  },
  {
    key: 'SB-FN-PERM-ADMIN-ONLY-TOOLS-OPERATOR-REFUSED',
    name: 'An ordinary operator cannot open the Terms of Use, test coverage, agent desk, quota or naming tools',
    objective:
      'Sign in as an ordinary operator and try the tools kept for the administrator: the Terms of Use versions, the test coverage register, the summary of the Agent Control Desk, the tenant quotas and the naming rules. Confirm each one refuses and names the right that is missing, and that the Terms of Use versions also refuse a visitor who is not signed in.',
    description:
      'No session: GET /api/v1/legal/terms answers 401 (only /legal/terms/active and /accept are public, kernel/publicRoutes.ts). Lane operator, each 403 forbidden: GET /api/v1/legal/terms "Missing permission legal:read", POST /api/v1/legal/terms {} and PATCH /api/v1/legal/settings {} "Missing permission legal:write" (modules/registerLegalTerms.ts); GET /api/v1/test-coverage/repos "Missing permission tcg:read" and POST {} "Missing permission tcg:write" (modules/registerTestCoverage.ts); GET /api/v1/business-domain/summary "Missing permission bizdomain:read" (modules/registerBusinessDomainEngine.ts); GET /api/v1/tenant/quotas (modules/registerTenantQuotas.ts) and GET /api/v1/naming-conventions (modules/liveConsole.ts) "Missing permission admin:tenant". The three bodies are empty, which those routes would refuse anyway (createDraft: "The terms need a title and text of a sensible length."; writeTermsRequired: "termsRequired must be true or false"; tcgStore.ts normalizeRepoInput: name required).',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running; an ordinary operator can sign in.',
    steps: [
      notSignedIn('GET', '/api/v1/legal/terms', 'Ask for the Terms of Use versions without signing in'),
      OPERATOR_LOGIN,
      operatorRefused('GET', '/api/v1/legal/terms', 'Missing permission legal:read', 'Ask for the Terms of Use versions as the operator'),
      operatorRefused('POST', '/api/v1/legal/terms', 'Missing permission legal:write', 'Try to write a new version of the Terms of Use as the operator', {}),
      operatorRefused('PATCH', '/api/v1/legal/settings', 'Missing permission legal:write', 'Try to change whether the Terms of Use must be accepted, as the operator', {}),
      operatorRefused('GET', '/api/v1/test-coverage/repos', 'Missing permission tcg:read', 'Ask for the test coverage register as the operator'),
      operatorRefused('POST', '/api/v1/test-coverage/repos', 'Missing permission tcg:write', 'Try to register a repository for coverage as the operator', {}),
      operatorRefused('GET', '/api/v1/business-domain/summary', 'Missing permission bizdomain:read', 'Ask for the summary of the Agent Control Desk (the business-domain agents) as the operator'),
      operatorRefused('GET', '/api/v1/tenant/quotas', NO_REASON, 'Ask for the tenant quotas as the operator'),
      operatorRefused('GET', '/api/v1/naming-conventions', NO_REASON, 'Ask for the naming rules as the operator'),
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'access-control', 'configuration', 'auth-required', 'negative', 'owasp-api5'],
    dataProfile: REFUSED_WRITES,
    expected: 'The visitor is asked to sign in, and the operator is refused on all eight attempts, each with the name of the missing right.',
    owner: 'Quality control team',
    component: 'Configuration',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: GATE_FAILURE,
  },

  /* ---------------------------------------------------------------------------------------------------------------- */
  /* Refused input                                                                                                     */
  /* ---------------------------------------------------------------------------------------------------------------- */
  {
    key: 'SB-FN-PERM-NEW-USER-INPUT-REFUSED',
    name: 'The administrator cannot create a user from an incomplete or malformed form',
    objective:
      'As the administrator, try to create a user first with an empty form and then with a badly formed user name, a wrong e-mail address and a password that is too short. Confirm each try is turned away with every faulty field named, so no half-made account takes up a user seat.',
    description:
      'POST /api/v1/admin/tenants/tenant_default/users as the administrator (modules/tenantAdmin.ts createTenantUser checks every field before it touches the database). Body {}: 422 validation_failed "Check the highlighted fields" with error.fields username, displayName, email, password, securityQuestion and securityAnswer all "required". Body with a user name containing spaces, the e-mail "not-an-address" and a 5-character password (the minimum is 12, kernel/passwordPolicy.ts): 422 with fields username "format", email "format", password "minLength". No user is created, so there is nothing to remove.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running; the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      inputRefused('administrator', 'POST', `${TENANT}/users`, {},
        {
          message: 'Check the highlighted fields',
          fields: { username: 'required', displayName: 'required', email: 'required', password: 'required', securityQuestion: 'required', securityAnswer: 'required' },
          testData: 'An empty form.',
        },
        'Try to create a user with an empty form'),
      inputRefused('administrator', 'POST', `${TENANT}/users`,
        { username: 'te perm {{rand}}', displayName: PROBE_NAME, email: 'not-an-address', password: 'short', securityQuestion: 'Which test is this?', securityAnswer: 'permission probe' },
        {
          message: 'Check the highlighted fields',
          fields: { username: 'format', email: 'format', password: 'minLength' },
          testData: 'A user name with spaces in it, an e-mail address with no @ sign, and a 5-character password.',
        },
        'Try to create a user with a badly formed user name, a wrong e-mail address and a password that is too short'),
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'validation', 'users', 'auth-required', 'negative'],
    dataProfile: BAD_INPUT,
    expected: 'Both forms are rejected with every faulty field named; no user is created.',
    owner: 'Quality control team',
    component: 'User administration',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: INPUT_FAILURE,
  },
  {
    key: 'SB-FN-PERM-NEW-ROLE-INPUT-REFUSED',
    name: 'A role cannot be created without a name, with unknown permissions or with every permission at once',
    objective:
      'As the administrator, try to create a user role with no name, with a permission that does not exist, with the catch-all "everything" permission and with no permission at all. Confirm each try is turned away with the reason and no such role appears afterwards, so rights can only be granted from the known list.',
    description:
      'POST /api/v1/admin/tenants/tenant_default/roles as the administrator (modules/tenantAdmin.ts createTenantRole; modules/accessCatalogue.ts checkPermissions never accepts the wildcard). {} → 422 "Give the role a name" (fields.name required). {name, permissions:["fly:to-the-moon"]} → 422 "Unknown permission: fly:to-the-moon" (fields.permissions unknown). {name, permissions:["*"]} → 422 "Unknown permission: *". {name, permissions:[]} → 422 "Choose at least one permission" (fields.permissions required). Then GET …/roles answers 200 and does not contain the probe name.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running; the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      inputRefused('administrator', 'POST', `${TENANT}/roles`, {},
        { message: 'Give the role a name', fields: { name: 'required' }, testData: 'An empty form.' },
        'Try to create a role with no name'),
      inputRefused('administrator', 'POST', `${TENANT}/roles`, { name: PROBE_NAME, permissions: ['fly:to-the-moon'] },
        { message: 'Unknown permission: fly:to-the-moon', fields: { permissions: 'unknown' }, testData: 'A role name unique to this run and the made-up permission "fly:to-the-moon".' },
        'Try to create a role that carries a permission which does not exist'),
      inputRefused('administrator', 'POST', `${TENANT}/roles`, { name: PROBE_NAME, permissions: ['*'] },
        { message: 'Unknown permission: *', fields: { permissions: 'unknown' }, testData: 'A role name unique to this run and the catch-all permission "*".' },
        'Try to create a role that carries the catch-all "everything" permission'),
      inputRefused('administrator', 'POST', `${TENANT}/roles`, { name: PROBE_NAME, permissions: [] },
        { message: 'Choose at least one permission', fields: { permissions: 'required' }, testData: 'A role name unique to this run and an empty list of permissions.' },
        'Try to create a role that carries no permission at all'),
      {
        action: 'request', method: 'GET', url: `{{api}}${TENANT}/roles`, headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [{ path: 'data', min_length: 1 }],
        expected_body_not_contains: PROBE_NAME,
        description: 'GET /api/v1/admin/tenants/tenant_default/roles: 200 and the probe role is not listed',
        text: 'List the user roles',
        expected: 'The application answers (200) with the roles, and none of them carries the name used in this test.',
      },
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'validation', 'roles', 'auth-required', 'negative'],
    dataProfile: BAD_INPUT,
    expected: 'All four forms are rejected with their reason, and no role with the test name exists.',
    owner: 'Quality control team',
    component: 'User roles',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: INPUT_FAILURE,
  },
  {
    key: 'SB-FN-PERM-USER-RULES-INPUT-REFUSED',
    name: 'The user limit and the sign-up rules refuse values that make no sense',
    objective:
      'As the administrator, try to set the number of allowed users to zero, to a negative number and to a fraction, then try to save a contact address that is not an e-mail address and a start menu that is not a list or names a screen that does not exist. Confirm every value is turned away and the stored limit and contact address are still sensible afterwards.',
    description:
      'modules/registerTenantAdmin.ts + modules/tenantAdmin.ts. PATCH /api/v1/admin/tenants/tenant_default/user-limit with maxUsers 0, -1 and 2.5 each answer 422 validation_failed "User limit must be a whole number from 1 to 10000." (fields.maxUsers format); each of these would also be refused by the below-current-usage check, so the limit cannot move. GET …/user-limit afterwards answers 200 with a whole maxUsers of at least 1 and used of at least 1. PATCH …/signup-settings {adminContactEmail:"not-an-address"} → 422 "Enter a valid contact email" (fields.adminContactEmail format); {defaultMenuItems:"overview"} → 422 "Menu items must be a list" (fields.menuItems format); {defaultMenuItems:["overview","no-such-screen"]} → 422 "Unknown menu item(s): no-such-screen" (fields.menuItems unknown). GET …/signup-settings then answers 200 with a contact address that contains @ and no trace of the made-up screen.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running; the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      inputRefused('administrator', 'PATCH', `${TENANT}/user-limit`, { maxUsers: 0 },
        { message: BAD_LIMIT, fields: { maxUsers: 'format' }, testData: 'A user limit of 0.' },
        'Try to set the number of allowed users to zero'),
      inputRefused('administrator', 'PATCH', `${TENANT}/user-limit`, { maxUsers: -1 },
        { message: BAD_LIMIT, fields: { maxUsers: 'format' }, testData: 'A user limit of -1.' },
        'Try to set the number of allowed users to a negative number'),
      inputRefused('administrator', 'PATCH', `${TENANT}/user-limit`, { maxUsers: 2.5 },
        { message: BAD_LIMIT, fields: { maxUsers: 'format' }, testData: 'A user limit of 2.5.' },
        'Try to set the number of allowed users to a fraction'),
      {
        action: 'request', method: 'GET', url: `{{api}}${TENANT}/user-limit`, headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [{ path: 'maxUsers', min: 1 }, { path: 'maxUsers', matches: '^[0-9]+$' }, { path: 'used', min: 1 }],
        description: 'GET /api/v1/admin/tenants/tenant_default/user-limit: 200 with a whole limit of at least 1',
        text: 'Read the user limit back',
        expected: 'The application answers (200) with a limit that is still a whole number of at least 1.',
      },
      inputRefused('administrator', 'PATCH', `${TENANT}/signup-settings`, { adminContactEmail: 'not-an-address' },
        { message: 'Enter a valid contact email', fields: { adminContactEmail: 'format' }, testData: 'The contact address "not-an-address".' },
        'Try to save a contact address that is not an e-mail address'),
      inputRefused('administrator', 'PATCH', `${TENANT}/signup-settings`, { defaultMenuItems: 'overview' },
        { message: 'Menu items must be a list', fields: { menuItems: 'format' }, testData: 'A start menu given as one word instead of a list.' },
        'Try to save a start menu that is not a list'),
      inputRefused('administrator', 'PATCH', `${TENANT}/signup-settings`, { defaultMenuItems: ['overview', 'no-such-screen'] },
        { message: 'Unknown menu item(s): no-such-screen', fields: { menuItems: 'unknown' }, testData: 'A start menu that lists the made-up screen "no-such-screen".' },
        'Try to save a start menu that names a screen which does not exist'),
      {
        action: 'request', method: 'GET', url: `{{api}}${TENANT}/signup-settings`, headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: [{ path: 'adminContactEmail', matches: '@' }, { path: 'defaultMenuItems', exists: true }, { path: 'allMenuKeys', min_length: 1 }],
        expected_body_not_contains: 'no-such-screen',
        description: 'GET /api/v1/admin/tenants/tenant_default/signup-settings: 200, contact address still an address, no made-up screen',
        text: 'Read the sign-up rules back',
        expected: 'The application answers (200): the contact address is still an e-mail address and the made-up screen is nowhere in the start menu.',
      },
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'validation', 'users', 'configuration', 'auth-required', 'negative'],
    dataProfile: BAD_INPUT,
    expected: 'All six values are rejected with their reason; the user limit and the contact address are unchanged in kind.',
    owner: 'Quality control team',
    component: 'User configuration',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: INPUT_FAILURE,
  },
  {
    key: 'SB-FN-PERM-USER-CHANGE-NEEDS-VERSION',
    name: 'A user cannot be changed or removed without saying which version was seen',
    objective:
      'As the administrator, try to change and to remove a user without saying which version of the account was on screen, try to set a personal menu without saying what it should be, and try to change an account that does not exist. Confirm each try is refused with its own clear reason, so two administrators cannot silently overwrite each other and an account that is not there is reported as not found rather than as a breakdown.',
    description:
      'modules/registerTenantAdmin.ts (ifMatch) + modules/tenantAdmin.ts, as the administrator on the made-up user no-such-user-<rand>. PATCH …/users/<id> and DELETE …/users/<id> with no If-Match header: 412 precondition_failed "If-Match is required". PATCH …/users/<id>/menu-keys {} : 422 validation_failed "menuKeys is required (an array of keys, or null to inherit the tenant default)" (fields.menuKeys required), checked before the header; with {menuKeys:null} and no If-Match: 412 "If-Match is required". PATCH …/users/<id> with an If-Match value: 404 not_found "User is not a member of this tenant" (readUser runs before the version comparison). Nothing exists to change, so nothing is changed.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application is running; the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      {
        action: 'request', method: 'PATCH', url: `{{api}}${NO_SUCH_USER}`, headers: ADMIN_BEARER, body: { displayName: PROBE_NAME },
        expected_status: 412,
        expect_json: [{ path: 'error.code', equals: 'precondition_failed' }, { path: 'error.message', equals: 'If-Match is required' }],
        description: 'PATCH …/users/<made-up> with no If-Match: 412 "If-Match is required"',
        text: 'Try to change a user without saying which version of the account was seen',
        expected: 'The application refuses because no version was named (412) and says: "If-Match is required".',
      },
      {
        action: 'request', method: 'DELETE', url: `{{api}}${NO_SUCH_USER}`, headers: ADMIN_BEARER,
        expected_status: 412,
        expect_json: [{ path: 'error.code', equals: 'precondition_failed' }, { path: 'error.message', equals: 'If-Match is required' }],
        description: 'DELETE …/users/<made-up> with no If-Match: 412 "If-Match is required"',
        text: 'Try to remove a user without saying which version of the account was seen',
        expected: 'The application refuses because no version was named (412) and says: "If-Match is required".',
      },
      inputRefused('administrator', 'PATCH', `${NO_SUCH_USER}/menu-keys`, {},
        { message: 'menuKeys is required (an array of keys, or null to inherit the tenant default)', fields: { menuKeys: 'required' }, testData: 'An empty form: the menu is not named at all.' },
        'Try to set a user\'s personal menu without saying what it should be'),
      {
        action: 'request', method: 'PATCH', url: `{{api}}${NO_SUCH_USER}/menu-keys`, headers: ADMIN_BEARER, body: { menuKeys: null },
        expected_status: 412,
        expect_json: [{ path: 'error.code', equals: 'precondition_failed' }, { path: 'error.message', equals: 'If-Match is required' }],
        description: 'PATCH …/users/<made-up>/menu-keys {menuKeys:null} with no If-Match: 412',
        text: 'Try to clear a user\'s personal menu without saying which version of the account was seen',
        expected: 'The application refuses because no version was named (412) and says: "If-Match is required".',
      },
      {
        action: 'request', method: 'PATCH', url: `{{api}}${NO_SUCH_USER}`, headers: { ...ADMIN_BEARER, 'if-match': '"te-permission-probe-{{rand}}"' }, body: { displayName: PROBE_NAME },
        expected_status: 404,
        expect_json: [{ path: 'error.code', equals: 'not_found' }, { path: 'error.message', equals: 'User is not a member of this tenant' }],
        description: 'PATCH …/users/<made-up> with an If-Match value: 404 "User is not a member of this tenant"',
        text: 'Try to change a user that does not exist, this time naming a version',
        expected: 'The application reports nothing is there (404) and says: "User is not a member of this tenant".',
        testData: 'A made-up user reference and a made-up version, both unique to this run.',
      },
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'validation', 'users', 'concurrency', 'auth-required', 'negative'],
    dataProfile: BAD_INPUT,
    expected: 'Each try is refused with its own reason: a missing version, a missing field, or a user that is not there.',
    owner: 'Quality control team',
    component: 'User administration',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: INPUT_FAILURE,
  },
  {
    key: 'SB-FN-PERM-SCREEN-EVENT-INPUT-REFUSED',
    name: 'A screen event with no name, an overlong name, a wrong outcome or oversized text is refused',
    objective:
      'As an ordinary operator, send the kind of note a web page sends when a button is pressed, but faulty: with no name, with a name longer than allowed, with an outcome that is not one of the three allowed, with plain text where the details belong, and with a label one character longer than allowed. Confirm each is turned away, so the event record cannot be filled with malformed or oversized entries.',
    description:
      'POST /api/v1/events/emit as the lane operator (modules/registerEventRoutes.ts → modules/guiEventInput.ts parseGuiEmit, which runs before anything is recorded). {} → 422 validation_failed "code is required" (fields.code required). {code:"gui."+197 letters (201 characters, the limit is codeChars 200)} → 422 "Only gui.* events can be emitted from the browser" with "at most 200 characters" in the answer. {code:"gui.te.permission.probe", outcome:"maybe"} → 422 "Event input is invalid" (fields.outcome "must be success, failure or info"). {code, payload:"not-an-object"} → 422 "Event input is invalid" (fields.payload "must be an object"). {code, context:{label:<513 characters>}} (label is one of the kept context keys; fieldChars 512) → 422 "Event input is too large" with "must be at most 512 characters" in the answer. A business code (biz.*) refused here is already covered by SB-INT-EVT-SCREEN-EVENT-APPEARS-IN-EVENT-LIST-FORGED-ONE-REFUSED.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'The application is running; an ordinary operator can sign in.',
    steps: [
      OPERATOR_LOGIN,
      inputRefused('operator', 'POST', '/api/v1/events/emit', {},
        { message: 'code is required', fields: { code: 'required' }, testData: 'An empty note.' },
        'Send a screen event with no name'),
      inputRefused('operator', 'POST', '/api/v1/events/emit', { code: CODE_201 },
        { message: 'Only gui.* events can be emitted from the browser', contains: 'at most 200 characters', testData: 'A screen event name of 201 characters, one more than is allowed.' },
        'Send a screen event whose name is one character longer than allowed'),
      inputRefused('operator', 'POST', '/api/v1/events/emit', { code: 'gui.te.permission.probe', outcome: 'maybe' },
        { message: 'Event input is invalid', fields: { outcome: 'must be success, failure or info' }, testData: 'The outcome "maybe".' },
        'Send a screen event whose outcome is not success, failure or info'),
      inputRefused('operator', 'POST', '/api/v1/events/emit', { code: 'gui.te.permission.probe', payload: 'not-an-object' },
        { message: 'Event input is invalid', fields: { payload: 'must be an object' }, testData: 'Plain text where the details of the event belong.' },
        'Send a screen event whose details are plain text'),
      inputRefused('operator', 'POST', '/api/v1/events/emit', { code: 'gui.te.permission.probe', context: { label: LABEL_513 } },
        { message: 'Event input is too large', contains: 'must be at most 512 characters', testData: 'A label of 513 characters, one more than is allowed.' },
        'Send a screen event whose label is one character longer than allowed'),
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'validation', 'events', 'auth-required', 'negative'],
    dataProfile: BAD_INPUT,
    expected: 'All five faulty screen events are rejected with their reason; none is recorded.',
    owner: 'Quality control team',
    component: 'Application events',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: INPUT_FAILURE,
  },
  {
    key: 'SB-FN-PERM-DRILL-SET-INPUT-REFUSED',
    name: 'A drill set with no name or a faulty setup block is refused before it is saved',
    objective:
      'As an ordinary operator, try to create a drill set with no name, with a setup entry the application does not know, with a word where a list of datasets belongs, with 11 datasets where 10 is the most, and with a number where a connection reference belongs. Confirm each is turned away naming the faulty part, so a drill set never starts life with a setup that cannot run.',
    description:
      'POST /api/v1/test-suites as the lane operator (modules/registerTestSuites.ts → modules/collections.ts createSuite: the name and the setup block are checked by modules/caseSetup.ts before the database is touched). {} → 422 validation_failed "name is required". {name, setup:{colour:"blue"}} → 422 "setup.colour is not a known setup field". {name, setup:{datasets:"everything"}} → 422 "setup.datasets must be a list". {name, setup:{datasets:[11 entries]}} → 422 "setup.datasets can have at most 10 entries". {name, setup:{target:{externalSystemId:42}}} → 422 "setup.target.externalSystemId must be a non-empty text id". No drill set is created, so there is nothing to remove.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'medium', priority: 'p2',
    preconditions: 'The application is running; an ordinary operator can sign in and may create drill sets.',
    steps: [
      OPERATOR_LOGIN,
      inputRefused('operator', 'POST', '/api/v1/test-suites', {},
        { message: 'name is required', testData: 'An empty form.' },
        'Try to create a drill set with no name'),
      inputRefused('operator', 'POST', '/api/v1/test-suites', { name: PROBE_NAME, setup: { colour: 'blue' } },
        { message: 'setup.colour is not a known setup field', testData: 'A name unique to this run and a setup entry called "colour", which the application does not know.' },
        'Try to create a drill set whose setup carries an entry the application does not know'),
      inputRefused('operator', 'POST', '/api/v1/test-suites', { name: PROBE_NAME, setup: { datasets: 'everything' } },
        { message: 'setup.datasets must be a list', testData: 'A name unique to this run and the word "everything" where the list of datasets belongs.' },
        'Try to create a drill set whose datasets are given as one word instead of a list'),
      inputRefused('operator', 'POST', '/api/v1/test-suites', { name: PROBE_NAME, setup: { datasets: ELEVEN_DATASETS } },
        { message: 'setup.datasets can have at most 10 entries', testData: 'A name unique to this run and 11 made-up datasets, one more than is allowed.' },
        'Try to create a drill set that lists one dataset more than is allowed'),
      inputRefused('operator', 'POST', '/api/v1/test-suites', { name: PROBE_NAME, setup: { target: { externalSystemId: 42 } } },
        { message: 'setup.target.externalSystemId must be a non-empty text id', testData: 'A name unique to this run and the number 42 where the reference of a connection belongs.' },
        'Try to create a drill set whose target connection is a number instead of a reference'),
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'validation', 'drill-sets', 'auth-required', 'negative'],
    dataProfile: BAD_INPUT,
    expected: 'All five forms are rejected, each naming the faulty part; no drill set is created.',
    owner: 'Quality control team',
    component: 'Drill sets',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: INPUT_FAILURE,
  },

  /* ---------------------------------------------------------------------------------------------------------------- */
  /* Outbound connections and integration addresses (KAN-1976)                                                         */
  /* ---------------------------------------------------------------------------------------------------------------- */
  {
    key: 'SB-FN-PERM-CONNECTION-SEND-OPERATOR-REFUSED',
    name: 'An ordinary operator cannot make the application send anything to an outside system',
    objective:
      'Sign in as an ordinary operator and try the four actions that make the application send traffic outward: test a connection, send a message through it, send the built-in test message and check the message streaming service. Confirm each is refused, so an account without administrator rights cannot make the application contact other systems.',
    description:
      'Notes: KAN-1976. As the lane operator, POST /api/v1/external-systems/<made-up>/probe, /send, /dummy and POST /api/v1/external-systems/kafka/connectivity-check each answer 403 forbidden "Missing permission admin:tenant". The connection reference does not exist, so nothing could be sent to a saved system.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'The application is running; an ordinary operator can sign in.',
    steps: [
      OPERATOR_LOGIN,
      operatorRefused('POST', `${NO_SUCH_CONNECTION}/probe`, NO_REASON, 'Try to test a connection as the operator', {}),
      operatorRefused('POST', `${NO_SUCH_CONNECTION}/send`, NO_REASON, 'Try to send a message through a connection as the operator', {}),
      operatorRefused('POST', `${NO_SUCH_CONNECTION}/dummy`, NO_REASON, 'Try to send the built-in test message as the operator', {}),
      operatorRefused('POST', '/api/v1/external-systems/kafka/connectivity-check', NO_REASON, 'Try to check the message streaming service (Kafka) as the operator', {}),
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'access-control', 'external-systems', 'auth-required', 'negative', 'owasp-api5', 'kan-1976'],
    dataProfile: REFUSED_WRITES,
    expected: 'All four attempts are refused as not allowed.',
    owner: 'Quality control team',
    component: 'Connections',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: GATE_FAILURE,
  },
  {
    key: 'SB-FN-PERM-INTEGRATION-ADDRESS-OPERATOR-REFUSED',
    name: 'An ordinary operator cannot change the addresses the application sends to',
    objective:
      'Sign in as an ordinary operator and try to change the integration settings, which hold the addresses the application sends to. Confirm the attempt is refused, so only an administrator can decide where the application sends its traffic.',
    description:
      'Notes: KAN-1976. As the lane operator, PATCH /api/v1/settings/integration {value:{testhubBase:"not-a-url"}} answers 403 forbidden "Missing permission admin:tenant". The value is always rejected as an address, so a lost permission check answers 422 and saves nothing.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'The application is running; an ordinary operator can sign in.',
    steps: [
      OPERATOR_LOGIN,
      operatorRefused('PATCH', '/api/v1/settings/integration', NO_REASON, 'Try to change the integration settings as the operator', REJECTED_SETTINGS),
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'access-control', 'configuration', 'auth-required', 'negative', 'owasp-api5', 'kan-1976'],
    dataProfile: { ...REFUSED_WRITES, data: 'One change naming an address that is not a web address, so nothing could be saved even by mistake.' },
    expected: 'The operator is refused as not allowed.',
    owner: 'Quality control team',
    component: 'Connections',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: GATE_FAILURE,
  },
  {
    key: 'SB-FN-PERM-CONNECTION-SEND-SIGN-IN-REQUIRED',
    name: 'A visitor who is not signed in cannot send through connections, change their addresses or list delivery channels',
    objective:
      'Without signing in, try to test a connection, send through it, send the test message, check the message streaming service, change the integration settings and list the delivery channels. Confirm each one asks for a sign-in, so a stranger can neither make the application contact other systems nor learn where it sends.',
    description:
      'Notes: KAN-1976. No session: POST /api/v1/external-systems/<made-up>/probe, /send, /dummy, POST /api/v1/external-systems/kafka/connectivity-check, PATCH /api/v1/settings/integration (with the always-rejected testhubBase "not-a-url", so a lost sign-in check saves nothing) and GET /api/v1/channel-targets each answer 401 unauthorized "Authentication required". GET /api/v1/integration is deliberately not checked: it is open in sandbox classifications and with the inbound key.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'The application is running.',
    steps: [
      notSignedIn('POST', `${NO_SUCH_CONNECTION}/probe`, 'Try to test a connection without signing in'),
      notSignedIn('POST', `${NO_SUCH_CONNECTION}/send`, 'Try to send a message through a connection without signing in'),
      notSignedIn('POST', `${NO_SUCH_CONNECTION}/dummy`, 'Try to send the built-in test message without signing in'),
      notSignedIn('POST', '/api/v1/external-systems/kafka/connectivity-check', 'Try to check the message streaming service (Kafka) without signing in'),
      notSignedIn('PATCH', '/api/v1/settings/integration', 'Try to change the integration settings without signing in', REJECTED_SETTINGS),
      notSignedIn('GET', '/api/v1/channel-targets', 'Ask for the list of delivery channels without signing in'),
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'access-control', 'external-systems', 'negative', 'owasp-api2', 'kan-1976'],
    dataProfile: REFUSED_WRITES,
    expected: 'All six attempts are refused until the visitor signs in.',
    owner: 'Quality control team',
    component: 'Connections',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: 'A route lost its sign-in check, which is a real exposure in the application.',
  },
  {
    key: 'SB-FN-PERM-INTEGRATION-METADATA-ADDRESS-REFUSED',
    name: "Even the administrator cannot point the application at a cloud server's private information address",
    objective:
      'As the administrator, try to save three forms of the private address that cloud servers use to hand out their own secrets. Confirm each is turned away and the stored settings are unchanged, so the application cannot be turned into a way of reading those secrets.',
    description:
      'Notes: KAN-1976. GET /api/v1/integration as the administrator notes testhubBase, appBase, inboundPath, testhubSendPath, testhubToAppPath and systemsPath. PATCH /api/v1/settings/integration with testhubBase http://169.254.169.254, http://metadata.google.internal and http://169.254.169.254.nip.io/ each answer 422. GET /api/v1/integration afterwards shows all six noted values. Cleanup saves all six again (the PATCH replaces the stored settings), so nothing is left changed.',
    suiteKey: 'sb-new-api-permission', testType: 'security', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'The application is running; the administrator can sign in.',
    steps: [
      ADMIN_LOGIN,
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/integration', headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: INTEGRATION_FIELDS.map((path) => ({ path, exists: true })),
        save: Object.fromEntries(INTEGRATION_FIELDS.map((f) => [f, f])),
        description: `GET /api/v1/integration as the administrator: note ${INTEGRATION_FIELDS.join(', ')}`,
        text: 'Note all the integration settings currently stored, as the administrator',
        expected: 'The application answers (200) with the six stored settings.',
      },
      ...['http://169.254.169.254', 'http://metadata.google.internal', 'http://169.254.169.254.nip.io/'].map((base) => ({
        action: 'request', method: 'PATCH', url: '{{api}}/api/v1/settings/integration', headers: ADMIN_BEARER,
        body: { value: { testhubBase: base } },
        expected_status: 422,
        description: `PATCH /api/v1/settings/integration testhubBase ${base}: 422`,
        text: `Try to save the unsafe address ${base} as the test hub address`,
        expected: 'The application rejects the address (422).',
        testData: base,
      })),
      {
        action: 'request', method: 'GET', url: '{{api}}/api/v1/integration', headers: ADMIN_BEARER,
        expected_status: 200,
        expect_json: INTEGRATION_FIELDS.map((f) => ({ path: f, equals: `{{${f}}}` })),
        description: 'GET /api/v1/integration: all six settings are unchanged',
        text: 'Read the stored settings again',
        expected: 'All six are the same as at the start.',
      },
    ],
    cleanupSteps: [
      {
        action: 'request', method: 'PATCH', url: '{{api}}/api/v1/settings/integration', headers: ADMIN_BEARER,
        // The PATCH replaces the stored settings, so every field goes back, or the omitted ones fall to defaults.
        body: { value: Object.fromEntries(INTEGRATION_FIELDS.map((f) => [f, `{{${f}}}`])) },
        skip_if_missing: [...INTEGRATION_FIELDS], expected_status: 200,
        description: 'save all six noted integration settings again',
        text: 'Save all the settings noted at the start again', expected: 'The settings are as they were before the test.',
      },
    ],
    timeoutSeconds: 30,
    tags: ['security', 'sand-bench', 'api', 'validation', 'configuration', 'auth-required', 'negative', 'owasp-api7', 'kan-1976'],
    dataProfile: BAD_INPUT,
    expected: 'All three addresses are rejected and the stored settings are unchanged.',
    owner: 'Quality control team',
    component: 'Connections',
    estimatedDuration: 'Under 1m',
    commonFailureCauses: INPUT_FAILURE,
  },
];

export const SB_NEW_API_PERM_CASES: CaseDef[] = tagSource(FILE, C);
