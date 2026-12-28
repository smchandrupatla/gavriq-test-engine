# Changelog

## [Unreleased]

**Fixed — The SFS environments that point at the standing stack refuse writes (GSFSE-2133)**
- `gavriq-sfs-enterprise-local` and `gavriq-sfs-enterprise-integration` are seeded with `write_api: prohibited`, like `sfs-local` and `sfs-sbe-preprod`, so a case that writes is refused at claim there. The target manifest (`targets/gavriq-sfs-enterprise/target.json`) gives them the same `write_api: prohibited`, which the engine writes when it first registers them at boot (a new `safety_policy` per manifest environment; an existing environment keeps its own policy), so a fresh database without the seed is read-only too.
- The 16 platform cases that write now run on `sfs-sandbox` (the throwaway SFS API), which gains the dev persona names and the intake key reference. The 10 channel and event cases that write stay refused: no throwaway environment has the brokers and desks they need. Test: `tests/sfs-catalog.test.ts`.

**Added — Workers that fix application code and take Jira tasks (docs/APP-WORK.md)**
- A builder (`apps/builder`, `npm run start:builder`) takes a failing case whose application is at fault, or an issue an application's settings let it take, changes the code in its own copy of the repository, and checks in to `main` once a new test fails without the change every check passes with it, and a second agent agrees (`second_check`). The case then proves the fix; a Jira issue goes to In Review.
- **Off for every application** until its entry in `config/app-work.json` is switched on. `delivery: "ask"` holds a finished change for an OK. Existing tests, dependency and automation files, rules and secrets are refused by code; security-sensitive work waits for a person; changed rule documents and missing `apply_source` stop it.
- Every step and check-in is on the new Code work page (`/work`) and in `/api/v1/work-items`; the Workers View counts builders at work. With RBAC on, builders need `workers:manage` and a person's decisions need `tests:approve`.
- Tests: `tests/builder.test.ts` (throwaway repositories), `tests/work-items.test.ts` (engine routes, database and a stand-in Jira; needs `GPW_TEST_DATABASE_URL`).

**Changed — The engine is separate from every application (owner decision, 2026-12-26)**
- Taken out: the client module and Compose overlay that wired App Assist to the engine (`apps/app-assist/gpw.mjs`, `compose.app-assist.yaml`), the engine routes made for App Assist's overview (`/api/v1/gpw/portal/…`), the readiness check that called App Assist, and the App Assist name on the engine's own delivery page, now at `/team/<application>/`. Runs from a GPW task are marked `gpw-task`.
- An application is reached only over the addresses of its environment. Test: `tests/isolation.test.ts`.

**Fixed — Workers pick up any runnable case of any application (docs/WORKER-PICKUP.md)**
- An application with no rule documents on file (`config/gpw.json`) now runs: the claim used to close its runs as blocked before any worker saw them. Runs handed over by App Assist, and an application whose pinned rules changed, are still held for review.
- A dedicated local worker (`GPW_DEDICATED_LOCAL=1`) that cannot sign in to Sand Bench now holds back only from `sand-bench-local` and takes every other environment's work. The Workers banner names the environment, how much waits and why; before, the workers showed as online and idle with no reason. `scripts/gpw-pool.mjs` puts saved identities back at start, also while work is queued.
- The SFS checkout can be mounted for its rules: set `GPW_GAVRIQ_SFS_ENTERPRISE_ROOT` in `.env`. Any application's checkout is found by `GPW_<KEY>_ROOT`.
- An ordinary run is held to the application's rule documents, not to its code: editing a source file no longer stops the tests that are running.
- The auto-fix loop ends after three passes in a row (it never counted them, so it reran the case for ever and kept its worker), and gives up on a patch no fixer agent takes within 10 minutes. A larger run that holds cases two workers are fixing can be taken by anyone.
- The run of a worker that died goes back to the queue instead of being thrown away, also when no worker is left to ask (checked every minute). Every claim has an id: a worker that was given up for lost can no longer report into, or close, the next worker's run. Every running job shows a sign of life every 30 seconds, so a long case is not run twice (KAN-2789).
- A worker signs up again with an engine that lost its record, and waits for one that is still starting.
- A case is given to a worker that can run its kind when one is online. Runs with an unknown environment, or one that belongs to another application, are refused instead of running against the worker's default address. A schedule over several applications queues one run for each.
- A drained worker can be put back (`POST /api/v1/workers/:id/resume`). A redeploy by the auto-fix loop reruns the failing cases, not the whole application.
- Tests: `tests/worker-pickup.test.ts` and `tests/fix-loop-database.test.ts` (need `GPW_TEST_DATABASE_URL`), `tests/worker-process.test.ts` (the real worker program).

**Added — GAVRIQ SFS Enterprise is an application under test**
- SFS (`gavriq-sfs-enterprise`) is registered like Sand Bench and the engine: target manifest `targets/gavriq-sfs-enterprise/target.json`, application and two development environments in the seed (`gavriq-sfs-enterprise-local`, the local Docker deploy; `gavriq-sfs-enterprise-integration`, the Sand Bench integration stack with Kafka, MQ and FTP; every address on 127.0.0.1, no production), a GPW profile in `config/gpw.json` with pinned governing documents, and 54 cases in 8 suites (`apps/api/src/catalog/sfs-*.ts`): health and readiness, sign-in closed behaviour, payment intake over the API and Kafka, the channel table, audit integrity, tenancy isolation and access refusals, each tied to its SFS story and requirement ids (`story:`/`req:` tags). The demo password and the intake key are read by the worker from `SFS_DEV_PASSWORD` and `SFS_INTAKE_API_KEY`. Test: `tests/sfs-catalog.test.ts`.
- 40 cases are executable and were run through the engine's HTTP runner against a live SFS (35 pass where their environment applies, 1 fails on a known SFS defect, MQ and FTP connector checks skip without those connectors; the 2 browser cases need a worker with a browser). 14 cases, the event framework of epic EP-42 and MQ/FTP end to end, are **specified, not executable**.

