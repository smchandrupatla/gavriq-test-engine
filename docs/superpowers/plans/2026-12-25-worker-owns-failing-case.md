# Worker Owns Its Failing Case Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the worker that ran a failing case owns it until it passes 3 times in a row, and claims nothing else
meanwhile.

**Architecture:**
- A `case_owners` table records which worker owns which case in which fix loop.
- The engine fix loop (`run-fix-loop.ts`) takes and releases ownership and counts passes in a row.
- The execution claim query (`routes/executions.ts`) pins owned cases to their owner.
- The Workers View shows the owner's job.

**Tech Stack:** TypeScript (tsx), Fastify, PostgreSQL (schema in `apps/api/src/db/schema.sql`), `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-25-worker-owns-failing-case-design.md`

## Global Constraints

- A case counts as passed after **3** passes in a row (`PASSES_TO_PROVE = 3`).
- At most `floor(liveWorkers / 2)` workers own a case at once.
- A case with no catalogue source (`findCaseSource(key)` returns null) is never owned.
- An owner whose heartbeat is older than **3 minutes** is released.
- A loop that never failed (attempt 1, no failures) converges at once, as today.

## Review Focus

- **Owner goes offline mid-proof:** its case must become claimable by others within about 3 minutes.
  Covered by the stale-release SQL in Task 3. Checked live.
- **Many failures at once:** owners stop at half the workers, and the rest rerun unowned. Test
  `ownerSlots` in Task 1.
- **A pass, then a failure, then passes:** the count resets to 0, so 3 more passes are needed. Test
  `nextPassCount` in Task 1.
- **Proof reruns reach max_attempts while still passing:** a passing loop is not parked by the cap. Test
  in Task 1: `decide` returns `rerun` with `proving` when attempt ≥ max but every case passed.
- **A loop is stopped or cancelled:** its owners are released, so the worker is not stuck for ever.
  Release in Task 2, in `setParked`, `setCaseAside` and `stopFixLoop`.

---

### Task 1: Pass counting and owner slots (pure logic)

**Files:**
- Create: `apps/api/src/case-ownership.ts`
- Modify: `apps/api/src/run-fix-loop.ts`, in `decide()`
- Test: `tests/case-ownership.test.ts`

**Interfaces:**
- Produces:
  - `PASSES_TO_PROVE = 3`
  - `ownerSlots(liveWorkers: number, activeOwners: number): number`, which returns
    `max(0, floor(live/2) - active)`
  - `nextPassCount(prev: number, allPassed: boolean): number`
  - `decide(loop: { attempt; max_attempts; case_keys; passes_in_row? }, failures, state)` returns, when
    nothing fails:
    - `{action:'converge'}` if `attempt === 1` or `passes_in_row + 1 >= 3`;
    - otherwise `{action:'rerun', case_keys, need_redeploy:false, proving:true}`.

- [ ] **Step 1: Write tests.**
  - `ownerSlots(20, 0) === 10`, `ownerSlots(20, 10) === 0`, `ownerSlots(1, 0) === 0`.
  - `nextPassCount(1, true) === 2`, `nextPassCount(2, false) === 0`.
  - `decide({attempt:1, …}, [])` converges.
  - `decide({attempt:3, passes_in_row:0}, [])` returns rerun with `proving:true`.
  - `decide({attempt:5, max_attempts:5, passes_in_row:1}, [])` returns rerun with `proving` (not park).
  - `decide({attempt:4, passes_in_row:2}, [])` converges.
- [ ] **Step 2: Run the tests and see them fail.** `node /app/node_modules/tsx/dist/cli.mjs --test tests/case-ownership.test.ts`
  inside the engine container (the tar method).
- [ ] **Step 3: Implement.** Add `proving?: boolean` to `FixDecision`'s rerun shape.
- [ ] **Step 4: Run the tests and see them pass**, along with `tests/review-fixes.test.ts` and
  `tests/auto-fix-default.test.ts`.

### Task 2: Ownership in the fix loop

