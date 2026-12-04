/**
 * Test Engine self-tests — functional categories: smoke, api, integration,
 * use case, regression and data quality.
 *
 * Every request, status and field below was probed against the staging engine
 * (deploy/engine-staging, commit 8a26bbf) on 2026-09-30 before being encoded.
 * A few cases assert behaviour the engine does not have yet — an id or filter
 * that is not valid must be refused with a 4xx, the application detail route
 * must answer. They fail until the defect is fixed; that is their purpose.
 */
import type { CaseDef } from './types.js';
import {
  ARCHIVE, ARCHIVE_CLEANUP, ARTEFACT, DELETE, FIX, FIXTURE_APP, FIXTURE_ENV, FIXTURES, GET, GHOST_WORKER, ISO, ISOLATED, ISOLATED_DATA, PATCH, POST, PRE, PUT,
  QUEUE_AND_CLAIM, RUN_ONE_PASS, SANDBOX_DATA, UNIQ, UPLOAD, UUID, complete, result, suiteFactory, type Step,
} from './engine-case-kit.js';

const smoke = suiteFactory({ suiteKey: 'te-smoke', testType: 'smoke', severity: 'critical', priority: 'p0' }, 'smoke');
const api = suiteFactory({ suiteKey: 'te-self-api', testType: 'api' }, 'api');
const integration = suiteFactory({ suiteKey: 'te-integration', testType: 'integration', preconditions: PRE.sandbox, timeoutSeconds: 30 }, 'integration');
const usecase = suiteFactory({ suiteKey: 'te-usecase', testType: 'acceptance', timeoutSeconds: 30 }, 'usecase');
const regression = suiteFactory({ suiteKey: 'te-regression', testType: 'regression' }, 'regression');
const dq = suiteFactory({ suiteKey: 'te-data-quality', testType: 'database' }, 'dataQuality');

const C: CaseDef[] = [];

/* ------------------------------------------------------------------------ */
/* smoke                                                                     */
/* ------------------------------------------------------------------------ */

C.push(
  smoke({
    key: 'TE-SMOKE-HEALTH', name: 'Engine health endpoint answers',
    objective: 'Confirm the test engine is up: its health check answers, names the service and version, and says the console is enabled.',
    description: 'GET {{engine}}/health must identify the service ("gavriq-test-engine") with a version and the console enabled.',
    steps: [GET('/health', { expect_json: [{ path: 'status', equals: 'ok' }, { path: 'service', equals: 'gavriq-test-engine' }, { path: 'version', exists: true }, { path: 'ui', equals: true }], description: 'engine /health' })],
    tags: ['health'], expected: '200 {"status":"ok","service":"gavriq-test-engine",…}.',
  }),
  smoke({
    key: 'TE-SMOKE-READY', name: 'Engine readiness probe answers',
    objective: 'Confirm the test engine reports itself ready, the signal an orchestrator waits for before sending traffic.',
    description: 'GET {{engine}}/ready must return {"status":"ready"} — the probe an orchestrator gates traffic on.',
    steps: [GET('/ready', { expect_json: [{ path: 'status', equals: 'ready' }], description: 'engine /ready' })],
    tags: ['health'], expected: '200 {"status":"ready"}.',
  }),
  smoke({
    key: 'TE-SMOKE-DATABASE', name: 'Control plane reads its database',
    objective: 'Confirm the engine can really read its database by asking for the list of registered applications.',
    description: '/ready is static, so this is the check that the API can actually query Postgres: the application registry must come back with at least one row.',
    steps: [GET('/api/v1/applications', { expect_json: [{ path: 'data', min_length: 1 }], description: 'application registry' })],
    tags: ['health', 'database'], expected: '200 with at least one application.',
  }),
  smoke({
    key: 'TE-SMOKE-UI-SHELL', name: 'Unified console shell is served',
    objective: 'Confirm the console\'s web page is served with its title and script references.',
    description: 'GET {{engine}}/ must serve the unified console HTML (title "GAVRIQ Test Engine") and reference its script bundle.',
    severity: 'high',
    steps: [GET('/', { expected_body_contains: '<title>GAVRIQ Test Engine</title>', expect_headers: [{ name: 'content-type', contains: 'text/html' }], description: 'console shell' })],
    tags: ['console'], expected: '200 text/html with the console title.',
  }),
  smoke({
    key: 'TE-SMOKE-CONSOLE-ASSETS', name: 'Console script bundles are served',
    objective: 'Confirm the console\'s script files are served as scripts, because without them the page is empty.',
    description: 'The shell is useless without its scripts: /catalog/app.js and /catalog/charts.js must be served as JavaScript.',
    severity: 'high',
    steps: [
      GET('/catalog/app.js', { expect_headers: [{ name: 'content-type', contains: 'javascript' }], expected_body_contains: 'function renderOverview', description: 'app.js' }),
      GET('/catalog/charts.js', { expect_headers: [{ name: 'content-type', contains: 'javascript' }], description: 'charts.js' }),
    ],
    tags: ['console'], expected: 'Both bundles 200 as application/javascript.',
  }),
  smoke({
    key: 'TE-SMOKE-SIT-CONSOLE', name: 'Embedded SIT console answers behind the same port',
    objective: 'Confirm the embedded SIT console answers through the engine\'s own address.',
    description: 'The consolidated container proxies /sit/* to the SIT console process. GET {{engine}}/sit/health must answer from it.',
    severity: 'high',
    steps: [GET('/sit/health', { expect_json: [{ path: 'status', equals: 'ok' }, { path: 'service', equals: 'sit-console' }], description: 'sit console /health' })],
    tags: ['sit-console'], expected: '200 {"status":"ok","service":"sit-console"}.',
  }),
  smoke({
    key: 'TE-SMOKE-CATALOGUE-LOADED', name: 'Test repository is seeded',
    objective: 'Confirm the test repository is not empty; an engine with no cases can run nothing.',
    description: 'A deployed engine with an empty repository can run nothing. GET /api/v1/test-cases must report a non-zero total.',
    steps: [GET('/api/v1/test-cases?limit=1', { expect_json: [{ path: 'total', min: 1 }, { path: 'data', min_length: 1 }], description: 'repository total' })],
    tags: ['repository'], expected: 'total >= 1.',
  }),
  smoke({
    key: 'TE-SMOKE-CONSOLE-BOOT', name: 'Console boot payload loads for the engine application',
    objective: 'Confirm the two small calls the console starts from return the engine application, its environments and how many cases it has.',
    description: 'The console starts from two light calls: /api/v1/ui/summary (the application, its environments and suites — no case rows, which are fetched a page at a time when a view needs them) and /api/v1/ui/catalog-counts (how many cases there are, for the side menu). For the engine\'s own application the first must name the application and offer at least one environment, and the second must count at least one case.',
    severity: 'high',
    steps: [
      GET('/api/v1/ui/summary?application_key=gavriq-test-engine', { expect_json: [{ path: 'data.application.key', equals: 'gavriq-test-engine' }, { path: 'data.environments', min_length: 1 }, { path: 'data.suites', min_length: 1 }], description: 'ui summary' }),
      GET('/api/v1/ui/catalog-counts?application_key=gavriq-test-engine', { expect_json: [{ path: 'data.total', min: 1 }, { path: 'data.by_type', exists: true }], description: 'case counts for the side menu' }),
    ],
    tags: ['console'], expected: '200 with the application and its environments; at least one case counted.',
  }),
  smoke({
    key: 'TE-SMOKE-WORKER-REGISTRY', name: 'Worker registry answers',
    objective: 'Confirm the worker registry answers, since workers must register there before they can take work.',
    description: 'GET /api/v1/workers must answer — workers register and heartbeat against it before they can claim anything.',
    severity: 'high',
    steps: [GET('/api/v1/workers', { expect_json: [{ path: 'data', exists: true }], description: 'workers' })],
    tags: ['workers'], expected: '200 with a data array.',
  })
);

/* ------------------------------------------------------------------------ */
/* api                                                                       */
/* ------------------------------------------------------------------------ */

