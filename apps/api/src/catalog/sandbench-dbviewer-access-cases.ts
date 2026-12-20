/**
 * DB viewer access cases (KAN-2422, KAN-2770): the database viewer reads whole tables, so every route except
 * /health must refuse a caller that has no credential or the wrong one. These cases need no secret of their own —
 * they prove the refusal — and run on every environment that has the viewer.
 *
 * Why a separate file: the older DB viewer cases in sandbench-cases.ts were written before the viewer asked for a
 * token and still accept either an answer or a refusal; these say outright that the refusal is the required result.
 * Called from sandbench-catalog.ts, which puts them in the Sand Bench catalogue.
 */
import type { CaseDef } from './types.js';

const NO_CREDENTIAL: CaseDef['dataProfile'] = {
  profile: 'none (read-only)',
  data: 'The request carries no credential at all.',
  source: 'n/a',
};

const WRONG_CREDENTIAL: CaseDef['dataProfile'] = {
  profile: 'invalid credential',
  data: 'A made-up access token that no one was ever given (random per run).',
  source: 'generated per run ({{rand}})',
};

type Refusal = {
  key: string;
  name: string;
  objective: string;
  description: string;
  method: 'GET' | 'POST';
  path: string;
  headers?: Record<string, string>;
  /** Text that would only appear if table content leaked in the refusal body. */
  mustNotContain?: string;
  profile: CaseDef['dataProfile'];
};

/**
 * One refusal case: ask the viewer for something it protects and require a 401 with the viewer's own error body.
 * One function so every refusal is checked the same way (status, error code, no data in the body).
 */
function refusal(r: Refusal): CaseDef {
  return {
    key: r.key,
    name: r.name,
    objective: r.objective,
    description: r.description,
    suiteKey: 'sb-pen-auth',
    testType: 'security',
    method: 'http',
    severity: 'critical',
    priority: 'p0',
    preconditions: 'The database viewer is running with its access token set (the viewer refuses to serve anything when it has none).',
    steps: [
      {
        action: 'request',
        method: r.method,
        url: `{{dbviewer}}${r.path}`,
        ...(r.headers ? { headers: r.headers } : {}),
        expected_status: 401,
        expect_json: [{ path: 'error.code', equals: 'unauthorized' }],
        ...(r.mustNotContain ? { expected_body_not_contains: r.mustNotContain } : {}),
        description: r.name,
      },
    ],
    tags: ['security', 'sand-bench', 'dbviewer', 'authentication', 'anonymous', 'owasp-api2'],
    dataProfile: r.profile,
    expected: 'The viewer answers 401 "unauthorized" and shows no table content.',
    commonFailureCauses:
      'The viewer was started with DBVIEWER_AUTH=off (local development only) or the access check was removed from a route — a real exposure of the whole database, not a test fault.',
  };
}

export const SANDBENCH_DBVIEWER_ACCESS_CASES: CaseDef[] = [
  refusal({
    key: 'SB-SEC-DBVIEWER-TABLES-NO-CREDENTIAL',
    name: 'The DB viewer refuses the table list to a caller with no credential',
    objective: 'Ask the database viewer which tables it holds without giving it any credential and confirm it refuses — the list of tables is itself private.',
    description: 'GET {{dbviewer}}/api/tables with no Authorization header and no x-dbviewer-token. The viewer must answer 401 with error code "unauthorized".',
    method: 'GET',
    path: '/api/tables',
    profile: NO_CREDENTIAL,
  }),
  refusal({
    key: 'SB-SEC-DBVIEWER-ROWS-NO-CREDENTIAL',
    name: 'The DB viewer refuses table rows to a caller with no credential',
    objective: 'Ask the database viewer for the rows of the users table without a credential and confirm it refuses and shows no user data.',
    description: 'GET {{dbviewer}}/api/rows?table=users&page_size=5 with no credential. The viewer must answer 401 and the body must not contain any column of the users table.',
    method: 'GET',
    path: '/api/rows?table=users&page_size=5',
    mustNotContain: 'email',
    profile: NO_CREDENTIAL,
  }),
  refusal({
    key: 'SB-SEC-DBVIEWER-AUDIT-NO-CREDENTIAL',
    name: 'The DB viewer refuses the audit trail to a caller with no credential',
    objective: 'Ask the database viewer for the audit events without a credential and confirm it refuses — the audit trail names who did what.',
    description: 'GET {{dbviewer}}/api/rows?table=audit_events&page_size=5 with no credential. The viewer must answer 401.',
    method: 'GET',
    path: '/api/rows?table=audit_events&page_size=5',
    mustNotContain: 'actor',
    profile: NO_CREDENTIAL,
  }),
  refusal({
    key: 'SB-SEC-DBVIEWER-WRONG-TOKEN',
    name: 'The DB viewer refuses a made-up access token',
    objective: 'Send the database viewer an access token nobody was given and confirm it refuses, so a guess does not open the data.',
    description: 'GET {{dbviewer}}/api/tables with the header x-dbviewer-token set to a random value. The viewer must answer 401.',
    method: 'GET',
    path: '/api/tables',
    headers: { 'x-dbviewer-token': 'not-a-real-token-{{rand}}-0123456789' },
    profile: WRONG_CREDENTIAL,
  }),
  refusal({
    key: 'SB-SEC-DBVIEWER-WRONG-BEARER',
    name: 'The DB viewer refuses a made-up bearer token',
    objective: 'Send the database viewer a bearer token (the kind the Sand Bench API accepts) that it does not know and confirm it refuses — a session token from the application is not a key to the viewer.',
    description: 'GET {{dbviewer}}/api/tables with Authorization: Bearer set to a random value. The viewer must answer 401.',
    method: 'GET',
    path: '/api/tables',
    headers: { authorization: 'Bearer not-a-real-token-{{rand}}-0123456789' },
    profile: WRONG_CREDENTIAL,
  }),
  refusal({
    key: 'SB-SEC-DBVIEWER-WRITE-NO-CREDENTIAL',
    name: 'The DB viewer refuses a write attempt from a caller with no credential',
    objective: 'Try to send data to the database viewer without a credential and confirm it is refused before anything is read or written.',
    description: 'POST {{dbviewer}}/api/rows?table=users with no credential. The viewer must answer 401 (it has no write route at all, and refuses the caller first).',
    method: 'POST',
    path: '/api/rows?table=users',
    profile: NO_CREDENTIAL,
  }),
  refusal({
    key: 'SB-SEC-DBVIEWER-PAGE-NO-CREDENTIAL',
    name: 'The DB viewer refuses its own page to a caller with no credential',
    objective: 'Open the database viewer address without a credential and confirm it asks for one instead of showing the viewer.',
    description: 'GET {{dbviewer}}/ with no credential. The viewer must answer 401 with its error body, not its page.',
    method: 'GET',
    path: '/',
    profile: NO_CREDENTIAL,
  }),
];
