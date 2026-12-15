# Allocator, same-case fan-out and endurance windows — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep every worker busy, add "same case(s) on all workers" and "endurance window" run modes to Create run, and show estimated finish times.

**Architecture:** The claim stays worker-pull (`POST` claim in `apps/api/src/routes/executions.ts`); blockers move into the candidate query and refusals are counted by cause. A fan-out/endurance run is N executions (one per worker) carrying `metadata.fan_out` / `metadata.endurance`; a new worker loop (`apps/worker/src/endurance.ts`) repeats the cases in one execution until its stop condition and writes aggregated progress. Console gets a Run mode control and progress rows.

**Tech Stack:** TypeScript (tsx, node:test), Fastify, Postgres (`apps/api/src/db/schema.sql`), plain-JS console (`apps/api/public/catalog/app.js`). Tests run with `node_modules/.bin/tsx --test tests/<file>.test.ts`; type check with `node_modules/.bin/tsc --noEmit -p .`.

**Spec:** `docs/superpowers/specs/2026-12-14-allocator-and-endurance-design.md` (read it first; "Calls made" and "Decision by the operator" sections are binding).

## Global Constraints

- Identity reserve: a same-case or endurance run holds at most **15 of 20** identity lanes (`endurance_lane_cap`, default 15, a setting); refuse above it with the numbers.
- Defaults: `stop_after_failures` **50**, `pause_seconds` **0**, never-run case counts **30 seconds** (flagged), window **1 minute–7 days**, pass-count-only runs also get a maximum duration (default **24 h**, limit 7 days).
- Unclaimed same-case execution is cancelled after **2 minutes** with reason "no worker free to take it"; run reports "ran on N of M workers".
- Endurance reaper lease **5 minutes**, heartbeat every **30 seconds**; progress persisted at least every **minute**; counters carry over a restart; the interrupted pass is discarded.
- Endurance executions are excluded from the rolling fail-rate guard.
- Run state: `failed` if any worker recorded a failed pass or stopped on its failure limit; `passed` if every pass of every execution passed; `cancelled` if cancelled; else `completed with failures`.
- Per-pass storage: one result per case with totals (passes, failures, min/median/max ms) plus stored results only for the first pass, the first occurrence of each distinct failure message, and the last pass.
- Remarks in plain words (CLAUDE.md). Do not include other uncommitted work in the tree (claim-spread, fixer, schema) in these commits: stage by path.
- Work on a new branch from `main`; one PR at the end.

## Review Focus

1. A queue where the first 60 executions are all blocked SIT files and ordinary work sits behind them (the live failure) — pinned in Task 1.
2. An endurance run whose window ends while a pass is in flight — the pass finishes, is counted, then the run stops with "window ended" (Task 4).
3. A worker restart mid-window — counters carry over, remaining window honoured, remarks say "resumed" (Task 4/5).
4. Same-case request for more workers than online or than the lane cap — refused with the numbers, nothing queued (Task 3).
5. Case with zero history in an estimate — counted at 30 s and flagged "no history for N cases" (Task 2).

---

### Task 1: Prove and fix the allocator stall

**Files:**
- Create: `apps/api/src/allocation.ts`, `tests/allocation.test.ts`
- Modify: `apps/api/src/routes/executions.ts` (claim candidate query near the `LIMIT 60` select; `admitExecution`)

**Interfaces:**
- Produces: `export type Refusal = 'lane' | 'serial_group' | 'capability' | 'run_worker_cap'`; `export function pickClaimable<T extends {id:string}>(candidates: T[], isBlocked: (c:T)=>Refusal|null): { picked: T|null; refused: Record<Refusal, number> }` (first non-blocked candidate, counting refusals by cause).
- Produces: SQL change — the candidate select excludes executions whose `serial_group` is currently held (`metadata->>'serial_group'` of any running/preparing execution on the same environment) and, when `leaseIdentityLane` would return `'none-free'` for an environment, that environment's executions; `LIMIT` stays but is applied after these exclusions.

