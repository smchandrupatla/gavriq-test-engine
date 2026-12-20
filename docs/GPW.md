# General Purpose Worker

See the [self-assessment](GPW-SELF-ASSESSMENT.md) for the blind exercise,
historical replay, deployment evidence and limits.

## QA issues and knowledge checks

Open **Manage GPW team → QA issues and recovery evidence** to see the latest
failure per incident, distinct runs affected, environment, confidence, proposed
next check and any later reviewed pass. Each issue has a stable local ID.
The register uses retained results. A later pass is evidence for follow-up.
An owner still determines whether the underlying defect is resolved. Reports
marked legacy were recorded before the worker response integrity checks.

Use `GET /api/v1/gpw/issues/:application` with optional `environment` and
`before` cursor values. A configured publisher creates or updates a generated
child page for a reviewed failure. Without a destination the issue remains
local. The engine checks application authority, the latest publication lease
and required evidence again before an external write.

Workers compare failure fingerprints locally. The API omits raw failure text
and test payloads from QA assignments. It binds findings and briefs to the
issued inputs and lease. Exact evidence agreement compares every file type and
hash in the set. The evidence check verifies stored size and SHA-256 against
the blob record. It cannot establish that the test itself was well designed
or that an operator with database write access preserved the original file.

The default profiles use [governing document hashes](../config/gpw-authorities.json).
These are local change detectors. They do not certify approval or compliance.
If a governing document changes, review the actual diff, reconcile the rules
and profile guidance with the application owner, and record the new SHA-256
of the reviewed UTF-8 text with CRLF converted to LF. Do not update hashes
blindly. Product descriptions, feature documents and code refresh on the next
assignment. Earlier work keeps its revision. For a custom profile file use
`authority_sha256` to pin all governing documents. Treat the mounted profile,
hash manifest and trusted checkout as administrative configuration.

Run `node --import tsx --test tests/gpw-blind.test.ts` for the shuffled exercise.
For a read-only replay in the deployed engine, run
`docker compose exec -T test-engine ./node_modules/.bin/tsx apps/api/src/gpw-assessment.ts sand-bench`.
Append `unreviewed` to evaluate retained results that have no GPW review row.
This second sample has no prior GPW verdict or guidance revision to compare.
Neither mode enqueues reviews, sends reports or changes historical verdicts.
The command prints aggregate counts. Compare only distinct runs of the same
case and environment. Review ambiguous pairs separately. A successful command
with no comparable pairs is insufficient evidence of classification accuracy.

## Delivery team

Open **Workers View → Manage GPW team** or follow the workers link from App Assistant.
Choose an individual role for a brief, or select the team, describe the objective,
select an environment and add case keys. The worker count is a request to the run
planner. Independent assignments use the available pool. One GPW can fill different
roles on successive jobs. A role is not an independent human approval.

1. The implementation manager records the scope. The domain specialist reviews the business scenarios.
2. Development and security review can run together. Quality engineering depends on both, followed by operations.
3. The engine queues exactly the selected cases after all six briefs finish. It waits if another run is active in the same application and environment.
4. A delivery reaches **Verified** only after every case passes, has evidence and has a completed review at the expected revision. **Attention** pauses automatic checks. Open the evidence report and retry after remediation.
5. Hourly or daily monitoring continues until stopped, blocked by changed guidance or paused on a failure. Stopping future work leaves a running test or dispatched deployment intact.

The delivery view shows worker IDs, dependencies, findings and recent transitions.
The API stores source hashes and a local TypeScript syntax index of relevant symbols,
calls, imports and route templates. These are possible relationships. Runtime behavior
requires evidence. New deliveries reuse earlier outcomes and reviewed durations for
the same application, environment and cases. Prior revisions are labelled. Outcomes
cannot modify permissions or authorize a release. A changed profile or code snapshot
requires a fresh delivery. The index is limited to the configured checkout and
matching modules. Check that the checkout corresponds to the target build.

