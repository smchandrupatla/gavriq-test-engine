# Test Engine review — 12 December 2026

## Scope

Static review of the Create Run and run APIs, worker claim path, test-case repository, quality-insight and fixer-agent flows, RBAC routing, and the main console screens. This is a code review, not a load test or a security penetration test.

## Findings

### High: RBAC routing is not fail-closed

`apps/api/src/server.ts` only applies permissions to a set of known path prefixes and methods. The `preHandler` exits without denying requests that do not match a branch. For example, the AI proposal routes in `apps/api/src/routes/intelligence.ts` are not covered by the permission map, and the feedback-loop write routes are not covered either. With `RBAC_ENABLED=true`, those unclassified endpoints can still execute without a permission check. The current API surface is broad enough that maintaining an informal path list will keep missing routes.

**Recommendation:** use a default-deny policy for `/api/v1/*`, then explicitly allow health/meta endpoints and map each route to a permission. Add route-level authorization tests that enumerate registered write routes.

### High: the case generator is still a stub

`apps/api/src/routes/intelligence.ts` returns three fixed example proposals from `/api/v1/test-cases/generate`; it does not inspect supplied requirements, API specifications, or code. Accepting one materializes a generic draft rather than validating the generated case against the current catalog contract.

**Recommendation:** replace the placeholder with a structured generation provider, preserve the input/source trace, validate proposed cases, and keep all generated work in a review queue until accepted.

### High: raw execution APIs can bypass the run planner

`POST /api/v1/executions` queues one raw execution, and the legacy `POST /api/v1/executions/run-all` creates one execution per suite. Those paths do not share the SLA planner, per-run worker target, or same-suite sharding in `POST /api/v1/runs`. This can make API-triggered runs behave differently from Create Run.

**Change made in this review:** the console's Run everything action now uses `POST /api/v1/runs`, matching Create Run. Keep the legacy endpoints for compatibility, but direct new multi-case callers to `/runs` and consider deprecating `run-all` after clients migrate.

### High: worker count was advisory instead of enforced

The run API stored a requested target, but claim admission did not cap the number of distinct workers on a run. The sharding calculation also used all online worker slots even if the operator selected a smaller count.

**Change made in this review:** shard creation now uses the requested target, and claim admission serializes the distinct-worker check per run. A worker can still use its configured concurrency slots.

### Medium: the existing fixer mode did not consistently require approval

The UI exposed `propose` mode and the Fix log described operator approval, but the agent completion path wrote a proposed source patch immediately. The manual Apply route was missing.

**Change made in this review:** periodic reviews and `propose` mode now leave a pending patch. Fix log has an explicit **Approve & apply** action; apply checks that the reviewed source is still current before writing and reseeding.


### Medium: there was no periodic, per-case test review

Quality Insights runs a daily application-level review. The fixer agent only received work from failed test runs. Neither gave a recurring, per-case quality review.

**Change made in this review:** the API now queues bounded periodic reviews of catalog-backed cases for the host fixer agent. Each suggested source patch waits for approval. The scheduler revisits cases after 90 days by default; see [TEST-IMPROVEMENT-AGENT.md](TEST-IMPROVEMENT-AGENT.md). Cases without a source definition in the catalog cannot receive source patches through this agent.

### Medium: large catalog reads can become expensive

`GET /api/v1/test-cases` permits up to 50,000 rows and adds lateral queries for latest and recent runs per case. The console can request a large page for catalog-wide views. This is convenient for the client but makes list latency and database work grow with both catalog size and history size.

**Recommendation:** move remaining broad views to server-side filtering/aggregation and use cursor pagination for case lists. Keep detail and run history queries scoped to the selected case.

## Screen recommendations

1. Keep Create Run as the shared run/schedule form, but show a compact execution plan before queueing: cases included/excluded, recommended workers, selected worker cap, expected shards, authentication-lane limit, and estimated finish time.
2. In Workers View, distinguish an idle worker from a worker that cannot claim because the run reached its worker cap, identity pool, serial SIT rule, or missing capability. Show the blocking reason beside the worker.
3. Give the periodic review queue its own **Test improvements** filter, separate from failure-triggered patches. Show the case, rationale, before/after diff, case version, and approve/reject actions together.
4. Show API examples and a copyable request body beside Create Run so a user can reproduce the exact UI selection from CI or another caller.

## Validation still needed

- Run a dry-run and a real scoped run through `/api/v1/runs`, and confirm a requested cap of one and a requested cap above one produce the expected distinct-worker counts.
- Run the periodic reviewer against a disposable catalog case; approve one patch, reject another, and verify reseed/source-version behavior.
- Turn on RBAC in a test deployment and verify the route matrix denies unclassified and underprivileged calls.