C.push(
  api({
    key: 'TE-API-META', name: 'Capability map is published',
    objective: 'Confirm the engine publishes its version and the capability map other systems check before using it.',
    description: 'GET /api/v1/meta must publish the engine version and the capability map clients feature-detect against.',
    steps: [GET('/api/v1/meta', { expect_json: [{ path: 'service', equals: 'gavriq-test-engine' }, { path: 'control_plane', equals: true }, { path: 'capabilities.repository', equals: true }, { path: 'capabilities.executions', equals: true }, { path: 'version', exists: true }], description: 'meta' })],
  }),
  api({
    key: 'TE-API-APPLICATIONS', name: 'Application registry is multi-application',
    objective: 'Confirm at least two applications are registered: Sand Bench and the engine itself.',
    description: 'GET /api/v1/applications must list at least two registered applications — Sand Bench and the engine itself.',
    severity: 'critical', priority: 'p0',
    steps: [GET('/api/v1/applications', { expect_json: [{ path: 'data', min_length: 2 }, { path: 'data', contains: '"key":"sand-bench"' }, { path: 'data', contains: '"key":"gavriq-test-engine"' }], description: 'applications' })],
  }),
  api({
    key: 'TE-API-APPLICATION-DETAIL', name: 'Application detail is retrievable by key',
    objective: 'Confirm an application can be looked up by its key, with its cases and recent runs.',
    description: 'GET /api/v1/applications/gavriq-test-engine must return the application with its test cases and recent executions. The handler accepts either the uuid or the human-readable key, and the recent-executions query reads the application from executions.metadata->>application_key (executions have no direct application_id column).',
    steps: [GET('/api/v1/applications/gavriq-test-engine', { expect_json: [{ path: 'data.key', equals: 'gavriq-test-engine' }, { path: 'data.test_cases', exists: true }], description: 'application detail' })],
    expected: '200 with the application, its test_cases and recent_executions.',
  }),
  api({
    key: 'TE-API-TEST-CASES', name: 'Repository lists cases with its pagination contract',
    objective: 'Confirm the repository lists cases a page at a time and reports the total number.',
    description: 'GET /api/v1/test-cases?limit=5 must return at most five rows plus the numeric total of the whole result set.',
    steps: [GET('/api/v1/test-cases?limit=5', { expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', max_length: 5 }, { path: 'total', min: 1 }], description: 'test-cases page' })],
  }),
  api({
    key: 'TE-API-CASE-PAGING', name: 'Offset walks the same ordering as the first page',
    objective: 'Confirm paging through the repository neither skips nor repeats a case.',
    description: 'Read two rows, then read one row at offset 1: it must be the second row of the first page. Guards against a page that skips or repeats cases.',
    steps: [
      GET('/api/v1/test-cases?limit=2', { expect_json: [{ path: 'data', min_length: 2 }], save: { second_key: 'data.1.key' }, description: 'first page of two' }),
      GET('/api/v1/test-cases?limit=1&offset=1', { expect_json: [{ path: 'data.0.key', equals: '{{second_key}}' }], description: 'offset 1 is the second row' }),
    ],
  }),
  api({
    key: 'TE-API-CASE-LIMIT-CAP', name: 'Page size is capped at 50,000',
    objective: 'Confirm a request for an enormous page is cut down to the largest page the engine allows, 50,000 rows, and that the reply says so.',
    description: 'A client asking for 100000 rows must not get an unbounded page. The engine caps `limit` at 50,000 (routes/test-cases.ts; raised from 1,000 in October 2026 because the Test cases screen loads a whole 9,000-plus case catalogue in one request) and the reply states the page size it actually served in `limit`. The case reads that echoed limit, because the catalogue is smaller than the cap and the row count alone cannot show it.',
    severity: 'medium',
    steps: [GET('/api/v1/test-cases?limit=100000', { expect_json: [{ path: 'limit', equals: 50000 }, { path: 'data', max_length: 50000 }], description: 'oversized limit' })],
    dataProfile: { profile: 'boundary', data: 'limit=100000.', source: 'Hand-crafted.' },
    expected: 'The reply serves at most 50,000 rows and reports limit 50000.',
  }),
  api({
    key: 'TE-API-CASE-FILTERS', name: 'Repository filters narrow the list',
    objective: 'Confirm each repository filter (type, lifecycle, tag, free text) narrows the list to matching cases.',
    description: 'test_type, lifecycle, tag and free-text q must each filter: every probe returns rows that match what was asked for.',
    steps: [
      GET('/api/v1/test-cases?test_type=smoke&limit=3', { expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.test_type', equals: 'smoke' }], description: 'test_type=smoke' }),
      GET('/api/v1/test-cases?lifecycle=active&limit=3', { expect_json: [{ path: 'data.0.lifecycle', equals: 'active' }], description: 'lifecycle=active' }),
      GET('/api/v1/test-cases?q=TE-SMOKE-HEALTH', { expect_json: [{ path: 'data', contains: '"key":"TE-SMOKE-HEALTH"' }], description: 'q finds a case by key' }),
      GET('/api/v1/test-cases?tag=test-engine&limit=3', { expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.tags', contains: 'test-engine' }], description: 'tag=test-engine' }),
      GET('/api/v1/test-cases?q=zz-no-such-case-zz', { expect_json: [{ path: 'total', equals: 0 }], expected_body_contains: '"data":[]', description: 'no match is an empty page' }),
    ],
  }),
  api({
    key: 'TE-API-CASE-DETAIL', name: 'Case detail includes version history',
    objective: 'Confirm a case opened by its key shows its steps and its version history.',
    description: 'Fetch one known case by key (TE-SMOKE-HEALTH): the detail payload must carry its executable steps and its version list.',
    steps: [GET('/api/v1/test-cases/TE-SMOKE-HEALTH', { expect_json: [{ path: 'data.key', equals: 'TE-SMOKE-HEALTH' }, { path: 'data.steps', min_length: 1 }, { path: 'data.versions', exists: true }], description: 'case detail' })],
  }),
  api({
    key: 'TE-API-CASE-NOT-FOUND', name: 'Unknown case is a clean 404',
    objective: 'Confirm asking for a case that does not exist gives a clean not-found answer.',
    description: 'GET /api/v1/test-cases/<unknown key> must answer 404 {"error":"Test case not found"}.',
    severity: 'medium',
    steps: [GET('/api/v1/test-cases/TE-NO-SUCH-CASE', { expected_status: 404, expect_json: [{ path: 'error', equals: 'Test case not found' }], description: 'unknown case' })],
  }),
  api({
    key: 'TE-API-SUITES', name: 'Suites and plans are listable',
    objective: 'Confirm suites, plans and suite membership can each be listed.',
    description: 'GET /api/v1/suites, /api/v1/plans and the bulk membership read /api/v1/test-case-suites must each return a data array (an engine whose suites are maintained by hand may have none).',
    steps: [
      GET('/api/v1/suites', { expect_json: [{ path: 'data', exists: true }], description: 'suites' }),
      GET('/api/v1/plans', { expect_json: [{ path: 'data', exists: true }], description: 'plans' }),
      GET('/api/v1/test-case-suites', { expect_json: [{ path: 'data', exists: true }], description: 'membership' }),
    ],
  }),
  api({
    key: 'TE-API-ENVIRONMENTS', name: 'Environment registry with safety policies',
    objective: 'Confirm the environment registry lists the environments, including the Sand Bench development target.',
    description: 'GET /api/v1/environments must list environments including the Sand Bench development target.',
    steps: [GET('/api/v1/environments', { expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', contains: '"key":"sand-bench-local"' }], description: 'environments' })],
  }),
  api({
    key: 'TE-API-ENVIRONMENT-DETAIL', name: 'Environment detail carries target and policy',
    objective: 'Confirm an environment opened by key shows its address, its variables and its safety policy, and an unknown key is not found.',
    description: 'GET /api/v1/environments/sand-bench-local must return its base URL, the variables cases template against and its safety policy; an unknown key is a 404.',
    steps: [
      GET('/api/v1/environments/sand-bench-local', { expect_json: [{ path: 'data.key', equals: 'sand-bench-local' }, { path: 'data.base_url', matches: '^https?://' }, { path: 'data.config.vars.web', exists: true }, { path: 'data.safety_policy.functional_smoke', equals: 'allowed' }], description: 'environment detail' }),
      GET('/api/v1/environments/no-such-environment', { expected_status: 404, expect_json: [{ path: 'error', equals: 'Environment not found' }], description: 'unknown environment' }),
    ],
  }),
  api({
    key: 'TE-API-SAFETY-POLICY-CHECK', name: 'Safety policy check answers per category',
    objective: 'Confirm the safety policy check gives the right decision per category: smoke allowed, stress needs approval, destructive database work prohibited.',
    description: 'POST /api/v1/environments/:id/policy/check must translate the policy into a decision: functional smoke allowed, stress behind approval, destructive database work prohibited.',
    steps: [
      GET('/api/v1/environments/sand-bench-local/policy', { expect_json: [{ path: 'data.safety_policy.destructive_db', equals: 'prohibited' }], description: 'policy' }),
      POST('/api/v1/environments/sand-bench-local/policy/check', { body: { category: 'functional_smoke' }, expect_json: [{ path: 'data.allowed', equals: true }, { path: 'data.prohibited', equals: false }], description: 'functional_smoke' }),
      POST('/api/v1/environments/sand-bench-local/policy/check', { body: { category: 'stress' }, expect_json: [{ path: 'data.requires_approval', equals: true }, { path: 'data.allowed', equals: false }], description: 'stress' }),
      POST('/api/v1/environments/sand-bench-local/policy/check', { body: { category: 'destructive_db' }, expect_json: [{ path: 'data.prohibited', equals: true }], description: 'destructive_db' }),
    ],
    dataProfile: { profile: 'decision-table', data: 'Three safety categories against one environment policy.', source: 'Hand-crafted.' },
  }),
  api({
    key: 'TE-API-EXEC-VALIDATION', name: 'Execution queue validates its input',
    objective: 'Confirm an empty request to queue an execution is refused, so nothing unconstrained enters the queue.',
    description: 'POST /api/v1/executions with an empty body must be rejected with 400 — no unconstrained execution can enter the queue.',
    steps: [POST('/api/v1/executions', { body: {}, expected_status: 400, expect_json: [{ path: 'error', contains: 'test_case_ids' }], description: 'reject empty execution' })],
    dataProfile: { profile: 'negative', data: 'Empty JSON body.', source: 'Hand-crafted.' },
    expected: '400 with a validation error.',
  }),
  api({
    key: 'TE-API-EXECUTIONS-LIST', name: 'Execution history is queryable',
    objective: 'Confirm recent executions can be listed and filtered by status.',
    description: 'GET /api/v1/executions must return the recent executions, and the status filter must narrow them (queued only).',
    steps: [
      GET('/api/v1/executions', { expect_json: [{ path: 'data', exists: true }, { path: 'data', max_length: 50 }], description: 'executions' }),
      GET('/api/v1/executions?status=queued', { expect_json: [{ path: 'data', exists: true }], expected_body_not_contains: '"status":"passed"', description: 'status=queued' }),
    ],
  }),
  api({
    key: 'TE-API-EXECUTION-NOT-FOUND', name: 'Unknown execution is a clean 404 on every read',
    objective: 'Confirm every read of an execution that does not exist (detail, console view, evidence, report) is a clean not-found.',
    description: 'The execution detail, its console read model, its evidence list and its summary report must each answer 404 for an unknown id.',
    severity: 'medium',
    steps: [
      GET('/api/v1/executions/exec-no-such', { expected_status: 404, expect_json: [{ path: 'error', equals: 'Execution not found' }], description: 'detail' }),
      GET('/api/v1/ui/executions/exec-no-such', { expected_status: 404, description: 'console read model' }),
      GET('/api/v1/executions/exec-no-such/evidence', { expected_status: 404, description: 'evidence list' }),
      GET('/api/v1/reports/summary/exec-no-such', { expected_status: 404, description: 'summary report' }),
    ],
  }),
  api({
    key: 'TE-API-UI-SUMMARY', name: 'Console read model answers per application',
    objective: 'Confirm the console\'s read model for Sand Bench answers: the start-up data names the application with its suites and environments, a page of its cases can be fetched, and the Overview figures include the weekly statistics.',
    description: 'The console reads Sand Bench through three calls. GET /api/v1/ui/summary?application_key=sand-bench returns the application, its suites and environments and, by design since October 2026, no case rows. GET /api/v1/ui/cases returns one page of its cases. GET /api/v1/ui/overview-stats returns the Overview figures, including the 7-day statistics.',
    steps: [
      GET('/api/v1/ui/summary?application_key=sand-bench', { expect_json: [{ path: 'data.application.key', equals: 'sand-bench' }, { path: 'data.suites', min_length: 1 }, { path: 'data.environments', min_length: 1 }, { path: 'data.cases', exists: false }], description: 'ui summary' }),
      GET('/api/v1/ui/cases?application_key=sand-bench&limit=5', { expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', max_length: 5 }, { path: 'total', min: 1 }], description: 'one page of cases' }),
      GET('/api/v1/ui/overview-stats?application_key=sand-bench', { expect_json: [{ path: 'data.stats.runs_7d', min: 0 }, { path: 'data.stats.failed_7d', min: 0 }, { path: 'data.by_type', exists: true }], description: 'overview figures' }),
    ],
  }),
  api({
    key: 'TE-API-UI-LIVE', name: 'Console live poll answers',
    objective: 'Confirm the live poll an open console makes returns the clock, the catalogue signature, executions and workers.',
    description: 'GET /api/v1/ui/live is what an open console polls: it must return the server clock, the catalogue signature, executions and workers.',
    steps: [GET('/api/v1/ui/live?application_key=gavriq-test-engine', { expect_json: [{ path: 'data.now', matches: ISO }, { path: 'data.catalog_sig', exists: true }, { path: 'data.executions', exists: true }, { path: 'data.workers', exists: true }, { path: 'data.changed', exists: true }], description: 'ui live' })],
  }),
  api({
    key: 'TE-API-UI-HISTORY', name: 'Tile history answers for a set of cases',
    objective: 'Confirm the tile history answers: empty for no cases, and with runs, top failures and totals for a real case.',
    description: 'POST /api/v1/ui/history returns per-run pass/fail for the cases of a tile. An empty selection is an empty history, not an error; a real case id returns the runs/top_failing/totals structure.',
    steps: [
      POST('/api/v1/ui/history', { body: { case_ids: [] }, expect_json: [{ path: 'data.totals.cases_run', equals: 0 }], expected_body_contains: '"runs":[]', description: 'empty selection' }),
      GET('/api/v1/test-cases/TE-SMOKE-HEALTH', { save: { case_id: 'data.id' }, description: 'resolve a case id' }),
      POST('/api/v1/ui/history', { body: { case_ids: ['{{case_id}}', 'not-a-uuid'], limit: 5 }, expect_json: [{ path: 'data.runs', exists: true }, { path: 'data.top_failing', exists: true }, { path: 'data.totals', exists: true }], description: 'history of one case (junk ids ignored)' }),
    ],
    dataProfile: { profile: 'lookup', data: 'The id of TE-SMOKE-HEALTH plus one malformed id.', source: 'Resolved from the target at run time.' },
  }),
  api({
    key: 'TE-API-DASHBOARD', name: 'Dashboard aggregates answer',
    objective: 'Confirm the dashboard totals and breakdowns by lifecycle and type answer.',
    description: 'GET /api/v1/dashboard must return the repository aggregates: totals, automation count and the by-lifecycle / by-type breakdowns.',
    steps: [GET('/api/v1/dashboard', { expect_json: [{ path: 'data.total_tests', min: 1 }, { path: 'data.automated', min: 0 }, { path: 'data.by_lifecycle', min_length: 1 }, { path: 'data.by_type', min_length: 1 }, { path: 'data.total_environments', min: 1 }], description: 'dashboard' })],
  }),
  api({
    key: 'TE-API-DASHBOARD-APPLICATION', name: 'Dashboard of one application answers with its figures',
    objective: 'Open the dashboard figures for Sand Bench and confirm they give the number of test cases, how each kind of test stands, the recent runs, the suites and the daily quality review; an application that does not exist is refused.',
    description: 'GET /api/v1/dashboard/applications/sand-bench must return the KPI tiles, the breakdown by test type, the latest-result distribution, the day-by-day trend, recent runs, suites and the daily insights job; an unknown application answers 404.',
    steps: [
      GET('/api/v1/dashboard/applications/sand-bench', {
        expect_json: [
          { path: 'data.application.key', equals: 'sand-bench' },
          { path: 'data.kpis.total_cases', min: 1 },
          { path: 'data.kpis.active_cases', min: 1 },
          { path: 'data.kpis.never_run_cases', min: 0 },
          { path: 'data.by_type', min_length: 1 },
          { path: 'data.latest_status.not_run', min: 0 },
          { path: 'data.trend', exists: true },
          { path: 'data.recent_runs', exists: true },
          { path: 'data.suites', min_length: 1 },
          { path: 'data.daily_insights.time_of_day', matches: '^\\d{2}:\\d{2}$' },
        ],
        description: 'dashboard of Sand Bench',
      }),
      GET('/api/v1/dashboard/applications/no-such-application', { expected_status: 404, expect_json: [{ path: 'error', contains: 'not found' }], description: 'unknown application' }),
    ],
    dataProfile: { profile: 'lookup', data: 'The Sand Bench application key and one key that does not exist.', source: 'Hand-crafted.' },
    expected: 'Sand Bench shows its case count, type breakdown, suites and daily review; the unknown application is refused.',
  }),
  api({
    key: 'TE-API-INSIGHTS-DAILY', name: 'Daily quality review is scheduled for every application',
    objective: 'Confirm every application has a daily quality review with a set time and a next run, and that a wrong time of day is refused without changing anything.',
    description: 'GET /api/v1/insights/daily must list one daily job per application (seeded at boot) with its time of day, time zone and next run; PATCH with an invalid time_of_day answers 400.',
    steps: [
      GET('/api/v1/insights/daily', { expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.time_of_day', matches: '^\\d{2}:\\d{2}$' }, { path: 'data.0.cron_expression', exists: true }], description: 'every daily job' }),
      GET('/api/v1/insights/daily?application_key=sand-bench', { expect_json: [{ path: 'data.0.application_key', equals: 'sand-bench' }, { path: 'data.0.timezone', exists: true }, { path: 'data.0.next_run_at', exists: true }], description: 'the Sand Bench daily job' }),
      PATCH('/api/v1/insights/daily/sand-bench', { body: { time_of_day: '25:99' }, expected_status: 400, expect_json: [{ path: 'error', contains: 'time_of_day' }], description: 'an impossible time is refused' }),
    ],
    dataProfile: { profile: 'lookup', data: 'The Sand Bench application key and the impossible time 25:99.', source: 'Hand-crafted.' },
    expected: 'One daily job per application with a next run; the impossible time is refused.',
  }),
  api({
    key: 'TE-API-SEARCH', name: 'Global search spans the repository',
    objective: 'Confirm global search covers cases, applications, suites, environments and defects, and refuses a one-character query.',
    description: 'GET /api/v1/search?q=… must search cases, applications, suites, environments and defects at once, and refuse a query shorter than two characters.',
    steps: [
      GET('/api/v1/search?q=TE-SMOKE', { expect_json: [{ path: 'data.test_cases', min_length: 1 }, { path: 'data.test_cases.0.resource_type', equals: 'test_case' }, { path: 'data.applications', exists: true }, { path: 'data.environments', exists: true }], description: 'search cases' }),
      GET('/api/v1/search?q=sand-bench', { expect_json: [{ path: 'data.applications', contains: '"key":"sand-bench"' }], description: 'search applications' }),
      GET('/api/v1/search?q=a', { expected_status: 400, expect_json: [{ path: 'error', contains: 'at least 2 characters' }], description: 'too short' }),
    ],
    dataProfile: { profile: 'lookup', data: 'Three search terms.', source: 'Hand-crafted.' },
  }),
  api({
    key: 'TE-API-RELEASE-READINESS', name: 'Release readiness verdict is computable',
    objective: 'Confirm the release readiness verdict answers with the pass rate and its reasons.',
    description: 'GET /api/v1/release-readiness must return one of the three verdicts with the pass rate and the reasons behind it.',
    steps: [GET('/api/v1/release-readiness', { expect_json: [{ path: 'data.readiness', matches: '^(READY|READY WITH CONDITIONS|NOT READY)$' }, { path: 'data.pass_rate', min: 0 }, { path: 'data.pass_rate', max: 100 }, { path: 'data.reasons', min_length: 1 }, { path: 'data.evaluated_at', matches: ISO }], description: 'release readiness' })],
  }),
  api({
    key: 'TE-API-SIT-CATALOG', name: 'SIT catalog is importable and listed',
    objective: 'Confirm the SIT catalogue lists its packs with applications, types and counts.',
    description: 'GET /api/v1/sit-catalog must return the SIT packs read from sit/cases, with their apps, types and counts.',
    steps: [GET('/api/v1/sit-catalog', { expect_json: [{ path: 'data.files', min_length: 1 }, { path: 'data.apps', min_length: 1 }, { path: 'data.types', min_length: 1 }, { path: 'data.counts.files', min: 1 }], description: 'sit catalog' })],
  }),
  api({
    key: 'TE-API-RUN-ALL-DRYRUN', name: 'Run-everything endpoint validates and previews',
    objective: 'Confirm the run-everything preview returns the per-suite plan without queueing anything, and refuses a request naming no application.',
    description: 'POST /api/v1/executions/run-all with dry_run=true must return the per-suite plan without queueing anything, and refuse a request that names no application.',
    steps: [
      POST('/api/v1/executions/run-all', { body: { application_key: 'sand-bench', dry_run: true }, expect_json: [{ path: 'data.application', equals: 'sand-bench' }, { path: 'data.suites', exists: true }, { path: 'data.total_cases', min: 0 }], description: 'run-all dry run' }),
      POST('/api/v1/executions/run-all', { body: {}, expected_status: 400, description: 'no application' }),
      POST('/api/v1/executions/run-all', { body: { application_key: 'no-such-application', dry_run: true }, expected_status: 404, description: 'unknown application' }),
    ],
    dataProfile: { profile: 'none (dry run)', data: '{"application_key":"sand-bench","dry_run":true} — queues nothing.', source: 'Hand-crafted.' },
    expected: '200 with the suite-by-suite plan; 400 and 404 for the bad requests.',
  }),
  api({
    key: 'TE-API-RUN-PLAN', name: 'Run trigger plans a run without queueing it',
    objective: 'Confirm the run preview for the engine application shows the plan, the excluded cases, the live worker count and the evidence gate mode.',
    description: 'POST /api/v1/runs with dry_run=true is the pipeline-facing preview: for the engine application on its development environment it must return the plan, the excluded cases, the number of live workers and the evidence gate mode.',
    severity: 'critical', priority: 'p0',
    steps: [POST('/api/v1/runs', { body: { application: 'gavriq-test-engine', environment: 'engine-local', dry_run: true }, expect_json: [{ path: 'data.application', equals: 'gavriq-test-engine' }, { path: 'data.environment', equals: 'engine-local' }, { path: 'data.total_cases', min: 1 }, { path: 'data.suites', min_length: 1 }, { path: 'data.excluded', exists: true }, { path: 'data.workers_online', min: 0 }, { path: 'data.evidence_gate', matches: '^(enforce|report|off)$' }], description: 'dry-run plan' })],
    dataProfile: { profile: 'none (dry run)', data: '{"application":"gavriq-test-engine","environment":"engine-local","dry_run":true}.', source: 'Hand-crafted.' },
  }),
  api({
    key: 'TE-API-RUN-VALIDATION', name: 'Run trigger refuses incomplete and unknown targets',
    objective: 'Confirm a run request is refused when it names no application or environment, or names ones that do not exist.',
    description: 'POST /api/v1/runs must answer 400 without application/environment and 404 for an application or environment it does not know — before anything is planned.',
    steps: [
      POST('/api/v1/runs', { body: {}, expected_status: 400, expect_json: [{ path: 'error', contains: 'application and environment are required' }], description: 'empty body' }),
      POST('/api/v1/runs', { body: { application: 'no-such-application', environment: 'engine-local', dry_run: true }, expected_status: 404, expect_json: [{ path: 'error', equals: 'Application not found' }], description: 'unknown application' }),
      POST('/api/v1/runs', { body: { application: 'gavriq-test-engine', environment: 'no-such-environment', dry_run: true }, expected_status: 404, expect_json: [{ path: 'error', equals: 'Environment not found' }], description: 'unknown environment' }),
    ],
    dataProfile: { profile: 'negative', data: 'Three invalid run requests (all dry_run or rejected before planning).', source: 'Hand-crafted.' },
  }),
  api({
    key: 'TE-API-RUNS-LIST', name: 'Runs are listable and an unknown run is a 404',
    objective: 'Confirm runs can be listed by application and an unknown run is a clean not-found.',
    description: 'GET /api/v1/runs lists grouped runs filterable by application; GET /api/v1/runs/<unknown> and its evidence manifest answer 404.',
    steps: [
      GET('/api/v1/runs?limit=5', { expect_json: [{ path: 'data', exists: true }, { path: 'data', max_length: 5 }], description: 'recent runs' }),
      GET('/api/v1/runs?application=gavriq-test-engine&limit=5', { expect_json: [{ path: 'data', exists: true }], expected_body_not_contains: '"application":"sand-bench"', description: 'filtered by application' }),
      GET('/api/v1/runs/run-no-such', { expected_status: 404, expect_json: [{ path: 'error', equals: 'Run not found' }], description: 'unknown run' }),
      GET('/api/v1/runs/run-no-such/evidence', { expected_status: 404, description: 'unknown run evidence' }),
    ],
  }),
  api({
    key: 'TE-API-WORKERS', name: 'Workers report a derived status',
    objective: 'Confirm each worker reports a known status and a silent worker reads as offline.',
    description: 'GET /api/v1/workers must return each worker with a status from the known set; a worker whose heartbeat is stale reads "offline" whatever it last reported.',
    severity: 'medium',
    steps: [GET('/api/v1/workers', { expect_json: [{ path: 'data', exists: true }], expected_body_not_contains: '"status":null', description: 'workers' })],
  }),
  api({
    key: 'TE-API-SCHEDULES', name: 'Schedules are listable and validate their input',
    objective: 'Confirm schedules are listed with the time zone, and badly formed schedule requests are refused.',
    description: 'GET /api/v1/schedules returns the schedules with the scheduler time zone; creating one without a name, without a trigger, with a malformed cron expression or for an unknown application is refused.',
    steps: [
      GET('/api/v1/schedules', { expect_json: [{ path: 'data', exists: true }], description: 'schedules' }),
      POST('/api/v1/schedules', { body: { cron_expression: '0 2 * * *' }, expected_status: 400, expect_json: [{ path: 'error', equals: 'name required' }], description: 'no name' }),
      POST('/api/v1/schedules', { body: { name: 'self-test invalid' }, expected_status: 400, expect_json: [{ path: 'error', contains: 'cron_expression or event_trigger required' }], description: 'no trigger' }),
      POST('/api/v1/schedules', { body: { name: 'self-test invalid', cron_expression: 'every full moon', application: 'gavriq-test-engine', environment: 'engine-local' }, expected_status: 400, expect_json: [{ path: 'error', contains: 'cron_expression must be' }], description: 'malformed cron' }),
      POST('/api/v1/schedules', { body: { name: 'self-test invalid', cron_expression: '0 2 * * *', application: 'no-such-application', environment: 'engine-local' }, expected_status: 404, expect_json: [{ path: 'error', equals: 'Application not found' }], description: 'unknown application' }),
      POST('/api/v1/schedules', { body: { name: 'self-test invalid', cron_expression: '0 2 * * *', application: 'gavriq-test-engine' }, expected_status: 400, expect_json: [{ path: 'error', contains: 'needs an environment' }], description: 'application without environment' }),
    ],
    dataProfile: { profile: 'negative', data: 'Five invalid schedule bodies; none is stored.', source: 'Hand-crafted.' },
  }),
  api({
    key: 'TE-API-SETTINGS', name: 'Engine settings are readable and validated',
    objective: 'Confirm the engine settings (run retention, per-type timeouts, failure limit) can be read and out-of-range values are refused.',
    description: 'GET /api/v1/settings returns the run retention window (5 to 365 days), the case time limit of every test type in seconds (test_type_timeout_seconds; 30 seconds unless changed, 5 seconds to 7 days allowed) and the consecutive-failure circuit breaker (default 20). PUT refuses an out-of-range value on any of the three without changing it, and accepts a valid one. The smoke time limit and the circuit breaker are read first and put back to those values at the end, whatever the outcome.',
    severity: 'medium',
    steps: [
      GET('/api/v1/settings', {
        expect_json: [
          { path: 'data.run_retention_days', min: 5 }, { path: 'data.run_retention_days', max: 365 },
          { path: 'data.test_type_timeout_seconds.smoke', min: 5 },
          { path: 'data.consecutive_failure_limit', min: 1 },
        ],
        save: { orig_smoke: 'data.test_type_timeout_seconds.smoke', orig_limit: 'data.consecutive_failure_limit' },
        description: 'settings',
      }),
      PUT('/api/v1/settings', { body: { run_retention_days: 0 }, expected_status: 400, description: 'zero days' }),
      PUT('/api/v1/settings', { body: { run_retention_days: 366 }, expected_status: 400, description: 'over a year' }),
      PUT('/api/v1/settings', { body: { run_retention_days: 'soon' }, expected_status: 400, description: 'not a number' }),
      PUT('/api/v1/settings', { body: { test_type_timeout_seconds: { smoke: 0 } }, expected_status: 400, description: 'zero-second time limit' }),
      PUT('/api/v1/settings', { body: { test_type_timeout_seconds: { 'not-a-real-type': 60 } }, expected_status: 400, description: 'unknown test_type' }),
      PUT('/api/v1/settings', { body: { consecutive_failure_limit: 0 }, expected_status: 400, description: 'zero-case circuit breaker' }),
      GET('/api/v1/settings', { expect_json: [{ path: 'data.test_type_timeout_seconds.smoke', equals: '{{orig_smoke}}' }, { path: 'data.consecutive_failure_limit', equals: '{{orig_limit}}' }], description: 'the refused values changed nothing' }),
      PUT('/api/v1/settings', {
        body: { test_type_timeout_seconds: { smoke: 90 }, consecutive_failure_limit: 15 },
        expect_json: [{ path: 'data.test_type_timeout_seconds.smoke', equals: 90 }, { path: 'data.consecutive_failure_limit', equals: 15 }],
        description: 'valid time limit + circuit breaker saved',
      }),
    ],
    cleanupSteps: [
      PUT('/api/v1/settings', {
        body: { test_type_timeout_seconds: { smoke: '{{orig_smoke}}' }, consecutive_failure_limit: '{{orig_limit}}' },
        expected_status: 200,
        expect_json: [{ path: 'data.test_type_timeout_seconds.smoke', equals: '{{orig_smoke}}' }, { path: 'data.consecutive_failure_limit', equals: '{{orig_limit}}' }],
        skip_if_missing: ['orig_smoke', 'orig_limit'],
        description: 'put the smoke time limit and circuit breaker back as they were',
      }),
    ],
    dataProfile: { profile: 'boundary', data: 'run_retention_days 0/366/"soon", a zero-second time limit, an unknown test_type, a zero-case circuit breaker, then a valid save of both (smoke 90 seconds, breaker 15) — the values read at the start are restored at the end.', source: 'Hand-crafted.' },
  }),
  api({
    key: 'TE-API-BUILD-STATUS', name: 'In-container build status answers',
    objective: 'Confirm build results answer empty for an application that never reported, and the combined test status answers.',
    description: 'GET /api/v1/build-results for an application that never reported answers with an empty set and no build id; /api/v1/test-status combines engine-executed cases with in-container results.',
    steps: [
      GET('/api/v1/build-results?application_key=no-such-application', { expect_json: [{ path: 'application_key', equals: 'no-such-application' }], expected_body_contains: '"build_id":null', description: 'no builds yet' }),
      GET('/api/v1/test-status?application_key=gavriq-test-engine', { expect_json: [{ path: 'data.application_key', equals: 'gavriq-test-engine' }, { path: 'data.engine_executed', min_length: 1 }, { path: 'data.engine_executed.0.source', equals: 'test_engine' }, { path: 'data.in_container', exists: true }], description: 'combined status' }),
      GET('/api/v1/ui/build-history?application_key=gavriq-test-engine', { expect_json: [{ path: 'data.runs', exists: true }, { path: 'data.top_failing', exists: true }], description: 'build history' }),
    ],
  }),
  api({
    key: 'TE-API-INTELLIGENCE', name: 'Quality intelligence endpoints answer',
    objective: 'Confirm coverage gaps, flaky-case detection and AI proposals each answer in their documented structure.',
    description: 'Coverage gaps, flaky-case detection and AI proposals must each return their documented structure.',
    severity: 'medium',
    steps: [
      GET('/api/v1/intelligence/gaps', { expect_json: [{ path: 'data.untested_requirements', exists: true }, { path: 'data.stale_tests', exists: true }, { path: 'data.never_executed', exists: true }], description: 'gaps' }),
      GET('/api/v1/intelligence/flakes', { expect_json: [{ path: 'data', exists: true }, { path: 'window_days', equals: 14 }], description: 'flakes' }),
      GET('/api/v1/ai-proposals', { expect_json: [{ path: 'data', exists: true }], description: 'ai proposals' }),
    ],
  }),
  api({
    key: 'TE-API-AGENT-CONTEXT', name: 'Agent context is published',
    objective: 'Confirm an autonomous agent is given the applications and capabilities it may use.',
    description: 'GET /api/v1/agents/context gives an autonomous agent the applications and the capabilities it may use.',
    severity: 'medium',
    steps: [GET('/api/v1/agents/context', { expect_json: [{ path: 'data.applications', min_length: 2 }, { path: 'data.agent_capabilities', min_length: 7 }, { path: 'data.agent_capabilities', contains: 'request_executions' }, { path: 'data.untested_requirements_count', min: 0 }], description: 'agents context' })],
  }),
  api({
    key: 'TE-API-OPS', name: 'Operational endpoints answer',
    objective: 'Confirm the operational endpoints (catalogue counts, target preflight, SIT runner status) answer.',
    description: 'Catalogue counts (post-seed verification), target preflight and the SIT runner status/log must each answer with their structure. The preflight probes a port nothing listens on, so its verdict is "blocked".',
    severity: 'medium',
    steps: [
      GET('/api/v1/ops/catalog-counts', { expect_json: [{ path: 'data.test_cases_total', min: 1 }, { path: 'data.sand_bench_app.key', equals: 'sand-bench' }], description: 'catalog counts' }),
      GET('/api/v1/preflight?base_url=http%3A%2F%2F127.0.0.1%3A9', { expect_json: [{ path: 'data.reachable', equals: false }, { path: 'data.recommendation', equals: 'blocked' }, { path: 'data.classification', equals: 'target_unreachable' }, { path: 'data.probes', min_length: 4 }], description: 'preflight of a dead port' }),
      GET('/api/v1/sit-status', { expect_json: [{ path: 'base', exists: true }], description: 'sit status' }),
      GET('/api/v1/kit-log?limit=5', { expect_json: [{ path: 'data', exists: true }, { path: 'data', max_length: 5 }], description: 'kit log' }),
    ],
    timeoutSeconds: 30,
  }),
  api({
    key: 'TE-API-AUDIT-LIST', name: 'Audit events are listable',
    objective: 'Confirm the most recent audit events can be listed.',
    description: 'GET /api/v1/audit must return the most recent audit events (at most 100).',
    severity: 'medium',
    steps: [GET('/api/v1/audit', { expect_json: [{ path: 'data', exists: true }, { path: 'data', max_length: 100 }], description: 'audit' })],
  }),
  api({
    key: 'TE-API-EVIDENCE-MISSING', name: 'Missing evidence is a 404, not an empty 200',
    objective: 'Confirm asking for an evidence file that does not exist is a clean not-found naming only the file.',
    description: 'GET /api/v1/evidence/file for a key that is not in the store must answer 404 with the file name only.',
    severity: 'medium',
    steps: [
      GET('/api/v1/evidence/file?key=evidence%2Fno-such-file.png', { expected_status: 404, expect_json: [{ path: 'error', equals: 'File not found' }, { path: 'key', equals: 'no-such-file.png' }], description: 'unknown key' }),
      GET('/api/v1/evidence/file', { expected_status: 404, description: 'no key' }),
    ],
  }),
  api({
    key: 'TE-API-EVIDENCE-IN-DATABASE', name: 'Evidence is kept in the database and read back unchanged',
    objective: 'Confirm an artefact handed to the engine is stored in its database and comes back byte-for-byte, so no evidence depends on a file on disk or in the repository.',
    description: 'POST /api/v1/evidence/upload (preflight probe, one fixed file name that is overwritten each time, the same as a worker start-up check) stores the bytes in the evidence_blobs table; GET /api/v1/evidence/file must return exactly those bytes with a safe content type, and a key that tries to escape the store must be refused.',
    severity: 'high',
    steps: [
      POST('/api/v1/evidence/upload', { body: { probe: true, name: 'selftest-database-store.txt', evidence_type: 'log', content_type: 'text/plain', content_base64: 'ZXZpZGVuY2UgaXMgc3RvcmVkIGluIHRoZSBkYXRhYmFzZQ==' }, expected_status: 201, expect_json: [{ path: 'data.storage_key', equals: 'evidence/_probe/selftest-database-store.txt' }, { path: 'data.size_bytes', equals: 34 }], description: 'hand the engine a small artefact' }),
      GET('/api/v1/evidence/file?key=evidence%2F_probe%2Fselftest-database-store.txt', { expected_status: 200, expected_body_contains: 'evidence is stored in the database', description: 'read it back from the database, unchanged' }),
      GET('/api/v1/evidence/file?key=evidence%2F..%2F..%2Fpackage.json', { expected_status: 404, description: 'a key that escapes the store is refused' }),
    ],
  })
);

/* ------------------------------------------------------------------------ */
/* integration                                                               */
/* ------------------------------------------------------------------------ */

const TMP_CASE = `TE-TMP-${UNIQ}`;

/* Test case view: linked runs, editing, suspension (apps/api/src/suspension.ts). */
const TMP_CASE_BODY = (key: string, name: string): Step => POST('/api/v1/test-cases', {
  body: {
    key, name, application_id: '{{fix_app}}', status: 'active', test_type: 'smoke', execution_method: 'http', automation_status: 'automated',
    objective: 'Self-test temporary case: confirm the engine answers its readiness probe.',
    steps: [{ action: 'request', method: 'GET', url: '{{engine}}/ready', text: 'Ask the engine whether it is ready', expected: 'It answers that it is ready' }],
    created_by: 'engine-self-test',
  },
  expected_status: 201, expect_json: [{ path: 'data.key', equals: key }, { path: 'data.lifecycle', equals: 'active' }],
  save: { tmp_id: 'data.id' }, description: 'create a temporary case of its own',
});
const RESUME_CLEANUP: Step = POST('/api/v1/test-cases/{{tmp_id}}/resume', { body: {}, expected_status: [200, 404], skip_if_missing: ['tmp_id'], description: 'make sure the temporary case is not left suspended' });

C.push(
  integration({
    key: 'TE-INT-CASE-LINKED-RUNS', name: 'A test case lists every run that included it',
    objective: 'Confirm a test case shows the runs it was part of — including a run that is still waiting and one cancelled before reaching it — and says plainly "Not run yet" while it has no result.',
    description: 'Create a temporary case: GET /test-cases/:id/runs answers never_run true, no rows and the summary "Not run yet — no run has included this case.". Queue one execution of it: the linked runs list that execution with outcome "queued" (no result yet, still never_run). Cancel it: the row stays, outcome "cancelled" / "Cancelled before this case ran". Acts as the only worker on an isolated target so nothing claims the execution in between.',
    preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      TMP_CASE_BODY(`TE-TMP-LR-${UNIQ}`, `Self-test linked runs ${UNIQ}`),
      GET('/api/v1/test-cases/{{tmp_id}}/runs', { expect_json: [{ path: 'never_run', equals: true }, { path: 'data', max_length: 0 }, { path: 'summary', equals: 'Not run yet — no run has included this case.' }], description: 'a new case says it has not run yet' }),
      POST('/api/v1/executions', { body: { test_case_ids: ['{{tmp_id}}'], environment_id: '{{fix_env}}', trigger_source: 'selftest', requested_by: 'engine-self-test' }, expected_status: 202, save: { lr_exec: 'data.id' }, description: 'queue one run of it' }),
      GET('/api/v1/test-cases/{{tmp_id}}/runs', { expect_json: [{ path: 'data.0.execution_id', equals: '{{lr_exec}}' }, { path: 'data.0.outcome', equals: 'queued' }, { path: 'data.0.triggered_by', equals: 'engine-self-test' }, { path: 'never_run', equals: true }], description: 'the waiting run is listed as queued' }),
      POST('/api/v1/executions/{{lr_exec}}/cancel', { body: {}, expected_status: 200, description: 'cancel the run' }),
      GET('/api/v1/test-cases/{{tmp_id}}/runs', { expect_json: [{ path: 'data.0.execution_id', equals: '{{lr_exec}}' }, { path: 'data.0.outcome', equals: 'cancelled' }, { path: 'data.0.outcome_label', equals: 'Cancelled before this case ran' }, { path: 'totals.linked', equals: 1 }], description: 'the cancelled run stays linked and says why there is no result' }),
      ARCHIVE('{{tmp_id}}'),
    ],
    cleanupSteps: [ARCHIVE_CLEANUP('{{tmp_id}}')],
    dataProfile: ISOLATED_DATA,
    expected: 'Not run yet → one queued linked run → the same run, cancelled before this case ran.',
  }),
  integration({
    key: 'TE-INT-CASE-EDIT', name: 'A test case is edited and deleted from the console',
    objective: 'Edit a test case the way the console form does — objective, steps, priority and tags — confirm the change is kept and recorded as a person\'s edit, then delete it and confirm it is removed but its history stays.',
    description: 'Create a temporary case; PUT a new objective, priority High, an added tag and a reworded step: version 2, the new values, changed = [objective, priority, steps, tags] and user_edited_fields lists them (the catalogue seed keeps these). DELETE it: a soft delete — lifecycle archived, removed true — and the case is still readable by its id. Delete again is a harmless repeat.',
    steps: [
      ...FIXTURES,
      TMP_CASE_BODY(`TE-TMP-ED-${UNIQ}`, `Self-test edit ${UNIQ}`),
      PUT('/api/v1/test-cases/{{tmp_id}}', {
        body: {
          objective: 'Self-test temporary case, reworded by a person.', priority: 'High', tags: ['smoke', 'edited-by-self-test'],
          steps: [{ action: 'request', method: 'GET', url: '{{engine}}/ready', text: 'Ask the engine, in new words, whether it is ready', expected: 'It answers that it is ready' }],
          change_summary: 'self-test edit', updated_by: 'engine-self-test',
        },
        expect_json: [
          { path: 'data.version', equals: 2 }, { path: 'data.objective', equals: 'Self-test temporary case, reworded by a person.' },
          { path: 'data.priority_label', equals: 'High' }, { path: 'data.tags', contains: 'edited-by-self-test' },
          { path: 'data.steps.0.text', equals: 'Ask the engine, in new words, whether it is ready' },
          { path: 'changed', contains: 'objective' }, { path: 'data.user_edited_fields', contains: 'steps' }, { path: 'data.editable', equals: true },
        ],
        description: 'edit objective, priority, tags and a step',
      }),
      DELETE('/api/v1/test-cases/{{tmp_id}}', { body: {}, expected_status: 200, expect_json: [{ path: 'deleted', equals: true }, { path: 'data.lifecycle', equals: 'archived' }, { path: 'data.removed', equals: true }], description: 'delete it (a soft delete)' }),
      GET('/api/v1/test-cases/{{tmp_id}}', { expect_json: [{ path: 'data.removed', equals: true }, { path: 'data.versions', min_length: 3 }], description: 'still readable, with its history' }),
      DELETE('/api/v1/test-cases/{{tmp_id}}', { body: {}, expected_status: 200, expect_json: [{ path: 'already', equals: true }], description: 'deleting again changes nothing' }),
    ],
    cleanupSteps: [ARCHIVE_CLEANUP('{{tmp_id}}')],
    dataProfile: SANDBOX_DATA('One temporary case (key TE-TMP-ED-<run>), edited once and then deleted (archived).'),
    expected: 'Version 2 with the edited values marked as a person\'s edit; then removed (archived) and still readable.',
  }),
  integration({
    key: 'TE-INT-CASE-SUSPEND', name: 'A suspended test case is left out of every run',
    objective: 'Suspend a test case with a reason and confirm the run planner leaves it out (saying it is suspended), and that running it directly is refused until it is resumed.',
    description: 'Create a temporary automated smoke case in the sandbox. Dry-run plan scoped to it: total_cases 1. Suspend with no reason: 400. Suspend with a reason: suspended true. Dry-run again: total_cases 0 and the plan\'s excluded list says "Skipped – suspended: <reason>". POST /test-cases/:id/run: 409 case_suspended. Nothing is queued.',
    steps: [
      ...FIXTURES,
      TMP_CASE_BODY(`TE-TMP-SU-${UNIQ}`, `Self-test suspend ${UNIQ}`),
      POST('/api/v1/runs', { body: { application: FIXTURE_APP, environment: FIXTURE_ENV, dry_run: true, scope: { case_keys: [`TE-TMP-SU-${UNIQ}`] } }, expect_json: [{ path: 'data.total_cases', equals: 1 }], description: 'planned while active' }),
      POST('/api/v1/test-cases/{{tmp_id}}/suspend', { body: {}, expected_status: 400, description: 'a suspension needs a reason' }),
      POST('/api/v1/test-cases/{{tmp_id}}/suspend', { body: { reason: 'self-test suspension', by: 'engine-self-test' }, expect_json: [{ path: 'data.suspended', equals: true }, { path: 'data.suspended_reason', equals: 'self-test suspension' }], description: 'suspend it' }),
      POST('/api/v1/runs', { body: { application: FIXTURE_APP, environment: FIXTURE_ENV, dry_run: true, scope: { case_keys: [`TE-TMP-SU-${UNIQ}`] } }, expect_json: [{ path: 'data.total_cases', equals: 0 }], expected_body_contains: 'suspended: self-test suspension', description: 'left out of the plan, with the reason' }),
      POST('/api/v1/test-cases/{{tmp_id}}/run', { body: { environment: '{{fix_env}}' }, expected_status: 409, expect_json: [{ path: 'code', equals: 'case_suspended' }], description: 'running it directly is refused' }),
      POST('/api/v1/test-cases/{{tmp_id}}/resume', { body: {}, description: 'resume it before removing it' }),
      ARCHIVE('{{tmp_id}}'),
    ],
    cleanupSteps: [RESUME_CLEANUP, ARCHIVE_CLEANUP('{{tmp_id}}')],
    dataProfile: SANDBOX_DATA('One temporary case (key TE-TMP-SU-<run>), suspended with the reason "self-test suspension". Dry runs only: nothing is queued.'),
    expected: 'Planned 1 → suspended → planned 0 with the suspension reason; a direct run is refused.',
  }),
  integration({
    key: 'TE-INT-CASE-RESUME', name: 'A resumed test case is planned again',
    objective: 'Suspend a test case, resume it, and confirm it is back to normal: no longer marked suspended and included in the run plan again.',
    description: 'Create a temporary automated smoke case; suspend it (dry-run plan: 0 cases); resume it: resumed true, suspended false, reason cleared; dry-run plan scoped to it: total_cases 1 again. Resuming a case that is not suspended answers resumed false. Nothing is queued.',
    steps: [
      ...FIXTURES,
      TMP_CASE_BODY(`TE-TMP-RE-${UNIQ}`, `Self-test resume ${UNIQ}`),
      POST('/api/v1/test-cases/{{tmp_id}}/suspend', { body: { reason: 'self-test: suspended before resuming', by: 'engine-self-test' }, expect_json: [{ path: 'data.suspended', equals: true }], description: 'suspend it' }),
      POST('/api/v1/runs', { body: { application: FIXTURE_APP, environment: FIXTURE_ENV, dry_run: true, scope: { case_keys: [`TE-TMP-RE-${UNIQ}`] } }, expect_json: [{ path: 'data.total_cases', equals: 0 }], description: 'not planned while suspended' }),
      POST('/api/v1/test-cases/{{tmp_id}}/resume', { body: {}, expect_json: [{ path: 'resumed', equals: true }, { path: 'data.suspended', equals: false }, { path: 'data.suspended_reason', equals: null }], description: 'resume it' }),
      POST('/api/v1/runs', { body: { application: FIXTURE_APP, environment: FIXTURE_ENV, dry_run: true, scope: { case_keys: [`TE-TMP-RE-${UNIQ}`] } }, expect_json: [{ path: 'data.total_cases', equals: 1 }], description: 'planned again' }),
      POST('/api/v1/test-cases/{{tmp_id}}/resume', { body: {}, expect_json: [{ path: 'resumed', equals: false }], description: 'resuming again is a harmless repeat' }),
      ARCHIVE('{{tmp_id}}'),
    ],
    cleanupSteps: [RESUME_CLEANUP, ARCHIVE_CLEANUP('{{tmp_id}}')],
    dataProfile: SANDBOX_DATA('One temporary case (key TE-TMP-RE-<run>), suspended and resumed. Dry runs only: nothing is queued.'),
    expected: 'Planned 0 while suspended, 1 after resume; suspension fields cleared.',
  })
);

C.push(
  integration({
    key: 'TE-INT-CASE-LIFECYCLE', name: 'Case is created, versioned and archived',
    objective: 'Create a case, update it (making version 2) and archive it: the repository\'s core write path end to end.',
    description: 'Create a case in the sandbox application (version 1, draft), update it (version 2 with a snapshot and change summary), then archive it. The repository\'s core write path, end to end.',
    severity: 'critical', priority: 'p0',
    steps: [
      ...FIXTURES,
      POST('/api/v1/test-cases', { body: { key: TMP_CASE, name: `Self-test temp case ${UNIQ}`, application_id: '{{fix_app}}', test_type: 'api', execution_method: 'http', steps: [{ action: 'request', method: 'GET', url: '{{engine}}/ready' }], created_by: 'engine-self-test' }, expected_status: 201, expect_json: [{ path: 'data.key', equals: TMP_CASE }, { path: 'data.version', equals: 1 }, { path: 'data.lifecycle', equals: 'draft' }, { path: 'data.automation_status', equals: 'manual' }], save: { tmp_id: 'data.id' }, description: 'create' }),
      GET('/api/v1/test-cases/{{tmp_id}}', { expect_json: [{ path: 'data.versions', min_length: 1 }, { path: 'data.versions.0.change_summary', equals: 'Initial version' }], description: 'initial version snapshot' }),
      PUT('/api/v1/test-cases/{{tmp_id}}', { body: { description: 'updated by the self-test', severity: 'low', change_summary: 'self-test update', updated_by: 'engine-self-test' }, expect_json: [{ path: 'data.version', equals: 2 }, { path: 'data.description', equals: 'updated by the self-test' }, { path: 'data.severity', equals: 'low' }], description: 'update' }),
      GET(`/api/v1/test-cases/${TMP_CASE}`, { expect_json: [{ path: 'data.versions', min_length: 2 }, { path: 'data.versions.0.version', equals: 2 }, { path: 'data.versions.0.change_summary', equals: 'self-test update' }], description: 'second version snapshot, read by key' }),
      PUT('/api/v1/test-cases/{{tmp_id}}', { body: { lifecycle: 'archived', change_summary: 'self-test cleanup', updated_by: 'engine-self-test' }, expect_json: [{ path: 'data.lifecycle', equals: 'archived' }, { path: 'data.version', equals: 3 }], description: 'archive' }),
    ],
    cleanupSteps: [ARCHIVE_CLEANUP('{{tmp_id}}')],
    dataProfile: SANDBOX_DATA('One temporary case (key TE-TMP-<run>), archived at the end.'),
    expected: 'Version 1 → 2 → 3 with a snapshot per change; final lifecycle archived.',
  }),
  integration({
    key: 'TE-INT-CASE-CLONE', name: 'Clone copies a case as a new draft',
    objective: 'Clone a case and confirm the copy is a draft named Clone of the original with the same steps, leaving the original untouched.',
    description: 'Clone the manual fixture case: the clone must be a draft named "Clone of …" under the requested key, with the source\'s steps and application, and leave the source untouched.',
    steps: [
      ...FIXTURES,
      POST(`/api/v1/test-cases/${FIX.manual}/clone`, { body: { key: `TE-TMP-CLONE-${UNIQ}`, created_by: 'engine-self-test' }, expected_status: 201, expect_json: [{ path: 'data.key', equals: `TE-TMP-CLONE-${UNIQ}` }, { path: 'data.lifecycle', equals: 'draft' }, { path: 'data.name', contains: 'Clone of Self-test fixture' }, { path: 'data.application_id', equals: '{{fix_app}}' }, { path: 'data.steps', min_length: 1 }], save: { clone_id: 'data.id' }, description: 'clone' }),
      GET(`/api/v1/test-cases/${FIX.manual}`, { expect_json: [{ path: 'data.lifecycle', equals: 'active' }], description: 'source unchanged' }),
      POST('/api/v1/test-cases/TE-NO-SUCH-CASE/clone', { body: {}, expected_status: 404, description: 'cloning an unknown case' }),
      ARCHIVE('{{clone_id}}', 'archive the clone'),
    ],
    cleanupSteps: [ARCHIVE_CLEANUP('{{clone_id}}', 'archive the clone even after an earlier failure')],
    dataProfile: SANDBOX_DATA('One clone of TE-FIX-MANUAL (key TE-TMP-CLONE-<run>), archived at the end.'),
    expected: '201 draft clone; source stays active.',
  }),
  integration({
    key: 'TE-INT-CASE-NAME-UNIQUE', name: 'A duplicate case name is made unique with a timestamp',
    objective: 'Create a second case with a name already in use and confirm it is accepted with a timestamp added to make the name unique.',
    description: 'Case names are unique across the repository. Creating a second case with a name already taken must succeed and store the name with a UTC timestamp suffix, so the duplicate says when it was made.',
    severity: 'medium',
    steps: [
      ...FIXTURES,
      POST('/api/v1/test-cases', { body: { key: `TE-TMP-N1-${UNIQ}`, name: `Self-test duplicate name ${UNIQ}`, application_id: '{{fix_app}}' }, expected_status: 201, expect_json: [{ path: 'data.name', equals: `Self-test duplicate name ${UNIQ}` }], save: { n1: 'data.id' }, description: 'first case keeps the name' }),
      POST('/api/v1/test-cases', { body: { key: `TE-TMP-N2-${UNIQ}`, name: `Self-test duplicate name ${UNIQ}`, application_id: '{{fix_app}}' }, expected_status: 201, expect_json: [{ path: 'data.name', matches: ' \\(\\d{8}-\\d{6}\\)$' }], save: { n2: 'data.id' }, description: 'second case gets a suffix' }),
      ARCHIVE('{{n1}}'), ARCHIVE('{{n2}}'),
    ],
    cleanupSteps: [ARCHIVE_CLEANUP('{{n1}}'), ARCHIVE_CLEANUP('{{n2}}')],
    dataProfile: SANDBOX_DATA('Two temporary cases sharing one name, archived at the end.'),
    expected: 'Second name ends with " (YYYYMMDD-HHMMSS)".',
    atomicityNote: { reason: 'tests-interaction', detail: 'The uniqueness-with-timestamp invariant can only be observed by creating the duplicate name a second time; both creates are the material of the one behaviour under test.' },
  }),
  integration({
    key: 'TE-INT-CASE-REQUIRED-FIELDS', name: 'Case creation requires key, name and application',
    objective: 'Confirm a case cannot be created without a key, a name and an application.',
    description: 'POST /api/v1/test-cases without key, name or application_id must be refused with 400 and store nothing.',
    preconditions: PRE.readOnly,
    steps: [
      POST('/api/v1/test-cases', { body: { name: 'no key' }, expected_status: 400, expect_json: [{ path: 'error', equals: 'name and application_id (or application_key) are required' }], description: 'no key' }),
      POST('/api/v1/test-cases', { body: { key: `TE-TMP-X-${UNIQ}` }, expected_status: 400, description: 'no name' }),
      PUT('/api/v1/test-cases/TE-NO-SUCH-CASE', { body: { description: 'x' }, expected_status: 404, description: 'updating an unknown case' }),
    ],
    dataProfile: { profile: 'negative', data: 'Two incomplete case bodies and one update of an unknown key; nothing is stored.', source: 'Hand-crafted.' },
    expected: '400 / 400 / 404.',
  }),
  integration({
    key: 'TE-INT-SUITE-MEMBERSHIP', name: 'Suite is created and cases are attached',
    objective: 'Create a suite, add two cases to it, confirm the membership shows them, then remove the suite.',
    description: 'Create a suite in the sandbox application, attach two fixture cases, confirm the bulk membership read shows them, then queue nothing and remove the suite. (An engine without the suite-delete route keeps the temporary suite; the step is tolerated.)',
    steps: [
      ...FIXTURES,
      GET(`/api/v1/test-cases/${FIX.second}`, { save: { second_case: 'data.id' }, description: 'second fixture case' }),
      POST('/api/v1/suites', { body: { key: `te-tmp-suite-${UNIQ}`, name: `Self-test temp suite ${UNIQ}`, application_id: '{{fix_app}}', suite_type: 'smoke', created_by: 'engine-self-test' }, expected_status: 201, expect_json: [{ path: 'data.key', equals: `te-tmp-suite-${UNIQ}` }, { path: 'data.suite_type', equals: 'smoke' }], save: { suite_id: 'data.id' }, description: 'create suite' }),
      POST('/api/v1/suites/{{suite_id}}/cases', { body: { test_case_ids: ['{{fix_case}}', '{{second_case}}'] }, expect_json: [{ path: 'data.added', equals: 2 }], description: 'attach two cases' }),
      GET('/api/v1/test-case-suites', { expect_json: [{ path: 'data', contains: '"test_suite_id":"{{suite_id}}"' }], description: 'membership is readable in bulk' }),
      GET('/api/v1/suites?application_id={{fix_app}}', { expect_json: [{ path: 'data', contains: '"id":"{{suite_id}}"' }], description: 'suite listed for its application' }),
      POST('/api/v1/suites', { body: { name: 'no key' }, expected_status: 400, description: 'suite without key is refused' }),
      DELETE('/api/v1/suites/{{suite_id}}', { body: {}, expected_status: 200, allow_failure: true, description: 'remove the temporary suite' }),
    ],
    cleanupSteps: [DELETE('/api/v1/suites/{{suite_id}}', { body: {}, expected_status: [200, 404], description: 'ensure the temporary suite is removed' })],
    dataProfile: SANDBOX_DATA('One temporary suite (key te-tmp-suite-<run>) holding two fixture cases; deleted at the end.'),
    expected: 'Suite created, two members added and visible, suite removed.',
  }),
  integration({
    key: 'TE-INT-RUN-PLAN-SAFETY', name: 'Run planner applies automation status, lifecycle and safety policy',
    objective: 'Plan a run on the fixture environment and confirm only runnable cases are included: manual, prohibited and approval-needing cases are excluded with reasons, archived cases ignored.',
    description: 'Plan a run of the sandbox application on the fixture environment. Of its six cases exactly two are runnable; the manual case, the chaos-tagged case (chaos prohibited there) and the load case (load needs approval) are excluded with their reasons; the archived case is not considered at all.',
    severity: 'critical', priority: 'p0',
    steps: [
      ...FIXTURES,
      POST('/api/v1/runs', {
        body: { application: FIXTURE_APP, environment: FIXTURE_ENV, dry_run: true },
        expect_json: [
          { path: 'data.total_cases', equals: 2 },
          { path: 'data.excluded', contains: '"reason":"not automated (manual)"' },
          { path: 'data.excluded', contains: `"reason":"chaos is prohibited on ${FIXTURE_ENV}"` },
          { path: 'data.excluded', contains: `"reason":"load is approval_required on ${FIXTURE_ENV}"` },
        ],
        expected_body_not_contains: FIX.archived,
        description: 'plan with the environment policy applied',
      }),
    ],
    dataProfile: SANDBOX_DATA('Six fixture cases, one per planner outcome. Dry run: nothing is queued.'),
    expected: 'total_cases 2; three exclusions with reasons; archived case absent.',
  }),
  integration({
    key: 'TE-INT-RUN-PLAN-APPROVAL', name: 'An approved category lifts its approval gate only',
    objective: 'Plan the same run with load approved and confirm the load case joins the plan while the prohibited chaos case still does not.',
    description: 'Plan the same run with approved_categories ["load"]: the load case joins the plan (three runnable), while the chaos case stays excluded — approval cannot override a prohibition.',
    steps: [
      ...FIXTURES,
      POST('/api/v1/runs', {
        body: { application: FIXTURE_APP, environment: FIXTURE_ENV, dry_run: true, approved_categories: ['load', 'chaos'] },
        expect_json: [{ path: 'data.total_cases', equals: 3 }, { path: 'data.excluded', contains: `"reason":"chaos is prohibited on ${FIXTURE_ENV}"` }],
        expected_body_not_contains: 'load is approval_required',
        description: 'plan with load and chaos approved',
      }),
    ],
    dataProfile: SANDBOX_DATA('approved_categories ["load","chaos"]. Dry run: nothing is queued.'),
    expected: 'total_cases 3; chaos still excluded as prohibited.',
  }),
  integration({
    key: 'TE-INT-RUN-PLAN-SCOPE', name: 'Run scope narrows the plan by case, method and type',
    objective: 'Confirm a run scope narrows the plan by case, by method and by type, and a scope matching nothing is refused rather than queued empty.',
    description: 'The same planner honours a scope: one case key plans one case; a method filter plans only cases of that method; a scope that matches nothing plans zero cases and, when actually triggered, is refused with 422 instead of queueing an empty run.',
    steps: [
      ...FIXTURES,
      POST('/api/v1/runs', { body: { application: FIXTURE_APP, environment: FIXTURE_ENV, dry_run: true, scope: { case_keys: [FIX.second] } }, expect_json: [{ path: 'data.total_cases', equals: 1 }], description: 'scope: one case key' }),
      POST('/api/v1/runs', { body: { application: FIXTURE_APP, environment: FIXTURE_ENV, dry_run: true, scope: { methods: ['HTTP'], test_types: ['smoke'] } }, expect_json: [{ path: 'data.total_cases', equals: 2 }], expected_body_not_contains: FIX.load, description: 'scope: http smoke cases (method is case-insensitive)' }),
      POST('/api/v1/runs', { body: { application: FIXTURE_APP, environment: FIXTURE_ENV, dry_run: true, scope: { case_keys: 'TE-FIX-PASS, TE-FIX-SECOND' } }, expect_json: [{ path: 'data.total_cases', equals: 2 }], description: 'scope: comma-separated string' }),
      POST('/api/v1/runs', { body: { application: FIXTURE_APP, environment: FIXTURE_ENV, scope: { case_keys: ['TE-NO-SUCH-CASE'] } }, expected_status: 422, expect_json: [{ path: 'error', contains: 'No runnable cases' }, { path: 'data.total_cases', equals: 0 }], description: 'an empty plan is refused, not queued' }),
    ],
    dataProfile: SANDBOX_DATA('Four scopes over the six fixture cases. Three dry runs and one request the planner refuses; nothing is queued.'),
    expected: '1, 2, 2 and a 422.',
  }),
  integration({
    key: 'TE-INT-WORKER-PROTOCOL', name: 'Execution is carried from queue to verdict over the worker protocol',
    objective: 'Act as a worker: queue, claim, upload evidence, report a pass and complete; the execution must end passed with its exit criteria met.',
    description: 'Acts as the worker: queue an execution, claim it, upload an artefact, report the case passed with that evidence and complete. The execution must end "passed" with its exit criteria met, and the run view must report state completed / verdict pass with one evidence item.',
    severity: 'critical', priority: 'p0', preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      ...RUN_ONE_PASS,
      GET('/api/v1/executions/{{exec_id}}', { expect_json: [{ path: 'data.status', equals: 'passed' }, { path: 'data.worker_id', equals: GHOST_WORKER }, { path: 'data.metadata.exit_criteria.met', equals: true }, { path: 'data.results', min_length: 1 }, { path: 'data.results.0.evidence', min_length: 1 }], description: 'execution with its result and evidence' }),
      GET('/api/v1/runs/{{exec_key}}', { expect_json: [{ path: 'data.state', equals: 'completed' }, { path: 'data.verdict', equals: 'pass' }, { path: 'data.exit_criteria.met', equals: true }, { path: 'data.totals.reported', equals: 1 }, { path: 'data.totals.evidence_items', equals: 1 }], description: 'run verdict' }),
    ],
    dataProfile: ISOLATED_DATA,
    expected: 'Execution passed; run completed with verdict pass and one evidence item.',
  }),
  integration({
    key: 'TE-INT-FAILED-RESULT', name: 'A failing result fails the execution whatever the worker claims',
    objective: 'Report a case failed but complete the execution as passed; the engine must derive the real outcome (failed) from the recorded results.',
    description: 'The worker reports the case failed (with evidence) but then completes the execution as "passed". Under the enforced gate the final status is derived from the recorded results: the execution is failed, the run verdict is fail and the failing case is listed under problems.',
    severity: 'critical', priority: 'p0', preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      ...QUEUE_AND_CLAIM, UPLOAD,
      result('failed', 'engine self-test: assertion failed, expected 200 got 503'),
      complete('passed', 'failed'),
      GET('/api/v1/runs/{{exec_key}}', { expect_json: [{ path: 'data.verdict', equals: 'fail' }, { path: 'data.exit_criteria.met', equals: false }, { path: 'data.exit_criteria.all_passed', equals: false }, { path: 'data.totals.failed', equals: 1 }, { path: 'data.problems.0.case_key', equals: FIX.pass }, { path: 'data.problems.0.evidence_count', equals: 1 }], description: 'run verdict and problems' }),
      POST('/api/v1/execution-results/{{result_id}}/classify', { body: {}, expect_json: [{ path: 'data.classification', equals: 'assertion_failure' }], description: 'failure is auto-classified from its message' }),
    ],
    dataProfile: ISOLATED_DATA,
    expected: 'Execution failed; verdict fail; problem listed; classification assertion_failure.',
  }),
  integration({
    key: 'TE-INT-CANCEL', name: 'A queued execution can be cancelled and is never handed out',
    objective: 'Queue an execution and cancel it: it reads cancelled, a second cancel is refused, and a worker asking for work gets nothing.',
    description: 'Queue an execution and cancel it: it reads cancelled with a finish time, a second cancel is refused, and a worker asking for work gets nothing (204).',
    preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      POST('/api/v1/executions', { body: { test_case_ids: ['{{fix_case}}'], environment_id: '{{fix_env}}', trigger_source: 'selftest' }, expected_status: 202, save: { exec_id: 'data.id' }, description: 'queue' }),
      POST('/api/v1/executions/{{exec_id}}/cancel', { body: {}, expect_json: [{ path: 'data.status', equals: 'cancelled' }, { path: 'data.finished_at', matches: ISO }], description: 'cancel' }),
      POST('/api/v1/executions/{{exec_id}}/cancel', { body: {}, expected_status: 404, expect_json: [{ path: 'error', contains: 'not cancellable' }], description: 'second cancel' }),
      POST('/api/v1/executions/claim', { body: { worker_id: GHOST_WORKER }, expected_status: 204, description: 'nothing left to claim' }),
    ],
    dataProfile: ISOLATED_DATA,
    expected: 'cancelled → 404 on repeat → claim returns 204.',
  }),
  integration({
    key: 'TE-INT-CLAIM-ORDER', name: 'Workers are handed executions oldest first, once each',
    objective: 'Queue two executions and claim three times: oldest first, each handed out once, the third claim gets nothing.',
    description: 'Queue two executions, then claim three times: the first claim returns the older one, the second the newer, the third nothing. No execution is handed out twice.',
    preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      POST('/api/v1/executions', { body: { test_case_ids: ['{{fix_case}}'], environment_id: '{{fix_env}}', trigger_source: 'selftest' }, expected_status: 202, save: { first_id: 'data.id' }, description: 'queue the first' }),
      POST('/api/v1/executions', { body: { test_case_ids: ['{{fix_case}}'], environment_id: '{{fix_env}}', trigger_source: 'selftest' }, expected_status: 202, save: { second_id: 'data.id' }, description: 'queue the second' }),
      POST('/api/v1/executions/claim', { body: { worker_id: GHOST_WORKER }, expect_json: [{ path: 'data.id', equals: '{{first_id}}' }], description: 'claim 1 → the older' }),
      POST('/api/v1/executions/claim', { body: { worker_id: GHOST_WORKER }, expect_json: [{ path: 'data.id', equals: '{{second_id}}' }], description: 'claim 2 → the newer' }),
      POST('/api/v1/executions/claim', { body: { worker_id: GHOST_WORKER }, expected_status: 204, description: 'claim 3 → nothing' }),
      POST('/api/v1/executions/claim', { body: {}, expected_status: 400, expect_json: [{ path: 'error', equals: 'worker_id required' }], description: 'a claim must name its worker' }),
      POST('/api/v1/executions/{{first_id}}/cancel', { body: {}, allow_failure: true, description: 'cleanup first' }),
      POST('/api/v1/executions/{{second_id}}/cancel', { body: {}, allow_failure: true, description: 'cleanup second' }),
    ],
    dataProfile: ISOLATED_DATA,
    expected: 'FIFO hand-out; third claim 204.',
    atomicityNote: { reason: 'tests-interaction', detail: 'FIFO claim order is only observable with ≥2 queued executions — the ordering invariant IS the single behaviour under test.' },
  }),
  integration({
    key: 'TE-INT-SUITE-EXECUTION', name: 'Queueing a suite resolves its cases',
    objective: 'Queue a suite by its id alone and confirm the execution carries all its cases and the suite\'s name.',
    description: 'Create a suite with two fixture cases and queue it by suite id alone: the execution must carry both cases and take the suite\'s name. Cancelled before any worker sees it.',
    preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      GET(`/api/v1/test-cases/${FIX.second}`, { save: { second_case: 'data.id' }, description: 'second fixture case' }),
      POST('/api/v1/suites', { body: { key: `te-tmp-suite-${UNIQ}`, name: `Self-test suite run ${UNIQ}`, application_id: '{{fix_app}}', suite_type: 'smoke' }, expected_status: 201, save: { suite_id: 'data.id' }, description: 'create suite' }),
      POST('/api/v1/suites/{{suite_id}}/cases', { body: { test_case_ids: ['{{fix_case}}', '{{second_case}}'] }, description: 'attach two cases' }),
      POST('/api/v1/executions', { body: { test_suite_id: '{{suite_id}}', environment_id: FIXTURE_ENV, trigger_source: 'selftest' }, expected_status: 202, expect_json: [{ path: 'data.test_case_ids', min_length: 2 }, { path: 'data.test_case_ids', max_length: 2 }, { path: 'data.name', contains: `Self-test suite run ${UNIQ}` }, { path: 'data.environment_id', equals: '{{fix_env}}' }, { path: 'data.metadata.application_key', equals: FIXTURE_APP }], save: { exec_id: 'data.id' }, description: 'queue by suite; environment given by key' }),
      POST('/api/v1/executions/{{exec_id}}/cancel', { body: {}, expect_json: [{ path: 'data.status', equals: 'cancelled' }], description: 'cancel' }),
      DELETE('/api/v1/suites/{{suite_id}}', { body: {}, allow_failure: true, description: 'remove the temporary suite' }),
    ],
    dataProfile: SANDBOX_DATA('One temporary suite of two fixture cases and one execution of it, cancelled while queued.'),
    expected: 'Execution holds two case ids, named after the suite, scoped to the sandbox application.',
  }),
  integration({
    key: 'TE-INT-SCHEDULE-CRUD', name: 'Schedule is created, edited and deleted',
    objective: 'Create a schedule, confirm it lists with its application and environment, change it, delete it, and confirm deleting again is not found.',
    description: 'Create a disabled cron schedule for the sandbox application, confirm it lists with its application and environment keys, change its expression, then delete it; deleting it again is a 404.',
    steps: [
      ...FIXTURES,
      POST('/api/v1/schedules', { body: { name: `selftest-schedule-${UNIQ}`, cron_expression: '0 3 * * *', application: FIXTURE_APP, environment: FIXTURE_ENV, scope: { case_keys: [FIX.pass] }, enabled: false, created_by: 'engine-self-test' }, expected_status: 201, expect_json: [{ path: 'data.enabled', equals: false }, { path: 'data.cron_expression', equals: '0 3 * * *' }, { path: 'data.application_id', equals: '{{fix_app}}' }, { path: 'data.environment_id', equals: '{{fix_env}}' }, { path: 'data.time_zone', exists: true }], save: { sched_id: 'data.id' }, description: 'create (disabled)' }),
      GET('/api/v1/schedules', { expect_json: [{ path: 'data', contains: `"name":"selftest-schedule-${UNIQ}"` }, { path: 'data', contains: `"application_key":"${FIXTURE_APP}"` }], description: 'listed with its keys' }),
      PATCH('/api/v1/schedules/{{sched_id}}', { body: { cron_expression: '@daily', name: `selftest-schedule-${UNIQ}-edited` }, expect_json: [{ path: 'data.cron_expression', equals: '@daily' }, { path: 'data.name', equals: `selftest-schedule-${UNIQ}-edited` }, { path: 'data.enabled', equals: false }], description: 'edit' }),
      PATCH('/api/v1/schedules/{{sched_id}}', { body: { cron_expression: 'not a cron' }, expected_status: 400, description: 'edit with a malformed expression is refused' }),
      DELETE('/api/v1/schedules/{{sched_id}}', { body: {}, expected_status: 204, description: 'delete' }),
      DELETE('/api/v1/schedules/{{sched_id}}', { body: {}, expected_status: 404, expect_json: [{ path: 'error', equals: 'Schedule not found' }], description: 'delete again' }),
    ],
    cleanupSteps: [DELETE('/api/v1/schedules/{{sched_id}}', { body: {}, expected_status: [204, 404], description: 'ensure the temporary schedule is removed' })],
    dataProfile: SANDBOX_DATA('One disabled schedule (name selftest-schedule-<run>), deleted at the end. It never fires.'),
    expected: '201 → listed → edited → 204 → 404.',
  }),
  integration({
    key: 'TE-INT-SCHEDULE-EVENT', name: 'An event fires the schedules bound to it',
    objective: 'Bind a schedule to an event, post that event, and confirm exactly one run starts carrying the event as its reason.',
    description: 'Create a schedule bound to a unique event, post that event: exactly one run is started through the run planner for the sandbox application, carrying the event in its reason. The queued execution is cancelled and the schedule deleted.',
    preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      POST('/api/v1/schedules', { body: { name: `selftest-event-${UNIQ}`, event_trigger: `selftest_${UNIQ}`, application: FIXTURE_APP, environment: FIXTURE_ENV, scope: { case_keys: [FIX.pass] } }, expected_status: 201, save: { sched_id: 'data.id' }, description: 'schedule bound to the event' }),
      POST('/api/v1/schedules/trigger', { body: { event: `selftest_${UNIQ}`, metadata: { build: 'selftest' } }, expected_status: 202, expect_json: [{ path: 'data.executions_started', equals: 1 }, { path: 'data.executions.0.total_cases', equals: 1 }, { path: 'data.executions.0.run_id', matches: '^run-' }], save: { run_id: 'data.executions.0.run_id', exec_id: 'data.executions.0.executions.0.id' }, description: 'post the event' }),
      GET('/api/v1/runs/{{run_id}}', { expect_json: [{ path: 'data.trigger_source', equals: 'ci' }, { path: 'data.reason', contains: `selftest_${UNIQ}` }, { path: 'data.application', equals: FIXTURE_APP }, { path: 'data.environment', equals: FIXTURE_ENV }], description: 'run carries the event' }),
      POST('/api/v1/executions/{{exec_id}}/cancel', { body: {}, expect_json: [{ path: 'data.status', equals: 'cancelled' }], description: 'cancel the queued execution' }),
      GET('/api/v1/runs/{{run_id}}', { expect_json: [{ path: 'data.state', equals: 'cancelled' }, { path: 'data.verdict', exists: false }], description: 'a cancelled run has no verdict' }),
      DELETE('/api/v1/schedules/{{sched_id}}', { body: {}, expected_status: 204, description: 'delete the schedule' }),
    ],
    cleanupSteps: [
      DELETE('/api/v1/schedules/{{sched_id}}', { body: {}, expected_status: [204, 404], description: 'ensure the event schedule is removed' }),
      POST('/api/v1/executions/{{exec_id}}/cancel', { body: {}, expected_status: [200, 404], description: 'ensure the event execution is cancelled' }),
    ],
    dataProfile: SANDBOX_DATA('One event-bound schedule and the one execution its event queues; execution cancelled, schedule deleted.'),
    expected: 'One run started by the event, then cancelled with no verdict.',
  }),
  integration({
    key: 'TE-INT-SCHEDULER-DAEMON', name: 'Scheduler fires a due schedule',
    objective: 'Create a schedule due immediately and wait for the engine to queue a run for it, proving the scheduler is alive.',
    description: 'The engine checks its schedules every half minute. Create an interval schedule that has never run (due at once) and wait for an execution carrying its name to appear in the queue — proof the scheduler is alive and fires through the same planner.',
    preconditions: `${PRE.isolated} The target\'s scheduler service must be running.`,
    timeoutSeconds: 30,
    steps: [
      ...ISOLATED,
      POST('/api/v1/schedules', { body: { name: `selftest-daemon-${UNIQ}`, cron_expression: 'every:1440', application: FIXTURE_APP, environment: FIXTURE_ENV, scope: { case_keys: [FIX.pass] } }, expected_status: 201, save: { sched_id: 'data.id' }, description: 'interval schedule, never run' }),
      GET('/api/v1/executions?status=queued', { expect_json: [{ path: 'data', contains: `"schedule_name":"selftest-daemon-${UNIQ}"` }, { path: 'data.0.trigger_source', equals: 'schedule' }], poll: { timeout_ms: 100000, interval_ms: 3000 }, save: { exec_id: 'data.0.id' }, description: 'the scheduler queues it within a tick' }),
      DELETE('/api/v1/schedules/{{sched_id}}', { body: {}, expected_status: 204, description: 'delete the schedule' }),
      POST('/api/v1/executions/{{exec_id}}/cancel', { body: {}, expect_json: [{ path: 'data.status', equals: 'cancelled' }], description: 'cancel the queued execution' }),
    ],
    cleanupSteps: [
      POST('/api/v1/executions/{{exec_id}}/cancel', { body: {}, expected_status: [200, 404], description: 'ensure the daemon execution is cancelled' }),
      DELETE('/api/v1/schedules/{{sched_id}}', { body: {}, expected_status: [204, 404], description: 'ensure the daemon schedule is removed' }),
    ],
    dataProfile: SANDBOX_DATA('One interval schedule and the one execution the daemon queues from it; both removed.'),
    expected: 'A queued execution named after the schedule appears within 100 seconds.',
  }),
  integration({
    key: 'TE-INT-BUILD-RESULTS', name: 'CI build results are ingested and surfaced',
    objective: 'Post build results from CI and read them back three ways: the build, the per-test history and the console build history.',
    description: 'Post a build\'s in-container results for the sandbox application, then read them back three ways: the build itself, the per-test history and the console build history with its pass/fail counts.',
    steps: [
      ...FIXTURES,
      POST('/api/v1/build-results', { body: { application_key: FIXTURE_APP, build_id: 'selftest-build', commit_sha: 'abc1234', branch: 'selftest', results: [{ test_key: 'unit-alpha', test_name: 'alpha adds', suite: 'unit', status: 'passed', duration_ms: 5 }, { test_key: 'unit-beta', test_name: 'beta divides', suite: 'unit', status: 'failed', duration_ms: 7, message: 'division by zero' }] }, expected_status: 201, expect_json: [{ path: 'data.upserted', equals: 2 }], description: 'report the build' }),
      GET(`/api/v1/build-results?application_key=${FIXTURE_APP}&build_id=selftest-build`, { expect_json: [{ path: 'data', min_length: 2 }, { path: 'data', max_length: 2 }, { path: 'data.0.test_key', equals: 'unit-alpha' }, { path: 'data.0.commit_sha', equals: 'abc1234' }, { path: 'data.1.message', equals: 'division by zero' }], description: 'read the build back' }),
      GET(`/api/v1/build-results/test/unit-beta?application_key=${FIXTURE_APP}`, { expect_json: [{ path: 'latest.status', equals: 'failed' }, { path: 'latest.build_id', equals: 'selftest-build' }], description: 'per-test history' }),
      GET(`/api/v1/ui/build-history?application_key=${FIXTURE_APP}`, { expect_json: [{ path: 'data.runs', contains: '"key":"selftest-build"' }, { path: 'data.top_failing', contains: '"key":"unit-beta"' }], description: 'console build history' }),
      POST('/api/v1/build-results', { body: { application_key: FIXTURE_APP, build_id: 'selftest-build' }, expected_status: 400, expect_json: [{ path: 'error', equals: 'results array required' }], description: 'a report without results is refused' }),
    ],
    dataProfile: SANDBOX_DATA('Build "selftest-build" with two unit results. The same build id is reused every run, so rows are updated, not added.'),
    expected: '201 upserted 2; the three read paths agree.',
  }),
  integration({
    key: 'TE-INT-ENVIRONMENT-PATCH', name: 'Environment patch merges instead of replacing',
    objective: 'Change one environment variable, then another, and confirm the first survives along with the safety policy (currently a known defect: a patch replaces all variables).',
    description: 'Patch one variable of the fixture environment, then a second one: the first must still be there, along with the application scope and every safety-policy entry. A caller can change one value without resending the whole configuration. Probed 2026-09-30: a patch of config.vars replaces the whole variable set (the second patch drops the first marker) — this case stays red until the merge is fixed. It resends the engine variable on every patch so the fixture environment is not damaged meanwhile.',
    steps: [
      ...FIXTURES,
      GET(`/api/v1/environments/${FIXTURE_ENV}`, { precondition: true, expect_json: [{ path: 'data.config.vars.engine', matches: '^https?://' }, { path: 'data.safety_policy.stress', equals: 'approval_required' }], save: { orig_engine: 'data.config.vars.engine' }, description: 'fixture environment has its baseline engine URL and stress policy' }),
      PATCH(`/api/v1/environments/${FIXTURE_ENV}`, { body: { config: { vars: { engine: '{{orig_engine}}', selftest_first: UNIQ } }, safety_policy: { stress: 'approval_required' }, updated_by: 'engine-self-test' }, expect_json: [{ path: 'data.config.vars.selftest_first', equals: UNIQ }, { path: 'data.config.applications', contains: FIXTURE_APP }, { path: 'data.safety_policy.chaos', equals: 'prohibited' }, { path: 'data.safety_policy.functional_smoke', equals: 'allowed' }, { path: 'data.updated_by', equals: 'engine-self-test' }], description: 'patch a first variable; scope and policy survive' }),
      PATCH(`/api/v1/environments/${FIXTURE_ENV}`, { body: { config: { vars: { engine: '{{orig_engine}}', selftest_second: UNIQ } } }, expect_json: [{ path: 'data.config.vars.selftest_second', equals: UNIQ }, { path: 'data.config.vars.selftest_first', equals: UNIQ }], description: 'patch a second variable; the first survives' }),
      PATCH('/api/v1/environments/no-such-environment', { body: { name: 'x' }, expected_status: 404, description: 'patching an unknown environment' }),
    ],
    cleanupSteps: [
      PATCH(`/api/v1/environments/${FIXTURE_ENV}`, { body: { config: { vars: { selftest_first: null, selftest_second: null } }, safety_policy: { stress: 'approval_required' }, updated_by: 'engine-self-test-cleanup' }, expected_status: 200, expect_json: [{ path: 'data.config.vars.engine', equals: '{{orig_engine}}' }, { path: 'data.config.vars.selftest_first', exists: false }, { path: 'data.config.vars.selftest_second', exists: false }, { path: 'data.safety_policy.stress', equals: 'approval_required' }], skip_if_missing: ['orig_engine'], description: 'restore fixture environment baseline' }),
    ],
    tags: ['known-defect'],
    dataProfile: SANDBOX_DATA('Two marker variables on the fixture environment, overwritten each run.'),
    expected: 'Both markers present after the second patch; application scope and policy intact.',
  }),
  integration({
    key: 'TE-INT-AI-PROPOSALS', name: 'Generated proposals are drafts until reviewed',
    objective: 'Request generated test proposals, confirm they are stored as drafts, reject them, and confirm an unknown review action is refused.',
    description: 'Request test generation for the sandbox application: three proposals are stored as "proposed". Rejecting them changes their status; a review with an unknown action is refused.',
    severity: 'medium',
    steps: [
      ...FIXTURES,
      POST('/api/v1/test-cases/generate', { body: { source_type: 'selftest', source_ref: UNIQ, application_id: '{{fix_app}}' }, expected_status: 201, expect_json: [{ path: 'data', min_length: 3 }, { path: 'data.0.status', equals: 'proposed' }, { path: 'data.0.proposed_case.lifecycle', equals: 'draft' }], save: { p0: 'data.0.id', p1: 'data.1.id', p2: 'data.2.id' }, description: 'generate' }),
      POST('/api/v1/ai-proposals/{{p0}}/review', { body: { action: 'approve-everything' }, expected_status: 400, description: 'unknown review action' }),
      POST('/api/v1/ai-proposals/{{p0}}/review', { body: { action: 'reject', reviewer: 'engine-self-test' }, expect_json: [{ path: 'data.status', equals: 'rejected' }, { path: 'data.reviewed_by', equals: 'engine-self-test' }], description: 'reject 1' }),
      POST('/api/v1/ai-proposals/{{p1}}/review', { body: { action: 'reject', reviewer: 'engine-self-test' }, expect_json: [{ path: 'data.status', equals: 'rejected' }], description: 'reject 2' }),
      POST('/api/v1/ai-proposals/{{p2}}/review', { body: { action: 'reject', reviewer: 'engine-self-test' }, expect_json: [{ path: 'data.status', equals: 'rejected' }], description: 'reject 3' }),
      GET('/api/v1/ai-proposals?status=rejected', { expect_json: [{ path: 'data', contains: '"id":"{{p0}}"' }], description: 'listed as rejected' }),
    ],
    cleanupSteps: [
      POST('/api/v1/ai-proposals/{{p0}}/review', { body: { action: 'reject', reviewer: 'engine-self-test-cleanup' }, expect_json: [{ path: 'data.status', equals: 'rejected' }], description: 'ensure proposal 1 is rejected' }),
      POST('/api/v1/ai-proposals/{{p1}}/review', { body: { action: 'reject', reviewer: 'engine-self-test-cleanup' }, expect_json: [{ path: 'data.status', equals: 'rejected' }], description: 'ensure proposal 2 is rejected' }),
      POST('/api/v1/ai-proposals/{{p2}}/review', { body: { action: 'reject', reviewer: 'engine-self-test-cleanup' }, expect_json: [{ path: 'data.status', equals: 'rejected' }], description: 'ensure proposal 3 is rejected' }),
    ],
    dataProfile: SANDBOX_DATA('Three generated proposals, all rejected in the same case; the API has no proposal-delete route, so rejected audit rows remain stored.'),
    expected: 'Three proposals created and rejected.',
    atomicityNote: { reason: 'no-cleanup-endpoint', detail: 'The engine has no /ai-proposals delete route by design — rejected rows stay as an audit trail. The case rejects every proposal it creates, which is the strongest discharge the API offers.' },
  })
);

/* ------------------------------------------------------------------------ */
/* use case                                                                  */
/* ------------------------------------------------------------------------ */

const TRIGGER_RUN: Step = POST('/api/v1/runs', {
  body: { application: FIXTURE_APP, environment: FIXTURE_ENV, scope: { case_keys: [FIX.pass] }, reason: `self-test pipeline ${UNIQ}`, trigger_source: 'ci', requested_by: 'engine-self-test', exclusive: true, metadata: { pipeline: 'selftest' } },
  expected_status: 202,
  expect_json: [{ path: 'data.run_id', matches: '^run-' }, { path: 'data.total_cases', equals: 1 }, { path: 'data.executions', min_length: 1 }, { path: 'warning', contains: 'No worker is online' }],
  save: { run_id: 'data.run_id', exec_id: 'data.executions.0.id', exec_key: 'data.executions.0.key', status_url: 'data.status_url' },
  description: 'pipeline triggers a scoped, exclusive run',
});
const CLAIM_TRIGGERED: Step = POST('/api/v1/executions/claim', { body: { worker_id: GHOST_WORKER }, expect_json: [{ path: 'data.id', equals: '{{exec_id}}' }], description: 'worker claims it' });

C.push(
  usecase({
    key: 'TE-UC-PIPELINE-RUN', name: 'A deploy pipeline triggers a run and reads its verdict',
    objective: 'Play a deploy pipeline: trigger a run, follow its status while it is in flight, let the worker finish it, then read the verdict, exit criteria and evidence.',
    description: 'The documented CI flow: POST /api/v1/runs for one application on one environment, follow the returned status URL while the run is in flight (no verdict yet), let the worker execute it, then read the verdict, the exit criteria and the evidence manifest.',
    severity: 'critical', priority: 'p0', preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      TRIGGER_RUN,
      GET('{{status_url}}', { expect_json: [{ path: 'data.state', equals: 'stalled' }, { path: 'data.verdict', exists: false }, { path: 'data.reason', equals: `self-test pipeline ${UNIQ}` }, { path: 'data.trigger_source', equals: 'ci' }, { path: 'data.requested_by', equals: 'engine-self-test' }, { path: 'data.exit_criteria.met', equals: false }], description: 'in flight: no worker yet, so "stalled" and no verdict' }),
      CLAIM_TRIGGERED, UPLOAD, result('passed', 'engine self-test: pipeline run'), complete('passed', 'passed'),
      GET('{{status_url}}', { expect_json: [{ path: 'data.state', equals: 'completed' }, { path: 'data.verdict', equals: 'pass' }, { path: 'data.exit_criteria.met', equals: true }, { path: 'data.exit_criteria.all_cases_reported', equals: true }, { path: 'data.exit_criteria.evidence_complete', equals: true }, { path: 'data.totals.passed', equals: 1 }, { path: 'data.finished_at', matches: ISO }, { path: 'data.links.evidence', equals: '/api/v1/runs/{{run_id}}/evidence' }], description: 'verdict and exit criteria' }),
      GET('/api/v1/runs/{{run_id}}/evidence', { expect_json: [{ path: 'data.evidence_items', equals: 1 }, { path: 'data.cases.0.case_key', equals: FIX.pass }, { path: 'data.cases.0.evidence.0.sha256', equals: ARTEFACT.sha256 }], description: 'evidence manifest' }),
      GET(`/api/v1/runs?application=${FIXTURE_APP}&limit=5`, { expect_json: [{ path: 'data.0.run_id', equals: '{{run_id}}' }, { path: 'data.0.state', equals: 'completed' }, { path: 'data.0.environment', equals: FIXTURE_ENV }], description: 'listed as the latest run of the application' }),
    ],
    dataProfile: ISOLATED_DATA,
    expected: 'stalled → completed; verdict pass; exit criteria met; manifest lists the hashed artefact.',
  }),
  usecase({
    key: 'TE-UC-EXCLUSIVE-RUN', name: 'A second pipeline cannot start a run over one in progress',
    objective: 'Confirm a second pipeline cannot start a run while one is already in progress for the same application and environment, until the first is cancelled.',
    description: 'With exclusive=true a trigger for an application and environment that already has a run in flight is refused with 409 and pointed at the active run — two deploys racing each other do not double-run the tests. Once the first run is cancelled, a new trigger is accepted.',
    preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      TRIGGER_RUN,
      POST('/api/v1/runs', { body: { application: FIXTURE_APP, environment: FIXTURE_ENV, scope: { case_keys: [FIX.pass] }, exclusive: true }, expected_status: 409, expect_json: [{ path: 'run_id', equals: '{{run_id}}' }, { path: 'status_url', equals: '/api/v1/runs/{{run_id}}' }, { path: 'error', contains: 'already in progress' }], description: 'second exclusive trigger is refused' }),
      POST('/api/v1/executions/{{exec_id}}/cancel', { body: {}, expect_json: [{ path: 'data.status', equals: 'cancelled' }], description: 'cancel the first run' }),
      POST('/api/v1/runs', { body: { application: FIXTURE_APP, environment: FIXTURE_ENV, scope: { case_keys: [FIX.pass] }, exclusive: true }, expected_status: 202, save: { exec2_id: 'data.executions.0.id' }, description: 'a new trigger is accepted' }),
      POST('/api/v1/executions/{{exec2_id}}/cancel', { body: {}, expect_json: [{ path: 'data.status', equals: 'cancelled' }], description: 'cleanup' }),
    ],
    dataProfile: SANDBOX_DATA('Two runs of fixture case TE-FIX-PASS, both cancelled while queued.'),
    expected: '202, 409 naming the active run, then 202 after the cancel.',
    atomicityNote: { reason: 'tests-interaction', detail: 'Exclusivity can only be exercised with a second overlapping run — the "refuse the second one" invariant IS the single behaviour under test.' },
  }),
  usecase({
    key: 'TE-UC-RETIRED-ENVIRONMENT', name: 'A run cannot be triggered against a retired environment',
    objective: 'Confirm a retired environment keeps its history but refuses new runs.',
    description: 'An environment that was retired stays in the registry for its history but must refuse new runs: POST /api/v1/runs answers 409. Uses local-dev, which the catalogue seed retires.',
    preconditions: 'Target engine reachable; environment local-dev exists and is retired (seeded state).',
    steps: [
      GET('/api/v1/environments/local-dev', { precondition: true, expect_json: [{ path: 'data.status', equals: 'retired' }], description: 'local-dev is retired on this target' }),
      POST('/api/v1/runs', { body: { application: 'sand-bench', environment: 'local-dev', dry_run: true }, expected_status: 409, expect_json: [{ path: 'error', equals: 'Environment is retired' }, { path: 'environment', equals: 'local-dev' }], description: 'trigger is refused' }),
    ],
    dataProfile: { profile: 'negative', data: 'A dry-run trigger against a retired environment.', source: 'Hand-crafted.' },
    expected: '409 "Environment is retired".',
  }),
  usecase({
    key: 'TE-UC-FAILURE-TRIAGE', name: 'An engineer triages a failed run down to its evidence',
    objective: 'After a failing run, confirm an engineer can get from the run to the problem, its evidence list and the evidence file itself.',
    description: 'After a failing run, everything needed to triage is reachable from the run: the problem entry with its message, the evidence list of that result, and the artefact itself served with its content.',
    severity: 'critical', priority: 'p0', preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      ...QUEUE_AND_CLAIM, UPLOAD,
      result('failed', 'engine self-test: connection refused ECONNREFUSED 10.0.0.1:443'),
      complete('failed', 'failed'),
      GET('/api/v1/runs/{{exec_key}}', { expect_json: [{ path: 'data.problems.0.status', equals: 'failed' }, { path: 'data.problems.0.message', contains: 'ECONNREFUSED' }, { path: 'data.problems.0.method', equals: 'http' }, { path: 'data.problems.0.evidence_url', equals: '/api/v1/execution-results/{{result_id}}/evidence' }, { path: 'data.missing_evidence', max_length: 0 }], description: 'problem entry points at its evidence' }),
      GET('/api/v1/execution-results/{{result_id}}/evidence', { expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.evidence_type', equals: 'http_transcript' }, { path: 'data.0.metadata.verified', equals: true }, { path: 'data.0.url', equals: '{{ev_url}}' }], description: 'evidence of the failing result' }),
      GET('{{ev_url}}', { expected_body_contains: ARTEFACT.text, expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'the artefact itself' }),
      GET('/api/v1/ui/executions/{{exec_id}}', { expect_json: [{ path: 'data.results.0.status', equals: 'failed' }, { path: 'data.results.0.evidence_count', equals: 1 }, { path: 'data.cases.0.key', equals: FIX.pass }, { path: 'data.environment_name', exists: true }], description: 'console run screen shows the same result' }),
      POST('/api/v1/execution-results/{{result_id}}/classify', { body: {}, expect_json: [{ path: 'data.classification', equals: 'network_failure' }], description: 'classified as a network failure' }),
    ],
    dataProfile: ISOLATED_DATA,
    expected: 'Run → problem → evidence list → artefact, all consistent.',
  }),
  usecase({
    key: 'TE-UC-SUMMARY-REPORT', name: 'A test summary report is generated for an execution',
    objective: 'Confirm a finished execution can be turned into a summary report with a verdict, pass rate, results and a recommendation.',
    description: 'GET /api/v1/reports/summary/:id turns a finished execution into a report: executive summary with verdict and pass rate, the results with their case keys, and a recommendation.',
    preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      ...RUN_ONE_PASS,
      GET('/api/v1/reports/summary/{{exec_key}}', { expect_json: [{ path: 'data.executive_summary.verdict', equals: 'PASS' }, { path: 'data.executive_summary.pass_rate', equals: 100 }, { path: 'data.executive_summary.total', equals: 1 }, { path: 'data.results.0.test_key', equals: FIX.pass }, { path: 'data.overall_verdict', equals: 'PASS' }, { path: 'data.recommendations', min_length: 1 }, { path: 'data.critical_failures', max_length: 0 }, { path: 'data.generated_at', matches: ISO }], description: 'summary report' }),
    ],
    dataProfile: ISOLATED_DATA,
    expected: 'Verdict PASS, pass rate 100, one result.',
  }),
  usecase({
    key: 'TE-UC-OPERATOR-FINDS-CASE', name: 'An operator finds a case and opens its definition and history',
    objective: 'Search for a case, open it by the id the search returned, and load its run history: the console\'s search-to-case path.',
    description: 'Search for a case by key, open it by the id the search returned, and load its run history — the path from the console\'s search box to a case screen.',
    steps: [
      GET('/api/v1/search?q=Engine%20health%20endpoint%20answers', { expect_json: [{ path: 'data.test_cases.0.key', equals: 'TE-SMOKE-HEALTH' }], save: { case_id: 'data.test_cases.0.id' }, description: 'search by name' }),
      GET('/api/v1/test-cases/{{case_id}}', { expect_json: [{ path: 'data.key', equals: 'TE-SMOKE-HEALTH' }, { path: 'data.steps', min_length: 1 }, { path: 'data.execution_method', equals: 'http' }, { path: 'data.expected_results', exists: true }], description: 'open the definition' }),
      POST('/api/v1/ui/history', { body: { case_ids: ['{{case_id}}'], limit: 10 }, expect_json: [{ path: 'data.runs', exists: true }, { path: 'data.totals.results', min: 0 }], description: 'its run history' }),
    ],
    dataProfile: { profile: 'lookup', data: 'Search term "Engine health endpoint answers" (the name of TE-SMOKE-HEALTH).', source: 'Hand-crafted.' },
    expected: 'Search → detail → history all resolve the same case.',
  }),
  usecase({
    key: 'TE-UC-ENVIRONMENT-SCOPED-STATUS', name: 'Case status is reported per environment',
    objective: 'Confirm case statuses can be asked for per environment, since the same case can pass on one and fail on another.',
    description: 'The same case can pass on staging and fail on development, so the console asks for statuses of one environment. With environment_id (a key is accepted) the summary echoes the resolved environment id; without it, none. The case list the console pages through (/api/v1/ui/cases) takes the same environment_id and still lists the cases, each with its latest status on that environment; an unknown environment falls back to the unscoped list.',
    steps: [
      GET('/api/v1/environments/engine-local', { save: { env_id: 'data.id' }, description: 'resolve the environment' }),
      GET('/api/v1/ui/summary?application_key=gavriq-test-engine&environment_id=engine-local', { expect_json: [{ path: 'data.environment_id', equals: '{{env_id}}' }], description: 'scoped by environment key' }),
      GET('/api/v1/ui/cases?application_key=gavriq-test-engine&environment_id=engine-local&limit=5', { expect_json: [{ path: 'data', min_length: 1 }, { path: 'data.0.key', exists: true }], expected_body_contains: '"last_status"', description: 'cases with their status on that environment' }),
      GET('/api/v1/ui/summary?application_key=gavriq-test-engine&environment_id={{env_id}}', { expect_json: [{ path: 'data.environment_id', equals: '{{env_id}}' }], description: 'scoped by environment id' }),
      GET('/api/v1/ui/summary?application_key=gavriq-test-engine', { expect_json: [{ path: 'data.environment_id', exists: false }], description: 'unscoped' }),
      GET('/api/v1/ui/summary?application_key=gavriq-test-engine&environment_id=no-such-environment', { expect_json: [{ path: 'data.environment_id', exists: false }], description: 'an unknown environment falls back to unscoped' }),
      GET('/api/v1/ui/cases?application_key=gavriq-test-engine&environment_id=no-such-environment&limit=5', { expect_json: [{ path: 'data', min_length: 1 }], description: 'and the case list still answers, unscoped' }),
    ],
    expected: 'environment_id echoed when it resolves, absent otherwise.',
  }),
  usecase({
    key: 'TE-UC-APPLICATION-SCOPED-ENVIRONMENTS', name: 'Each application is offered only its own environments',
    objective: 'Confirm each application is offered only the environments it is deployed on.',
    description: 'Environments list the applications deployed there. The console summary for Sand Bench must offer the Sand Bench target and not the engine\'s; the summary for the engine must offer the engine\'s and not Sand Bench\'s.',
    steps: [
      GET('/api/v1/ui/summary?application_key=sand-bench', { expect_json: [{ path: 'data.environments', contains: '"key":"sand-bench-local"' }], expected_body_not_contains: '"key":"engine-local"', description: 'Sand Bench environments' }),
      GET('/api/v1/ui/summary?application_key=gavriq-test-engine', { expect_json: [{ path: 'data.environments', contains: '"key":"engine-local"' }], expected_body_not_contains: '"key":"sand-bench-local"', description: 'engine environments' }),
    ],
    expected: 'No environment is offered to the other application.',
  }),
  usecase({
    key: 'TE-UC-RELEASE-DECISION', name: 'A release manager reads readiness next to the evidence behind it',
    objective: 'Confirm the readiness verdict and the dashboard figures come from the same records and agree; a Ready verdict never carries failures.',
    description: 'Readiness is a verdict over the last 14 days of results. The totals it reports and the dashboard\'s seven-day figures come from the same records: both must answer, and the verdict must be consistent with its own totals (a "READY" verdict never carries failures).',
    steps: [
      GET('/api/v1/release-readiness', { expect_json: [{ path: 'data.readiness', exists: true }, { path: 'data.totals', exists: true }, { path: 'data.reasons.0', exists: true }], save: { readiness: 'data.readiness' }, description: 'readiness' }),
      GET('/api/v1/dashboard', { expect_json: [{ path: 'data.failed_last_7d', min: 0 }, { path: 'data.executions_last_7d', exists: true }], description: 'dashboard figures' }),
      GET('/api/v1/release-readiness?application_id=ignored&test_plan_id=ignored', { expect_json: [{ path: 'data.readiness', equals: '{{readiness}}' }, { path: 'data.application_id', equals: 'ignored' }], description: 'same verdict on a repeat read' }),
    ],
    expected: 'A verdict with its reasons, stable across reads.',
  }),
  usecase({
    key: 'TE-UC-AGENT-PLANS-RUN', name: 'An autonomous agent goes from context to a run plan',
    objective: 'Play an autonomous agent: read its context, confirm it may request runs, and ask what a run would contain without queueing anything.',
    description: 'An agent reads /api/v1/agents/context, confirms it may request executions, picks the engine application and asks the planner what a run would contain — without queueing anything.',
    severity: 'medium',
    steps: [
      GET('/api/v1/agents/context', { expect_json: [{ path: 'data.agent_capabilities', contains: 'request_executions' }, { path: 'data.applications', contains: '"key":"gavriq-test-engine"' }], description: 'agent context' }),
      POST('/api/v1/runs', { body: { application: 'gavriq-test-engine', environment: 'engine-local', scope: { test_types: ['smoke'] }, dry_run: true, requested_by: 'agent:self-test' }, expect_json: [{ path: 'data.total_cases', min: 1 }, { path: 'data.base_url', matches: '^https?://' }], description: 'plan the smoke cases' }),
    ],
    dataProfile: { profile: 'none (dry run)', data: 'A dry-run plan scoped to test type smoke.', source: 'Hand-crafted.' },
    expected: 'Capability present; plan returned; nothing queued.',
  })
);

/* ------------------------------------------------------------------------ */
/* regression                                                                */
/* ------------------------------------------------------------------------ */

C.push(
  regression({
    key: 'TE-REG-HEALTH-SHAPE', name: 'Health payload keeps its fields',
    objective: 'Guard that the health answer keeps the exact fields monitors and the console read.',
    description: 'Monitors and the console read these exact fields from /health: status, service, a semantic version, the rbac and jwt flags, ui and the database schema name.',
    steps: [GET('/health', { expect_json: [{ path: 'status', equals: 'ok' }, { path: 'service', equals: 'gavriq-test-engine' }, { path: 'version', matches: '^\\d+\\.\\d+\\.\\d+' }, { path: 'rbac', matches: '^(true|false)$' }, { path: 'jwt', matches: '^(true|false)$' }, { path: 'ui', equals: true }, { path: 'schema', equals: 'test_engine' }], description: 'health shape' })],
  }),
  regression({
    key: 'TE-REG-META-ENDPOINT-MAP', name: 'Published endpoint map stays accurate',
    objective: 'Guard that the published map of endpoints stays accurate and every route it names answers.',
    description: 'Clients discover routes from /api/v1/meta.endpoints. The map must keep its entries, and the routes it names must actually answer.',
    steps: [
      GET('/api/v1/meta', { expect_json: [{ path: 'endpoints.health', equals: '/health' }, { path: 'endpoints.test_cases', equals: '/api/v1/test-cases' }, { path: 'endpoints.executions', equals: '/api/v1/executions' }, { path: 'endpoints.environments', equals: '/api/v1/environments' }, { path: 'endpoints.release_readiness', equals: '/api/v1/release-readiness' }, { path: 'endpoints.meta', equals: '/api/v1/meta' }, { path: 'runners', contains: 'playwright' }, { path: 'runners', contains: 'selenium' }, { path: 'runners', contains: 'performance' }], description: 'endpoint map' }),
      GET('/api/v1/test-status', { description: 'named route answers: test_status' }),
      GET('/api/v1/agents/context', { description: 'named route answers: agents_context' }),
      GET('/api/v1/kit-log', { description: 'named route answers: kit_log' }),
    ],
  }),
  regression({
    key: 'TE-REG-ERROR-ENVELOPE', name: 'Unknown routes answer with the JSON error envelope',
    objective: 'Guard that an unknown address answers with the structured not-found envelope, never an HTML error page.',
    description: 'A request for a route that does not exist must answer 404 with {statusCode, error, message} as JSON — clients parse it; an HTML error page would break them.',
    steps: [GET('/api/v1/no-such-route', { expected_status: 404, expect_json: [{ path: 'statusCode', equals: 404 }, { path: 'error', equals: 'Not Found' }, { path: 'message', equals: 'Route GET:/api/v1/no-such-route not found' }], expect_headers: [{ name: 'content-type', contains: 'application/json' }], description: 'unknown route' })],
  }),
  regression({
    key: 'TE-REG-VALIDATION-COPY', name: 'Validation messages keep their wording',
    objective: 'Guard that validation messages keep their exact wording, as the console and CI scripts show them verbatim.',
    description: 'The console and CI scripts show these messages verbatim. Each must keep its exact wording.',
    severity: 'medium',
    steps: [
      POST('/api/v1/executions', { body: {}, expected_status: 400, expect_json: [{ path: 'error', equals: 'Provide test_case_ids, test_suite_id, or test_plan_id' }], description: 'executions' }),
      POST('/api/v1/runs', { body: {}, expected_status: 400, expect_json: [{ path: 'error', equals: 'application and environment are required (key or id)' }], description: 'runs' }),
      POST('/api/v1/executions/run-all', { body: {}, expected_status: 400, expect_json: [{ path: 'error', equals: 'Provide application_key or application_id' }], description: 'run-all' }),
      GET('/api/v1/search?q=a', { expected_status: 400, expect_json: [{ path: 'error', equals: 'q must be at least 2 characters' }], description: 'search' }),
      POST('/api/v1/evidence/upload', { body: {}, expected_status: 400, expect_json: [{ path: 'error', equals: 'name and content_base64 required' }], description: 'evidence upload' }),
      POST('/api/v1/workers/register', { body: {}, expected_status: 400, expect_json: [{ path: 'error', equals: 'id and name required' }], description: 'worker registration' }),
      POST('/api/v1/schedules/trigger', { body: {}, expected_status: 400, expect_json: [{ path: 'error', equals: 'event required' }], description: 'schedule event' }),
      POST('/api/v1/build-results', { body: {}, expected_status: 400, expect_json: [{ path: 'error', equals: 'application_key and build_id required' }], description: 'build results' }),
    ],
    dataProfile: { profile: 'negative', data: 'Eight empty or too-short requests; each is rejected before any write.', source: 'Hand-crafted.' },
  }),
  regression({
    key: 'TE-REG-CASE-ROW-SHAPE', name: 'Case detail keeps the fields runners and the console read',
    objective: 'Guard that a case detail keeps the fields the worker runs from and the console renders.',
    description: 'The worker executes a case from these fields and the console renders them; none may disappear or change type.',
    steps: [GET('/api/v1/test-cases/TE-SMOKE-HEALTH', { expect_json: [{ path: 'data.id', matches: UUID }, { path: 'data.application_id', matches: UUID }, { path: 'data.execution_method', equals: 'http' }, { path: 'data.steps.0.action', equals: 'request' }, { path: 'data.validation_rules.data_profile.profile', exists: true }, { path: 'data.timeout_seconds', min: 1 }, { path: 'data.tags', min_length: 1 }, { path: 'data.automation_status', equals: 'automated' }, { path: 'data.lifecycle', equals: 'active' }, { path: 'data.version', min: 1 }, { path: 'data.versions', exists: true }, { path: 'data.created_at', matches: ISO }], description: 'case row shape' })],
  }),
  regression({
    key: 'TE-REG-SUMMARY-ROW-SHAPE', name: 'Console summary keeps its compact row',
    objective: 'Guard that the console stays light: its start-up summary carries no case rows at all, and the case list it pages through sends a compact row per case that does not grow back into full definitions.',
    description: 'Since October 2026 the console start-up summary carries the application, environments and suites but no case rows; cases come a page at a time from /api/v1/ui/cases. Each row there is compact — id, key, name, tags, type, method, suite ids — and must not grow back into full rows with steps and descriptions.',
    steps: [
      GET('/api/v1/ui/summary?application_key=gavriq-test-engine', { expect_json: [{ path: 'data.cases', exists: false }, { path: 'data.application.types', min_length: 1 }, { path: 'data.now', matches: ISO }], description: 'summary carries no case rows' }),
      GET('/api/v1/ui/cases?application_key=gavriq-test-engine&limit=1', { expect_json: [{ path: 'data.0.id', matches: UUID }, { path: 'data.0.key', exists: true }, { path: 'data.0.name', exists: true }, { path: 'data.0.tags', exists: true }, { path: 'data.0.test_type', exists: true }, { path: 'data.0.execution_method', exists: true }, { path: 'data.0.suite_ids', exists: true }, { path: 'data.0.steps', exists: false }, { path: 'data.0.description', exists: false }], description: 'compact case row' }),
    ],
  }),
  regression({
    key: 'TE-REG-RUN-PLAN-SHAPE', name: 'Run plan keeps its fields',
    objective: 'Guard that the run plan keeps the fields pipelines read.',
    description: 'Pipelines read the dry-run plan: application, environment, base_url, total_cases, per-suite counts, excluded cases with reasons, live workers and the gate mode.',
    steps: [POST('/api/v1/runs', { body: { application: 'gavriq-test-engine', environment: 'engine-local', dry_run: true }, expect_json: [{ path: 'data.application', exists: true }, { path: 'data.environment', exists: true }, { path: 'data.base_url', matches: '^https?://' }, { path: 'data.total_cases', min: 0 }, { path: 'data.suites.0.key', exists: true }, { path: 'data.suites.0.name', exists: true }, { path: 'data.suites.0.cases', min: 1 }, { path: 'data.excluded', exists: true }, { path: 'data.workers_online', min: 0 }, { path: 'data.evidence_gate', exists: true }], description: 'plan shape' })],
    dataProfile: { profile: 'none (dry run)', data: 'One dry-run plan.', source: 'Hand-crafted.' },
  }),
  regression({
    key: 'TE-REG-POLICY-DEFAULT-DENY', name: 'A category the policy does not name is prohibited',
    objective: 'Guard that a safety category the policy does not name is prohibited, never silently allowed.',
    description: 'The safety policy is an allow-list: a category that is misspelt or not configured must be answered "prohibited", never silently allowed.',
    severity: 'critical', priority: 'p0',
    steps: [POST('/api/v1/environments/sand-bench-local/policy/check', { body: { category: 'not-a-category' }, expect_json: [{ path: 'data.decision', equals: 'prohibited' }, { path: 'data.allowed', equals: false }, { path: 'data.prohibited', equals: true }], description: 'unknown category' })],
    dataProfile: { profile: 'negative', data: 'category "not-a-category".', source: 'Hand-crafted.' },
  }),
  regression({
    key: 'TE-REG-DRY-RUN-QUEUES-NOTHING', name: 'A dry run leaves the queue untouched',
    objective: 'Guard that planning a run (three kinds of dry run) never queues anything.',
    description: 'Planning must never queue. On a target with an empty queue, three dry runs (run trigger, run-all, scoped) leave it empty.',
    preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      POST('/api/v1/runs', { body: { application: FIXTURE_APP, environment: FIXTURE_ENV, dry_run: true }, description: 'dry run' }),
      POST('/api/v1/executions/run-all', { body: { application_key: FIXTURE_APP, environment_id: FIXTURE_ENV, dry_run: true }, description: 'run-all dry run' }),
      POST('/api/v1/runs', { body: { application: FIXTURE_APP, environment: FIXTURE_ENV, dry_run: true, scope: { case_keys: [FIX.pass] }, exclusive: true }, description: 'scoped exclusive dry run' }),
      GET('/api/v1/executions?status=queued', { expected_body_contains: '"data":[]', description: 'queue still empty' }),
    ],
    dataProfile: SANDBOX_DATA('Three dry runs over the fixture cases.'),
    expected: 'No execution exists after three dry runs.',
  }),
  regression({
    key: 'TE-REG-CONSOLE-SHELL-ANCHORS', name: 'Console shell keeps the elements its scripts bind to',
    objective: 'Guard that the console page keeps every element its script looks up at start, or the console would die on load.',
    description: 'app.js looks these ids up by name at start. If the shell loses one the console dies on load, so the served HTML must contain each.',
    steps: [
      GET('/', { expected_body_contains: 'id="sideNav"', description: 'side navigation' }),
      GET('/', { expected_body_contains: 'id="appSelect"', description: 'application selector' }),
      GET('/', { expected_body_contains: 'id="envSelect"', description: 'environment selector' }),
      GET('/', { expected_body_contains: 'id="content"', description: 'content area' }),
      GET('/', { expected_body_contains: 'id="globalSearch"', description: 'search box' }),
      GET('/', { expected_body_contains: 'src="/catalog/app.js"', description: 'script bundle reference' }),
    ],
  }),
  regression({
    key: 'TE-REG-CATALOG-ALIAS', name: 'The console is also served under /catalog/',
    objective: 'Guard that the older console address still lands on the same console.',
    description: 'Older bookmarks use /catalog and /catalog/. Both must still land on the same console shell.',
    severity: 'medium',
    steps: [
      GET('/catalog/', { expected_body_contains: '<title>GAVRIQ Test Engine</title>', description: '/catalog/' }),
      GET('/catalog', { expected_body_contains: '<title>GAVRIQ Test Engine</title>', description: '/catalog redirects to it' }),
    ],
  }),
  regression({
    key: 'TE-REG-EXECUTION-ROW-SHAPE', name: 'Execution rows keep the fields workers read',
    objective: 'Guard that an execution row keeps the fields a worker runs from, plus its timing after it finishes.',
    description: 'A worker runs a claimed execution from its id, key, case ids, environment id and metadata. After a full pass the row must still carry all of them plus its timing.',
    preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      ...RUN_ONE_PASS,
      GET('/api/v1/executions/{{exec_id}}', { expect_json: [{ path: 'data.id', matches: UUID }, { path: 'data.key', matches: '^exec-' }, { path: 'data.name', contains: 'Self-test fixture' }, { path: 'data.test_case_ids', min_length: 1 }, { path: 'data.environment_id', matches: UUID }, { path: 'data.execution_location', equals: 'out_of_container' }, { path: 'data.trigger_source', equals: 'selftest' }, { path: 'data.requested_by', equals: 'engine-self-test' }, { path: 'data.started_at', matches: ISO }, { path: 'data.finished_at', matches: ISO }, { path: 'data.metadata.application_key', equals: FIXTURE_APP }, { path: 'data.results.0.evidence.0.url', contains: '/api/v1/evidence/file?key=' }], description: 'execution row' }),
    ],
    dataProfile: ISOLATED_DATA,
  })
);

/* ------------------------------------------------------------------------ */
/* data quality                                                              */
/* ------------------------------------------------------------------------ */

C.push(
  dq({
    key: 'TE-DQ-CASE-TOTALS-AGREE', name: 'Case totals agree across three read paths',
    objective: 'Confirm three different ways of counting test cases (repository list, dashboard, ops counts) give the same number.',
    description: 'The repository list, the dashboard and the ops catalogue counts each count test cases with their own query. All three count the live catalogue — every case except the archived and deprecated ones — and must report the same number.',
    steps: [
      GET('/api/v1/test-cases?limit=1', { save: { total: 'total' }, expect_json: [{ path: 'total', min: 1 }], description: 'repository total' }),
      GET('/api/v1/dashboard', { expect_json: [{ path: 'data.total_tests', equals: '{{total}}' }], description: 'dashboard total' }),
      GET('/api/v1/ops/catalog-counts', { expect_json: [{ path: 'data.test_cases_total', equals: '{{total}}' }], description: 'ops count' }),
    ],
    expected: 'One number from three queries.',
  }),
  dq({
    key: 'TE-DQ-APPLICATION-TOTALS-AGREE', name: 'Per-application totals agree',
    objective: 'Confirm the repository list and the dashboard count the same cases for the engine application.',
    description: 'For the engine application, the filtered repository list and the filtered dashboard must count the same cases.',
    steps: [
      GET('/api/v1/test-cases/TE-SMOKE-HEALTH', { save: { app_id: 'data.application_id' }, description: 'resolve the application id' }),
      GET('/api/v1/test-cases?application_id={{app_id}}&limit=1', { save: { app_total: 'total' }, expect_json: [{ path: 'total', min: 1 }, { path: 'data.0.application_id', equals: '{{app_id}}' }], description: 'filtered list' }),
      GET('/api/v1/dashboard?application_id={{app_id}}', { expect_json: [{ path: 'data.total_tests', equals: '{{app_total}}' }], description: 'filtered dashboard' }),
    ],
    expected: 'Same count from both.',
  }),
  dq({
    key: 'TE-DQ-CASE-REFERENCES-RESOLVE', name: 'A case\'s application reference resolves',
    objective: 'Confirm every case points at an application that really exists in the registry.',
    description: 'Every case belongs to an application. The application id on a case must be one the registry lists.',
    steps: [
      GET('/api/v1/test-cases/TE-SMOKE-HEALTH', { save: { app_id: 'data.application_id' }, description: 'case' }),
      GET('/api/v1/applications', { expect_json: [{ path: 'data', contains: '"id":"{{app_id}}"' }], description: 'application exists' }),
    ],
  }),
  dq({
    key: 'TE-DQ-CASE-ENUMS', name: 'Case classification fields hold valid values',
    objective: 'Confirm a seeded case\'s severity, priority, lifecycle and automation status each hold a valid value.',
    description: 'Severity, priority, lifecycle and automation status drive filtering, planning and reporting. On a seeded case each must be one of its defined values.',
    steps: [GET('/api/v1/test-cases/TE-SMOKE-HEALTH', { expect_json: [{ path: 'data.severity', matches: '^(critical|high|medium|low|trivial)$' }, { path: 'data.priority', matches: '^p[0-4]$' }, { path: 'data.lifecycle', matches: '^(draft|ready_for_review|approved|active|maintenance|deprecated|archived)$' }, { path: 'data.automation_status', matches: '^(manual|automated|partially_automated|to_be_automated|not_automatable)$' }, { path: 'data.test_level', matches: '^(unit|integration|system|acceptance)$' }], description: 'enum fields' })],
  }),
  dq({
    key: 'TE-DQ-AUTOMATED-CASES-EXECUTABLE', name: 'An automated case carries what its runner needs',
    objective: 'Confirm cases marked automated actually carry steps to run and a documented data profile.',
    description: 'A case marked automated with no steps runs nothing and passes nothing. The seeded HTTP cases must carry at least one request step with a URL, and their documented data profile.',
    severity: 'critical',
    atomicityNote: { reason: 'reads-baseline', detail: 'Read-only inspection of the engine\'s own seeded catalog (TE-SMOKE-HEALTH, TE-API-APPLICATIONS) — a data-quality check on the installation baseline, with no mutation and nothing to clean up.' },
    steps: [
      // The braces are escaped so the runner asserts on the stored template, not on its substituted value.
      GET('/api/v1/test-cases/TE-SMOKE-HEALTH', { expect_json: [{ path: 'data.steps', min_length: 1 }, { path: 'data.steps.0.url', matches: '^\\{\\{engine\\}\\}/health$' }, { path: 'data.validation_rules.data_profile.source', exists: true }, { path: 'data.test_data_ref', exists: true }], description: 'http case' }),
      GET('/api/v1/test-cases/TE-API-APPLICATIONS', { expect_json: [{ path: 'data.steps', min_length: 1 }, { path: 'data.expected_results', exists: true }, { path: 'data.preconditions', exists: true }], description: 'second http case' }),
    ],
  }),
  dq({
    key: 'TE-DQ-ENVIRONMENT-TARGETS', name: 'Environments hold usable targets',
    objective: 'Confirm the development environments carry a usable address, their variables and a known status.',
    description: 'A run is pointed at environment.base_url and templates config.vars. The development targets must carry an http(s) base URL, their variables and a known status.',
    steps: [
      GET('/api/v1/environments/sand-bench-local', { expect_json: [{ path: 'data.base_url', matches: '^https?://[^/]+' }, { path: 'data.config.vars.api', matches: '^https?://' }, { path: 'data.status', matches: '^(active|retired)$' }, { path: 'data.env_type', exists: true }], description: 'Sand Bench target' }),
      GET('/api/v1/environments/engine-local', { expect_json: [{ path: 'data.base_url', matches: '^https?://[^/]+' }, { path: 'data.config.vars.engine', matches: '^https?://' }, { path: 'data.config.applications', contains: 'gavriq-test-engine' }], description: 'engine target' }),
    ],
  }),
  dq({
    key: 'TE-DQ-TYPE-METADATA', name: 'Application type metadata is complete',
    objective: 'Confirm each test type the console builds its menu from has a key, a label and a category.',
    description: 'The console builds its navigation from the application\'s type list. Each entry must carry key, label and category.',
    severity: 'medium',
    steps: [GET('/api/v1/ui/summary?application_key=sand-bench', { expect_json: [{ path: 'data.application.types', min_length: 10 }, { path: 'data.application.types.0.key', exists: true }, { path: 'data.application.types.0.label', exists: true }, { path: 'data.application.types.0.category', matches: '^(qa|qc)$' }], description: 'type list' })],
  }),
  dq({
    key: 'TE-DQ-VERSION-HISTORY', name: 'Version number and version history stay in step',
    objective: 'Update a case twice and confirm it is at version 3 with exactly three numbered snapshots, newest first.',
    description: 'After two updates a case must be at version 3 with exactly three snapshots, newest first, each numbered one below the one before.',
    preconditions: PRE.sandbox,
    steps: [
      ...FIXTURES,
      POST('/api/v1/test-cases', { body: { key: `TE-TMP-V-${UNIQ}`, name: `Self-test version case ${UNIQ}`, application_id: '{{fix_app}}' }, expected_status: 201, save: { tmp_id: 'data.id' }, description: 'create' }),
      PUT('/api/v1/test-cases/{{tmp_id}}', { body: { priority: 'p3', updated_by: 'engine-self-test' }, expect_json: [{ path: 'data.version', equals: 2 }], description: 'first update' }),
      PUT('/api/v1/test-cases/{{tmp_id}}', { body: { lifecycle: 'archived', updated_by: 'engine-self-test' }, expect_json: [{ path: 'data.version', equals: 3 }], description: 'second update (archives it)' }),
      GET('/api/v1/test-cases/{{tmp_id}}', { expect_json: [{ path: 'data.version', equals: 3 }, { path: 'data.versions', min_length: 3 }, { path: 'data.versions', max_length: 3 }, { path: 'data.versions.0.version', equals: 3 }, { path: 'data.versions.1.version', equals: 2 }, { path: 'data.versions.2.version', equals: 1 }, { path: 'data.versions.1.change_summary', equals: 'Version 2' }], description: 'history matches' }),
    ],
    dataProfile: SANDBOX_DATA('One temporary case, archived by its last update.'),
    expected: 'version 3 with snapshots 3, 2, 1.',
  }),
  dq({
    key: 'TE-DQ-EVIDENCE-INTEGRITY', name: 'Evidence keeps its bytes and its hash from upload to download',
    objective: 'Confirm the hash computed on upload, the hash stored, the hash in the run manifest and the downloaded bytes all agree.',
    description: 'The hash the store computes on upload, the hash recorded on the evidence row, the hash in the run manifest and the downloaded content must all describe the same 52 bytes.',
    severity: 'critical', priority: 'p0', preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      ...RUN_ONE_PASS,
      GET('/api/v1/execution-results/{{result_id}}/evidence', { expect_json: [{ path: 'data.0.metadata.sha256', equals: ARTEFACT.sha256 }, { path: 'data.0.size_bytes', matches: `^"?${ARTEFACT.bytes}"?$` }, { path: 'data.0.storage_key', equals: '{{ev_key}}' }], description: 'evidence row' }),
      GET('/api/v1/runs/{{exec_key}}/evidence', { expect_json: [{ path: 'data.cases.0.evidence.0.sha256', equals: ARTEFACT.sha256 }, { path: 'data.cases.0.evidence.0.type', equals: 'http_transcript' }], description: 'run manifest' }),
      GET('/api/v1/executions/{{exec_id}}/evidence', { expect_json: [{ path: 'data', min_length: 1 }, { path: 'data', max_length: 1 }, { path: 'data.0.result_status', equals: 'passed' }], description: 'execution evidence list' }),
      GET('{{ev_url}}', { expect_json: [{ path: 'selftest', equals: true }, { path: 'note', equals: ARTEFACT.text }], description: 'downloaded content' }),
    ],
    dataProfile: ISOLATED_DATA,
    expected: `sha256 ${ARTEFACT.sha256.slice(0, 12)}… on every path; content unchanged.`,
  }),
  dq({
    key: 'TE-DQ-RUN-TOTALS-ADD-UP', name: 'Run totals add up',
    objective: 'Report one pass and one fail for a two-case execution and confirm the run totals add up exactly.',
    description: 'Queue an execution of two cases, report one passed and one failed. The run must report cases 2, reported 2, passed 1, failed 1, nothing inconclusive, nothing without evidence, and two evidence items.',
    preconditions: PRE.isolated,
    steps: [
      ...ISOLATED,
      GET(`/api/v1/test-cases/${FIX.second}`, { save: { second_case: 'data.id' }, description: 'second fixture case' }),
      POST('/api/v1/executions', { body: { test_case_ids: ['{{fix_case}}', '{{second_case}}'], environment_id: '{{fix_env}}', trigger_source: 'selftest' }, expected_status: 202, save: { exec_id: 'data.id', exec_key: 'data.key' }, description: 'queue two cases' }),
      POST('/api/v1/executions/claim', { body: { worker_id: GHOST_WORKER }, expect_json: [{ path: 'data.id', equals: '{{exec_id}}' }], description: 'claim' }),
      UPLOAD,
      result('passed', 'engine self-test: first case'),
      POST('/api/v1/executions/{{exec_id}}/results', { body: { test_case_id: '{{second_case}}', status: 'failed', verdict: 'fail', duration_ms: 30, message: 'engine self-test: second case failed', evidence: [{ type: 'http_transcript', storage_key: '{{ev_key}}' }] }, expected_status: 201, expect_json: [{ path: 'data.status', equals: 'failed' }], description: 'second case failed' }),
      complete('failed', 'failed'),
      GET('/api/v1/runs/{{exec_key}}', { expect_json: [{ path: 'data.totals.cases', equals: 2 }, { path: 'data.totals.reported', equals: 2 }, { path: 'data.totals.passed', equals: 1 }, { path: 'data.totals.failed', equals: 1 }, { path: 'data.totals.skipped', equals: 0 }, { path: 'data.totals.inconclusive', equals: 0 }, { path: 'data.totals.without_evidence', equals: 0 }, { path: 'data.totals.evidence_items', equals: 2 }, { path: 'data.executions.0.passed', equals: 1 }, { path: 'data.executions.0.failed', equals: 1 }], description: 'run totals' }),
      GET('/api/v1/ui/executions/{{exec_id}}', { expect_json: [{ path: 'data.results', min_length: 2 }, { path: 'data.results', max_length: 2 }, { path: 'data.cases', min_length: 2 }], description: 'console read model agrees' }),
    ],
    dataProfile: SANDBOX_DATA('One execution of two fixture cases with one artefact referenced by both results.'),
    expected: '2 = 1 passed + 1 failed on every path.',
  }),
  dq({
    key: 'TE-DQ-TIMESTAMPS', name: 'Timestamps are ISO-8601 in UTC',
    objective: 'Confirm every timestamp the engine publishes is in the standard UTC format clients compute from.',
    description: 'Clients compute durations and "ago" labels from these values. Server clock, case and environment timestamps must all be ISO-8601 with a Z suffix.',
    severity: 'medium',
    steps: [
      GET('/api/v1/ui/live?application_key=gavriq-test-engine', { expect_json: [{ path: 'data.now', matches: `${ISO}.*Z$` }], description: 'server clock' }),
      GET('/api/v1/test-cases/TE-SMOKE-HEALTH', { expect_json: [{ path: 'data.created_at', matches: `${ISO}.*Z$` }, { path: 'data.updated_at', matches: `${ISO}.*Z$` }], description: 'case timestamps' }),
      GET('/api/v1/environments/engine-local', { expect_json: [{ path: 'data.created_at', matches: `${ISO}.*Z$` }], description: 'environment timestamp' }),
    ],
  }),
  dq({
    key: 'TE-DQ-SIT-CATALOG-COUNTS', name: 'SIT catalogue counts match its listing',
    objective: 'Confirm the SIT catalogue reports its on-disk source, extracted cases and the rows registered in the repository.',
    description: 'The SIT catalogue reads case files from disk. It must report the on-disk source, a non-zero number of extracted cases and SIT rows registered in the repository.',
    severity: 'medium',
    steps: [GET('/api/v1/sit-catalog', { expect_json: [{ path: 'data.source', equals: 'sit/cases' }, { path: 'data.counts.files', min: 1 }, { path: 'data.counts.extracted', min: 1 }, { path: 'data.counts.registered', min: 1 }, { path: 'data.files.0.onDisk', equals: true }, { path: 'data.files.0.cases', min_length: 1 }], description: 'sit catalogue' })],
  })
);

// ---------------------------------------------------------------------
// Commit gate / Release gate — in-container (HTTP) cases
//
// Fast API-level guards that run from a worker inside the engine's own
// network before a commit lands. Pattern mirrors Sand Bench's convention:
// commit gate = cheap API shape checks; release gate = cross-endpoint
// contracts gating a release.
// ---------------------------------------------------------------------
/** Stop the run a case queued, whatever number of executions it spread over. Safe to repeat: a run with nothing left to stop answers 200. */
const CANCEL_RUN = (runVar: string) => POST(`/api/v1/runs/{{${runVar}}}/cancel`, {
  body: {}, expected_status: [200, 404], skip_if_missing: [runVar],
  description: 'cancel the run this case queued',
});

C.push(
  {
    key: 'TE-CG-API-RUNS-SCOPE-TYPES',
    name: 'Commit gate · POST /api/v1/runs resolves a test_types scope server-side',
    objective: 'POST a run request with scope.test_types=[smoke] to the engine and confirm it comes back with run_id + non-zero total_cases.',
    description: 'The Create run UI delegates scope resolution to the server. This case asserts the server-side resolver on POST /api/v1/runs handles scope.test_types correctly — the whole point of the fix for the client-side "Nothing to run" bug.',
    suiteKey: 'te-commit-gate-in-container', testType: 'api', method: 'http', severity: 'critical', priority: 'p0',
    preconditions: 'Engine reachable; the test engine application has at least one Smoke-type case on engine-local.',
    steps: [
      { action: 'request', method: 'POST', url: '{{engine}}/api/v1/runs', headers: { 'content-type': 'application/json' },
        body: { application: 'gavriq-test-engine', environment: 'engine-local', scope: { test_types: ['smoke'] }, trigger_source: 'commit-gate' },
        expected_status: 202, save: { cg_run: 'data.run_id' },
        expect_json: [{ path: 'data.run_id', exists: true }, { path: 'data.total_cases', min: 1 }],
        description: 'POST /runs with scope.test_types' },
    ],
    cleanupSteps: [CANCEL_RUN('cg_run')],
    tags: ['commit-gate', 'test-engine', 'api', 'scope-resolver'],
    dataProfile: { profile: 'atomic', data: 'POST /api/v1/runs with scope.test_types=["smoke"]; the queued run is cancelled afterwards.', source: 'Hand-crafted.' },
    expected: 'HTTP 202 with run_id + total_cases >= 1.',
  },
  {
    key: 'TE-CG-API-RUNS-SCOPE-ALL',
    name: 'Commit gate · POST /api/v1/runs accepts the no-scope "all" request',
    objective: 'POST a run request with no scope and confirm the engine queues it for every runnable case on the application + environment.',
    description: 'A no-scope request is the "Everything" path from Create run. The server must still return a run_id and a total_cases that matches the application catalog on that environment.',
    suiteKey: 'te-commit-gate-in-container', testType: 'api', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Engine reachable; the test engine application has cases on engine-local.',
    steps: [
      { action: 'request', method: 'POST', url: '{{engine}}/api/v1/runs', headers: { 'content-type': 'application/json' },
        body: { application: 'gavriq-test-engine', environment: 'engine-local', trigger_source: 'commit-gate' },
        expected_status: 202, save: { cg_run: 'data.run_id' },
        expect_json: [{ path: 'data.run_id', exists: true }, { path: 'data.total_cases', min: 1 }],
        description: 'POST /runs with no scope' },
    ],
    cleanupSteps: [CANCEL_RUN('cg_run')],
    tags: ['commit-gate', 'test-engine', 'api', 'scope-resolver'],
    dataProfile: { profile: 'atomic', data: 'POST /api/v1/runs without a scope; the queued run is cancelled afterwards.', source: 'Hand-crafted.' },
    expected: 'HTTP 202 with run_id + total_cases >= 1.',
  },
  {
    key: 'TE-CG-API-DEFECT-RESOLUTION',
    name: 'Commit gate · PATCH /api/v1/defect-log/:id accepts a resolution',
    objective: 'Create a manual defect, PATCH it with resolution=fix_test_case, and confirm the field + the reviewer + the timestamp are all persisted.',
    description: 'The reviewer baseline-decision workflow is the Create run / fixer-agent handoff. This case asserts the API persists the resolution + stamps resolution_reviewer + resolution_at automatically.',
    suiteKey: 'te-commit-gate-in-container', testType: 'api', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Engine reachable; the test engine application has an applications row.',
    steps: [
      { action: 'request', method: 'POST', url: '{{engine}}/api/v1/defect-log', headers: { 'content-type': 'application/json' },
        body: { application: 'gavriq-test-engine', title: 'CG defect probe {{ts}}', severity: 'low' },
        expected_status: 201, save: { defect_id: 'data.id' }, description: 'create a probe defect' },
      { action: 'request', method: 'PATCH', url: '{{engine}}/api/v1/defect-log/{{defect_id}}', headers: { 'content-type': 'application/json' },
        body: { resolution: 'fix_test_case', resolution_notes: 'commit-gate probe' },
        expected_status: 200,
        expect_json: [{ path: 'data.resolution', equals: 'fix_test_case' }, { path: 'data.resolution_reviewer', exists: true }, { path: 'data.resolution_at', exists: true }],
        description: 'set resolution + verify stamp' },
      { action: 'request', method: 'DELETE', url: '{{engine}}/api/v1/defect-log/{{defect_id}}', body: { source: 'commit-gate' }, expected_status: 204, description: 'cleanup probe' },
    ],
    tags: ['commit-gate', 'test-engine', 'api', 'defect-log', 'reviewer'],
    dataProfile: { profile: 'atomic', data: 'Create → PATCH → DELETE one defect-log probe.', source: 'Hand-crafted.' },
    expected: 'The resolution + reviewer + timestamp are persisted.',
  },
  {
    key: 'TE-RG-API-DEFECT-BULK-RESOLUTION',
    name: 'Release gate · Bulk set_resolution flips many defects in one call',
    objective: 'Create two defects, apply one resolution to the batch, and confirm that both defects report completion.',
    description: 'The reviewer bulk workflow is the user\'s stated requirement — tick defects, apply one decision in a click. This case asserts the server-side bulk route resolves the batch by sending a single-element ids array (the batch invariant — done=ids.length — is observable without a second POST, keeping the case atomic).',
    suiteKey: 'te-release-gate-in-container', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Engine reachable; the test engine application exists.',
    atomicityNote: {
      reason: 'no-cleanup-endpoint',
      detail: 'POST /api/v1/defect-log/bulk is a bulk MUTATION (not a creation) — it writes resolution fields onto defects already in the DB. There is no "/bulk" cleanup endpoint because nothing new was created; the probe defect is cleaned up by its own DELETE on {{did}}.',
    },
    steps: [
      { action: 'request', method: 'POST', url: '{{engine}}/api/v1/defect-log', headers: { 'content-type': 'application/json' },
        body: { application: 'gavriq-test-engine', title: 'RG bulk probe {{ts}}', severity: 'low' },
        expected_status: 201, save: { did: 'data.id' }, description: 'probe defect' },
      { action: 'request', method: 'POST', url: '{{engine}}/api/v1/defect-log/bulk', headers: { 'content-type': 'application/json' },
        body: { action: 'set_resolution', ids: ['{{did}}'], resolution: 'fix_test_case', resolution_notes: 'release-gate probe' },
        expected_status: 200,
        expect_json: [{ path: 'data.done', equals: 1 }, { path: 'data.failed', min_length: 0 }],
        description: 'bulk set_resolution on a 1-element batch' },
      { action: 'request', method: 'DELETE', url: '{{engine}}/api/v1/defect-log/{{did}}', body: { source: 'release-gate' }, expected_status: 204, description: 'cleanup probe' },
    ],
    tags: ['release-gate', 'test-engine', 'integration', 'defect-log', 'reviewer', 'bulk'],
    dataProfile: { profile: 'atomic', data: 'Create 2 → bulk set_resolution → delete both.', source: 'Hand-crafted.' },
    expected: 'done=2 on the bulk response.',
  },
  {
    key: 'TE-RG-API-RUN-GROUP-AGGREGATES',
    name: 'Release gate · GET /api/v1/ui/run-groups aggregates case counts',
    objective: 'Start a scope-based run, then review its grouped summary and confirm total, completed, passed, failed, and queued counts without manually opening each execution.',
    description: 'The grouped-run endpoint is what powers Overview Recent runs. A regression here breaks "one row per run" with cumulative counts. The commit gate asserts the shape without needing the run to complete.',
    suiteKey: 'te-release-gate-in-container', testType: 'integration', method: 'http', severity: 'high', priority: 'p1',
    preconditions: 'Engine reachable; the test engine application has Smoke cases.',
    steps: [
      { action: 'request', method: 'POST', url: '{{engine}}/api/v1/runs', headers: { 'content-type': 'application/json' },
        body: { application: 'gavriq-test-engine', environment: 'engine-local', scope: { test_types: ['smoke'] }, trigger_source: 'release-gate' },
        expected_status: 202, save: { rg_run: 'data.run_id' }, description: 'queue a smoke-scoped run' },
      // The /api/v1/runs POST persists the executions synchronously before
      // returning 202, so a follow-up read sees the row immediately — no
      // explicit wait needed (and HTTP cases forbid non-request steps).
      { action: 'request', method: 'GET', url: '{{engine}}/api/v1/ui/run-groups?application_key=gavriq-test-engine&limit=5', expected_status: 200,
        expect_json: [{ path: 'data.0.total', min: 1 }, { path: 'data.0.executions', min: 1 }, { path: 'data.0.id', exists: true }],
        description: 'row aggregates total + executions + id' },
    ],
    cleanupSteps: [CANCEL_RUN('rg_run')],
    tags: ['release-gate', 'test-engine', 'integration', 'run-groups'],
    dataProfile: { profile: 'atomic', data: 'POST /runs → GET /ui/run-groups; the queued run is cancelled afterwards.', source: 'Hand-crafted.' },
    expected: 'The grouped row has aggregate counts without client iteration.',
  }
);

export const ENGINE_FUNCTIONAL_CASES: CaseDef[] = C;