Use `POST /api/v1/gpw/missions` with `application`, `environment`, `objective`,
`case_keys` and optional `requested_workers` and `monitor_minutes` (15 to 10080).
Use `GET /api/v1/gpw/missions?application=...` for the list and
`GET /api/v1/gpw/missions/:id` for progress. Post `application` and an `action` of
`stop` or `retry` to `/api/v1/gpw/missions/:id/control`.

## Implementing a reviewed change

The development-host worker runs separately from the API and the shared test pool.
It never gives either service a Docker socket or access to a writable application
checkout. The `draft` grant allows an operator to prepare a patch for a standalone
JavaScript or TypeScript module in the authorized code index. Only the Test Engine
profile includes that grant by default. Use the application's real tracking keys,
follow its approval and check-in rules, and supply synthetic examples.
The following illustrative request assumes an indexed module named `orders.ts`.

```json
{
  "application": "example", "story": "QA-101", "task": "QA-102",
  "objective": "Reject zero payment amounts", "path": "orders.ts",
  "symbol": "verifyPayment",
  "examples": [{"args":[0],"expected":false},{"args":[1],"expected":true}],
  "change": {"before":"amount >= 0","after":"amount > 0"}
}
```

Run `npm run gpw:change -- request.json review-output` with a new output directory.
To bind the change to a team assignment, include `delivery_id`, use the same objective
and set `TEST_ENGINE_API` to the engine origin. The worker checks the current revision,
module, review steps and run, then includes the evidence reference in the approval
digest. An authenticated installation can supply `GPW_REVIEW_TOKEN` from its secret store.
The worker runs the generated test in two separate network-disabled, read-only
containers. It requires an assertion failure before the edit and a passing run after
the edit. The local image defaults to `gavriq-test-engine-worker:local`. Set
`GPW_CHECK_IMAGE` for another trusted Node 22 image. A module with external imports
needs an application-specific harness. Keep review files private. The output includes
`change.patch`, `pull-request.md` and a pinned `request.json`.

After reviewing the patch and satisfying the application rules, a trusted operator
can use `npm run gpw:change -- review-output/request.json applied-output --approve DIGEST`
in a clean checkout with the separate `apply_source` grant. The worker repeats the
checks and applies only a matching digest. It leaves changes uncommitted. The digest
binds the approval to the content. It does not validate issue status or reviewer identity.
The tool does not open a remote pull request, merge or deploy. Run the application's
full gates and use its normal review procedure. Sand Bench requires its own tracked
work and approvals before editing. Its source and deployment grants remain off.

Omit `change` only for a profile explicitly approved for both `source_model` and
`model`. This sends the selected source module, objective, symbol, examples and
profile guidance to the configured Anthropic service. This mode is off for both
supplied profiles. Review all input for sensitive data before enabling it.

## Release decisions

Both supplied profiles omit `deploy`. Enabling it requires a deployable environment,
a trusted deployment agent or API, authenticated engine access and a signed release
decision. Use local Compose only on a trusted workstation. Its normal test routes
allow anonymous access. Protect the full engine and worker endpoints with RBAC and
network access controls before using any shared release credentials.

After a verified delivery, post to `/api/v1/gpw/missions/:id/release` with a signed
Bearer token for a release manager or test admin. Configure `JWT_SECRET` on the API
(`TEST_ENGINE_JWT_SECRET` in Compose). Send `operation` set to `deploy`, the delivery
`revision`, a `ticket`, a full 40-character `commit` and a distinct known-good
`rollback_commit`. The approver must verify the ticket and both commits. The engine
refuses an occupied environment, records the decision, dispatches the configured
deployment, checks the reported commit and queues the same regression scope again.
If recovery is needed, submit a new signed decision with `operation` set to
`rollback` and `commit` set to that recorded recovery commit. A failed or mismatched
deployment cannot pass through an ordinary retry. If dispatch is interrupted, inspect
the deployment record before taking further action. The engine never blindly repeats
an ambiguous deployment.

