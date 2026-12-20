---
name: investigate-worker-failure
description: Investigate a failed GAVRIQ Test Engine case, connect the evidence to an existing defect, and verify recovery on the intended worker pool. Use for worker assessments, run triage and root cause reviews.
---

# Investigate a worker failure

Start with the requested run, application and environment. Use the configured engine origin, normally http://127.0.0.1:8797 for local shared runs. Use read-only requests until the task authorizes a change.

## Establish what happened

- Read GET /api/v1/gpw/runs/{run_id}. Separate the execution worker from the reviewer. Record the case key, result ID, execution ID, case version if available, environment and deployment revision. A revision of the worker guidance is not the deployed product version.
- Open the result's evidence_url on the same engine. Compare the first failed step with the actual case definition. Read the relevant redacted evidence and compare its SHA-256 with the stored digest. Never put secrets or raw customer payloads into a ticket.
- Report missing, skipped, blocked and unreviewed work separately. A worker restart can leave a case without a result. Reconcile assigned IDs against reported IDs before requesting any retry. Check possible side effects before repeating a write.
- For performance cases, count HTTP outcomes across all requests. An error sample cannot establish the whole distribution. Check content and expected statuses before interpreting latency. An intentional rejection test can legitimately expect HTTP 401.

## Explain and record the defect

Distinguish observations, likely cause, confirmed cause and unresolved questions. Compare prior runs of the same case on the same environment. Confirm a cause using an independent service log, a controlled change of one variable or another discriminating check. A repeat count alone cannot establish causation.

Check /api/v1/defect-log with the application and run_id filters and inspect earlier matching cases. Recurring defects can retain their original ticket. When authorized to file in Jira, search the intended project by case key, local defect ID and symptoms before creating anything. Keep the local ID and Jira key separate. Link the records, include reproducible steps, expected and actual results, impact, evidence, remediation, acceptance checks and blockers. If a write times out, search again before retrying it.

## Verify and learn

For the local stability pool, follow docs/GPW-STABILITY.md. Check that the worker has its own operator and administrator and that no other worker holds its lane. Missing access is a blocker. Never use the shared administrator to finish a case.

Inspect the latest ten distinct executions on the current case revision and environment. A passing status and verdict are both required. A failure resets the count. Report historical reviews separately from fresh executions. Share a concrete checkpoint or presentation improvement with the supporting result ID, then reverify any approved edit. Leave product failures visible.

Rerun the exact case under the original limits and environment, then a relevant adjacent case if safe. Record the new run IDs, workers, metrics, evidence and review state. Distinguish an isolated pass from a deployment to the shared pool. Keep unresolved items open. Never count an unavailable integration as a successful ticket update.

Conclude with what the worker got right, what it missed, and the regression test or reusable rule that prevents the same mistake. A saved finding, a code change and a model update are different outcomes. State which occurred.
