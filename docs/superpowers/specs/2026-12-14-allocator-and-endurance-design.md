# Worker allocation, "same case on all workers" and endurance windows — design

Date: 2026-12-14. Status: draft for approval.

## Intent and why

The engine's workers always run in the local Docker; the environment under test changes (local Sand Bench, hosted Sand Bench on Render).
The operator wants to (1) nominate one or more cases and have every worker run them, (2) run a case or a set of cases
for a time window (for example 24 hours) without the engine stopping and restarting work, and (3) trust that the
engine keeps all workers busy and says when a long case will finish. Today workers sit idle while hundreds of
executions are queued, the Create run page has no such modes, and an endurance pass is capped at 15 minutes
(`apps/worker/src/runners/performance.ts`).

## Goals

1. **Allocator.** An idle worker that is able to run any queued execution claims one. When it cannot, the console says why.
2. **Same case on all workers.** Create run offers a mode where the chosen case(s) run on every online worker (or a number the operator picks) at once.
3. **Endurance window.** A mode where each worker repeats the chosen case(s) back to back until a stop time (a window such as 24 h, or a pass count), inside one execution: no re-queueing, no recycling.
4. **Estimates.** Every run shows an estimated finish. A window run's finish is the end of its window; other runs use each case's past durations, with a stated fallback for a case never run.

## Non-goals and anti-goals

- No new central dispatcher (rejected approach B). The claim stays worker-pull.
- No load-generation features beyond repeating existing cases (no ramp profiles, no k6 scenarios).
- Not a way around the sign-in identity limit: a same-case or endurance run uses one identity lane per worker, so on one environment it is capped by the number of lanes (20 today). The page says so; raising it needs more Sand Bench users.
- Anti-goal: an endurance run that silently stops early, or one that loses its place when a worker restarts without saying so.

## Constraints

- Engine stays TypeScript, Postgres schema in `apps/api/src/db/schema.sql` (idempotent `IF NOT EXISTS` style), console in plain JS (`apps/api/public/catalog/app.js`).
- Rules in `CLAUDE.md`: results stay represented the Sand Bench way, in plain language (remarks in plain words).
- The rolling fail-rate guard (`cancelOnRollingFailure`) cancels queued executions when more than half of recent results fail. It must not cancel an endurance run's recorded failures or count its passes as a window.
- Workers must keep heartbeating during hours-long executions, and the abandoned-run reaper (`execution-reaper.ts`) must not reclaim a healthy long execution.

## Approaches considered

- **Allocator.** (A) Fix the claim in place; (B) central dispatcher. **Chosen: A**, because the cause is in the claim query and a rewrite adds failure modes.
- **Modes.** (A) One long-lived execution per worker that loops until its stop time; (B) re-queue short executions repeatedly. **Chosen: A**, because B is the recycling the operator rejected and floods the queue.

## Design

### 1. Allocator (claim in `apps/api/src/routes/executions.ts`)

Suspected causes, to be confirmed with instrumentation before the fix:
- The claim reads the first 60 queued executions then discards blocked ones in a loop; when the top 60 are all blocked (for example SIT files, which run one at a time per environment via the `sit` serial group), an idle worker gets nothing although other work is queued.
- Identity lanes (one per `pool_user_N`, 20 per environment) cap concurrent executions per environment at 20, while 20 workers have 40 slots.

Changes:
- Move the blockers into the candidate query: exclude executions whose serial group is busy and, when no lane is free on their environment, exclude those environments, so the first candidates returned are claimable. Keep the loop as the final authority.
- When a worker's poll finds queued work it cannot take, record the reason (counts per cause: waiting for a free sign-in, another SIT file running, worker lacks the capability, run's worker cap reached) and expose it at `GET /api/v1/workers/allocation` and on the Workers view ("5 idle — 312 queued waiting for a free sign-in").
- Test: a claim-level test with a fixture where 60+ SIT executions are queued ahead of ordinary ones and a serial group is busy: an idle worker must receive an ordinary execution.

### 2. Run modes (Create run, `POST /api/v1/runs`, planner)

Create run gets a **Run mode** field: Normal (today), **Same case(s) on all workers**, **Endurance window**.

- Same case(s) on all workers: the run creates one execution per worker (all online workers by default, or a number the operator picks, never more than the lanes available), each holding the chosen case(s). Workers take one each: an execution carries `metadata.fan_out = { workers: N }` and the claim lets a worker hold at most one execution of that run group. The run's state is the combination of its executions.
- Endurance window: the same fan-out, plus `metadata.endurance = { until: <ISO time> | duration_seconds, max_passes?, stop_after_failures, pause_seconds }`. The worker loops over the execution's cases, one after another, until `until`, `max_passes` or the stop limit. It does not exit between passes.
- Defaults: record each failed pass and carry on; `stop_after_failures` default 50, settable; `pause_seconds` default 0 (back to back).
- The window length and worker count are validated (window 1 minute–7 days; workers ≤ online workers and ≤ free identity lanes) with a plain message on refusal.