## Application guidance and role assignments

Open **Workers View**, select a role, describe the objective and choose **Prepare brief**.
For example, ask a domain specialist to review screening scenarios for payment message
definitions. Give the same pool a DevOps assignment to review deployment gates next.
Each assignment has its own application, role, objective, worker, lease and source revision.
It produces a read-only plan with the priority document, requirements, selected sections,
source paths, symbols, line numbers and limits. The six roles are full-stack developer,
domain specialist, DevOps engineer, application security engineer, quality engineer and
implementation manager. A role grants no new credentials. A deployment brief does not
deploy anything. These briefs use local search and role checklists. They cannot establish
what a running build does without test evidence.

The API reads [the repository profiles](../config/gpw.json) on the server. The exact
application key selects a profile. The supplied profiles are `sand-bench` and
`gavriq-test-engine`. Each names the governing rules, playbook, implementation charter,
business purpose, features, quality policy, compliance material and core code. For
Sand Bench Enterprise, `AGENTS.md` takes precedence. The charter indexes the rules
and the playbook explains them. The product definition describes the business problem
and is marked draft. The legal checklist is an engineering review. Neither is treated as
formal approval. The Test Engine profile uses its own equivalent repository documents.

The host expects Sand Bench Enterprise in the sibling `sand-bench-enterprise` checkout.
Set `GPW_SAND_BENCH_ROOT` to select another checkout. Compose mounts the selected
documents and source trees read-only on the API. Use a trusted checkout and set access
controls on the API, since authorized workers receive document excerpts. Never include
credentials or customer records in indexed material. Keep application repositories
and profile configuration outside worker write access.

### Onboarding another application

1. Add its exact key to the server profile file. For a custom file set
   `GPW_PROFILE_FILE` on the API and mount it read-only. A relative root resolves
   from that file's directory. Only local Markdown and JavaScript or TypeScript
   source files inside the selected root are eligible. The limit is 2 MB per file.
2. Map the seven required document categories and at least one code file.
   List additional directories in `discover` for assignment-specific searches.
   Up to ten further modules with matching file names are selected from their direct
   children. Keep the core file list current as the architecture changes.
3. Record required phrases in `checks` and concise, model-safe obligations in
   `guidance`. Review the mapping when the application's policies change.
   The engine checks the listed phrases and enforces the explicit permissions,
   evidence requirement and history limit. It cannot infer every new obligation
   from prose, adjudicate conflicting requirements or certify legal compliance.
4. Grant only the actions needed in `actions`. A model-backed diagnosis or proposal
   also requires `model`. External services need their own configuration. Both
   supplied profiles withhold `apply` and `deploy`. An operator click alone
   cannot override that. An authorized catalogue patch still requires operator
   approval. Production code edits, check-in and merge are outside this interface.
5. Check `GET /api/v1/gpw/context/:application`. It lists the current revision,
   sources, actions and supported roles, or the reason the profile is blocked.

A SHA-256 revision covers the profile and selected file contents. The engine checks
the sources again at claim, between cases, at review completion and before publishing
or accepting a patch. It stops a GPW run when the revision changes and refuses
outdated results. For old findings use **Review missing results** to request a fresh
assessment. Request a fresh brief after a change. A missing profile or unreadable
source blocks that application's GPW tasks. Other applications can keep working.
Standalone third-party runners, manual Quality Insights and the independent legacy
fix loop retain their own controls. These checks apply to GPW work.

## Running QA/QC

Run the normal database migration and start the API and workers from the same revision.
The API also attempts the migration during boot. The existing Docker Compose worker
replica setting and run planner still control execution capacity. Each GPW advertises
`qa.review` and can review one batch of up to eight results alongside its execution
slots. Set `GPW_REVIEWS=off` on a worker to reserve it for execution. At least one
reviewer must be online for the review queue to drain.

