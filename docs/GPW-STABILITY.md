# Shared worker stability runs

Use the [shared local engine](http://127.0.0.1:8797) for Sand Bench. The instance on port 8799 has its own database for isolated evidence checks. A review of a prior result never creates a test execution.

## Repair a failed DB Viewer soak

Run `node scripts/gpw-viewer-repair.mjs <failed-run-id>` for a reviewed, single-case failure of `SB-END-DBVIEWER-TABLES-SOAK` on the shared local engine. The script checks the metric digest and requires all 150 reads to have returned HTTP 401. It uses the DB Viewer read credential without a Sand Bench admin session.

The host repair worker enables the protected catalogue reader and verifies ten consecutive passes before committing the case. Check `.tmp/harness-evidence/gpw-ten/<failed-run-id>.jsonl` for execution IDs, reviewers and metrics. If submission loses its connection, check the run queue before resuming with the same failed run ID.

## Start and scale

From the engine checkout, run `node scripts/gpw-pool.mjs --workers 40` with the paired local images built for the roster release. The supervisor uses `compose.yaml` and `compose.gpw-pool.yaml`. It checks the current population, outstanding work, tenant capacity and provisioning access before replacing containers. The dedicated profile disables independent engine autoscaling, automatic catalogue reseeding and shared demo admin credentials. One process manages admission and one writer handles local commits.

Use a private `secrets/gpw` directory with access limited to the provisioning user and system administrators. Keep `SB_ADMIN_PASS`, optional `SB_ADMIN_USER` and the existing operator pool setting `SB_POOL_PASSWORD` in the local, ignored `.env`. The provisioning account is used only on the host. Verify the tenant has room for the operator and administrator pairs plus disposable fixtures. The optional `--raise-limit-to-240` switch changes the local tenant limit from 200 to 240 only when required and explicitly approved.

The supervisor waits for all workers to register, creates missing test identities, checks first login and password change, and verifies an admin-only read. Each worker receives only its own pair through standard input into a private in-memory filesystem. Existing operators retain their configured test pool password. New accounts have individually generated passwords. Container recreation clears the files. Repeat enrollment after a restart. Jobs with missing or mismatched accounts must stay blocked. The supervisor preserves slots for retained workers when expanding the pool.

To drain the campaign, create `.tmp/harness-evidence/gpw-ten/STOP` and wait for work to finish. Remove that marker before restarting with a new worker count. The supervisor refuses implicit scale-down. The selected count is limited to 60. To run after a credential refresh, add `--wait-for-refresh` when starting the supervisor, then update the provisioning setting. An authentication failure requires a new credential, without automatic retries of the same rejected value.

## How a worker uses evidence

1. Claim one eligible execution. Resolve the assigned login pair, including legacy aliases, administrator steps and SIT. Reuse sessions only within the assigned worker.
2. Record the result, verdict, timings and evidence. A separate review can proceed while a worker is running a test. Reviewers compare previous runs of the same case and environment. They flag repeated failures on other workers, fixed waits, missing objectives, absent evidence and checks that could accept a sign-in page as a successful GET.
3. Start a new streak when the case definition changes. Count the latest ten distinct completed executions on Sand Bench local. A reported pass requires both a passed status and a passing verdict. Missing or cancelled results, timeouts, errors and failures break the streak. A ten-pass streak is evidence about those runs, not a guarantee against future flakiness.
4. The controller defers repeated failures for 20 seconds, five minutes and then an hour. New revisions are reconsidered immediately. Unrecognized failures stay in the investigation queue. Never weaken a threshold, bypass credentials or edit the baseline application to obtain a pass.
5. Automatic source changes are rule based. The initial rule requires all 150 DB Viewer catalogue soak requests to return 401 and an exact match to the expected case. It enables the protected catalogue reader, verifies the response shape and keeps the configured latency and error limits. After ten passes the writer checks the definition, the ten latest execution IDs, outstanding jobs, branch, index and file again. The local commit records the ten IDs. It excludes unrelated work. No automatic push or Jira action is part of this flow.

## Inspect evidence

Run `node scripts/gpw-progress.mjs` for the current worker list and review summary. Run `node scripts/gpw-stability.mjs --status` to inspect eligibility and streaks without dispatching. Files under `.tmp/harness-evidence/gpw-ten/` are local and ignored by Git.

| File | Contents |
| --- | --- |
| pool.json | Supervisor phase and last admission blocker |
| roster.json | Verified worker-to-login assignments without passwords |
| workers.json | Worker, current execution, assigned cases and review activity |
| quality.json | Per-result recommendations and reviewer attribution for the sampled results |
| summary.json | Last successful snapshot, historical reviews and fresh results |
| status.json | Campaign progress, active jobs, memory, CPU pressure and streaks |
| events.jsonl | Dispatch, repair and commit events |
| investigate.json | Failures waiting for investigation or another attempt |

The controller reduces new work as memory or CPU pressure rises. It admits one SIT execution and one performance execution at a time and up to eight browser jobs. It pauses new executions at severe pressure. Review jobs can still progress. The active worker count can drop below the registered count during contention, account enrollment or a lack of eligible work.