### 3. Worker loop (`apps/worker/src/worker.ts`)

- New `runEndurance(execution)` beside `runJob`: it sets up once (environment, wake-up gate, settings), then loops cases until the stop condition. Each pass records one result per case with the pass number in its remarks; evidence is kept for the first pass, the first failure of each distinct message and the last pass (not every pass: a 24 h run would otherwise store millions of artifacts). The per-case time limit and cancel watch still apply to each pass.
- A pass counter and the failure count are written to `execution.metadata.endurance_progress` at least every minute (and the heartbeat is kept alive), so the console shows live progress and a worker restart is visible.
- Stop reasons are recorded in plain words: "window ended", "pass limit reached", "stopped after 50 failures", "cancelled".
- Worker restart: the reaper requeues an execution with no sign of life; an endurance execution resumes with the remaining window (`until` is absolute), and the remarks say it was resumed.
- The 15-minute cap in `performance.ts` applies to a single pass only; an endurance window is not capped by it.

### 4. Estimates

- `GET /api/v1/runs/estimate` (also returned by the plan response) gives `estimated_finish_at` and a basis: "window ends at …" for endurance, otherwise the sum of each case's median past duration (the planner already keeps observed rates, `run-planner.ts`) divided by the slots in use, with cases never run counted at a stated default and flagged "no history for N cases".
- A long case (median over 5 minutes) is shown on its own line with its own estimate; it occupies one worker for its whole length and is placed first so it is not left to the end.
- Running executions show "estimated finish" and "x% of window elapsed" for endurance.

### 5. Console

- Create run: Run mode selector, worker count, window/stop controls and the estimate, shown only when the case selection fits (one or more explicitly chosen cases for the two new modes).
- Run view: per-worker progress rows (passes, failures, last result) for fan-out and endurance runs; the Workers view shows the allocation reasons.

## Left to the builder

Exact column names/JSON shape of `metadata.*`, the SQL for the candidate query, the layout of the console controls, how per-pass evidence sampling is implemented, and the test files, within the rules above.

## Open items to confirm while building

- The two suspected allocator causes are not yet proven; the first task is to reproduce them on the live queue.
- The lane cap (20) limits same-case runs; raising it is outside this work.

## Calls made after the builder check (marked as the author's calls)

- **Too many workers requested (clamp or refuse).** Refuse at creation when the request exceeds online workers or the lanes free *now*, with the numbers in the message; no waiting. If a worker never claims its execution (offline, missing capability) the run does not wait forever: after 2 minutes an unclaimed execution of a same-case run is cancelled with the reason "no worker free to take it", and the run reports "ran on N of M workers". Another worker may claim it during those 2 minutes (the one-per-worker rule is per run group, not per execution).
- **Endurance resume.** Counters (`passes`, `failures`) are persisted in `endurance_progress` at least every minute and carry over a restart, so `max_passes` and `stop_after_failures` span restarts. The interrupted pass is discarded, not counted as a failure; the remarks say "resumed after a restart at pass N". The reaper's lease for an endurance execution is 5 minutes with a heartbeat every 30 seconds.
- **Reaper and fail-rate guard.** Endurance executions are excluded from the rolling fail-rate guard entirely (their own stop limit applies instead), by `metadata.endurance` on the execution.
- **Run state rollup.** A run is `failed` if any execution recorded a failed pass or stopped on its failure limit, `passed` if every pass of every execution passed, `cancelled` if cancelled; otherwise `completed with failures`. Pass and failure counts are summed across workers and shown per worker.
- **Defaults.** A case never run counts as 30 seconds, flagged. `stop_after_failures` 50, `pause_seconds` 0. A pass-count-only endurance run must also carry a maximum duration (default 24 h, limit 7 days) so nothing runs unbounded.
- **Per-pass storage.** Passes are aggregated, not stored one result per pass: each execution keeps one result per case holding totals (passes, failures, min/median/max duration), plus a stored result only for the first pass, each distinct failure message (first occurrence) and the last pass. The Test cases screen's "latest run" status reads the case's latest result, so it is unaffected. No retention change.

## Decision by the operator (2026-12-14)

- **Identity reserve.** A same-case or endurance run may hold at most 15 of the environment's 20 sign-in identities (the cap is a setting, `endurance_lane_cap`, default 15), so ordinary work always keeps at least 5. Requests above the cap are refused at creation with the numbers. The design above is approved.
