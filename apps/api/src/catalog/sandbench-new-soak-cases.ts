/**
 * Longer soaks on the cheapest routes of Sand Bench (2026-12-23), to find slow leaks that a one-minute soak cannot.
 *
 * What already exists (sandbench-cases.ts): SB-END-API-SOAK (the readiness check, 60 s, 3 at a time), SB-END-WEB-SOAK
 * (the sign-in page through /index.html, 60 s, 2 at a time), SB-END-TESTHUB-SOAK-EXTENDED and SB-PERF-DBVIEWER (fixed
 * counts of a few seconds), SB-PERF-API-HEALTH-SPIKE (15 s at 30 at a time). Nothing ran for minutes, nothing ran one
 * request at a time (the shape of a monitoring probe) and nothing went through the web console's forwarder to the API's
 * readiness check. Each case here keeps one request in flight for three to five minutes, spaced out to one a second, and
 * checks that answers stay quick and do not start failing.
 *
 * Load on the shared machine (why these are safe):
 *   - Pacing: every case sets requests_per_second: 1 with concurrency 1. The performance runner
 *     (apps/worker/src/runners/performance.ts, requestsPerSecond) then starts at most one request a second, so a
 *     five-minute soak sends at most 300 requests, a four-minute one 240 and a three-minute one 180. The waits between
 *     requests are not counted in the timings: p95 measures only how long each answer took. Without pacing a timed soak
 *     has no request cap and sends the next request as soon as the last answer arrives (tens of thousands in minutes).
 *   - A soak of minutes must be a timed soak (duration_seconds): a fixed-count case ends at the engine's per-type limit
 *     (30 s, apps/worker/src/case-limit.ts). The routes are still ones that never count against Sand Bench's
 *     600-a-minute allowance per address, so the soaks use none of the allowance the other cases share:
 *       * the API's /health and /ready: apps/api/src/modules/requestRateLimit.ts, UNLIMITED_PATHS = {"/health", "/ready"},
 *         skipped before any counting;
 *       * the web console's /ready and its sign-in page "/": apps/web/nginx.conf.template. "/" is in the nested public
 *         location (auth_request off), so nginx serves the file itself and never asks the API; /ready is proxied to
 *         $sbe_api/ready, an unlimited path. The web server has no limit_req of its own;
 *       * the test hub's /health (apps/testhub/server.mjs) and the database viewer's /health (apps/dbviewer/server.mjs):
 *         separate processes with no request limit; the viewer answers /health before its access check.
 *     The public catalogue reads (capabilities, external systems) count against the allowance, so they are left out.
 *   - Reads only: nothing is created, so there is nothing to clean up. No sign-in: none of these routes needs one.
 *   - Speed limits (p95) are no tighter than the loosest comparable existing soak: 2000 ms for the API and the readiness
 *     check (SB-END-API-SOAK), 2500 ms through the web console (SB-END-WEB-SOAK), 2000 ms for the test hub and the
 *     database viewer (looser than SB-END-TESTHUB-SOAK-EXTENDED's 1200 ms; SB-END-DBVIEWER-TABLES-SOAK allows 2000 ms).
 *
 * Why these routes can leak (product source):
 *   - apps/api/src/modules/attachDomainEvents.ts: an onResponse hook records a domain event for every /health and /ready
 *     answer (emitDomainEvent, apps/api/src/modules/eventBus.ts), kept in an in-memory list trimmed to 1000
 *     (store.unshift(event); if (store.length > 1000) store.length = 1000). A five-minute soak at one a second drives 300
 *     events through the list; with the other cases' traffic the trim is crossed many times, and if it stopped working
 *     memory would grow and answers would slow.
 *   - apps/api/src/app.ts GET /ready: answers 503 {status:"draining"} while the API shuts down, 503 not_ready when the
 *     database is not configured or its schema is behind, otherwise runs SELECT 1 on the pool and answers
 *     {status:"ready"}. Each request borrows a database connection; a connection that is not given back would end in
 *     failed or very slow answers before four minutes are up.
 *   - apps/web/nginx.conf.template: proxy_pass through a variable with `resolver ... valid=10s`, so nginx looks up the
 *     API's address again about every 10 seconds; a three-minute soak crosses that about 18 times.
 *
 * Time limits: timeoutSeconds is the soak length plus 60 s (the validator needs at least 30 more); the engine applies the
 * case's own limit to a soak that declares its duration (case-limit.ts), and every case stays far below the 600-second
 * execution lease (apps/api/src/execution-reaper.ts DEFAULT_LEASE_SECONDS).
 */
