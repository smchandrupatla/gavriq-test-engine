# Continuous worker verification implementation plan

Use Superpowers subagent-driven development for the independent repair module and review the integration against this checklist.

**Goal** — Keep 40 shared Test Engine workers supplied with eligible Sand Bench local cases. Require ten consecutive passes for the current case definition. Leave the application unchanged.

**Architecture** — A single host controller feeds the existing PostgreSQL execution queue through the Test Engine API. Workers claim jobs independently. A separate, serialized repair path checks evidence and records local Git commits. No worker needs Git credentials.

**Stack** — Node.js, Docker Compose, PostgreSQL and the existing GPW runners. The case contract is in [the baseline guide](../../TEST-CASE-BASELINE.md).

## Global constraints

Preserve the shared database and prior evidence. Scope cancellation and test changes to Sand Bench local. Keep thresholds, authentication, identity leases, teardown and SIT exclusion intact. Never turn an application defect into a passing assertion. No Jira writes or remote pushes.

### 1. Establish a clean deployment boundary

- [ ] Stop old producers and cancel outstanding local work. Confirm no active executions or fix loops remain.
- [ ] Run `node --import tsx --test tests/perf-sign-in.test.ts tests/perf-viewer-catalogue.test.ts` and commit only verified worker changes.
- [ ] Tag the current images for rollback. Build API and worker images from the recorded revision, excluding unrelated workspace edits. Redeploy without pruning or reseeding the shared catalogue. Verify image IDs, API health, catalogue counts and 40 distinct heartbeats before admission.

### 2. Dispatch and recover work

- [ ] Test `scripts/gpw-stability.mjs` with `node --test tests/gpw-stability.test.mjs`. Cover nine passes, ten passes, a failure between passes, a changed definition, capacity limits and duplicate reservations.
- [ ] Use the last ten distinct local executions since the case changed. Exclude stale, suspended and in-flight cases from dispatch. A missing or non-passing verdict earns no pass. Keep blocked cases visible and make them eligible again after a correction.
- [ ] Feed spare capacity from independent cases. Bound heavy browser and performance work, serialize SIT and let the engine enforce login leases. Track active, waiting, participating and stable counts separately. Persist progress across a restart.

### 3. Repair and commit

- [ ] Test `scripts/gpw-repairs.mjs` with `node --test tests/gpw-repairs.test.mjs`. Use an exact failure signature and case definition. Refuse stale edits or changed checks. Update only that case, then verify it on the pool.
- [ ] Serialize local commits of verified repairs after ten uninterrupted passes. Record the commit, case and execution evidence. Keep unknown failures in the investigation queue and continue unrelated work.

### 4. Launch and verify

- [ ] Start `node scripts/gpw-stability.mjs` after deployment. Check the live summary and database against one another. Confirm a failure resets the count and a stable case leaves the queue.
- [ ] To drain, create `.tmp/harness-evidence/gpw-ten/STOP`. Let active work finish. If the release fails, restore the tagged images with Compose and check API health before resuming. Retain evidence and local commits.