Open an application and select its environment. The Workers tile counts distinct live
workers assigned to that selection and shows the size of the shared online pool.
In Workers View, the worker name opens its newest active execution for this selection.
Each assignment also has its own link. When multiple workers share a run, an assignment
shows only that worker's execution. The current case is estimated from execution order
and results received so far. Expand a result to inspect the GPW review, steps and evidence.
Use **Open briefing** to read the report, print slides or save a PDF.
The run report includes the latest result per execution and case, including repeated cases
on different workers. The console group view keeps its existing latest result per case.

Reviews use the current case definition. They check documentation, assertions, fixed
waits, inconsistent results, missing evidence and slow cases. A slowdown requires at
least three prior positive pass durations, twice their median and at least one extra second.
GPW samples up to twelve distinct earlier runs from the last sixty observations
of the same case on the same environment. It excludes the current run group.
A matching failure requires a matching status, classification and normalized message.
Different recorded steps or HTTP codes exclude a match. An identical evidence digest
or matching failed step raises confidence in a recurrence. This confidence describes
the match, not the underlying cause. Step extraction reads browser and HTTP JSON logs
up to 128 KiB. Larger artifacts remain available through evidence links.

Results, evidence references and review jobs commit together. A worker retries a
delivery with the same ID. A worker that loses a 90 second lease cannot overwrite a
newer claim. A job stops after five attempts. Use **Review missing results** to retry
exhausted reviews or review an older run. Application test verdicts are independent
of the review, diagnosis and publication statuses.

## App Assist

For the existing Sand Bench overview, apply the engine-owned Compose overlay from
the Test Engine checkout. Keep using the overlay when recreating the portal.

```powershell
docker compose --project-directory ../sand-bench-enterprise -f ../sand-bench-enterprise/docker-compose.yml -f compose.app-assist.yaml up -d --no-deps --no-build app-assist
```

The overlay defaults to local port 8797. Set `GPW_ENGINE_PORT` to override it.
The portal reads scoped run, worker and proposal status from the engine. Its workers
link opens the engine-hosted delivery workspace for Sand Bench. The scoped overview
adapter only accepts reads. Manage changes using the authenticated review process.
To disconnect it, recreate the service with the original Compose file alone.
The programmatic client below uses the engine origin directly, without the read-only
overview prefix. Assignments and releases use the engine's own access controls.

The server-side adapter in [gpw.mjs](../apps/app-assist/gpw.mjs) accepts the existing
Sand Bench App Assist `engineSettings` and `engineCall` helpers. Keep the engine token
on the server. The adapter uses the portal's configured application key, engine URL,
public URL and token. Here is an example for a portal handler with the adapter imported.

```js
const gpw = gpwClient(engineSettings(process.env), engineCall);
const context = await gpw.context();
if (!context.ready) throw new Error(context.reason);
const job = await gpw.assign('domain-sme', 'Review payment message definitions');
const assignment = await gpw.assignment(job.id); // poll until ready, failed or blocked
const scope = { case_keys: ['TE-SMOKE-HEALTH'] }; // choose keys from the configured application
const plan = await gpw.plan(environment, scope, 2);
const run = await gpw.run(environment, scope, 2, 'Release verification');
if (run.run_id) {
  const report = await gpw.report(run.run_id);
  // Refresh until execution and reviews finish. Display report.briefing and report.items.
}
```

For managed environments the planner can defer execution until deployment completes.
Use the returned deployment reference until a run ID is assigned. An empty scope
requests the full automated application catalogue. Unsupported filters are rejected.

