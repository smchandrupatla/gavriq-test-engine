# A worker owns the case it saw fail (step 2 of the worker-force plan)

Owner decision, 2026-12-24 / 2026-12-25 (approved in conversation).

## Intent

A worker whose case fails is responsible for it. It gets the case fixed, reruns it, and counts it as a pass
only after **3 passes in a row**. Until then it takes no other work. The Workers View shows it as
"Fixing ‹case›" or "Proving ‹case› (pass n of 3)" in red, so the owner can see who is tied up and why.

## Goals

- **Ownership.** The worker that ran a failing case owns it for the life of that case's engine fix loop
  (`run_fix_loops`).
- **Reruns go to the owner.** Every execution that holds an owned case is claimed only by its owner.
- **The owner takes nothing else.** While it owns a case, it claims only executions that hold that case.
- **Three passes in a row.** A fix loop that had a failure converges only after its cases pass on three
  attempts in a row. A failure in between resets the count.
- **Ownership ends** when:
  - the loop converges: the case passed 3 times in a row;
  - the case is set aside: a production defect, a false positive, or two fixer answers that change nothing;
  - the loop parks: out of attempts, or cancelled;
  - the owner goes silent: no heartbeat for 3 minutes, so the case is free for any worker again.

## Non-goals

- The owner does not write the fix itself. The host fix agents stay as helpers, called through the existing
  proposal queue. Moving fixing into the workers is step 4.
- No change to how the console starts a fix loop, or to the run order (priority tiers).

## Anti-goals

- **Testing must never stop because owners pile up.**
  - At most half the live workers (rounded down) own a case at any time.
  - A failing case beyond that limit is rerun as today, without an owner, and gets one on its next failure
    once there is room.
  - A case that cannot be fixed here is never owned. That covers a case with no definition in this engine's
    catalogue, such as Sand Bench's own SIT cases, which `findCaseSource` cannot find.

## Approaches considered

1. **Pin at claim time (chosen).**
   - Add a table `case_owners`: loop, case, worker, passes in a row.
   - The claim query refuses another worker an execution that holds an owned case, and restricts an owner
     to executions that hold its own case.
   - Works for loops of one case or many, and leaves the rerun path as it is.
2. **A run per owned case**, with `metadata.owner_worker`. Rejected: a fix loop tracks one current run, so a
   loop with many cases would need a rewrite.
3. **Any worker fixes any case (today).** Rejected: it loses the owner link the owner asked for.

## Design

- **Schema.** `case_owners(loop_run_id, case_key, worker_id, passes_in_row, state, reason, created_at,
  updated_at)`, with primary key `(loop_run_id, case_key)`.
  - `state` is one of `fixing`, `proving`, `passed`, `released`.
  - It has a partial index on `worker_id` for the active states.
  - `run_fix_loops.passes_in_row` counts the loop's own run of passes.
- **Taking ownership.** In `advance()`, before a rerun, each failing case that has a catalogue source and no
  active owner is given the worker that ran it in the current attempt, if the half-the-workers limit allows.
- **Three in a row.** `decide()` gains the loop's `passes_in_row`.
  - A loop at attempt 1 with no failure converges as today: nothing failed.
  - A pass after an earlier failure raises the count. Below 3 it reruns the same cases without a redeploy;
    at 3 it converges.
  - A failure sets the count back to 0.
  - Owner state is `proving` while the count is above 0 and below 3.
- **Release.** Converge sets owners to `passed`. Park, set-aside and stop set them to `released`. The claim
  route releases owners whose worker heartbeat is older than 3 minutes.
- **Claim.** The candidate query gains two conditions:
  - no active owner other than the claiming worker holds a case in the execution;
  - if the claiming worker owns a case, the execution holds that case.
- **Workers View.** `ui/live` adds the worker's active ownership. `workerJob` shows `fixing` with
  "Fixing ‹case›" or "Proving ‹case› (pass n of 3)", ahead of running.

## Left to the builder

- Wording of fix-log entries.
- Exact SQL shape, as long as the claim query stays index-friendly; it runs on every poll.

## Checks

- Unit tests:
  - `decide()` with the pass count;
  - the ownership limit;
  - `workerJob` with ownership.
- Type check clean.
- Live check after deploy:
  - a failing catalogue case gets an owner;
  - its reruns run on that worker;
  - it converges after 3 passes.