**Added — Specified cases are visible but never queued**
- A catalogue case can carry `specifiedOnly` (the stories it waits for and why). The seed writes it as a draft still to be automated, and the shared runnable predicate (`suspension.ts` `RUNNABLE_SQL`) leaves every `to_be_automated` case out of run-all, suite runs, schedules and direct runs, saying "specified only, not built yet". Without this the cases would sit in the skipped bucket the execution priority runs first.

**Fixed — A short standard rate-limit answer is waited out**
- A target that answers a burst with an RFC 9457 `rate-limited` problem and a `Retry-After` of at most 5 seconds (SFS limits requests per bank and per person, and the workers share those budgets) is now waited out and retried, at most twice, on any request. A step that expects 429, and any other 429, is unchanged. Test: `tests/http-rate-limit-problem.test.ts`.

**Fixed — A long SIT file run is no longer taken for lost and run twice**
- A SIT file reports its results only when it ends, and the engine hands an execution with no result for 10 minutes to another worker. The feeder now sends only as many cases of a file as usually take 4 minutes (by each case’s median time), so a file is no longer run by two workers at once.

**Changed — The stabilisation feeder feeds SIT cases a whole file at a time**
- SIT cases run one execution at a time on an environment, and the feeder sent at most eight of a file when nothing else of its own was running: about 150 results an hour for 2,100 cases. It now sends every due case of one file and keeps one more run waiting behind it. Test: `tests/stability-tiles.test.ts`.

**Changed — The stabilisation feeder finishes the cases closest to stable first**
- It ran cases by class, so hardly any reached 10 passes in a row. It now runs the longest run of passes first, gives cases whose newest result failed one slot in four, and no longer lets a catalogue reload reorder the queue.
- Timing cases and cases that fail sign-ins on purpose disturb, or are disturbed by, everything else. They now run one at a time, with none of the feeder’s other cases beside them, in a window at the start of every 40 minutes (`--solo-every`, `--solo-for`). Before, they waited for an idle engine that rarely came. Test: `tests/stability-tiles.test.ts`.

**Fixed — Browser and App Assist cases no longer fail because the machine is busy or an address is missing**
- Browser steps gave up after 15 to 30 seconds, less than a page load on a loaded host. Waits now have floors (sign-in 90 s, other steps 45 s); what each step checks is unchanged.
- The local environment had no `appAssist` address, so every case that signs in to the App Assist portal failed with `fetch failed`. The seed now sets it.

**Fixed — Round-trip and inbound cases describe what Sand Bench does today**
- The MQ and Kafka round trips expected a second copy sent over the test hub; the application now sends over the real transport only. They assert that one acknowledged delivery, and Kafka is read back from the topic.
- The FTP round trip expected a simulated delivery. With a file-transfer server it now asserts the real file on the FTP portal, and is tagged `needs-broker` for hosts that have no server.
- The four inbound cases looked for an anonymous test hub message in the signed-in operator’s list. The application files it under the public simulator tenant by design, so they now check the returned record and that the operator cannot see it.

**Fixed — MQ portal cases test the desk that exists**
- Three cases sent over a test hub route and read a `testhub` block that the standalone MQ desk does not have, so they could never pass. They now check that the desk reaches its queue manager, that a send is accepted by IBM MQ and that the send is recorded once.

**Added — The stabilisation feeder can cap how many cases run at once**
- Twenty browser workers held an 8-processor machine at full CPU, and sign-in steps then timed out at random (about 4% of runs in Chromium, 15–17% in Firefox and WebKit). `scripts/stabilize-suite.mjs --max-busy N` never lets more than N cases be queued or running, counting every submitter. Test: `tests/stability-tiles.test.ts`.

**Fixed — Run retention no longer deletes the history that stability is judged on**
- The hourly sweep kept only a case's two most recent runs once it had more than three, so no case could collect ten results and be shown as stable. It now keeps the runs holding each case's last 10 pass or fail results in each environment (`apps/api/src/run-retention.ts`); the day-based retention window is unchanged. More runs, and their evidence, are kept than before. Test: `tests/run-retention.test.ts` (needs `TEST_DATABASE_URL`). Takes effect when the engine API is rebuilt.
- `scripts/stabilize-suite.mjs` also keeps its own copy of every result (`logs/stabilize/results.jsonl`), so its counts no longer depend on what the engine has deleted.

**Fixed — Cases that never ran are no longer crowded out by a few that keep skipping**
- A skipped, blocked or dropped case leaves no pass or fail, so the stabilisation feeder kept treating it as due and re-sent it on every cycle: four cases took 2,123 of 2,459 SIT submissions. `scripts/stabilize-suite.mjs` now times every rest from when a case was last sent, retries a case with nothing to show after 3 hours, and puts never-run cases first. Test: `tests/stability-tiles.test.ts`.