| Operation | Endpoint or adapter |
| --- | --- |
| Prepare a role brief | `POST /api/v1/gpw/assignments` with `application`, `role` and `objective`, then `GET /api/v1/gpw/assignments/:id` |
| Plan or run | `POST /api/v1/gpw/tasks` with `kind` of `qa.plan` or `qa.run`, `application`, `environment`, `scope`, optional `requested_workers` and `reason` |
| Read a report | `GET /api/v1/gpw/runs/:id` returns execution progress, evidence URLs, review status, failures, recurrence counts, suggested checks and briefing points |
| Backfill missing reviews | `POST /api/v1/gpw/runs/:id/review` |
| Request an analyst hypothesis | `POST /api/v1/gpw/results/:id/diagnose` |
| Request a catalogue test patch | `POST /api/v1/gpw/results/:id/propose` hands the exact failure to the existing fixer agent. Inspect the proposed diff in Fixes. The operator chooses whether to apply it. |
| Verify a fix | `gpw.verify(runId)` queues failed cases on the same environment |
| Recurring work | `gpw.schedule(name, environment, scope, { cron: '0 2 * * *' })` or an event trigger such as `{ event: 'after_deploy' }` |
| Operational history | `gpw.live()`, `gpw.insights()` and `gpw.research(7)` use the existing live and Quality Insights services |
| Publish or retry a report | `POST /api/v1/gpw/results/:id/publish` |

With RBAC enabled, reads require `tests:read`, task requests require `executions:run`,
and claim and completion require `workers:manage`. Fix approval uses `tests:approve`.
The assessment of a run covers its selected scope only. It does not authorize a release.

## Optional services

Set `GPW_DIAGNOSIS=on` and configure the existing Quality Insights provider
(`ANTHROPIC_API_KEY` and `INSIGHTS_MODEL`) to offer an on-demand diagnosis of a
reviewed failure. The model receives the profile guidance, identifiers, status, timing, classification,
recorded step and HTTP code, and counts from history. Raw messages and artifact bodies
stay in the engine. A successful diagnosis is saved separately as a hypothesis.

For Confluence Cloud, set the five GPW URL, credential and target variables shown
in [.env.example](../.env.example) on the API service. Use a numeric space ID
and parent page ID per application. The public engine URL must be reachable by readers.
The API uses the [Confluence Cloud pages API](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/).
Enabling a mapping automatically publishes reviewed failures for that application.
The publisher creates a generated child page per application, environment, case and
failure signature. A recurrence updates the same page. Use comments for operator notes.
Only the generated summary and links are sent. Concurrent publishers lease different
issues. Failed requests back off and stop after five attempts. The run view offers a retry.
Without a configured destination the finding remains available in the engine.

## Checks

Use `npm run gpw:ready` to check the live application policy, roles, environment
assignment and online GPW count. The defaults are `sand-bench` and port 8797.
Set `TEST_ENGINE_APPLICATION` and `TEST_ENGINE_API` to target another installation.
The optional portal check verifies the application link and live worker summary.

```powershell
$env:GPW_MIN_WORKERS='20'
$env:GPW_APP_ASSIST_URL='http://127.0.0.1:8103'
npm run gpw:ready
```

For isolated rehearsals, use `docker compose -p gpw-stage -f compose.yaml -f compose.gpw-stage.yaml --profile workers up -d --build --wait`.
The rehearsal has its own database and two GPWs on port 8798. It uses the configured
target URLs. A separate control plane does not isolate application data. Use a
read-only health case for a smoke check. Before replacing a shared worker pool,
let running jobs finish, hold new claims, then stop the old API before releasing
the hold. Start a small worker group, confirm registration and restore the
configured count. Inspect any interrupted claims and retry only unreported cases.
Use the previous API and worker image pair together for a rollback and keep the
database volume. Never remove shared volumes during a rollout.

Run `npm run typecheck` and `node --import tsx --test tests/gpw-context.test.ts tests/qa-analysis.test.ts tests/gpw-confluence.test.ts tests/gpw-integration.test.ts tests/gpw-missions.test.ts tests/gpw-change.test.ts tests/gpw-dispatch.test.ts`.
Set `GPW_DOCKER_CHECK=1` to include the isolated before-and-after patch test.
Set `GPW_TEST_DATABASE_URL` to a disposable PostgreSQL database for the integration test.
It creates and removes a unique schema. No Confluence credentials are needed for the simulated publisher.