**Files:**
- Modify: `apps/api/src/db/schema.sql`, `apps/api/src/run-fix-loop.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - table `case_owners(loop_run_id TEXT, case_key TEXT, worker_id TEXT, passes_in_row INT DEFAULT 0, state TEXT DEFAULT 'fixing', reason TEXT, created_at, updated_at, PRIMARY KEY(loop_run_id, case_key))`;
  - index `case_owners_active ON case_owners(worker_id) WHERE state IN ('fixing','proving')`;
  - column `run_fix_loops.passes_in_row INT NOT NULL DEFAULT 0`;
  - `releaseOwners(runId: string, state: 'passed'|'released', reason: string)`.

- [ ] **Step 1: Add the schema** with `CREATE TABLE IF NOT EXISTS` and `ALTER TABLE … ADD COLUMN IF NOT EXISTS`.
- [ ] **Step 2: Take ownership in `advance()`.** On a rerun with a failure, for failing cases that have a
  source and no active owner, insert owners, up to `ownerSlots`. The worker is taken from the current
  run's execution that holds the case: `executions.worker_id` where `metadata->>'run_group' = current_run_id`.
- [ ] **Step 3: Count passes.**
  - On a rerun with a failure, set `passes_in_row = 0` and set owners to `fixing`.
  - On a rerun with `proving`, add 1 to `passes_in_row` and set owners to `proving` with the new count.
  - Queue the attempt without a redeploy.
- [ ] **Step 4: Release owners.** On converge, set them to `passed`. In `setParked`, `setCaseAside` and
  `stopFixLoop`, set them to `released`.
- [ ] **Step 5: Type check.**

### Task 3: Claim pinning and stale release

**Files:**
- Modify: `apps/api/src/routes/executions.ts`, in the claim route

- [ ] **Step 1: Release stale owners.** Before the shortlist:
  `UPDATE case_owners SET state='released', reason='owner stopped reporting' WHERE state IN ('fixing','proving') AND NOT EXISTS (SELECT 1 FROM workers w WHERE w.id=worker_id AND w.last_heartbeat > now()-interval '3 minutes')`.
- [ ] **Step 2: Pin owned cases.** Add to the candidate WHERE clause, with `$worker` as a new parameter:
  - another worker's active owned case is never in the execution:
    `NOT EXISTS (SELECT 1 FROM case_owners o JOIN test_cases tc ON tc.key=o.case_key WHERE o.state IN ('fixing','proving') AND o.worker_id <> $worker AND tc.id = ANY(q.test_case_ids))`;
  - an owner takes only its own case:
    `(NOT EXISTS (SELECT 1 FROM case_owners o WHERE o.worker_id=$worker AND o.state IN ('fixing','proving')) OR EXISTS (SELECT 1 FROM case_owners o JOIN test_cases tc ON tc.key=o.case_key WHERE o.worker_id=$worker AND o.state IN ('fixing','proving') AND tc.id = ANY(q.test_case_ids)))`.
- [ ] **Step 3: Type check, then run** `tests/console-running-now-scope.test.ts` and any claim tests
  (`grep -l "executions/claim" tests`).

### Task 4: Workers View shows ownership

**Files:**
- Modify: `apps/api/src/worker-jobs.ts`, `apps/api/src/routes/ui.ts`
- Test: `tests/worker-jobs.test.ts`

**Interfaces:**
- `WorkerRow.owning?: { case_key: string; state: 'fixing'|'proving'; passes_in_row: number } | null`
- `workerJob` checks this before running:
  - `fixing` gives `{kind:'fixing', label:'Fixing <key>'}`;
  - `proving` gives `{kind:'fixing', label:'Proving <key> (pass n of 3)'}`, where n = `passes_in_row`.

- [ ] **Step 1: Write tests** for both labels, and for owning winning over running.
- [ ] **Step 2: Implement.** The `ui.ts` worker query adds an `owning` subselect from `case_owners`.
- [ ] **Step 3: Run the tests**, with `tests/worker-jobs.test.ts` passing, **then type check.**

### Task 5: Ship

- [ ] Commit with the spec and plan, push, and open a PR. Deploy after merge by hot copy and engine restart.
  Check live that an owner appears and its reruns go to that worker.