import { type CaseDef, type SuiteDef, tagSource } from './types.js';

export const SB_NEW_SOAK_SUITE: SuiteDef = {
  key: 'sb-new-soak',
  name: 'Long steady checks of the health checks and the sign-in page',
  description: 'One request a second, one at a time, for three to five minutes against the health checks, the readiness checks and the sign-in page, to catch slow leaks that a one-minute check misses.',
  typeKey: 'endurance',
  category: 'qc',
};

const C: CaseDef[] = [
  // ---- the application's API ----------------------------------------------------------------------------------------
  {
    key: 'SB-SOAK-API-HEALTH-5MIN',
    name: 'The application keeps saying it is alive through five minutes of steady health checks',
    objective: 'Ask the application whether it is alive once a second, one question at a time, for five minutes (at most 300 questions), and confirm it keeps answering quickly the whole time: 95 out of 100 answers arrive within 2 seconds and no more than 2% of the requests fail. The pause between questions is not counted in the answer times.',
    description: 'Performance runner, timed soak: GET {{api}}/health, concurrency 1, requests_per_second 1, duration_seconds 300 (at most 300 requests), no sign-in. Every answer must be 2xx. SLA: p95 <= 2000 ms (as SB-END-API-SOAK), error rate <= 2%; the runner measures only request time, not the waits between requests. Product source: apps/api/src/app.ts (GET /health answers { status: "ok", role, classification, version } and reads nothing from the database); apps/api/src/modules/requestRateLimit.ts (/health is in UNLIMITED_PATHS, so the soak does not use the shared allowance); apps/api/src/modules/attachDomainEvents.ts records a domain event for every /health answer in the in-memory list of apps/api/src/modules/eventBus.ts, trimmed to 1000 entries: a broken trim would show as answers slowing down over the five minutes.',
    suiteKey: 'sb-new-soak', testType: 'performance', method: 'performance', severity: 'medium', priority: 'p2',
    preconditions: 'The application is running and reachable from the test engine. No sign-in is needed.',
    validationRules: { url: '{{api}}/health', method: 'GET', concurrency: 1, requests_per_second: 1, duration_seconds: 300, sla: { p95_ms: 2000, error_rate_pct: 2 } },
    timeoutSeconds: 360,
    tags: ['endurance', 'sand-bench', 'sla', 'soak', 'long-soak', 'read-only', 'health'],
    dataProfile: { profile: 'load-profile', data: 'Health questions sent once a second for five minutes, one at a time (at most 300); nothing is sent in them.', source: 'Generated by the performance runner.' },
    expected: '95 out of 100 answers arrive within 2 seconds and no more than 2% of the requests fail over the five minutes.',
    owner: 'Quality control team', component: 'Platform health', estimatedDuration: '5-15m',
    commonFailureCauses: 'The application was restarted during the five minutes; the machine was so busy that answers slowed for a while; memory kept growing and the application slowed down.',
  },
  {
    key: 'SB-SOAK-API-READY-4MIN',
    name: 'The application stays ready to work, database included, through four minutes of steady checks',
    objective: 'Ask the application whether it is ready to work, which makes it reach its database each time, once a second, one question at a time, for four minutes (at most 240 questions), and confirm it never reports itself unready and stays quick: 95 out of 100 answers arrive within 2 seconds and no more than 2% of the requests fail. The pause between questions is not counted in the answer times.',
    description: 'Performance runner, timed soak: GET {{api}}/ready, concurrency 1, requests_per_second 1, duration_seconds 240 (at most 240 requests), no sign-in. Every answer must be 2xx; 503 (draining, database_unconfigured, schema_behind) and any failure of the database ping count as failures. SLA: p95 <= 2000 ms (as SB-END-API-SOAK), error rate <= 2%; only request time is measured. Product source: apps/api/src/app.ts (GET /ready runs deps.pool.query("SELECT 1") on every call and answers { status: "ready" } to an anonymous caller); apps/api/src/modules/requestRateLimit.ts (/ready is in UNLIMITED_PATHS). Each request borrows a database connection, so a connection that is not given back, or a pool that slowly runs dry, shows as failures or rising answer times well within four minutes. Longer and one-at-a-time compared with SB-END-API-SOAK (60 s, 3 at a time).',
    suiteKey: 'sb-new-soak', testType: 'performance', method: 'performance', severity: 'high', priority: 'p1',
    preconditions: 'The application and its database are running and reachable from the test engine. No sign-in is needed.',
    validationRules: { url: '{{api}}/ready', method: 'GET', concurrency: 1, requests_per_second: 1, duration_seconds: 240, sla: { p95_ms: 2000, error_rate_pct: 2 } },
    timeoutSeconds: 300,
    tags: ['endurance', 'sand-bench', 'sla', 'soak', 'long-soak', 'read-only', 'health', 'database'],
    dataProfile: { profile: 'load-profile', data: 'Readiness questions sent once a second for four minutes, one at a time (at most 240); nothing is sent in them.', source: 'Generated by the performance runner.' },
    expected: '95 out of 100 answers arrive within 2 seconds and no more than 2% of the requests fail over the four minutes.',
    owner: 'Quality control team', component: 'Platform health', estimatedDuration: '1-5m',
    commonFailureCauses: 'The database was restarted or briefly unreachable; the application was shutting down or restarting; database connections were not given back and ran out.',
  },

  // ---- the web console ------------------------------------------------------------------------------------------------
  {
    key: 'SB-SOAK-WEB-READY-3MIN',
    name: 'The readiness check stays available through the web console for three minutes in a row',
    objective: 'Ask the web console whether the application is ready once a second, one question at a time, for three minutes (at most 180 questions), and confirm the web console keeps passing each question on and bringing back a good answer, even though it looks up the address of the application again every ten seconds: 95 out of 100 answers arrive within 2.5 seconds and no more than 2% fail. The pause between questions is not counted in the answer times.',
    description: 'Performance runner, timed soak: GET {{web}}/ready, concurrency 1, requests_per_second 1, duration_seconds 180 (at most 180 requests), no sign-in. Every answer must be 2xx. SLA: p95 <= 2500 ms (as SB-END-WEB-SOAK), error rate <= 2%; only request time is measured. Product source: apps/web/nginx.conf.template (location /ready { proxy_pass $sbe_api/ready; }, with the upstream held in a variable and `resolver ${NGINX_RESOLVER} valid=10s`, so nginx resolves the API address again about every 10 seconds and the soak crosses that about 18 times; the server block has no limit_req); apps/api/src/app.ts GET /ready (database ping, { status: "ready" }); apps/api/src/modules/requestRateLimit.ts (/ready unlimited, so the forwarded requests use none of the allowance). No existing case loads the web console path to the readiness check.',
    suiteKey: 'sb-new-soak', testType: 'performance', method: 'performance', severity: 'medium', priority: 'p2',
    preconditions: 'The web console, the application and its database are running and reachable from the test engine. No sign-in is needed.',
    validationRules: { url: '{{web}}/ready', method: 'GET', concurrency: 1, requests_per_second: 1, duration_seconds: 180, sla: { p95_ms: 2500, error_rate_pct: 2 } },
    timeoutSeconds: 240,
    tags: ['endurance', 'sand-bench', 'sla', 'soak', 'long-soak', 'read-only', 'health', 'web-console'],
    dataProfile: { profile: 'load-profile', data: 'Readiness questions sent through the web console once a second for three minutes, one at a time (at most 180); nothing is sent in them.', source: 'Generated by the performance runner.' },
    expected: '95 out of 100 answers arrive within 2.5 seconds and no more than 2% of the requests fail over the three minutes.',
    owner: 'Quality control team', component: 'Web console', estimatedDuration: '1-5m',
    commonFailureCauses: 'The application was restarted during the run and the web console could not reach it for a while; the database was briefly unreachable.',
  },
  {
    key: 'SB-SOAK-WEB-SIGNIN-PAGE-5MIN',
    name: 'The sign-in page keeps loading quickly through five minutes of steady visits',
    objective: 'Open the Sand Bench sign-in page once a second, one visit at a time, for five minutes (at most 300 visits), as a visitor reloading it would, and confirm the web console keeps handing it out quickly: 95 out of 100 visits are answered within 2.5 seconds and no more than 2% fail. The pause between visits is not counted in the answer times.',
    description: 'Performance runner, timed soak: GET {{web}}/, concurrency 1, requests_per_second 1, duration_seconds 300 (at most 300 requests), no sign-in. Every answer must be 2xx. SLA: p95 <= 2500 ms (as SB-END-WEB-SOAK), error rate <= 2%; only request time is measured. Product source: apps/web/nginx.conf.template (in location / the nested location ~ ^(/|/config/login\\.json|/(legal|terms|privacy|cookies)\\.html)$ sets auth_request off and try_files $uri $uri/index.html, so "/" is served by nginx from apps/web/public/index.html, with the sub_filter <head> rewrite and Cache-Control no-cache, and never calls the API; no limit_req in the server block). Unlike SB-END-WEB-SOAK ({{web}}/index.html, which nginx answers with a 302 to / first, 60 s, 2 at a time) this fetches the page directly, one at a time, for five minutes.',
    suiteKey: 'sb-new-soak', testType: 'performance', method: 'performance', severity: 'medium', priority: 'p2',
    preconditions: 'The web console is running and reachable from the test engine. No sign-in is needed: the sign-in page is open to visitors.',
    validationRules: { url: '{{web}}/', method: 'GET', concurrency: 1, requests_per_second: 1, duration_seconds: 300, sla: { p95_ms: 2500, error_rate_pct: 2 } },
    timeoutSeconds: 360,
    tags: ['endurance', 'sand-bench', 'sla', 'soak', 'long-soak', 'read-only', 'web-console', 'sign-in-page'],
    dataProfile: { profile: 'load-profile', data: 'Visits to the sign-in page once a second for five minutes, one at a time (at most 300); nothing is sent in them.', source: 'Generated by the performance runner.' },
    expected: '95 out of 100 visits are answered within 2.5 seconds and no more than 2% fail over the five minutes.',
    owner: 'Quality control team', component: 'Web console', estimatedDuration: '5-15m',
    commonFailureCauses: 'The web console was restarted during the five minutes; the machine was so busy that answers slowed for a while.',
  },

  // ---- the test hub and the database viewer ---------------------------------------------------------------------------
  {
    key: 'SB-SOAK-TESTHUB-HEALTH-5MIN',
    name: 'The test hub keeps saying it is alive through five minutes of steady health checks',
    objective: 'Ask the test hub, which stands in for the outside systems during tests, whether it is alive once a second, one question at a time, for five minutes (at most 300 questions), and confirm it keeps answering quickly: 95 out of 100 answers arrive within 2 seconds and no more than 2% fail. The pause between questions is not counted in the answer times.',
    description: 'Performance runner, timed soak: GET {{testhub}}/health, concurrency 1, requests_per_second 1, duration_seconds 300 (at most 300 requests), no sign-in. Every answer must be 2xx. SLA: p95 <= 2000 ms (looser than SB-END-TESTHUB-SOAK-EXTENDED\'s 1200 ms), error rate <= 2%; only request time is measured. Product source: apps/testhub/server.mjs (handleRequest answers /health with 200 { status: "ok", service: "testhub", decoupled: true }; the hub token gates only POST and PUT to /hub/, never /health; the hub has no request limit; the createServer wrapper turns any thrown error into a 500 instead of ending the process). SB-END-TESTHUB-SOAK-EXTENDED sends a fixed 200 requests, 3 at a time, which takes seconds; this keeps the hub in use for five minutes, the length of a real round-trip session.',
    suiteKey: 'sb-new-soak', testType: 'performance', method: 'performance', severity: 'medium', priority: 'p2',
    preconditions: 'The test hub is running and reachable from the test engine. No sign-in is needed.',
    validationRules: { url: '{{testhub}}/health', method: 'GET', concurrency: 1, requests_per_second: 1, duration_seconds: 300, sla: { p95_ms: 2000, error_rate_pct: 2 } },
    timeoutSeconds: 360,
    tags: ['endurance', 'sand-bench', 'sla', 'soak', 'long-soak', 'read-only', 'health', 'testhub'],
    dataProfile: { profile: 'load-profile', data: 'Health questions sent to the test hub once a second for five minutes, one at a time (at most 300); nothing is sent in them.', source: 'Generated by the performance runner.' },
    expected: '95 out of 100 answers arrive within 2 seconds and no more than 2% of the requests fail over the five minutes.',
    owner: 'Quality control team', component: 'Test hub & channels', estimatedDuration: '5-15m',
    commonFailureCauses: 'The test hub was restarted during the five minutes; the machine was so busy that answers slowed for a while.',
  },
  {
    key: 'SB-SOAK-DBVIEWER-HEALTH-3MIN',
    name: 'The database viewer keeps saying it is alive through three minutes of steady health checks',
    objective: 'Ask the database viewer, the separate tool for looking into the stored data, whether it is alive once a second, one question at a time, for three minutes (at most 180 questions), and confirm it keeps answering quickly without asking for its access key: 95 out of 100 answers arrive within 2 seconds and no more than 2% fail. The pause between questions is not counted in the answer times.',
    description: 'Performance runner, timed soak: GET {{dbviewer}}/health, concurrency 1, requests_per_second 1, duration_seconds 180 (at most 180 requests), no credential. Every answer must be 2xx; a refusal for a missing credential would count as a failure. SLA: p95 <= 2000 ms (as SB-END-DBVIEWER-TABLES-SOAK), error rate <= 2%; only request time is measured. Product source: apps/dbviewer/server.mjs (the request handler answers /health with 200 { status: "ok", role: "dbviewer" } before authorize(req.headers) runs, so no credential is needed and nothing is audited); apps/dbviewer/access.mjs (every route except /health sits behind DBVIEWER_TOKEN); the viewer has no request limit. SB-PERF-DBVIEWER sends 30 requests, 5 at a time; nothing ran the viewer for minutes.',
    suiteKey: 'sb-new-soak', testType: 'performance', method: 'performance', severity: 'low', priority: 'p2',
    preconditions: 'The database viewer is running and reachable from the test engine. No credential is needed for this check.',
    validationRules: { url: '{{dbviewer}}/health', method: 'GET', concurrency: 1, requests_per_second: 1, duration_seconds: 180, sla: { p95_ms: 2000, error_rate_pct: 2 } },
    timeoutSeconds: 240,
    tags: ['endurance', 'sand-bench', 'sla', 'soak', 'long-soak', 'read-only', 'health', 'dbviewer'],
    dataProfile: { profile: 'load-profile', data: 'Health questions sent to the database viewer once a second for three minutes, one at a time (at most 180); nothing is sent in them.', source: 'Generated by the performance runner.' },
    expected: '95 out of 100 answers arrive within 2 seconds and no more than 2% of the requests fail over the three minutes.',
    owner: 'Quality control team', component: 'Database viewer', estimatedDuration: '1-5m',
    commonFailureCauses: 'The database viewer was restarted or is not part of the running stack; the machine was so busy that answers slowed for a while.',
  },
];

export const SB_NEW_SOAK_CASES: CaseDef[] = tagSource('sandbench-new-soak-cases.ts', C);