- [ ] **Step 1: Reproduce on the live queue.** Run `docker compose exec -T sit-console-db psql -U sitconsole -d sitconsole` and record: idle worker count, queued by serial group (`sit` vs none), lanes in use per environment (`metadata->>'identity_lane'` of running executions), and which of the first 60 candidates (same ORDER BY as the claim) are SIT. Write the numbers into the PR description. If neither suspected cause shows, stop and report before changing code.
- [ ] **Step 2: Write failing test** `pickClaimable skips blocked candidates and counts why` in `tests/allocation.test.ts`: 3 candidates, first two blocked (`'serial_group'`, `'lane'`) → `picked` is the third, `refused` equals `{lane:1, serial_group:1, capability:0, run_worker_cap:0}`; and `all blocked → picked null`.
- [ ] **Step 3: Write failing claim-level test** `an idle worker gets ordinary work when 60+ SIT executions are queued ahead` (same file) using the project's DB test helper (see `tests/helpers/`): seed 65 queued SIT executions (serial group busy via one running SIT) and 1 ordinary; claim as an idle worker; assert the ordinary one is returned.
- [ ] **Step 4: Run both to see them fail.** `node_modules/.bin/tsx --test tests/allocation.test.ts`
- [ ] **Step 5: Implement `allocation.ts` and change the claim** to exclude blocked executions in SQL and use `pickClaimable` in the loop; keep `admitExecution` as the final authority.
- [ ] **Step 6: Run the tests plus `tests/claim-spread.test.ts` and `tests/execution-reaper.test.ts`;** all pass. Type check clean.
- [ ] **Step 7: Commit** (`git add apps/api/src/allocation.ts tests/allocation.test.ts apps/api/src/routes/executions.ts`). Note: `executions.ts` also holds uncommitted claim-spread edits — stage only this task's hunks with `git add -p` equivalents (see how the compose.yaml change was staged via `git update-index`), or commit claim-spread first if the owner agrees.

### Task 2: Allocation reasons endpoint and run estimates

**Files:**
- Modify: `apps/api/src/routes/executions.ts` (record refusals per poll), `apps/api/src/run-planner.ts`, `apps/api/src/routes/trigger.ts`
- Create: `tests/run-estimate.test.ts`

**Interfaces:**
- Consumes: `Refusal` from Task 1.
- Produces: `GET /api/v1/workers/allocation` → `{ data: { idle: number, queued: number, waiting: Record<Refusal, number> } }` (in-memory counters over the last 60 s are enough).
- Produces: `export function estimateRun(input: { cases: { key: string; medianMs: number|null }[]; slots: number; window?: { until: string } }): { finish_at: string; basis: string; unknown_cases: number; long_cases: { key: string; ms: number }[] }` in `run-planner.ts`; never-run cases count 30 000 ms; `basis` reads "window ends at …" for a window, else "from past run times"; cases with median > 300 000 ms are `long_cases` and scheduled first.
- The plan response of `POST /api/v1/runs` and a new `POST /api/v1/runs/estimate` (same body, nothing queued) return the estimate.

- [ ] **Step 1: Failing tests** in `tests/run-estimate.test.ts`: (a) 10 cases of 60 000 ms on 5 slots → finish ≈ now+120 s; (b) 2 cases never run → `unknown_cases: 2`, counted at 30 s; (c) a window → `finish_at === until`, basis starts "window ends at"; (d) a 10-minute case appears in `long_cases`.
- [ ] **Step 2: Run, see fail. Implement `estimateRun`** (use the existing per-case duration history query in `run-planner.ts`, `observeHistoricalSlotRate`, as the source of `medianMs`).
- [ ] **Step 3: Add the endpoints; run tests and type check; commit.**

### Task 3: Run modes at creation (fan-out and endurance), lane cap, setting

**Files:**
- Modify: `apps/api/src/routes/trigger.ts` (run creation), `apps/api/src/db/schema.sql` (setting `endurance_lane_cap INT NOT NULL DEFAULT 15` on `settings`, `ADD COLUMN IF NOT EXISTS`), `apps/api/src/routes/settings.ts`
- Create: `apps/api/src/run-modes.ts`, `tests/run-modes.test.ts`