**Fixed — Browser cases no longer lock every worker out of Sand Bench**
- A screen loaded without a session calls the API on load; those calls answer 401 and Sand Bench counts each against the client address (60 a minute). All workers share one address, so a burst of refusal cases made unrelated cases fail with 429 "Too many failed sign-in attempts". The sign-in screen does this too, so every browser case now sends its own `x-forwarded-for`, as cases that fail a sign-in on purpose already did. Test: `tests/sandbench-catalog-sign-in.test.ts`.

**Added — Stable and Flaky test case tiles, and a feeder that keeps idle workers building each case's record**
- The application Dashboard has two new tiles: **Stable test cases** (each of the case's last 10 results passed) and **Flaky test cases** (passed and failed within its last 10 results). `GET /api/v1/dashboard/applications/:key` returns the counts and the ten flakiest cases in a new `stability` block (`apps/api/src/dashboard/stability.ts`).
- `scripts/stabilize-suite.mjs` submits runs only into free worker capacity: edited cases first, then never-run ones, then passing cases with fewer than 10 results, flaky cases, and stable cases not seen for 12 hours. It pauses when most recent results are sign-in or connection failures, runs cases that fail sign-ins on purpose only when the engine is otherwise idle, and keeps a ledger and snapshots in `logs/stabilize/`.

**Changed — Render is only a target; the engine and workers run in the local Docker**

- The Render Blueprint (`render.yaml`) is removed: the engine is no longer deployed to Render. Choosing `sand-bench-render` in the console runs the cases from the local workers against the hosted Sand Bench.
- `sand-bench-render` is seeded with its variables and a wake-up and health gate (`config.wake_up`, `apps/worker/src/env-gate.ts`). Before the first case the worker checks health, wakes the applications and checks again, up to 3 attempts 30 seconds apart. If one is still down the run stops with every case blocked and a labelled reason: the application, what happened, the likely cause and fix, and how to debug. Tests: `tests/env-gate.test.ts`.
- Request pacing (`WORKER_HTTP_MIN_INTERVAL_MS`, default 1500 ms per worker) now applies only to onrender.com addresses.

**Fixed — Create a run only offers run types the environment can carry out**
- On an "always on" environment (such as `sand-bench-local`) the form offered Clean cycle, Loop and the deploy run types, and the server refused them only after Create run was pressed. Those options are now disabled with a short explanation, and the selection falls back to Just run. An environment with only a remote deploy API keeps "Deploy and run" and "Deploy only". `GET /api/v1/ui/summary` environments carry `has_deploy_api`. Test: `tests/console-create-run-types.test.ts`.

**Fixed — Running now names runs active in other environments (KAN-2462)**
- `GET /api/v1/ui/live` also returns `active_elsewhere`: this application's queued, preparing and running executions in the environments other than the selected one (one summary row per environment: runs, running, queued, cases done and total). The Running now page showed only the selected environment, so it said "Nothing in progress" while a run was active in another one. It now says where the runs are, lists them by environment with a "Switch to" button, and the sidebar count includes them.

**Added — the Overview and Dashboard stay current (KAN-2463)**
- The Overview reloads its rollup every 30 seconds while open and the tab is visible, has a Refresh button with the time of the last update, and the Overview and the Dashboard both reload as soon as the live poll sees a run finish. A failed reload keeps the last numbers; loads never overlap.

**Fixed — executions stranded by a restart or hibernation are reclaimed (KAN-2458)**
- On Render's free plan the service sleeps after about 15 minutes without a request and the embedded worker dies with it. An execution it was running stayed `running` for ever and stalled the whole run (seen twice on 2026-12-04). The old reaper never saw the loss because the worker returns under the same id (`render-embedded`) and its fresh heartbeat looked healthy.
- `apps/api/src/execution-reaper.ts`: an execution in `running` or `preparing` with no sign of life (start or latest result) for longer than `EXECUTION_LEASE_SECONDS` (default 600) goes back to `queued` with `metadata.attempts` incremented, keeping its queue position; the third loss marks it `failed` with "worker lost: service restarted or hibernated, 3 attempts". Queued, finished and cancelled executions are never touched.
- Runs once at API boot, on every claim, and when a worker registers (a fresh worker holds no jobs, so its previous executions are reclaimed at once). Each reclaim is logged and audited (`execution.requeued` / `execution.failed`). Tests: `tests/execution-reaper.test.ts`; documented in `docs/RUN-TRIGGER-AND-EVIDENCE.md`.

**Changed — three MQ send cases are tagged needs-broker (KAN-2391)**
- `SB-MQ-PORTAL-SBE-TESTHUB-REACHABLE`, `SB-MQ-PORTAL-SEND-ACCEPTED` and `SB-MQ-PORTAL-MULTI-SEND-INDEPENDENT` need a real MQ broker the free environment does not have, so they carry the `needs-broker` tag and can be filtered out of continuous runs until the RabbitMQ stand-in is wired in. Operator decision 2026-12-04.

**Fixed — two injection cases accept the platform edge refusing the request (KAN-2391)**
- `SB-CH-INJECTION-SHAPED-CHANNEL-VALUE` (202 or 403) and `SB-CH-DBVIEWER-INJECTION-SHAPED-TABLE-PARAM` (400 or 403): on Render the platform edge blocks an injection-shaped request with a 403 before the app sees it. Operator decision 2026-12-04: both answers count as handled; a 5xx still fails. The body checks still run for the app's own answer.

**Fixed — an edge challenge is inconclusive, and queueing no longer times a case out (KAN-2401)**
- A 429 "Just a moment..." page from the platform edge is reported as `error` with classification `infrastructure_failure` (inconclusive), not as a product failure. An application 429 still fails.
- Time spent queueing behind the shared request limiter is credited back to the case timeout (`case-deadline.ts`, capped at 10 minutes), so a long queue no longer shows as "Timed out after 1 minute".

**Fixed — a network failure now says why (KAN-2400)**
- The HTTP runner reported every network failure as a bare `fetch failed`. It now names the underlying cause and address, for example `fetch failed (ECONNREFUSED 127.0.0.1:8080)` or `(ENOTFOUND host)`, so a private Render address that does not resolve can be told apart from one that refuses the connection.

**Added — parallel execution on the Render worker, one shared request budget (KAN-2399)**
- The embedded worker runs 3 executions at once (`WORKER_MAX_CONCURRENCY=3`) instead of 1. All of them take turns from one limiter (`runners/rate-limit.ts`): onrender.com hosts share one bucket, so the edge sees no more requests per second than with a single job and parallelism only overlaps waiting.
- A large suite is now split across the free slots (`shardCountFor`), not only across the SLA plan's `target_workers`, so one 232-case suite no longer runs as a single execution. SIT suites are still never split and still do not overlap on an environment.
- Known: `tests/upload-catalog.test.ts` ("supplied upload fixtures") fails on `main` without this change.

**Fixed — the Kafka desk cases follow the desk's wire contract (KAN-2392)**
- The Kafka desk's default wire is Redpanda and the testhub is used only when a send selects it. `SB-KAFKA-PORTAL-SBE-TESTHUB-REACHABLE` now expects `defaultWire: redpanda`; the empty-send case names `target: testhub`; the round-trip case no longer reads back from the Redpanda wire (no broker on Render), which is proved only where a broker runs. The desk's `SBE_STUB_BASE` was set on Render so the testhub is reachable.

**Fixed — the desk portal cases follow the desks as deployed (KAN-2392)**
- The MQ and API desk cases were written for the old compose portals. They now hold the GAVRIQ desks to what they really answer: the MQ desk names itself `mqdesk`, reports no `decoupled` flag, has no `/app/headers` route (clean "not found"), refuses an empty send with 422, is titled "GARVIQ MQ Desk", and answers `/ready` 200 or 503 depending on whether a queue manager REST endpoint is configured (each answer held to its own contract). The API desk may run in `postgres` or `memory` mode. Evidence: probes of the Render desks and re-run of the failing cases (KAN-2391).

**Fixed — the worker survives Render's edge rate limit (KAN-2390)**
- A full run against the Render deployment sent hundreds of requests a minute from one address and Render's Cloudflare edge answered with `429 "Just a moment..."` challenge pages, failing unrelated cases. The HTTP runner can now space requests (`WORKER_HTTP_MIN_INTERVAL_MS`) and retry a challenge page with backoff (`WORKER_HTTP_CHALLENGE_RETRIES`); both are off by default and `render.yaml` sets 300 ms and 6 retries. Only a challenge page is retried, never the product's own 429.

**Fixed — the API-coverage sweep follows the current Sand Bench routes (KAN-2390)**
- `sandbench-route-baseline.json` was stale: routes that moved behind the administrator were called as an operator (403), and about 20 newer routes had no case. It is regenerated against the current source and the Render API (482 routes). `GET /api/v1/access/users` and `GET /api/v1/test-coverage/metrics/series` are held to their documented validation refusal, and the two improvement-library routes accept the documented 503 of a deployment with no local checkout. The `sand-bench-render` environment now carries its `config.vars` (API, web, test hub, db viewer and the demo sign-ins), without which every case failed on an unresolved `{{api}}`.

**Fixed — an embedded worker on Render, so runs start (KAN-2388)**
- The Render service ran only the API and the SIT console, so the portal said "No live worker (no heartbeat in the last 90s)" and every run waited in the queue. `scripts/consolidated-entrypoint.mjs` now starts the multi-runner worker as a third child when `ENGINE_EMBEDDED_WORKER=1` (`render.yaml`), talking to the API over loopback. `WORKER_BROWSERS=off` registers it without the browser capabilities and skips browser cases (Playwright, Selenium, e2e and SIT files that drive a browser) with a reason, instead of taking the 512 MB container down. Compose and paid plans keep the separate worker image with browsers. `tests/embedded-worker.test.ts` pins it.

**Changed — SIT request timeout is configurable, 30 s on Render (KAN-2383)**
- The SIT client and 21 case files used a fixed 5 s timeout, so the first request to a sleeping free-tier instance failed (the `health` suite dropped to 9/11 for the db viewer and web console). `SIT_REQUEST_TIMEOUT_MS` (default 5000, 1 s to 120 s) now sets it; `render.yaml` sets 30000. `tests/render-blueprint.test.ts` pins it.

**Fixed — detection-rule cases follow the product's lifecycle and field names (KAN-2381)**
- `50-te-detection-rules.sit.ts`: the "approves it into active" case could never pass, because the product moves a rule in_review -> staged -> active and refuses the author publishing their own rule (maker-checker). It is now "a control owner stages a rule and cannot publish their own rule": it stages the rule (into `uat`), expects the self-publish to be refused with 422 and leaves the rule staged. The coverage case used the unknown field `ctry`; it now uses `cdtrCtry`.
- The two `50-te-message-quality` cases that fail on generated IBANs are left failing on purpose: they are the defect report for KAN-2380 (a product decision).

**Fixed — the audit-integrity case reads every page of the db viewer (KAN-2378)**
- `sit/cases/50-te-audit-integrity.sit.ts` read one page of `audit_events`. The viewer caps a page at 100 rows with no fixed order, so once the trail passed 100 events (302 on Render) the newest run was on a later page and "every re-run is recorded in the audit log" failed. It now pages up to `total`.

**Changed — Render Blueprint points the SIT console at the Sand Bench deployment (KAN-2370)**
- `render.yaml` now sets `SIT_API_BASE`, `SIT_WEB_BASE`, `SIT_DBVIEWER_BASE`, `SIT_TESTHUB_BASE` and `SIT_APP_ASSIST_BASE` to the Sand Bench services on Render. Without them the console probed Docker hostnames (`api:8787`, `web:80`, ...) and every target was unreachable.
- The service moves to `region: singapore`, the region of the shared Postgres, so the internal `DATABASE_URL` works.
- How to run the Sand Bench cases on demand against Render (`POST /sit/api/run`, `GET /sit/api/status`) is written at the top of `render.yaml`. `tests/render-blueprint.test.ts` pins the settings.

**Changed — test cases, suites and runs now use Sand Bench's representation, written in plain language**
- Every test case carries the fields of Sand Bench's Test cases screen (Title, Test ID, Priority Critical/High/Medium/Low, Status from the latest run, Owner, Component, Environment, Estimated duration, Tags, Visibility, **Objective**, Preconditions, Steps as *what is done / what should happen / data used*, Dependencies, Automation link, Overall test data, Attachments, flakiness notes, known workarounds, common failure causes, Triage, Notes, Watchers). `test_cases` gained the columns; `CaseDef.objective` is required and every catalog case (Sand Bench, use-case flows, engine self-tests, SIT imports) has one, written for a reader with no technical background
- `apps/api/src/catalog/plain-language.ts` narrates every executable step into plain words and fills the screen fields a case leaves unset; `tests/plain-language-catalog.test.ts` rejects jargon in an objective and incomplete representations. The standing rule is `.github/skills/plain-language-test-cases/SKILL.md`
- Console: **Test cases** (stat strip, search, filters, sort, saved views, compact/cards, insights, CSV export, detail panel with summary, steps, triage, run history with remarks, notes, watchers, suites, activity), **New / Edit test case** form, **Test suites** (stats, member cases, run / compose / delete) and **New test suite** (`apps/api/public/catalog/testbench.js`); the case page shows the same detail
- API: `GET /api/v1/test-cases` rows carry the screen fields and the latest run; `/summary`, `/analytics`, `/check-id`, `/:id/runs`, `/:id/suites`, `/:id/notes`, `/:id/watch`, `/:id/triage`, `/:id/run`, `/run-batch`; `/api/v1/test-suites` CRUD + `/:id/run`, `/:id/runs`, `/from-suites`, `/run-batch`; `/api/v1/test-runs` (one row per case result: result pass/fail/blocked, environment, duration, triggered by, remarks)
- Runs capture **remarks**: the worker reports one plain line per step and the outcome (`execution_results.remarks`), people add remarks on the run screen (`POST /api/v1/executions/:id/remarks`, `executions.remarks`), and the run screen shows both
- `npm run docs:catalog` writes the objective and a Step / Expected result / Test data table per case

**Added — infrastructure lifecycle: stacks run only while they are being tested**
- A managed environment (`config.infra {driver: "compose", script}` — the local Sand Bench staging and engine staging stacks) is deployed when a deploy or a run asks for it, and torn down again afterwards: **Deploy, run, tear down** in the console header (default), `POST /api/v1/deployments` with `teardown_after_run`, or any run — **Run everything**, a schedule, `POST /api/v1/runs` — that finds the stack down deploys first, runs the same scope, and tears down after the run, whatever the verdict. **Deploy only** and **Deploy and run** keep the stack up
- Policy (`GET`/`PUT /api/v1/infra/policy`, Configuration › Infrastructure): stacks nothing has run on for 12 h, or up for 48 h, come down on their own (never while a run is active); Docker housekeeping every 6 h removes the managed stacks' stopped containers and unused images, dangling images and build cache unused for 48 h. Nothing outside the managed compose projects is ever touched
- The engine only decides (`apps/api/src/infra.ts`, one tick a minute, `infra_jobs`); the new **infra agent** (`apps/infra-agent`, `npm run start:infra-agent`) on the Docker host runs the environment's own `deploy.mjs` and `docker`. Only `deploy/<name>/deploy.mjs` scripts are ever run. A job whose agent goes quiet is failed and its stack released
- Console: stack state chip (Up / Down / Deploying… / Tearing down…) next to the environment, **Tear down** button, deploy status that follows the deploy through its run and teardown with the agent's log tail; **Configuration › Infrastructure** page with the agent, every managed stack's state and next automatic action, the policy, housekeeping (**Prune Docker now**, **Preview**) and the recent jobs with logs; Lifecycle fields on the environment form; a single-case run on a stack that is down is refused with a pointer to Deploy
- `deploy/staging/deploy.mjs down [--rmi] [--volumes]` and `deploy/engine-staging/deploy.mjs down …`; both scripts register the environment as managed and record whether the stack is up or down
- See `docs/INFRA-LIFECYCLE.md`

**Added — deploy main to an environment, triggered from the console**
- New non-production deploy API on the Sand Bench repo (`sand-bench-enterprise/deploy/api`): `POST /v1/deploy` builds/ups the `sand-bench-staging` stack from a `git archive` of the requested ref, verifies and seeds it, registers it with the Test Engine exactly as `deploy/staging/deploy.mjs` already did, then reports success or failure to a callback URL. Opt-in only (`DEPLOY_API_ENABLED=1` + `DEPLOY_API_KEY`), binds `127.0.0.1`, never part of a service image
- Console: a **Deploy main…** control next to "Run everything" (environment picker implicit in the selected environment, mode **Deploy only** / **Deploy and run**). `POST /api/v1/deployments` triggers it, `deployments` table tracks queued → deploying → succeeded/failed, and the console polls to a status chip with the error inline on failure
- A failed deploy — whether the trigger call itself fails or the callback reports `status: "failed"` — never queues a run; `deploy_and_run` only calls the same "run everything" planner the console's **Run everything** button uses (`runAllCases`, extracted from `/api/v1/executions/run-all`) after a `succeeded` callback
- New permission `environments:deploy` (`test_admin`, `test_manager`, `automation_agent` — the latter for the Sand Bench callback's `X-Api-Key`)

**Added — Quality Insights**
- Console screen **Quality insights** (`#/insights`): a versioned review per application — verdict and headline, quality score with its six components, results and pass rate per day, one card per environment (build under test, pass rate, coverage, flaky / regressed / never-passed cases), findings, failure themes, coverage by test type, checks stated per case, cases needing attention, prioritised suggestions and the version history
- **Refresh insights** writes a new version: by Claude when `ANTHROPIC_API_KEY` is set (`INSIGHTS_MODEL`, default `claude-opus-5`), by the built-in rules otherwise; an agent can post its own review of `GET /api/v1/insights/snapshot`. Versions are stored with the facts they were written from (`quality_insights`), so they outlive run retention
- Runs record the build they test: on claim the environment's registered deployment is copied to `executions.metadata.build`
- Index on `evidence(execution_result_id)`
- See `docs/QUALITY-INSIGHTS.md`

**Fixed — cases that failed instantly or "never ran" (137 of 414)**
- Worker image had no `sit/` folder, so all 92 imported SIT cases failed in milliseconds with `SIT file not found`. `Dockerfile.worker` now ships `sit/`, `dev/`, `docs/use-cases` and the report helpers the security cases import (`apps/secportal/*`)
- Worker image had no Firefox or WebKit, so 12 cells of the browser matrix failed with `Executable doesn't exist`. The image installs both for the pinned Playwright version; worker `shm_size` raised to 1gb; Firefox/WebKit cases get a 120s step budget
- A containerized worker claiming a job for an environment written as `127.0.0.1`/`localhost` (`local-dev`, `sand-bench-local`, `engine-local`) targeted itself: every HTTP case failed with `fetch failed` and every performance case with a 100% error rate. The worker re-points loopback targets at the host gateway (`WORKER_LOOPBACK_HOST`, `WORKER_IN_CONTAINER`), so any environment picked in the console runs on whichever worker is online
- `execution_method: endurance` fell through to the Selenium runner and "passed" without sending a request. Endurance/soak cases run in the performance runner for `validation_rules.duration_seconds`
- SIT runner: environment variables (`{{api}}`, `{{testhub}}`, `{{dbviewer}}`, tenant, user) are mapped onto the `SIT_*` contract instead of only the web base URL; parameterised test names (`${page.path}`) match every generated instance; a name that matches no test is a failure, not a pass; every test skipped is `skipped`, not `passed`; failures carry the assertion message; a timeout kills the browsers the case started; a ChromeDriver is started for the raw-WebDriver screen cases, which used to skip themselves
- Performance runner: a run in which nothing answered reports why (`network_failure` / `environment_problem` with the first error) instead of `SLA violated: error_rate 100%`
- Executions left `running` by a worker that died are closed as `error` with `metadata.abandoned` after three silent minutes (five had been "running" for up to six days)
- SIT suite brought level with `sand-bench-enterprise/sit` and the console as deployed: sign-in through the gate, navigation groups and `/v/<id>` screens, forms addressed by control name, DB-viewer reads of the newest page, TRACE probe sent with `node:http`

**Added — evidence gate and run trigger API**
- Evidence is the exit criterion of a run. Every runner now leaves evidence on pass and on fail: HTTP request/response transcripts, a final-page screenshot plus step log for Playwright and Selenium, a metric report for performance/endurance, the TAP output for SIT files. Secrets are masked before a file is written
- Workers upload evidence to the engine (`POST /api/v1/evidence/upload`, stored per execution with a SHA-256) instead of relying on a shared folder, so a worker on another machine produces evidence the console can serve
- Evidence gate (`EVIDENCE_GATE=enforce|report|off`, default `report`): the API verifies evidence against the store, records a pass/fail without it as `error` / `inconclusive`, derives the final execution status from the recorded results, and writes `metadata.exit_criteria`
- Run trigger API: `POST /api/v1/runs {application, environment, scope?, exclusive?, dry_run?}`, `GET /api/v1/runs/:runId` (state, verdict, exit criteria), `GET /api/v1/runs/:runId/evidence` (manifest), `GET /api/v1/runs`. Honors the environment safety policy per case
- `scripts/trigger-run.mjs` starts a run and waits for the verdict; its exit code gates a pipeline
- `X-Api-Key` callers (`TRIGGER_API_KEYS`) for machine-to-machine triggers
- Schedules run an application on an environment through the same planner (`application` + `environment` + optional `scope`), on real five-field cron expressions evaluated in `SCHEDULER_TZ` (`@hourly`/`@daily`/`@weekly` and `every:N` still accepted); `GET /api/v1/schedules` reports `next_run_at`; `DELETE /api/v1/schedules/:id`; a new cron schedule waits for its next firing instead of firing on creation. The poller (`npm run start:scheduler`) fires through the API and catches up a missed firing once
- See `docs/RUN-TRIGGER-AND-EVIDENCE.md`

**Fixed**
- `POST /api/v1/environments` failed with `env_type is of type environment_type but expression is of type text` whenever `env_type` was supplied
- `POST /api/v1/test-cases` failed the same way for `test_type`, `severity`, `priority`, `automation_status`, `lifecycle` and `tags`, so no case could be created through the API

**Added**
- Console status tiles: one tile per SIT area, QA/QC type, baseline and in-container build on Overview, and one per suite on every sub-menu page. Red = a case failed, green = everything that ran passed, amber = only skipped/blocked, dashed grey = never run; a pulsing chip marks tiles with cases in an active run
- Per-tile history panel (loaded on click): results-per-run stacked chart, pass-rate trend, last/average pass rate, most frequent failures, and a run table; "Open details" goes to that tile's page
- Live run board on Overview and Test runs, and a run screen (`#/run/:id`) with per-case passed / failed / running / pending state, elapsed time, lazy-loaded evidence, cancel and run-again. Runs with no new result for 15 minutes are flagged as stalled instead of spinning forever
- Lean console endpoints: `GET /api/v1/ui/summary`, `GET /api/v1/ui/live?since=`, `GET /api/v1/ui/executions/:id`, `POST /api/v1/ui/history`, `GET /api/v1/ui/build-history` (all `tests:read` under RBAC)

**Changed**
- Console boots from one summary call plus one live poll instead of ~12 full-row calls (all case pages, suites, membership, test-status twice); case bodies, run results, evidence and history load on demand. Polls every 3s while a run is active, 15s when idle, 60s in a background tab
- JSON, JS and HTML responses over 1 KB are gzipped; console assets are served with an ETag so reloads get a 304
- Indexes on `execution_results(test_case_id, created_at)`, `execution_results(created_at)` and `executions(created_at)`
- Worker pill and "no live worker" banner count only workers with a recent heartbeat

**Fixed**
- Console `esc()` mapped `&<>"'` to themselves, so case names were inserted into the page unescaped
- Restored two fixes lost in merge `427a122`: queueing an execution failed with `execution_location ... is of type text` (0.3.1), and `POST /api/v1/executions/:id/complete` failed with `text = uuid`, so workers could never finish a run (0.3.2)

**Added — realistic catalog, generic console, run-everything**
- Realistic executable catalog (`apps/api/src/catalog/`): 102 Sand Bench cases across 18 QA/QC suites (smoke, field-fidelity units, channel round trips, screens, use-case contracts, regression, data quality via db-viewer, Selenium baseline, performance/endurance SLAs, upgrade compatibility, robustness, exposure scanning, negative-auth pen tests, cross-browser/viewport matrix, chaos, compliance, DR) — every case has verified endpoints/selectors, executable steps, preconditions, data used and a data profile. `npm run seed` (seed-realistic-catalog) upserts them and **deletes** the old display-only dummy cases, the legacy TC-SB login flows and the my-app/test-app placeholders; the dummy seeders and `data/sandbench-catalog*.json` are removed
- The engine registers itself as application #2 (`gavriq-test-engine`) with a runnable API self-test suite — the multi-application proof
- Application selector in the console top bar (persisted, next to the environment selector); every view, tile, KPI, build panel and poll is scoped to the selected application; SIT sections appear only for applications that have SIT cases
- **Run everything**: `POST /api/v1/executions/run-all {application_key, environment_id, dry_run?}` queues one execution per non-empty suite (cases deduped across suites) under a shared `metadata.run_group`; ▶ button on the Overview header
- HTTP runner: absolute/`{{var}}`-templated URLs from `environments.config.vars` (`{{web}} {{api}} {{testhub}} {{dbviewer}} {{engine}}` …), per-run `{{ts}}/{{rand}}` correlation ids, variable capture between steps (`save`), JSON-path assertions (`expect_json` equals/contains/exists/min/min_length), header assertions, raw bodies for malformed-payload tests, and poll-until steps for async round trips; secrets resolve from worker env via `config.secret_env`, never from the DB
- Playwright runner: browser engine choice (chromium/firefox/webkit), explicit viewports, `wait_for`/`wait_for_hidden`/`assert_selector_text`/`assert_no_horizontal_overflow` steps, screenshot-on-failure evidence; Selenium runner: window size + the same step vocabulary; performance runner: templated absolute targets
- `GET /api/v1/ui/summary` now actually filters cases and suites by `application_key`; `/api/v1/workers` derives `offline` for stale heartbeats (dead registrations no longer show online forever)
- `npm run docs:catalog` generates `docs/TEST-CASE-CATALOG.md` from the live repository (per category: description, steps, data used, data profile, expected result for every case); `dev/scripts/run-catalog-local.ts` executes catalog definitions directly through the runners for authoring
## [Unreleased] — 2026-09-26

**Added**
- Test run detail (`#/run/:id`): status, pass/fail/blocked counts, suite and environment, duration per case chart, and every result with its evidence.
- Test case detail (`#/case/:id`): details, the script behind the case (`GET /api/v1/test-cases/:id/definition`), and run history with evidence (`GET /api/v1/test-cases/:id/results`).
- Evidence on every run: SIT runs keep the full TAP output plus the screenshots the case writes; Selenium and Playwright save a screenshot of every step or final screen and a step log; HTTP saves the request/response transcript; performance saves raw samples.
- Performance and endurance graphs: the runner records a per-second (or per-5s for long runs) series of latency p50/p95, throughput and errors. `validation_rules.duration_seconds` runs a time-bound endurance test.
- Test suites (`#/suites`): create a suite from cases of any category, edit its name, add and remove cases, copy a built-in suite, delete, run it, and see every run linked to the suite with a pass-rate chart. API: `GET/PATCH/DELETE /api/v1/suites/:id`, `PUT /api/v1/suites/:id/cases`, `DELETE /api/v1/suites/:id/cases/:caseId`, `GET /api/v1/suites/:id/executions`.
- Catalog audit (`#/audit`, `GET /api/v1/catalog-audit`): lists cases with no script behind them and SIT imports whose file or test is gone.

**Fixed**
- Cases with no script, steps or load profile ran as "load the base URL" and reported a pass. They now report `blocked` with the reason. The 102 seeded Sand Bench catalog cases are such placeholders.
- The seed stored design mock-up values (`status:Passed`, `tone:teal`, "Duration ref … last tested Today") and marked those cases automated. The seed and a startup cleanup now store them as drafts to be automated.
- The worker resolved `sit/cases` under `apps/` and its image did not contain `sit/`, so every SIT case run from the engine failed with "SIT file not found".
- Playwright results pointed at a log file that was never written.
- The console's HTML escape helper did not escape anything; names, messages and logs are now escaped.

## [0.3.3] — 2026-09-18

**Added**
- Unified left-nav dashboard on :8787 (overview, catalog, SIT cases, repository cases, schedules, runs, kit log, workers)
- `POST /api/v1/sit-runs` hands selected SIT cases to `sit/lib/runner` through the SIT console `/api/run`; falls back to queued `SIT-*` engine executions if the console is down
- Live Test kit log: `GET /api/v1/kit-log/stream` (SSE) and `GET /api/v1/kit-log`
- Schedule create / enable / run-now form on the unified dashboard
- Legacy `:8098` portal restyled to GAVRIQ engine tokens, with a link to `:8787#sit`

## [0.3.2] — 2026-09-17

**Fixed**
- Lookups of the form `id = $1 OR key = $1` made Postgres infer `$1` as uuid, so `key` (text) comparison raised `operator does not exist: text = uuid`. Cast `id::text` so E2E can POST results and complete an execution.

## [0.3.1] — 2026-09-17

**Fixed**
- Queueing an execution failed in CI: `execution_location` text was not cast to the enum
- Worker now rolls up all-blocked runs as `blocked` instead of `failed`

**Added**
- `GET /api/v1/preflight` and `GET /api/v1/intelligence/flakes`
- Release readiness excludes blocked/environment results and checks posted build status
- `:8098` compatibility banner (`SIT_CONSOLE_REDIRECT=true` 302s to :8787)
- Dashboard `blocked` badge

## [0.3.0] — 2026-09-17

**Fixed**
- `migrate` resolved schema one directory above the repo root, so GitHub Actions failed instantly
- CI no longer pins `meta.version` to `0.2.1`
- Target / connection failures are `blocked` + `target_unreachable`, not product `failed`

**Added**
- Postgres wait in migrate and CI
- JUnit / Jest converter `scripts/parse-junit.mjs`
- Nightly / manual Chrome-worker workflow
- MQ / Kafka / DB adapter stubs that fail closed as blocked
- JWT required for RBAC unless `RBAC_ALLOW_DEV_HEADERS=true`

**Changed**
- Example `post-build-results` workflow moved to `docs/examples/`

## [0.2.3] — 2026-09-16

**Added**
- Evidence file API + dashboard screenshot viewer; shared Docker evidence volume
- `scripts/post-build-results.sh` + `docs/CI-BUILD-RESULTS.md`
- SIT case execution via worker for imported catalog entries
- `scripts/validate-target.sh` for TARGET_BASE_URL / Sand Bench reachability

## [0.2.2] — 2026-09-16

**Added**
- Chrome-enabled worker image and Selenium evidence screenshots

## [0.2.1] — 2026-09-15

**Added**
- JWT Bearer auth, E2E API flow test, `/api/v1/meta`

## [0.2.0] — 2026-09-15

Enterprise Test Engine foundation (Prompts 1–10).

## [0.1.0] — prior

- SIT console extraction, use-case documentation, Docker packaging