**Interfaces:**
- Produces: `export type RunMode = { kind: 'normal' } | { kind: 'fan_out'; workers?: number } | { kind: 'endurance'; workers?: number; duration_seconds?: number; until?: string; max_passes?: number; stop_after_failures?: number; pause_seconds?: number }`.
- Produces: `export function validateRunMode(mode: RunMode, ctx: { onlineWorkers: number; freeLanes: number; laneCap: number; caseCount: number }): { ok: true; workers: number; metadata: Record<string, unknown> } | { ok: false; message: string }`. Rules: workers default = min(online, laneCap, freeLanes); refuse if requested workers > online, > freeLanes or > laneCap, message includes the three numbers; window 60 s–7 days; pass-count-only gets `duration_seconds` 86 400 if absent; defaults per Global Constraints; modes other than normal need ≥1 explicitly chosen case key.
- Produces: `POST /api/v1/runs` body gains `mode` (RunMode). Fan-out/endurance create `workers` executions, each with `metadata.fan_out = { workers, index }` and, for endurance, `metadata.endurance = { until, max_passes, stop_after_failures, pause_seconds }` (`until` absolute ISO).

- [ ] **Step 1: Failing tests** `validateRunMode`: refusal at 16 workers with cap 15 (message contains `15`, `20`, free lanes); default workers = min(...); 30 s window refused; pass-count-only gets 24 h; normal mode with no case keys fine, fan_out with none refused.
- [ ] **Step 2: Implement `run-modes.ts`, wire into run creation, add the setting.** Existing runs without `mode` behave exactly as today (test: `tests/e2e-api-flow.test.ts` still passes).
- [ ] **Step 3: Run tests, type check, commit.**

### Task 4: Endurance loop in the worker

**Files:**
- Create: `apps/worker/src/endurance.ts`, `tests/endurance.test.ts`
- Modify: `apps/worker/src/worker.ts` (`runJob` hands off to the loop when `execution.metadata.endurance` or `fan_out` is present)

**Interfaces:**
- Produces: `export interface EnduranceDeps { now(): number; sleep(ms:number): Promise<void>; runPass(): Promise<{ caseKey:string; status:'passed'|'failed'|'skipped'; ms:number; message:string }[]>; saveProgress(p: EndurancePassState): Promise<void>; cancelled(): boolean }`.
- Produces: `export interface EndurancePassState { passes:number; failures:number; durations: Record<string, number[]>; firstFailures: Record<string,string>; stopReason?: string }` and `export async function runEndurance(cfg: { until:number; max_passes?:number; stop_after_failures:number; pause_seconds:number }, resume: EndurancePassState|null, deps: EnduranceDeps): Promise<EndurancePassState>`.
- Stop reasons (exact text, plain words): "window ended", "pass limit reached", "stopped after N failures", "cancelled".
- Per-pass results: the worker stores a result via the existing result post only for pass 1, the first occurrence of each distinct failure message, the last pass, and one final totals result per case (passes, failures, min/median/max ms) — implement in `worker.ts` using `EndurancePassState`.

- [ ] **Step 1: Failing tests** with fake clock/deps: (a) loops until `until` and returns `stopReason: "window ended"`; (b) a pass in flight when the window ends completes and is counted; (c) 3 failures with `stop_after_failures: 3` → "stopped after 3 failures"; (d) failures before the limit are recorded and the loop carries on; (e) `resume` state with `passes: 10, failures: 2` continues from 11 and the limit spans the restart; (f) `pause_seconds: 5` sleeps 5000 ms between passes; (g) `cancelled()` true → "cancelled".
- [ ] **Step 2: Implement `runEndurance`; wire `worker.ts`:** build `runPass` from the existing `executeCase` per case, `saveProgress` every minute to `PATCH /api/v1/executions/:id/progress` (Task 5), heartbeat every 30 s while looping, per-pass remark "Pass N: …", resume note "Resumed after a restart at pass N" when `metadata.endurance_progress` exists.
- [ ] **Step 3: Run `tests/endurance.test.ts` and worker tests;** type check; commit.

### Task 5: Progress, claim rules, reaper and guard

**Files:**
- Modify: `apps/api/src/routes/executions.ts` (progress endpoint, one-execution-per-worker-per-run-group for fan-out, 2-minute unclaimed cancel), `apps/api/src/execution-reaper.ts` (5-minute lease for endurance), `cancelOnRollingFailure` in `executions.ts` (skip endurance executions)
- Create: `tests/fan-out-claim.test.ts`

**Interfaces:**
- Produces: `PATCH /api/v1/executions/:id/progress` body `EndurancePassState` (without `stopReason` until final) → stores in `metadata.endurance_progress`, bumps the liveness timestamp the reaper reads.
- Produces: `GET /api/v1/executions/:id` includes `metadata.endurance_progress`.

- [ ] **Step 1: Failing tests:** a worker already holding an execution of run group G cannot claim another of G (fan-out only); an unclaimed fan-out execution older than 2 minutes is cancelled with message "no worker free to take it"; the reaper leaves an endurance execution alive 4 minutes after its last progress and requeues it after 5 (resumes with the saved progress); the rolling guard does not count or cancel endurance executions.
- [ ] **Step 2: Implement; run these plus `tests/execution-reaper.test.ts`; type check; commit.**

### Task 6: Run state rollup

**Files:**
- Modify: `apps/api/src/routes/trigger.ts` (run state around the `cancelled`/`completed` logic), `tests/run-state-rollup.test.ts` (create)

**Interfaces:**
- Produces: `export function rollupState(executions: { status:string; metadata?: { endurance_progress?: EndurancePassState } }[]): { state: 'running'|'passed'|'failed'|'completed_with_failures'|'cancelled'; passes: number; failures: number; ran_on: number; requested: number }`.

- [ ] **Step 1: Failing tests** per Global Constraints rule: one worker hit its failure limit → `failed`; all passes passed → `passed`; some failed passes but no limit hit → `failed` (any failed pass); cancelled → `cancelled`; unclaimed-cancelled one of five → `ran_on: 4, requested: 5` and state from the four.
- [ ] **Step 2: Implement and use it in the run response; tests, type check, commit.**

### Task 7: Console — Create run modes, estimate, progress, allocation

**Files:**
- Modify: `apps/api/public/catalog/app.js` (Create run form near `SCHED_RUN_TYPES` / the form state with `runType`, `workers`; run detail; Workers view), `tests/console-ui-shape.test.ts` (extend)

**Interfaces:**
- Consumes: `POST /api/v1/runs/estimate`, `GET /api/v1/workers/allocation`, `metadata.endurance_progress`.
- Produces: form fields `runMode` (`normal|fan_out|endurance`), `modeWorkers`, `windowHours`/`windowMinutes`, `stopAfterFailures`, `pauseSeconds`, `maxPasses`; mode controls are disabled with a one-line reason unless at least one case is explicitly chosen; the page text states the identity cap ("at most 15 of 20 sign-ins").

- [ ] **Step 1: Failing shape test:** the form source contains the three mode options, the cap text, and the estimate line "Estimated finish".
- [ ] **Step 2: Implement the controls, the estimate call (debounced), per-worker progress rows (passes, failures, last result) on the run view, and "N idle — M queued waiting for <reason>" on the Workers view.**
- [ ] **Step 3: Tests, commit.**

### Task 8: Deploy, trial, docs, PR

**Files:**
- Modify: `CHANGELOG.md`, `docs/SCHEDULER.md` or `docs/RUN-TRIGGER-AND-EVIDENCE.md` (the run-mode API)

- [ ] **Step 1: Rebuild** `docker compose -p gavriq-test-engine --profile workers up -d --build --wait` (ask first if runs are active; do not cancel runs you did not start).
- [ ] **Step 2: Trial A (allocator):** with a mixed queue, confirm busy workers rise and the Workers view names the reasons.
- [ ] **Step 3: Trial B (same case):** `POST /api/v1/runs` mode `fan_out`, workers 5, one health case against the local environment: 5 executions on 5 workers, state `passed`.
- [ ] **Step 4: Trial C (endurance):** mode `endurance`, 3 workers, `duration_seconds: 120`, `pause_seconds: 5`; restart one worker mid-window and confirm it resumes with carried counters and the run ends "window ended".
- [ ] **Step 5: Run the whole suite** `node_modules/.bin/tsx --test tests/*.test.ts` (report unrelated pre-existing failures separately); update CHANGELOG; open the PR with the trial output.
